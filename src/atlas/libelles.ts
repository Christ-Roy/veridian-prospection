/**
 * Libellés des valeurs codées d'ODH : UN seul dictionnaire pour l'écran (puces, phrases, tableau, barres,
 * fiche) et pour l'export. Aucune dépendance serveur ni React : importable des deux côtés.
 *
 * Les textes vivent dans `src/i18n/messages/<langue>/libelles.json` (espace `libelles`). Chaque fonction prend une
 * `locale` en dernier paramètre, `"fr"` par défaut : sans elle, le rendu est celui d'avant, au caractère près.
 * Côté client la locale vient de `useLocale()` ; côté serveur, de `getLocale()` ou de la session.
 * Ce qui n'a pas de traduction officielle reste en français dans les deux langues : libellés NAF (INSEE, fichier
 * `naf.ts`) et noms des départements (noms propres) ; les divisions NAF abrégées aussi.
 *
 * Règle : une valeur inconnue reste telle quelle (on ne devine jamais), une valeur vide se lit « Non renseigné ».
 * Les valeurs réelles des énumérations ont été relevées sur odh.company_prospection_current (16/11).
 */
import { MESSAGES } from "@/i18n/messages";
import type { Locale } from "@/i18n/locale";
import { LIBELLE_NAF_INCONNU, LIBELLES_NAF, NAF_INCONNU, normaliserNaf } from "./naf";

type Table = Readonly<Record<string, string>>;
type Libelles = (typeof MESSAGES)["fr"]["libelles"];

const L = (locale: Locale): Libelles => (MESSAGES[locale] ?? MESSAGES.fr).libelles;
/** next-intl refuse le point dans une clé : « education.gouv.fr » est rangé sous « education_gouv_fr ». */
const lire = (t: Table | undefined, k: string): string | undefined => {
  const c = k.replace(/\./g, "_");
  return t && Object.hasOwn(t, c) ? t[c] : undefined;
};

/** AAAA-MM-JJ → JJ/MM/AAAA (autre texte rendu tel quel). */
export function formaterDate(iso: string, locale: Locale = "fr"): string {
  // 1970-01-01 : la date zéro qu'ODH rend pour une date absente (vu sur des fédérations, 27/11), pas une création.
  if (/^1970-01-01/.test(iso)) return L(locale).divers.inconnue;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/** Champ du catalogue → nom de sa table dans `libelles.json`. */
const NOM_TABLE: Record<string, keyof Libelles> = {
  forme_juridique: "formes",
  effectif: "effectifs",
  naf_division: "divisionsNaf",
  departement: "departements",
  motif_email: "motifsEmail",
  taille: "tailles",
  niveau_web: "niveauxWeb",
  tendance_ca: "tendancesCa",
  email_verification: "verifications",
  email_preuve: "preuves",
  messagerie: "messageries",
  grade: "grades",
  logiciel: "logiciels",
  signal: "signaux",
  signal_90j: "signaux",
  signal_12_mois: "signaux",
  dernier: "signaux",
  types_12_mois: "signaux",
  type_logiciel: "typesLogiciel",
  cms: "outils",
  forme: "mots",
  statut: "mots",
  diffusion: "mots",
};

const table = (champ: string, locale: Locale): Table | undefined => {
  const nom = NOM_TABLE[champ];
  return nom ? (L(locale)[nom] as Table) : undefined;
};

/** Clés de la fiche (thème.clé) qui nomment un champ du catalogue sous un autre id. */
const ALIAS: Record<string, string> = { verification: "email_verification", preuve: "email_preuve", niveau: "niveau_web", tendance: "tendance_ca", outil: "cms" };

const champDe = (champ: string) => ALIAS[champ] ?? champ;

/** Le serveur rend parfois « catégorie 5485 » pour une forme qu'il ne connaît pas : on retrouve le code. */
function codeForme(cle: string): string {
  return /^catégorie (\d{4})$/i.exec(cle)?.[1] ?? cle;
}

/** Nom affiché d'un champ du catalogue (`CHAMPS[].libelle`), traduit ; l'id inconnu est rendu tel quel. */
export function libelleChamp(id: string, locale: Locale = "fr"): string {
  return lire(L(locale).champs, id) ?? id;
}

/** Groupe d'un champ du catalogue (`CHAMPS[].groupe`, ex. « Taille et finances »), traduit. */
export function libelleGroupe(groupe: string, locale: Locale = "fr"): string {
  return lire(L(locale).groupes, groupe) ?? groupe;
}

/** Libellé court d'une valeur, tel qu'il s'affiche partout (jamais vide : une valeur inconnue reste telle quelle). */
export function libelleValeur(champ: string, cle: string | number, locale: Locale = "fr"): string {
  const c = champDe(champ);
  const d = L(locale).divers;
  let k = String(cle);
  if (k === "") return c === "departement" ? d.departementInconnu : c === "effectif" ? d.nonRenseigneF : d.nonRenseigne;
  if (c === "naf") {
    const n = normaliserNaf(k);
    if (n === NAF_INCONNU) return LIBELLE_NAF_INCONNU;
    return n && LIBELLES_NAF[n] ? `${n} · ${LIBELLES_NAF[n]}` : k;
  }
  if (c === "forme_juridique") k = codeForme(k);
  if (c === "departement") {
    k = /^\d$/.test(k) ? `0${k}` : k.toUpperCase();
    const nom = lire(L(locale).departements, k);
    return nom ? (k === "99" ? nom : `${nom} (${k})`) : String(cle);
  }
  if (c === "naf_division") {
    k = /^\d$/.test(k) ? `0${k}` : k;
    const nom = lire(L(locale).divisionsNaf, k);
    return nom ? `${k} · ${nom}` : String(cle);
  }
  if (c === "forme") return lire(L(locale).mots, k) ?? lire(L(locale).formes, k) ?? k;
  // Convention collective : ODH rend les « valeurs d'échappement » de la DARES telles quelles, sans accents (66 639 fiches le 27/11).
  if (c === "idcc" && /valeur d.?[eé]chappement/i.test(k)) return /hors champ|sans convention/i.test(k) ? d.aucuneConvention : d.conventionNonCodifiee;
  // Colonne du tableau ou de l'export : plusieurs logiciels joints par des virgules.
  if ((c === "logiciel" || c === "type_logiciel" || c === "signal_90j" || c === "signal_12_mois") && k.includes(",")) return k.split(/,\s*/).map((x) => libelleValeur(c, x, locale)).join(", ");
  if (c === "logiciel" && lire(L(locale).logiciels, k) === undefined) {
    const interne = k.match(/^interne:(.+)$/);
    if (interne) return `${d.outilInterne} (${lire(L(locale).typesLogiciel, interne[1]) ?? interne[1]})`;
    return k ? k.charAt(0).toUpperCase() + k.slice(1) : k;
  }
  return lire(table(c, locale), k) ?? String(cle);
}

/** Pour une puce de filtre : « SAS · 5710 » (le code sert à distinguer les catégories qui se ressemblent). */
export function libelleAvecCode(champ: string, cle: string | number, locale: Locale = "fr"): string {
  const l = libelleValeur(champ, cle, locale);
  if (champDe(champ) !== "forme_juridique") return l;
  const k = codeForme(String(cle));
  return k !== l && lire(L(locale).formes, k) !== undefined ? `${l} · ${k}` : l;
}

/** Infobulle : le libellé complet et le code brut, pour qui veut vérifier. */
export function titreValeur(champ: string, cle: string | number, locale: Locale = "fr"): string {
  const c = champDe(champ);
  const k = String(cle);
  if (k === "") return libelleValeur(champ, cle, locale);
  if (c === "forme_juridique") {
    const code = codeForme(k);
    const long = lire(L(locale).formesLongues, code) ?? lire(L(locale).formes, code);
    return long ? `${long} (${L(locale).divers.code} ${code})` : k;
  }
  const l = libelleValeur(champ, cle, locale);
  return l.includes(k) || l === k ? l : `${l} (${k})`;
}

const sansAccent = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

const REVERSES = new Map<string, Map<string, string>>();
/**
 * Libellé normalisé → clé, pour les libellés sans ambiguïté seulement (deux clés pour un libellé : on ne devine pas).
 * En anglais, ce que la personne tape en français reste compris (les libellés des deux langues entrent dans l'index).
 */
function inverse(champ: string, locale: Locale): Map<string, string> {
  const id = `${champ}|${locale}`;
  let m = REVERSES.get(id);
  if (m) return m;
  m = new Map();
  const doublons = new Set<string>();
  const langues: Locale[] = locale === "fr" ? ["fr"] : [locale, "fr"];
  for (const lg of langues) {
    for (const [cle, brut] of Object.entries(table(champ, lg) ?? {})) {
      for (const t of new Set([sansAccent(brut), sansAccent(libelleValeur(champ, cle, lg))])) {
        if (lg !== locale && m.has(t)) continue; // la langue de la personne l'emporte sur le français
        if (m.has(t) && m.get(t) !== cle) doublons.add(t);
        else m.set(t, cle);
      }
    }
  }
  for (const d of doublons) m.delete(d);
  if (champ === "forme_juridique") m.set("ei", "1000");
  REVERSES.set(id, m);
  return m;
}

/**
 * Ce que l'utilisateur tape dans une saisie libre → la clé réelle : « SAS » → 5710, « rhône » → 69,
 * « 01.49z » → 0149Z. Une saisie qui ne correspond à rien est rendue telle quelle.
 */
export function cleDepuisSaisie(champ: string, saisie: string, locale: Locale = "fr"): string {
  const c = champDe(champ);
  const s = saisie.trim();
  if (!s) return s;
  if (c === "naf") return normaliserNaf(s) ?? s;
  if (c === "departement" && /^(\d{1,3}|2[abAB])$/.test(s)) return /^\d$/.test(s) ? `0${s}` : s.toUpperCase();
  if (c === "naf_division" && /^\d$/.test(s)) return `0${s}`;
  const t = table(c, "fr");
  if (!t) return s;
  if (s in t) return s;
  return inverse(c, locale).get(sansAccent(s)) ?? s;
}

/** Une valeur correspond-elle à ce que l'utilisateur tape (code ou morceau du libellé, sans tenir compte des accents) ? */
export function valeurCorrespond(champ: string, cle: string, saisie: string, locale: Locale = "fr"): boolean {
  const q = sansAccent(saisie);
  return !q || sansAccent(cle).includes(q) || sansAccent(libelleValeur(champ, cle, locale)).includes(q);
}
