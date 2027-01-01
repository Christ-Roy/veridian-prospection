/**
 * Trouver les codes NAF d'un métier sans liste figée (Robert, 14/11 : « que l'IA fasse les corrélations »).
 * Deux signaux, rendus côte à côte pour que l'IA (ou l'écran) choisisse et regroupe :
 *  - libellé : les sous-classes NAF officielles dont le libellé contient les mots ;
 *  - usage : les codes réellement portés par les entreprises dont le nom ou l'activité contient les mots
 *    (« chasse » → 9319Z, 9499Z, 9312Z… bien plus que 0170Z). Mesuré sur les fiches que le compte de
 *    l'app peut lire ; la base maître le remplacera quand ODH l'ouvrira.
 * Chaque code porte ses comptes du marché entier (cube) : entreprises actives, contactables, email envoyable.
 */
import { z } from "zod";

import { FiltreInvalide } from "./filtres";
import { correspondancesNaf, NAF_LIBELLES } from "./naf";
import { NAF_2025_LIBELLES } from "./naf-2025";

export const EntreeActivitesSchema = z.object({
  mots: z.string({ error: "le métier en quelques mots est attendu, ex. « toilettage chien »" }).trim().min(3, "3 lettres au moins").max(60).describe("Le métier en quelques mots, ex. « chasse », « toilettage chien »"),
  limite: z.number().int().min(1).max(40).default(20),
});

/** Minuscules sans accents, pour comparer « Élevage » et « elevage ». */
export function normaliser(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/**
 * Mots significatifs (3 lettres et plus, sans les mots vides), réduits à leur radical (pluriel, -eur, -age…).
 * Un radical COURT (moins de 5 lettres) obtenu en retirant un suffixe de métier (-age, -eur, -euse, -ier, -ière)
 * porte la marque DERIVE (« mari- ») : sa famille ne garde que les formes de métier (mariage, marieur), jamais le
 * mot nu ni son pluriel (23/12 : « mariage » ramenait les 352 472 « Marie » de la base maître ; « garage » aurait
 * ramené « gare » et « gars »). « elev- » garde éleveur et élevage, sans « élève ».
 */
export const DERIVE = "-";
const SUFFIXE_METIER = /(eurs?|euses?|ages?|ieres?|iers?)$/;
export function motsCles(mots: string): string[] {
  const vides = new Set(["les", "des", "pour", "avec", "sans", "dans", "aux", "une", "est", "par", "sur", "and"]);
  return [...new Set(normaliser(mots).split(/[^a-z0-9]+/).filter((m) => m.length >= 3 && !vides.has(m)))]
    .map((m) => {
      if (m.length <= 5) return m.replace(/(s|x)$/, "");
      const metier = m.replace(SUFFIXE_METIER, "");
      if (metier !== m) return metier.length < 5 ? metier + DERIVE : metier;
      return m.replace(/(es|s|x|e)$/, "");
    })
    .slice(0, 5);
}

/**
 * Un radical se cherche comme MOT ENTIER de sa famille (chasse, chasses, chasseur, chasseurs…), jamais comme
 * début de mot : « chass » ne doit pas attraper « Chasseneuil » ni « châssis ». Même motif en SQL et en JS.
 */
export const SUFFIXES_FAMILLE = ["", "e", "es", "s", "x", "eur", "eurs", "euse", "euses", "age", "ages", "ier", "iers", "iere", "ieres"];
/** Les formes de métier seules, pour un radical marqué DERIVE. */
export const SUFFIXES_METIER = SUFFIXES_FAMILLE.filter((s) => s.length >= 3);
export const FAMILLE = `(${SUFFIXES_FAMILLE.filter(Boolean).join("|")})?`;
const suffixes = (radical: string) => (radical.endsWith(DERIVE) ? SUFFIXES_METIER : SUFFIXES_FAMILLE);
/** Les mots entiers d'une famille (chass → chasse, chasseur, chasseurs… ; mari- → mariage, marieur…), pour les index de jetons d'ODH. */
export function formesFamille(radical: string): string[] {
  const r = radical.replace(/[^a-z0-9]/g, "");
  return suffixes(radical).map((s) => r + s);
}
export function motifMot(radical: string): string {
  const famille = radical.endsWith(DERIVE) ? `(${SUFFIXES_METIER.join("|")})` : FAMILLE;
  return `(^|[^a-z0-9])${radical.replace(/[^a-z0-9]/g, "")}${famille}([^a-z0-9]|$)`;
}

/** Sous-classes dont le libellé contient TOUS les mots (familles de mots entiers). */
export function codesParLibelle(mots: readonly string[]): string[] {
  if (!mots.length) return [];
  const motifs = mots.map((m) => new RegExp(motifMot(m)));
  const portent = (libelles: Readonly<Record<string, string>>) =>
    Object.entries(libelles)
      .filter(([, l]) => {
        const n = normaliser(l);
        return motifs.every((r) => r.test(n));
      })
      .map(([c]) => c);
  const anciens = portent(NAF_LIBELLES);
  // Un métier que seuls les libellés de 2025 nomment ; les autres sont déjà là par leur ancien code, qui cherche dans les deux.
  return [...anciens, ...portent(NAF_2025_LIBELLES).filter((c) => !correspondancesNaf(c).some((a) => anciens.includes(a)))];
}

export function validerActivites(brut: unknown) {
  const r = EntreeActivitesSchema.safeParse(brut ?? {});
  if (!r.success) throw new FiltreInvalide(r.error.issues.map((i) => `${i.path.join(".") || "entrée"} : ${i.message}`).join(" ; "));
  const mots = motsCles(r.data.mots);
  if (!mots.length) throw new FiltreInvalide("mots : au moins un mot de 3 lettres");
  return { ...r.data, radicaux: mots };
}

export type CodeActivite = {
  naf: string;
  libelle: string;
  /** « libelle » : le libellé officiel contient les mots ; « usage » : des entreprises du métier portent ce code. */
  signaux: ("libelle" | "usage")[];
  /** Entreprises dont le nom ou l'activité contient les mots, avec ce code (fiches lisibles). */
  par_nom: number;
  entreprises_actives: number;
  contactables: number;
  email_envoyable: number;
};

/**
 * Ordre d'affichage d'un métier (décision du 27/11) : d'abord les codes dont le libellé officiel contient les
 * mots, puis les codes portés seulement par le nom des entreprises.
 * Libellé : par nombre d'entreprises qui portent le mot dans leur nom, puis le marché entier.
 * Nom seul : par PART du code dont le nom porte le mot (« boulangerie » : 186 noms sur 2,16 M pour 6820B, location
 * de terrains, contre 57 sur 1 112 pour 1071A, pain industriel) ; le nombre brut favorisait les codes géants.
 */
export function partParNom(c: { par_nom: number; entreprises_actives: number }): number {
  return c.par_nom / Math.max(c.entreprises_actives, c.par_nom, 1);
}

export function classerActivites<T extends { signaux: readonly string[]; par_nom: number; entreprises_actives: number }>(codes: readonly T[]): T[] {
  const libelle = (c: T) => (c.signaux.includes("libelle") ? 1 : 0);
  return [...codes].sort((a, b) => {
    if (libelle(a) !== libelle(b)) return libelle(b) - libelle(a);
    if (libelle(a)) return b.par_nom - a.par_nom || b.entreprises_actives - a.entreprises_actives;
    return partParNom(b) - partParNom(a) || b.par_nom - a.par_nom;
  });
}
