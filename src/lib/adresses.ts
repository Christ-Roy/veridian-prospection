/**
 * Adresses publiques d'Atlas et du Hub, lues à l'EXÉCUTION. Next fige `NEXT_PUBLIC_*` au build, côté serveur compris : la même image sert
 * la production et la préproduction (01/01/2027), qui renverrait sinon ses visiteurs vers le Hub et l'app de production.
 * `APP_URL` et `HUB_PUBLIC_URL` décident ; les valeurs du build ne sont qu'un repli. Importable partout (navigateur, edge, serveur).
 */
const net = (u: string) => u.replace(/\/+$/, "");

/** Adresse publique de l'app. `repli` : l'origine de la requête, là où elle vaut mieux que la production. */
export function urlSite(repli = "https://prospection.app.veridian.site"): string {
  return net(process.env.APP_URL || process.env.NEXT_PUBLIC_SITE_URL || repli);
}

/** Adresse publique du Hub. Le navigateur ne voit pas l'environnement du serveur : le cadre la lui donne (`<html data-hub>`). */
export function urlHub(): string {
  const page = typeof document === "undefined" ? undefined : document.documentElement.dataset.hub;
  return net(page || process.env.HUB_PUBLIC_URL || process.env.NEXT_PUBLIC_HUB_URL || "https://app.veridian.site");
}
