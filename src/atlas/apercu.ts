/**
 * `apercu_espace` : l'aperçu de l'espace pour la modale du tableau de bord du Hub (Robert, 25/12 : « cliquer sur une card
 * pour ouvrir une modale avec un petit aperçu de l'app et de la data actuelle »). Contrat commun aux apps : lecture seule,
 * sans argument, moins d'une seconde, aucune coordonnée ni donnée personnelle, rien hors de l'espace du jeton.
 * Sortie : 4 indicateurs entiers au plus, 5 éléments au plus (les segments les plus récents), `vide` quand rien.
 * La liste des segments est relue en base à chaque appel (rapide), pour qu'un segment créé, renommé ou supprimé se voie
 * aussitôt, quel que soit le conteneur qui répond (25/12 : un cache par espace montrait « aucun segment » juste après une
 * création, et deux pods rendaient deux réponses). Seuls les comptes d'ODH sont gardés 60 s, par segment ET par date de
 * modification : un segment modifié est recompté tout de suite.
 * `a_faire` (01/01/2027, demande de la parente) : ce qui attend un geste de CETTE personne, 3 lignes au plus. Liste vide : rien à faire.
 * Champ absent : on ne sait pas (lecture ratée ou trop longue), jamais un 0 à la place.
 */
import { prisma } from "@/lib/prisma";

import { peutExporter } from "@/atlas/export";

import { cheminSegment } from "./lien-segment";
import { empreinteListes, listesAMettreAJour } from "./liste-reliee";
import * as seg from "./segments";
import { sourceMarche } from "./source";

export const APERCU_TTL_MS = 60_000;
const ELEMENTS_MAX = 5;
const comptesEnCache = new Map<string, { expire: number; n: number }>();

export type Apercu = {
  /** `libelle` court (30 caractères au plus, une ligne sur la tuile) ; `detail` facultatif dit ce que la valeur compte. */
  indicateurs: { libelle: string; valeur: number; detail?: string }[];
  elements: { titre: string; detail: string }[];
  vide?: string;
  a_faire?: LigneAFaire[];
};

/** `libelle` sans le nombre, 80 caractères au plus ; `chemin` relatif à l'app. */
export type LigneAFaire = { libelle: string; nombre: number; chemin: string };
const A_FAIRE_MAX = 3;
/** Au-delà, l'aperçu part sans `a_faire`, et le passage suivant l'aura (`listesDe`). Le Hub attend 7 s et garde la réponse une minute. */
export const A_FAIRE_MS = 3000;

const fr = (n: number) => n.toLocaleString("fr-FR").replace(/ | /g, " ");
const borne = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Coupe entre deux mots, sauf si un seul mot occupe presque tout. */
const couper = (s: string, n: number) => {
  if (s.length <= n) return s;
  const debut = s.slice(0, n - 1), espace = debut.lastIndexOf(" ");
  return `${(s[n - 1] === " " || espace < n * 0.6 ? debut : debut.slice(0, espace)).replace(/[\s,;:.(-]+$/, "")}…`;
};

/** Pour les tests : vide le cache. */
export const viderApercu = () => (comptesEnCache.clear(), listesLues.clear(), enCours.clear());

type Listes = Awaited<ReturnType<typeof listesAMettreAJour>>;
/** Chaque liste relit son segment dans ODH (quelques secondes quand il est chargé) : le calcul trop long finit en arrière-plan et sert au passage suivant. */
const LISTES_TTL_MS = 15 * 60_000;
const listesLues = new Map<string, { cle: string; expire: number; listes: Listes }>();
const enCours = new Map<string, Promise<Listes>>();

async function listesDe(tenantId: string): Promise<Listes> {
  const cle = await empreinteListes(tenantId);
  const lu = listesLues.get(tenantId);
  if (lu && lu.cle === cle && lu.expire > Date.now()) return lu.listes;
  const id = `${tenantId}|${cle}`;
  const deja = enCours.get(id);
  if (deja) return deja;
  const calcul = listesAMettreAJour(tenantId)
    .then((listes) => {
      if (listesLues.size >= 500) listesLues.delete(listesLues.keys().next().value!);
      listesLues.set(tenantId, { cle, expire: Date.now() + LISTES_TTL_MS, listes });
      return listes;
    })
    .finally(() => enCours.delete(id));
  enCours.set(id, calcul);
  return calcul;
}

/** Seule attente réelle aujourd'hui : une liste Mail reliée dont le segment a bougé. `peutAgir` : la personne peut écrire ici. */
async function aFaire(tenantId: string, peutAgir: boolean): Promise<LigneAFaire[] | undefined> {
  if (!peutAgir) return [];
  const lire = async () => {
    const listes = await listesDe(tenantId);
    if (!listes) return undefined;
    if (!listes.length) return [];
    // Sans plan payant, la mise à jour est refusée : rien n'attend cette personne.
    const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { plan: true } });
    if (!peutExporter(t?.plan)) return [];
    return listes.slice(0, A_FAIRE_MAX).map((l) => ({ libelle: couper(`Liste Mail à mettre à jour : ${l.segmentNom.replace(/\s+/g, " ").trim()}`, 80), nombre: l.nombre, chemin: cheminSegment(l.segmentId) }));
  };
  let minuteur: ReturnType<typeof setTimeout> | undefined;
  const trop = new Promise<undefined>((r) => (minuteur = setTimeout(() => r(undefined), A_FAIRE_MS)));
  try {
    return await Promise.race([lire().catch(() => undefined), trop]);
  } finally {
    clearTimeout(minuteur);
  }
}

export async function apercuEspace(tenantId: string, maintenant = Date.now(), peutAgir = false): Promise<Apercu> {
  const attente = aFaire(tenantId, peutAgir);
  // Une seule lecture : un espace a peu de segments (quelques dizaines), le nombre et les 5 plus récents en sortent.
  const tous = await prisma.atlasSegment.findMany({ where: { tenantId, deletedAt: null }, orderBy: { updatedAt: "desc" }, select: { id: true, nom: true, updatedAt: true } });
  const nombre = tous.length;
  const recents = tous.slice(0, ELEMENTS_MAX);
  let valeur: Apercu;
  if (!nombre) {
    valeur = { indicateurs: [{ libelle: "Segments", valeur: 0 }], elements: [], vide: "Aucun segment pour l'instant : créez votre première cible." };
  } else {
    // Un segment illisible (filtre devenu invalide, source passagèrement indisponible) ne casse pas l'aperçu : il sort sans compte.
    const comptes = await Promise.all(
      recents.map(async (s) => {
        const cle = `${tenantId}:${s.id}:${s.updatedAt instanceof Date ? s.updatedAt.getTime() : String(s.updatedAt)}`;
        const garde = comptesEnCache.get(cle);
        if (garde && garde.expire > maintenant) return garde.n;
        try {
          const n = await sourceMarche().compter(await seg.filtreEffectif(tenantId, s.id));
          if (comptesEnCache.size > 5000) for (const [k, v] of comptesEnCache) if (v.expire <= maintenant) comptesEnCache.delete(k);
          comptesEnCache.set(cle, { expire: maintenant + APERCU_TTL_MS, n });
          return n;
        } catch {
          return null;
        }
      }),
    );
    const connus = comptes.filter((n): n is number => typeof n === "number");
    valeur = {
      indicateurs: [
        { libelle: "Segments", valeur: nombre },
        // Somme des segments récents, doublons compris : le libellé reste court (tuile du Hub), `detail` le précise.
        {
          libelle: nombre > ELEMENTS_MAX ? `Contactables (${ELEMENTS_MAX} derniers)` : "Entreprises contactables",
          valeur: connus.reduce((a, b) => a + b, 0),
          detail: `${nombre > ELEMENTS_MAX ? `Somme des ${ELEMENTS_MAX} segments les plus récents` : "Somme de vos segments"}, une entreprise présente dans deux segments compte deux fois.`,
        },
      ],
      elements: recents.map((s, i) => ({
        titre: borne(s.nom, 80),
        detail: comptes[i] === null ? "compte indisponible pour l'instant" : `${fr(comptes[i] as number)} entreprise${(comptes[i] as number) > 1 ? "s" : ""} contactable${(comptes[i] as number) > 1 ? "s" : ""}`,
      })),
    };
  }
  const lignes = await attente;
  return lignes ? { ...valeur, a_faire: lignes } : valeur;
}
