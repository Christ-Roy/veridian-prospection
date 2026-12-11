/**
 * Réglages de l'OIDC du Hub (VER-275, docs/OIDC.md). Lus à l'exécution, jamais au build. Edge-safe : aucun import Node.
 *
 * L'OIDC n'est actif que si `OIDC_CLIENT_ID` et `OIDC_CLIENT_SECRET` sont posés (Variable Nomad, jamais le dépôt) : avant
 * l'inscription du client au Hub, l'app garde le rebond, sans coupure.
 */
export const EMETTEUR_DEFAUT = "https://app.veridian.site/oidc";

export function oidcActif(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.OIDC_CLIENT_ID?.trim() && (env.OIDC_CLIENT_SECRET?.trim().length ?? 0) >= 16);
}

/** Adresse publique de l'app : celle inscrite au Hub, jamais l'en-tête Host. */
export function urlApp(env: Record<string, string | undefined> = process.env): string {
  return (env.APP_URL || env.NEXT_PUBLIC_SITE_URL || "https://prospection.app.veridian.site").replace(/\/$/, "");
}

export const CHEMIN_RETOUR = "/auth/callback";
export const CHEMIN_CONNEXION = "/api/oidc/login";

/** Où l'on démarre une connexion : `silencieux` = `prompt=none`, aucun écran ni au Hub ni ici. */
export function urlConnexion(retour: string, silencieux: boolean): string {
  const q = new URLSearchParams({ retour });
  if (silencieux) q.set("silencieux", "1");
  return `${CHEMIN_CONNEXION}?${q}`;
}
