/**
 * `apercu_espace` : l'aperçu de l'espace pour la modale du tableau de bord du Hub (Robert, 25/12 : « cliquer sur une card
 * pour ouvrir une modale avec un petit aperçu de l'app et de la data actuelle »). Contrat commun aux apps : lecture seule,
 * sans argument, moins d'une seconde, aucune coordonnée ni donnée personnelle, rien hors de l'espace du jeton.
 * Sortie : 4 indicateurs entiers au plus, 5 éléments au plus (les segments les plus récents), `vide` quand rien.
 * La liste des segments est relue en base à chaque appel (rapide), pour qu'un segment créé, renommé ou supprimé se voie
 * aussitôt, quel que soit le conteneur qui répond (25/12 : un cache par espace montrait « aucun segment » juste après une
 * création, et deux pods rendaient deux réponses). Seuls les comptes d'ODH sont gardés 60 s, par segment ET par date de
 * modification : un segment modifié est recompté tout de suite.
 */
import { prisma } from "@/lib/prisma";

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
};

const fr = (n: number) => n.toLocaleString("fr-FR").replace(/ | /g, " ");
const borne = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Pour les tests : vide le cache. */
export const viderApercu = () => comptesEnCache.clear();

export async function apercuEspace(tenantId: string, maintenant = Date.now()): Promise<Apercu> {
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
  return valeur;
}
