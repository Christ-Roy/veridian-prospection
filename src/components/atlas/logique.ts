/**
 * Logique pure des écrans Atlas (sans React, sans réseau) : phrases de filtres, construction d'une
 * condition selon le type du champ, arbre des dossiers, filtre de la carte. Testée dans __tests__/atlas-ui.
 */
import { cleDepuisSaisie, formaterDate, libelleChamp, libelleGroupe, libelleValeur, titreValeur } from "@/atlas/libelles";
import type { Locale } from "@/i18n/locale";
import { bcp47, fmt, plur, TL } from "@/i18n/logique";
import type { Arbre, Cellule, ChampInfo, Condition, DossierArbre, Filtre, SegmentArbre, TypeChamp } from "./types";

export const CHAMP_DEPARTEMENT = "departement";

/** Libellé d'un opérateur dans la phrase d'une condition (les textes vivent dans `atlasLogique.op`). */
const operateur = (op: string, locale: Locale): string => {
  const o = TL(locale).op as Record<string, string>;
  return Object.hasOwn(o, op) && op !== "renseigneOuNon" ? o[op] : op;
};

/** Libellé d'un opérateur pour le menu de l'éditeur. */
export function libelleOperateur(op: string, type: TypeChamp, locale: Locale = "fr"): string {
  if (type === "oui_non" && op === "est") return TL(locale).op.est;
  if (op === "renseigne") return TL(locale).op.renseigneOuNon;
  return operateur(op, locale);
}

/** Nom affiché d'un champ du catalogue : le libellé du serveur en français, sa traduction sinon (repli : le libellé du serveur). */
export function nomChamp(champ: ChampInfo, locale: Locale = "fr"): string {
  if (locale === "fr") return champ.libelle;
  const t = libelleChamp(champ.id, locale);
  return t === champ.id ? champ.libelle : t;
}

/** Groupe affiché d'un champ du catalogue (`ChampInfo.groupe`), traduit. */
export const nomGroupe = (groupe: string, locale: Locale = "fr"): string => libelleGroupe(groupe, locale);

export function indexerChamps(champs: readonly ChampInfo[]): Map<string, ChampInfo> {
  return new Map(champs.map((c) => [c.id, c]));
}

/** Champs regroupés par `groupe`, dans l'ordre du catalogue. */
export function grouperChamps(champs: readonly ChampInfo[]): { groupe: string; champs: ChampInfo[] }[] {
  const groupes = new Map<string, ChampInfo[]>();
  for (const c of champs) groupes.set(c.groupe, [...(groupes.get(c.groupe) ?? []), c]);
  return [...groupes].map(([groupe, liste]) => ({ groupe, champs: liste }));
}

export function formaterNombre(n: number, locale: Locale = "fr"): string {
  return new Intl.NumberFormat(bcp47(locale)).format(n);
}

export { formaterDate };

/** Mention du filtre « inclure les entreprises exclues du ciblage » dans les phrases (un seul texte pour l'écran et l'historique). */
export const TEXTE_EXCLUES_INCLUSES = TL("fr").phrase.excluesIncluses;
export const texteExcluesIncluses = (locale: Locale = "fr"): string => TL(locale).phrase.excluesIncluses;

/** « 1 point », « 3 points » (le français garde le singulier sous 2). */
export function libellePoints(n: number, locale: Locale = "fr"): string {
  return fmt(plur(locale, n, TL(locale).phrase.point), { n: formaterNombre(n, locale) });
}

const TRONQUE = 4;

function listeCourte(valeurs: (string | number)[], champ: string, locale: Locale): string {
  const l = valeurs.map((v) => libelleValeur(champ, v, locale));
  const reste = l.length - TRONQUE;
  return l.length <= TRONQUE ? l.join(", ") : `${l.slice(0, TRONQUE).join(", ")} ${fmt(plur(locale, reste, TL(locale).phrase.etAutre), { n: reste })}`;
}

/** Une condition en phrase courte : « Département parmi Rhône (69), Ain (01) ». */
export function phraseCondition(c: Condition, champs: ReadonlyMap<string, ChampInfo>, locale: Locale = "fr"): string {
  const t = TL(locale).phrase;
  const champ = champs.get(c.champ);
  const nom = champ ? nomChamp(champ, locale) : c.champ;
  const v = c.valeur;
  const op = operateur(c.op, locale);
  const nb = (x: number) => formaterNombre(x, locale);
  if (c.op === "renseigne") return `${nom} ${v === false ? t.nonRenseigne : t.renseigne}`;
  if (c.op === "est") return fmt(t.egalDeuxPoints, { nom, v: v === false ? t.non : t.oui });
  if (c.op === "entre" && Array.isArray(v)) return fmt(t.entre, { nom, a: nb(Number(v[0])), b: nb(Number(v[1])) });
  if ((c.op === "apres" || c.op === "avant") && typeof v === "string") return `${nom} ${operateur(c.op, locale)} ${formaterDate(v, locale)}`;
  if (Array.isArray(v)) return `${nom} ${op} ${listeCourte(v, c.champ, locale)}`;
  if (typeof v === "number") return `${nom} ${op} ${nb(v)}`;
  const lisible = typeof v === "string" && champ?.type === "liste" ? libelleValeur(c.champ, v, locale) : String(v);
  return `${nom} ${op} ${v === undefined ? "" : fmt(t.valeur, { v: lisible })}`.trim();
}

/** Le filtre en une phrase : conditions jointes par « et ». */
export function phraseFiltre(f: Filtre, champs: ReadonlyMap<string, ChampInfo>, locale: Locale = "fr"): string {
  const parties = f.conditions.map((c) => phraseCondition(c, champs, locale));
  if (f.inclure_bloques) parties.push(texteExcluesIncluses(locale));
  return parties.length ? parties.join(TL(locale).phrase.et) : TL(locale).phrase.toutes;
}

// ---------------------------------------------------------------- saisie d'une condition

/** Ce que l'utilisateur est en train de saisir pour une condition (avant validation). */
export type Saisie = {
  texte: string;
  liste: string[];
  min: string;
  max: string;
  oui: boolean;
};

export const saisieVide = (): Saisie => ({ texte: "", liste: [], min: "", max: "", oui: true });

export type Construction = { ok: true; condition: Condition } | { ok: false; erreur: string };

/** « 1 500,5 » → 1500.5 ; null si ce n'est pas un nombre. */
export function lireNombre(brut: string): number | null {
  const s = brut.replace(/[\s  ]/g, "").replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function dateValide(s: string): boolean {
  if (!DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Opérateur proposé par défaut quand on choisit un champ. */
export function operateurParDefaut(champ: ChampInfo): string {
  return champ.operateurs[0] ?? "egal";
}

/** Construit la condition envoyée à l'API selon le type du champ ; message lisible si la saisie est incomplète. */
export function construireCondition(champ: ChampInfo, op: string, s: Saisie, locale: Locale = "fr"): Construction {
  const t = TL(locale).saisie;
  const nom = nomChamp(champ, locale);
  if (!champ.operateurs.includes(op)) return { ok: false, erreur: fmt(t.erreurChamp, { champ: nom, m: t.operateurImpossible }) };
  const ok = (valeur: Condition["valeur"]): Construction => ({ ok: true, condition: { champ: champ.id, op, valeur } });
  const ko = (m: string): Construction => ({ ok: false, erreur: fmt(t.erreurChamp, { champ: nom, m }) });

  if (op === "renseigne" || champ.type === "oui_non") return ok(s.oui);
  switch (champ.type) {
    case "texte": {
      const x = s.texte.trim();
      if (!x) return ko(t.saisirTexte);
      return x.length > 200 ? ko(t.max200) : ok(x);
    }
    case "liste": {
      const l = [...new Set(s.liste.map((x) => x.trim()).filter(Boolean))];
      if (!l.length) return ko(t.ajouterValeur);
      if (l.length > 300) return ko(t.max300);
      return l.some((x) => x.length > 100) ? ko(t.max100) : ok(l);
    }
    case "nombre": {
      if (op === "entre") {
        const a = lireNombre(s.min);
        const b = lireNombre(s.max);
        if (a === null || b === null) return ko(t.deuxNombres);
        return a > b ? ko(t.minMax) : ok([a, b]);
      }
      const n = lireNombre(op === "max" ? s.max : s.min);
      return n === null ? ko(t.unNombre) : ok(n);
    }
    case "date": {
      const d = s.texte.trim();
      return dateValide(d) ? ok(d) : ko(t.dateFormat);
    }
  }
}

/** Saisie à partir d'une condition existante (pour la rééditer). */
export function saisieDepuis(c: Condition): Saisie {
  const s = saisieVide();
  const v = c.valeur;
  if (typeof v === "boolean") s.oui = v;
  else if (typeof v === "string") s.texte = v;
  else if (typeof v === "number") {
    s.min = String(v);
    s.max = String(v);
  } else if (Array.isArray(v)) {
    if (c.op === "entre") {
      s.min = String(v[0] ?? "");
      s.max = String(v[1] ?? "");
    } else s.liste = v.map(String);
  }
  return s;
}

/**
 * Ajoute une ou plusieurs valeurs saisies (virgule, point-virgule, retour) à une liste, sans doublon.
 * Avec le champ, un libellé tapé devient sa clé : « SAS » → 5710, « Rhône » → 69.
 */
export function ajouterValeurs(liste: readonly string[], brut: string, champ?: string, locale: Locale = "fr"): string[] {
  const nouvelles = brut.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean).map((x) => (champ ? cleDepuisSaisie(champ, x, locale) : x));
  return [...new Set([...liste, ...nouvelles])];
}

// ---------------------------------------------------------------- filtres, carte

export function departementsDuFiltre(f: Filtre): string[] {
  const c = f.conditions.find((x) => x.champ === CHAMP_DEPARTEMENT && x.op === "dans" && Array.isArray(x.valeur));
  return c && Array.isArray(c.valeur) ? c.valeur.map(String) : [];
}

/** Remplace la condition « département parmi … » par la sélection de la carte (vide = on l'enlève). */
export function definirDepartements(f: Filtre, codes: readonly string[]): Filtre {
  const autres = f.conditions.filter((x) => !(x.champ === CHAMP_DEPARTEMENT && x.op === "dans"));
  return { ...f, conditions: codes.length ? [...autres, { champ: CHAMP_DEPARTEMENT, op: "dans", valeur: [...codes] }] : autres };
}

/** Le filtre sans les conditions « parmi » d'un champ : la carte garde ainsi tous les départements visibles. */
export function sansConditionsDans(f: Filtre, champ: string): Filtre {
  return { ...f, conditions: f.conditions.filter((c) => !(c.champ === champ && c.op === "dans")) };
}

/** Conditions héritées des segments parents : le filtre effectif place celles du segment d'abord. */
export function conditionsHeritees(effectif: Filtre, propre: Filtre): Condition[] {
  return effectif.conditions.slice(propre.conditions.length);
}

export function combiner(travail: Filtre, heritees: readonly Condition[]): Filtre {
  return { conditions: [...travail.conditions, ...heritees], inclure_bloques: !!travail.inclure_bloques };
}

export function filtresEgaux(a: Filtre, b: Filtre): boolean {
  const norm = (f: Filtre) => JSON.stringify({ c: f.conditions, b: !!f.inclure_bloques });
  return norm(a) === norm(b);
}

// ---------------------------------------------------------------- arbre

export type NoeudArbre =
  | { type: "dossier"; dossier: DossierArbre; enfants: NoeudArbre[] }
  | { type: "segment"; segment: SegmentArbre; enfants: NoeudArbre[] };

/**
 * Arbre d'affichage : dossiers imbriqués ; dans un dossier, les segments sans parent, et sous
 * chaque segment ses segments enfants. Protégé contre les boucles. Les segments sans dossier
 * (ou dont le dossier a disparu) sont à la racine.
 */
export function construireArbre(a: Arbre): NoeudArbre[] {
  const dossierIds = new Set(a.dossiers.map((d) => d.id));
  const segmentIds = new Set(a.segments.map((s) => s.id));
  const vus = new Set<string>();

  const segmentsDe = (parentId: string | null, dossierId: string | null): NoeudArbre[] =>
    a.segments
      .filter((s) => (parentId ? s.parent_id === parentId : (!s.parent_id || !segmentIds.has(s.parent_id)) && (s.dossier_id && dossierIds.has(s.dossier_id) ? s.dossier_id : null) === dossierId))
      .filter((s) => !vus.has(s.id))
      .map((s) => {
        vus.add(s.id);
        return { type: "segment" as const, segment: s, enfants: segmentsDe(s.id, null) };
      });

  const dossiersDe = (parentId: string | null, profondeur: number): NoeudArbre[] =>
    profondeur > 8
      ? []
      : a.dossiers
          .filter((d) => (d.parent_id && dossierIds.has(d.parent_id) ? d.parent_id : null) === parentId)
          .map((d) => ({ type: "dossier" as const, dossier: d, enfants: [...dossiersDe(d.id, profondeur + 1), ...segmentsDe(null, d.id)] }));

  return [...dossiersDe(null, 0), ...segmentsDe(null, null)];
}

/** Chemin lisible d'un segment : « Dossier › Sous-dossier ». */
export function cheminDossier(a: Arbre, dossierId: string | null): string[] {
  const chemin: string[] = [];
  let courant = dossierId;
  for (let i = 0; courant && i < 9; i++) {
    const d = a.dossiers.find((x) => x.id === courant);
    if (!d) break;
    chemin.unshift(d.nom);
    courant = d.parent_id;
  }
  return chemin;
}

// ---------------------------------------------------------------- cellules

/** Champ dont la valeur est un code d'ODH à lire en clair (le type « liste » du catalogue, plus les colonnes de la base maître). */
const estCode = (id: string, champ?: ChampInfo) => (champ ? champ.type === "liste" : id === "forme" || id === "effectif" || id === "naf" || id === "departement");

/** `colonne` sert aux colonnes de la base maître, absentes du catalogue (`forme`, `effectif`…). */
export function formaterCellule(v: Cellule | undefined, champ?: ChampInfo, colonne?: string, locale: Locale = "fr"): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? TL(locale).phrase.ouiMaj : TL(locale).phrase.nonMaj;
  if (typeof v === "number") return formaterNombre(v, locale);
  if (champ?.type === "date") return formaterDate(v, locale);
  const id = champ?.id ?? colonne ?? "";
  return estCode(id, champ) ? libelleValeur(id, v, locale) : v;
}

/** Infobulle d'une cellule : le libellé complet et le code brut quand la valeur est un code. */
export function titreCellule(v: Cellule | undefined, champ?: ChampInfo, colonne?: string, locale: Locale = "fr"): string | undefined {
  if (typeof v !== "string" || v === "") return undefined;
  const id = champ?.id ?? colonne ?? "";
  return estCode(id, champ) ? titreValeur(id, v, locale) : v;
}

/** Colonnes de la base maître qui n'ont pas d'équivalent dans le catalogue (textes : `atlasLogique.colonnes`). */
const HORS_CATALOGUE = ["enseigne", "forme", "a_email", "a_telephone", "a_site", "prospectable", "contact"] as const;

export function libelleColonne(id: string, champs: ReadonlyMap<string, ChampInfo>, locale: Locale = "fr"): string {
  const t = TL(locale).colonnes;
  if (id === "score") return t.score;
  const champ = champs.get(id);
  if (champ) return nomChamp(champ, locale);
  return (HORS_CATALOGUE as readonly string[]).includes(id) ? t[id as (typeof HORS_CATALOGUE)[number]] : id;
}

/**
 * Base maître (parente, 27/11) : ce qui tient à 1 128 px par défaut ; le reste au sélecteur, choix gardé par navigateur.
 * « contact » est une colonne composée des drapeaux connus (email, téléphone, site) : la base maître n'a pas de coordonnée.
 */
export const COLONNES_MAITRE_DEFAUT = ["nom", "commune", "naf", "effectif", "contact"] as const;
export const COLONNES_MAITRE_CHOIX = ["siren", "nom", "enseigne", "commune", "departement", "naf", "forme", "effectif", "date_creation", "contact", "prospectable"] as const;
export const CLE_COLONNES_MAITRE = "atlas:colonnes-maitre";

/** Choix relu (stockage du navigateur, donc non fiable) : colonnes connues seulement, Nom toujours en tête ; illisible = défaut. */
export function lireColonnesMaitre(brut: string | null): string[] {
  try {
    const v = JSON.parse(brut ?? "null") as unknown;
    if (!Array.isArray(v)) return [...COLONNES_MAITRE_DEFAUT];
    const ok = COLONNES_MAITRE_CHOIX.filter((c) => v.includes(c));
    return ok.length ? ["nom", ...ok.filter((c) => c !== "nom")] : [...COLONNES_MAITRE_DEFAUT];
  } catch {
    return [...COLONNES_MAITRE_DEFAUT];
  }
}

/** « Email · Tél. · Site » d'après les drapeaux d'une ligne de la base maître ; null si rien n'est connu. */
export function contactConnu(l: Record<string, Cellule>, locale: Locale = "fr"): string | null {
  const vrai = (x: Cellule | undefined) => x === true || x === 1 || x === "1" || x === "true";
  const t = TL(locale).contact;
  const c = [vrai(l.a_email) && t.email, vrai(l.a_telephone) && t.tel, vrai(l.a_site) && t.site].filter(Boolean);
  return c.length ? c.join(t.separateur) : null;
}

/** Colonnes affichées : celles de la réponse ; « score » s'ajoute si les lignes en portent un. */
export function colonnesAffichees(colonnes: readonly string[], lignes: readonly Record<string, Cellule>[]): string[] {
  const cols = [...colonnes];
  if (!cols.includes("score") && lignes.some((l) => "score" in l)) cols.push("score");
  return cols;
}

export const POIDS_MIN = 0.1;
export const POIDS_MAX = 100;

export function lirePoids(brut: string): number | null {
  const n = lireNombre(brut);
  return n !== null && n >= POIDS_MIN && n <= POIDS_MAX ? n : null;
}

/** Pourcentage d'une barre, borné ; 0 si le maximum est nul. */
export function largeurBarre(valeur: number, max: number): number {
  return max > 0 ? Math.max(0, Math.min(100, (valeur / max) * 100)) : 0;
}
