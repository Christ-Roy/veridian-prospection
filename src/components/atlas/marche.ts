import { libelleValeur } from "@/atlas/libelles";
import type { Locale } from "@/i18n/locale";
import { bcp47, fmt, TL } from "@/i18n/logique";

import type { AxeMarche, MesuresMarche } from "./types";

const IDS_AXES: AxeMarche[] = ["naf", "departement", "effectif", "forme", "forme_juridique", "annee_creation", "diffusion"];

/** Axes de la vue « Taille du marché », dans l'ordre du sélecteur. */
export function axesMarche(locale: Locale = "fr"): { id: AxeMarche; libelle: string }[] {
  const t = TL(locale).marche.axes;
  return IDS_AXES.map((id) => ({ id, libelle: t[id as keyof typeof t] }));
}
export const AXES_MARCHE = axesMarche("fr");

export type StatutMarche = "actif" | "ferme" | "tous";
export function statutsMarche(locale: Locale = "fr"): { id: StatutMarche; libelle: string }[] {
  const t = TL(locale).marche.statuts;
  return (["actif", "ferme", "tous"] as const).map((id) => ({ id, libelle: t[id] }));
}
export const STATUTS_MARCHE = statutsMarche("fr");

const IDS_COLONNES: (keyof MesuresMarche)[] = ["entreprises", "email_connu", "email_envoyable", "telephone_connu", "telephone_envoyable", "site_connu", "prospectables", "signal_90j"];

/**
 * Colonnes du tableau. « Connu » = contact trouvé, même écarté ensuite ; « envoyable » = ce qu'on peut
 * promettre à un client (règle d'ODH). Les deux sont montrés, jamais confondus.
 */
export function colonnesMarche(locale: Locale = "fr"): { id: keyof MesuresMarche; libelle: string; aide: string }[] {
  const t = TL(locale).marche.colonnes as Record<string, { libelle: string; aide: string }>;
  return IDS_COLONNES.map((id) => ({ id, libelle: t[id as string].libelle, aide: t[id as string].aide }));
}
export const COLONNES_MARCHE = colonnesMarche("fr");

/** Part en pour cent, arrondie ; « – » quand le total est nul, « < 1 % » plutôt qu'un 0 trompeur. */
export function part(n: number, total: number, locale: Locale = "fr"): string {
  if (!total) return "–";
  const p = (n * 100) / total;
  const t = TL(locale).marche;
  if (n > 0 && p < 1) return t.partMoinsDe1;
  return fmt(t.partPourcent, { p: Math.round(p) });
}

/** Axe du marché → champ du catalogue dont il porte les valeurs (le clic d'une ligne ajoute ce filtre). */
export const CHAMP_DE_AXE: Partial<Record<AxeMarche, string>> = { naf: "naf", departement: "departement", effectif: "effectif", forme_juridique: "forme_juridique" };

/**
 * Étiquette d'une ligne : le libellé du dictionnaire commun quand l'axe est un champ du catalogue
 * (même texte que les filtres), sinon celui de la source, avec son code quand ils diffèrent.
 */
export function etiquetteLigne(cle: string, libelle: string, axe?: AxeMarche, locale: Locale = "fr"): string {
  const champ = axe ? CHAMP_DE_AXE[axe] ?? (axe === "forme" ? "forme" : undefined) : undefined;
  if (champ) {
    if (cle === "" && libelle) return libelle;
    const l = libelleValeur(champ, cle, locale);
    if (l !== cle || !libelle) return l;
  }
  return libelle && libelle !== cle && cle ? `${cle} · ${libelle}` : libelle || cle || TL(locale).marche.inconnu;
}

/**
 * Créations par année, sans trou (une année sans création vaut 0) : la courbe d'un marché sur `annees` ans,
 * jusqu'à l'année en cours. L'année inconnue (0) est écartée.
 */
export function serieCreations(lignes: readonly { cle: string; entreprises: number }[], fin: number, annees = 15): { annee: number; n: number }[] {
  const par = new Map(lignes.map((l) => [Number(l.cle), l.entreprises]));
  return Array.from({ length: annees }, (_, i) => fin - annees + 1 + i).map((annee) => ({ annee, n: par.get(annee) ?? 0 }));
}

/** Évolution des créations : dernière année complète contre la même année dix ans avant (« × 3 »). */
export function evolution(serie: readonly { annee: number; n: number }[], fin: number, locale: Locale = "fr"): string | null {
  const recent = serie.find((s) => s.annee === fin - 1)?.n ?? 0;
  const ancien = serie.find((s) => s.annee === fin - 11)?.n ?? 0;
  if (!ancien || !recent) return null;
  const r = recent / ancien;
  const t = TL(locale).marche;
  const x = (v: number) => (Math.round(v * 10) / 10).toLocaleString(bcp47(locale));
  return r >= 1.5 ? fmt(t.evoFois, { x: x(r) }) : r <= 0.67 ? fmt(t.evoDiv, { x: x(1 / r) }) : t.evoStable;
}

/**
 * Tranches d'effectif dans l'ordre de taille (codes SIRENE), en classes lisibles. « Non renseignée » reste à
 * part : chez les vétérinaires, 76 % des entreprises n'ont pas de tranche (mesuré le 14/11) ; la mêler au
 * « 0 salarié » ferait lire une absence de donnée comme un fait.
 */
export const CLASSES_EFFECTIF: { libelle: string; codes: string[] }[] = [
  { libelle: "Non renseignée", codes: ["NN"] },
  { libelle: "0 salarié", codes: ["00"] },
  { libelle: "1 à 9", codes: ["01", "02", "03"] },
  { libelle: "10 à 49", codes: ["11", "12"] },
  { libelle: "50 à 249", codes: ["21", "22", "31"] },
  { libelle: "250 et plus", codes: ["32", "41", "42", "51", "52", "53"] },
];
export function parClasseEffectif(lignes: readonly { cle: string; entreprises: number }[], locale: Locale = "fr"): { libelle: string; n: number }[] {
  const t = TL(locale).marche.classes as Record<string, string>;
  return CLASSES_EFFECTIF.map((c) => ({ libelle: t[`c${c.codes[0]}`] ?? c.libelle, n: lignes.filter((l) => c.codes.includes(l.cle)).reduce((a, l) => a + l.entreprises, 0) }));
}

/**
 * Codes cochés d'office dans la recherche par métier : seulement ceux dont le LIBELLÉ officiel correspond.
 * Un code trouvé par le nom des entreprises reste proposé, jamais coché : « vétérinaire » remonte 6820B
 * (des SCI « Clinique vétérinaire »), ce qui gonflait le marché de 15 248 à 2,4 M (mesuré le 14/11).
 */
export function codesPreselectionnes(codes: readonly { naf: string; signaux: string[] }[]): string[] {
  return codes.filter((c) => c.signaux.includes("libelle")).map((c) => c.naf);
}
