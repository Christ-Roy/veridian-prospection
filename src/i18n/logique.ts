/**
 * Aides des modules de logique pure (sans React) : textes de l'espace `atlasLogique`, gabarits `{x}`, pluriels,
 * formats de nombre et de date. Même schéma que `src/atlas/libelles.ts` : `locale` en dernier paramètre, `"fr"` par défaut.
 */
import { MESSAGES } from "./messages";
import { langueDe, type Locale } from "./locale";

/** Les textes de la couche logique dans la langue demandée (français si la langue est inconnue). */
export const TL = (locale: Locale = "fr") => (MESSAGES[locale] ?? MESSAGES.fr).atlasLogique;

/** Gabarit `{nom}` → valeur ; un nom absent reste tel quel. */
export const fmt = (gabarit: string, valeurs: Record<string, string | number> = {}): string =>
  gabarit.replace(/\{(\w+)\}/g, (m, k: string) => (k in valeurs ? String(valeurs[k]) : m));

/** Étiquette BCP 47 des formats de nombre et de date. */
export const BCP47: Record<Locale, string> = { fr: "fr-FR", en: "en-GB" };
export const bcp47 = (locale: Locale = "fr"): string => BCP47[locale] ?? BCP47.fr;

/** Singulier / pluriel : le français garde le singulier sous 2 (0, 1 et les décimales), l'anglais seulement pour 1. */
export function plur(locale: Locale, n: number, p: { un: string; autre: string }): string {
  return (locale === "fr" ? Math.abs(n) >= 2 : n !== 1) ? p.autre : p.un;
}

/**
 * Langue de la page affichée (`<html lang>`, posé par le layout depuis la langue du Hub), français hors navigateur.
 * Pour les messages composés dans un `catch`, où passer la locale à chaque appel alourdirait des dizaines de gestes.
 */
export function langueActive(): Locale {
  return (typeof document !== "undefined" ? langueDe(document.documentElement.lang) : null) ?? "fr";
}
