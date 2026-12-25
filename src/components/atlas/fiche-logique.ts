/**
 * Fiche entreprise : thèmes ordonnés, libellés, valeurs mises en forme, valeurs vides masquées.
 * Logique pure (testée dans __tests__/atlas-ui).
 */
import { libelleValeur } from "@/atlas/libelles";
import type { Locale } from "@/i18n/locale";
import { bcp47, fmt, TL } from "@/i18n/logique";

import { formaterDate, formaterNombre } from "./logique";
import type { Fiche, ValeurFiche } from "./types";

const IDS_THEMES = ["identite", "activite", "lieu", "dirigeant", "contact", "web", "logiciels", "finances", "groupe", "evolutions", "signaux", "qualite"] as const;
export const themes = (locale: Locale = "fr"): { id: string; titre: string }[] => IDS_THEMES.map((id) => ({ id, titre: TL(locale).fiche.themes[id] }));
export const THEMES: readonly { id: string; titre: string }[] = themes("fr");

/** Titre d'un thème de la fiche dans la langue de l'écran ; un thème inconnu garde son identifiant. */
export function titreTheme(id: string, locale: Locale = "fr"): string {
  const t = TL(locale).fiche.themes as Record<string, string>;
  return Object.hasOwn(t, id) ? t[id] : id;
}

/** Libellé d'une ligne de la fiche (clé de l'API), dans la langue de l'écran ; une clé inconnue reste telle quelle. */
export function libelleLigne(cle: string, locale: Locale = "fr"): string {
  const t = TL(locale).fiche.l as Record<string, string>;
  return Object.hasOwn(t, cle) ? t[cle] : cle;
}

const EUROS = new Set(["capital", "chiffre_affaires", "resultat_net", "ebe", "tresorerie_nette", "montant_marches"]);
const DATES = new Set(["date_creation", "date_procedure", "date_dernier"]);
/** Coordonnées : utiles à la carte, pas à la lecture. */
const MASQUES = new Set(["lieu.latitude", "lieu.longitude"]);
/** Dans ces thèmes, « non » est l'absence d'un signal : on le masque. */
const FAUX_MASQUE = new Set(["signaux"]);

export function formaterEuros(n: number, locale: Locale = "fr"): string {
  const t = TL(locale).fiche;
  if (Math.abs(n) >= 1e6) return fmt(t.eurosM, { n: (n / 1e6).toLocaleString(bcp47(locale), { maximumFractionDigits: 1 }) });
  if (Math.abs(n) >= 1e3) return fmt(t.eurosK, { n: formaterNombre(Math.round(n / 1000), locale) });
  return fmt(t.euros, { n: formaterNombre(Math.round(n), locale) });
}

export function formaterSiren(s: string): string {
  return /^\d{9}$/.test(s) ? s.replace(/(\d{3})(?=\d)/g, "$1 ") : s;
}

export type LigneFiche = { cle: string; libelle: string; texte: string; lien?: string; mono?: boolean };
export type ThemeFiche = { id: string; titre: string; lignes: LigneFiche[] };

export function estVide(v: ValeurFiche | undefined, theme = ""): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === "string") return v.trim() === "";
  if (Array.isArray(v)) return v.filter((x) => x.trim() !== "").length === 0;
  if (typeof v === "boolean") return !v && FAUX_MASQUE.has(theme);
  if (typeof v === "number") return !Number.isFinite(v) || (v === 0 && FAUX_MASQUE.has(theme));
  return false;
}

/** Lien d'une valeur de contact : site (https), email (mailto:), téléphone (tel:) ; undefined pour le reste. */
export function lienValeur(cle: string, texte: string): string | undefined {
  if (cle === "site") return /^https?:\/\//i.test(texte) ? texte : `https://${texte}`;
  if (cle === "email" && texte.includes("@")) return `mailto:${texte}`;
  if (cle === "telephone") return `tel:${texte.replace(/[^\d+]/g, "")}`;
  return undefined;
}

export function formaterValeur(cle: string, v: Exclude<ValeurFiche, null>, locale: Locale = "fr"): string {
  if (typeof v === "boolean") return v ? TL(locale).phrase.ouiMaj : TL(locale).phrase.nonMaj;
  if (Array.isArray(v)) {
    // Pile logicielle : noms commerciaux plutôt qu'identifiants (odoo → Odoo, erp → ERP (gestion)).
    const champ = cle === "types" ? "type_logiciel" : cle === "utilises" || cle === "cites" ? "logiciel" : cle === "types_12_mois" ? "signal" : null;
    return v.filter((x) => x.trim() !== "").map((x) => (champ ? libelleValeur(champ, x, locale) : x)).join(cle === "recents" ? " ; " : ", ");
  }
  if (typeof v === "number") {
    if (EUROS.has(cle)) return formaterEuros(v, locale);
    if (cle === "croissance_pct") return fmt(TL(locale).marche.partPourcent, { p: `${v > 0 ? "+" : ""}${v.toLocaleString(bcp47(locale), { maximumFractionDigits: 1 })}` });
    if (cle === "annee") return String(v);
    return formaterNombre(v, locale);
  }
  if (DATES.has(cle)) return formaterDate(v, locale);
  if (cle === "siren") return formaterSiren(v);
  return libelleValeur(cle, v, locale);
}

/** Thèmes dans l'ordre de la maquette ; valeurs vides et thèmes vides retirés ; thèmes inconnus à la fin. */
export function themesFiche(f: Fiche, locale: Locale = "fr"): ThemeFiche[] {
  const liste = themes(locale);
  const connus = new Set(liste.map((t) => t.id));
  const ordre = [...liste, ...Object.keys(f).filter((k) => !connus.has(k)).map((id) => ({ id, titre: id }))];
  return ordre
    .map(({ id, titre }) => {
      const brut = f[id] ?? {};
      const lignes: LigneFiche[] = [];
      for (const [cle, v] of Object.entries(brut)) {
        if (MASQUES.has(`${id}.${cle}`) || v === null || estVide(v, id)) continue;
        const texte = formaterValeur(cle, v, locale);
        // Grande entreprise : ODH rattache un site qui publie le SIREN, pas forcément l'officiel (17/11, en correction chez ODH).
        const libelle = id === "web" && cle === "site" && f.finances?.taille === "grande" ? TL(locale).fiche.siteLie : libelleLigne(cle, locale);
        lignes.push({ cle, libelle, texte, lien: lienValeur(cle, texte), mono: ["siren", "email", "telephone", "site", "code_postal", "commune_insee"].includes(cle) });
      }
      return { id, titre, lignes };
    })
    .filter((t) => t.lignes.length > 0);
}

const texte = (v: ValeurFiche | undefined) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

/** En-tête du volet : « SARL Martin » et « Plomberie · Lyon (69) ». */
export function enteteFiche(f: Fiche, nomDeRepli?: string, locale: Locale = "fr"): { titre: string; sous: string } {
  const id = f.identite ?? {};
  const nom = texte(id.nom) || (nomDeRepli ?? TL(locale).fiche.sansNom);
  const brute = texte(id.forme_juridique);
  const forme = brute ? libelleValeur("forme_juridique", brute, locale) : "";
  const activite = texte(f.activite?.activite) || texte(f.activite?.secteur);
  const commune = texte(f.lieu?.commune);
  const dep = texte(f.lieu?.departement);
  const lieu = commune ? `${commune}${dep ? ` (${dep})` : ""}` : dep;
  return {
    titre: forme && !nom.toUpperCase().startsWith(forme.toUpperCase()) && forme.length <= 6 ? `${forme} ${nom}` : nom,
    sous: [activite, lieu].filter(Boolean).join(" · "),
  };
}
