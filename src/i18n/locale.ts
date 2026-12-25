/**
 * Langue de l'interface. Le Hub est la source (claim OIDC `locale`, synchro) ; aucun choix local ne la contredit.
 * Ordre : choix de la personne (Hub) > Accept-Language du navigateur (fr ou en seulement) > fr.
 */
export const LOCALES = ["fr", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const LOCALE_DEFAUT: Locale = "fr";

/** « fr », « en-GB », « EN_us » → la langue, si elle est servie ; sinon null (inconnu, absent, mal formé). */
export function langueDe(valeur: unknown): Locale | null {
  if (typeof valeur !== "string") return null;
  const l = valeur.trim().toLowerCase().split(/[-_]/)[0];
  return (LOCALES as readonly string[]).includes(l) ? (l as Locale) : null;
}

/** Première langue servie de l'en-tête Accept-Language, dans l'ordre de préférence (q). */
export function langueDeNavigateur(acceptLanguage: string | null | undefined): Locale | null {
  if (!acceptLanguage) return null;
  const prefs = acceptLanguage
    .split(",")
    .map((p, i) => {
      const [tag, ...params] = p.trim().split(";");
      const q = params.map((x) => /^\s*q=([\d.]+)/.exec(x)?.[1]).find(Boolean);
      return { tag, q: q === undefined ? 1 : Number(q), i };
    })
    .filter((p) => p.tag && p.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i);
  for (const p of prefs) {
    const l = langueDe(p.tag);
    if (l) return l;
  }
  return null;
}

export function resoudreLocale(hub: unknown, acceptLanguage?: string | null): Locale {
  return langueDe(hub) ?? langueDeNavigateur(acceptLanguage) ?? LOCALE_DEFAUT;
}
