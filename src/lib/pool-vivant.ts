/**
 * Le pool Prisma est-il figé ? Sert la sonde de VIE (`/api/vivant`) : elle ne doit échouer QUE dans ce cas.
 *
 * Pourquoi (src/lib/db-bornes.ts, mesuré sous Prisma 6.19) : une requête posée sur une connexion déjà ouverte dont le serveur
 * se tait attend sans fin. Redémarrer le processus est alors le seul remède. À l'inverse, une base ABSENTE fait échouer vite
 * chaque requête (connect_timeout et pool_timeout à 10 s) : rien ne reste en cours, la sonde reste verte, aucun redémarrage
 * en boucle. Le rôle `prospection` coupe toute requête à 60 s (statement_timeout) : au-delà de SEUIL_FIGE_MS, une requête
 * encore en cours n'est plus une requête lente, c'est une connexion muette.
 *
 * La sonde n'interroge jamais la base : elle lit l'âge de la plus vieille requête en cours, suivie par l'extension Prisma
 * de src/lib/prisma.ts.
 */
export const SEUIL_FIGE_MS = 90_000;

const enCours = new Map<number, number>(); // numéro de requête → début (ms)
let suivant = 0;

/** Suit une requête Prisma du début à la fin, qu'elle réussisse ou échoue. */
export async function suivreRequete<T>(requete: () => Promise<T>, maintenant: () => number = Date.now): Promise<T> {
  const id = suivant++;
  enCours.set(id, maintenant());
  try {
    return await requete();
  } finally {
    enCours.delete(id);
  }
}

export type EtatPool = { fige: boolean; en_cours: number; plus_vieille_ms: number };

export function etatPool(maintenant: number = Date.now()): EtatPool {
  let debut = maintenant;
  for (const d of enCours.values()) if (d < debut) debut = d;
  const plusVieille = maintenant - debut;
  return { fige: plusVieille > SEUIL_FIGE_MS, en_cours: enCours.size, plus_vieille_ms: plusVieille };
}

/** Tests seulement. */
export function oublierRequetes(): void {
  enCours.clear();
}
