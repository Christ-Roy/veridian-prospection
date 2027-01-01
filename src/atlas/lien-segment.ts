/** Lien direct vers un segment (`/?segment=<id>`) : écrit par `apercu_espace` pour le tableau de bord du Hub, lu par l'écran. Sans dépendance. */
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const cheminSegment = (id: string) => `/?segment=${id}`;

/** L'identifiant demandé par l'adresse, ou null. L'écran n'ouvre que s'il est parmi les segments de l'espace. */
export function segmentDemande(recherche: string): string | null {
  const id = new URLSearchParams(recherche).get("segment");
  return id && UUID.test(id) ? id.toLowerCase() : null;
}
