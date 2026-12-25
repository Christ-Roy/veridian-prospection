/**
 * `apercu_espace` : l'aperçu de l'espace pour la modale du tableau de bord du Hub (Robert, 25/12 : « cliquer sur une card
 * pour ouvrir une modale avec un petit aperçu de l'app et de la data actuelle »). Contrat commun aux apps : lecture seule,
 * sans argument, moins d'une seconde, aucune coordonnée ni donnée personnelle, rien hors de l'espace du jeton.
 * Sortie : 4 indicateurs entiers au plus, 5 éléments au plus (les segments les plus récents), `vide` quand rien.
 * Les comptes viennent d'ODH : un cache de 60 s par espace (par conteneur) évite une requête à chaque ouverture.
 */
import { prisma } from "@/lib/prisma";

import * as seg from "./segments";
import { sourceMarche } from "./source";

export const APERCU_TTL_MS = 60_000;
const ELEMENTS_MAX = 5;
const cache = new Map<string, { expire: number; valeur: Apercu }>();

export type Apercu = {
  indicateurs: { libelle: string; valeur: number }[];
  elements: { titre: string; detail: string }[];
  vide?: string;
};

const fr = (n: number) => n.toLocaleString("fr-FR").replace(/ | /g, " ");
const borne = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Pour les tests : vide le cache. */
export const viderApercu = () => cache.clear();

export async function apercuEspace(tenantId: string, maintenant = Date.now()): Promise<Apercu> {
  const deja = cache.get(tenantId);
  if (deja && deja.expire > maintenant) return deja.valeur;

  // Une seule lecture : un espace a peu de segments (quelques dizaines), le nombre et les 5 plus récents en sortent.
  const tous = await prisma.atlasSegment.findMany({ where: { tenantId, deletedAt: null }, orderBy: { updatedAt: "desc" }, select: { id: true, nom: true } });
  const nombre = tous.length;
  const recents = tous.slice(0, ELEMENTS_MAX);
  let valeur: Apercu;
  if (!nombre) {
    valeur = { indicateurs: [{ libelle: "Segments", valeur: 0 }], elements: [], vide: "Aucun segment pour l'instant : créez votre première cible." };
  } else {
    // Un segment illisible (filtre devenu invalide, source passagèrement indisponible) ne casse pas l'aperçu : il sort sans compte.
    const comptes = await Promise.all(
      recents.map(async (s) => {
        try {
          return await sourceMarche().compter(await seg.filtreEffectif(tenantId, s.id));
        } catch {
          return null;
        }
      }),
    );
    const connus = comptes.filter((n): n is number => typeof n === "number");
    valeur = {
      indicateurs: [
        { libelle: "Segments", valeur: nombre },
        // Somme des segments récents, sans retirer les doublons entre segments : le libellé le dit.
        { libelle: nombre > ELEMENTS_MAX ? `Entreprises contactables (${ELEMENTS_MAX} segments récents, doublons compris)` : "Entreprises contactables (doublons compris)", valeur: connus.reduce((a, b) => a + b, 0) },
      ],
      elements: recents.map((s, i) => ({
        titre: borne(s.nom, 80),
        detail: comptes[i] === null ? "compte indisponible pour l'instant" : `${fr(comptes[i] as number)} entreprise${(comptes[i] as number) > 1 ? "s" : ""} contactable${(comptes[i] as number) > 1 ? "s" : ""}`,
      })),
    };
  }
  cache.set(tenantId, { expire: maintenant + APERCU_TTL_MS, valeur });
  return valeur;
}
