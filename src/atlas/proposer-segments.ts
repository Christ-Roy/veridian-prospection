/**
 * `segments_proposer` : l'étape « Vos cibles » de l'onboarding IA du freemium (Robert, 25/12 ; contrat
 * veridian-hub/docs/ONBOARDING-IA.md). Une description, le site du client ou 1 à 5 cibles écrites par l'IA du Hub
 * deviennent jusqu'à 3 segments chiffrés, prêts pour `creer_segment`.
 *
 * Aucun modèle de langage ici (zéro coût d'IA pour l'app) : chaque phrase passe par `proposerVue` (le moteur de
 * `vue_depuis_phrase`), puis le cube chiffre. N'écrit rien. Ne rend AUCUNE coordonnée : un filtre et des comptes, plus,
 * pour `site`, l'identité publique de l'entreprise du client (nom, NAF, département, effectif).
 * Toutes les lectures passent par la source, donc par la file équitable d'ODH.
 */
import { domaineDe } from "./actions";
import { entreeDepuisFiltre } from "./cube";
import type { Condition } from "./filtres";
import { NAF_LIBELLES } from "./naf";
import { libelleTranche, nomDepartement, proposerVue, tranchesEntre, type Proposition } from "./phrase";
import type { SourceMarche, Trouvee } from "./source";

export const SEGMENTS_MAX = 3;
export const CIBLES_MAX = 5;

export type Entree = { description?: string; site?: string; siren?: string; cibles?: string[] };
export type SegmentPropose = {
  libelle: string;
  filtre: { conditions: Condition[] };
  naf: { code: string; libelle: string }[];
  departements: { code: string; nom: string }[];
  effectif: { code: string; libelle: string }[];
  entreprises: number | null;
  contactables: number | null;
  envoyables: number | null;
  comprend: string[];
  conditions_non_comptees: Condition[];
};
export type Sortie = {
  segments: SegmentPropose[];
  entreprise_du_client?: IdentiteClient | null;
  non_compris: string[];
  /** Phrases au métier incertain : aucun segment proposé, l'utilisateur choisit parmi ces activités. */
  a_choisir?: { phrase: string; activites: { naf: string; libelle: string }[] }[];
  notes: string[];
  suite: string;
};
export type IdentiteClient = {
  siren: string; nom: string; enseigne: string | null; naf: { code: string; libelle: string } | null; activite: string | null;
  departement: { code: string; nom: string } | null; commune: string | null; effectif: string | null; creee_le: string | null; site: string | null; active: boolean;
};

// Clés qui portent une coordonnée : jamais dans la sortie, quelle que soit la source (ceinture, en plus de la construction explicite).
const CLES_COORDONNEES = /^(e?-?mails?|courriels?|telephones?|tel|phones?|mobiles?|fax|dirigeant|director_name)$/i;
const EMAIL = /[\p{L}\d._%+'-]{1,64}@[\p{L}\d-]{1,63}(?:\.[\p{L}\d-]{1,63})+/gu;
export function sansCoordonnees<T>(v: T): T {
  if (typeof v === "string") return v.replace(EMAIL, "") as T;
  if (Array.isArray(v)) return v.map(sansCoordonnees) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([k]) => !CLES_COORDONNEES.test(k)).map(([k, x]) => [k, sansCoordonnees(x)])) as T;
  return v;
}

const codes = (p: Proposition, champ: string): string[] => p.marche.filter((c) => c.champ === champ && c.op === "dans").flatMap((c) => (Array.isArray(c.valeur) ? c.valeur.map(String) : []));

/** Le segment d'une proposition, chiffré par le cube (marché entier). Un cube en panne laisse les comptes à null, jamais une erreur. */
async function chiffrer(s: SourceMarche, libelle: string, p: Proposition): Promise<SegmentPropose> {
  const { entree, ignorees } = entreeDepuisFiltre({ conditions: p.marche });
  const m = p.marche.length ? await s.marche(entree).catch(() => null) : null;
  const nafs = codes(p, "naf");
  return {
    libelle,
    filtre: p.filtre,
    naf: nafs.map((code) => ({ code, libelle: NAF_LIBELLES[code] ?? code })),
    departements: codes(p, "departement").map((code) => ({ code, nom: nomDepartement(code) })),
    effectif: codes(p, "effectif").map((code) => ({ code, libelle: libelleTranche(code) })),
    entreprises: m ? m.total.entreprises : null,
    contactables: m ? m.total.prospectables : null,
    envoyables: m ? m.total.email_envoyable : null,
    comprend: p.compris.map((c) => c.libelle),
    conditions_non_comptees: ignorees,
  };
}

function avec(p: Proposition, condition: Condition, texte: string): Proposition {
  const marche = [...p.marche.filter((c) => c.champ !== condition.champ), condition];
  return { ...p, marche, filtre: { conditions: [...marche, ...p.cible] }, compris: [...p.compris, { texte, libelle: texte, paquet: "marche" }] };
}

/**
 * Variantes simples d'une description (pas d'IA) : le même métier dans son département le plus gros, puis chez les
 * plus petites entreprises. Jamais plus que le contrat : l'appelant coupe à 3.
 */
async function variantes(s: SourceMarche, base: Proposition): Promise<{ libelle: string; p: Proposition }[]> {
  const metier = codes(base, "naf");
  if (!metier.length) return [];
  const sortie: { libelle: string; p: Proposition }[] = [];
  const zone = codes(base, "departement");
  const { entree } = entreeDepuisFiltre({ conditions: base.marche });
  const par = await s.marche({ ...entree, axe: "departement", limite: 30 }).catch(() => null);
  const meilleur = par?.lignes.filter((l) => /^(\d{2,3}|2A|2B)$/.test(l.cle) && (zone.length < 2 || zone.includes(l.cle))).sort((a, b) => b.entreprises - a.entreprises)[0];
  if ((zone.length !== 1 || zone[0] !== meilleur?.cle) && meilleur && meilleur.entreprises > 0) {
    const nom = nomDepartement(meilleur.cle);
    sortie.push({ libelle: `${base.nom_propose.split(" · ")[0]} · ${nom}`, p: avec(base, { champ: "departement", op: "dans", valeur: [meilleur.cle] }, `département ${nom} (${meilleur.cle}), le plus gros pour ce métier`) });
  }
  if (!codes(base, "effectif").length) {
    sortie.push({
      libelle: `${base.nom_propose.split(" · ")[0]} · 1 à 9 salariés${zone.length ? ` · ${nom_zone(base)}` : ""}`,
      p: avec(base, { champ: "effectif", op: "dans", valeur: tranchesEntre(1, 9) }, "1 à 9 salariés"),
    });
  }
  return sortie;
}
const nom_zone = (p: Proposition) => p.nom_propose.split(" · ")[1] ?? "";

async function identite(s: SourceMarche, par: { domaine: string } | { siren: string }): Promise<IdentiteClient | null> {
  const trouvees: Trouvee[] = await s.chercher({ ...par, codePostal: null, limite: 5 });
  const t = trouvees.find((x) => x.active) ?? trouvees[0];
  if (!t) return null;
  // Identité publique seulement, construite champ par champ : ni adresse postale ni dirigeant ni coordonnée.
  return {
    siren: t.siren, nom: t.nom, enseigne: t.enseigne, naf: t.naf ? { code: t.naf, libelle: NAF_LIBELLES[t.naf] ?? t.naf } : null, activite: t.activite,
    departement: t.departement ? { code: t.departement, nom: nomDepartement(t.departement) } : null, commune: t.commune,
    effectif: t.effectif ? libelleTranche(t.effectif) : null, creee_le: t.date_creation, site: t.site, active: t.active,
  };
}

export async function proposerSegments(s: SourceMarche, e: Entree): Promise<Sortie> {
  const chercher = (r: readonly string[], l: readonly string[], n: number) => s.activites(r, l, n);
  const notes: string[] = [];
  const non_compris: string[] = [];
  const segments: SegmentPropose[] = [];
  const aChoisir: NonNullable<Sortie["a_choisir"]> = [];
  /** Un métier incertain ne fait pas de segment : sans lui, il couvrirait toute la zone. */
  const incertain = (phrase: string, p: Proposition) => {
    if (!p.a_choisir) return false;
    aChoisir.push({ phrase, activites: p.a_choisir.activites });
    notes.push(`« ${phrase} » : métier incertain, segment non proposé. Choisissez parmi les activités de a_choisir.`);
    return true;
  };
  let client: IdentiteClient | null | undefined;

  if (e.siren !== undefined) {
    client = await identite(s, { siren: e.siren });
    if (!client) notes.push("Aucune entreprise à ce SIREN dans la base : décrivez l'activité par `description`, ou par `cibles`.");
  } else if (e.site !== undefined) {
    const domaine = domaineDe(e.site);
    if (!domaine) {
      client = null;
      notes.push(`« ${e.site.slice(0, 80)} » n'est pas un domaine ni une adresse de site : donnez par exemple exemple.fr.`);
    } else {
      client = await identite(s, { domaine });
      if (!client) notes.push("Ce site n'est rattaché à aucune entreprise dans la base : décrivez l'activité par `description`, ou par `cibles`.");
    }
  }
  if (e.cibles?.length) {
    const retenues = e.cibles.slice(0, SEGMENTS_MAX);
    for (const extra of e.cibles.slice(SEGMENTS_MAX)) non_compris.push(`« ${extra} » : au-delà de ${SEGMENTS_MAX} segments, non traitée`);
    const props = await Promise.all(retenues.map((c) => proposerVue(c, chercher)));
    const faits = await Promise.all(props.map((p) => (p.a_choisir ? null : chiffrer(s, p.nom_propose, p))));
    props.forEach((p, i) => {
      if (incertain(retenues[i], p)) void 0;
      else if (!p.marche.length) notes.push(`« ${retenues[i]} » : aucun métier, zone ni taille reconnus, segment non proposé.`);
      else segments.push(faits[i]!);
      for (const n of p.non_compris) non_compris.push(`« ${retenues[i]} » : ${n}`);
    });
  } else if (e.description !== undefined) {
    const base = await proposerVue(e.description, chercher);
    for (const n of base.non_compris) non_compris.push(n);
    if (incertain(e.description, base)) void 0;
    else if (!base.marche.length) notes.push("Rien de reconnu dans cette description : précisez un métier, une zone ou une taille, ou passez des `cibles`.");
    else {
      const vs = await variantes(s, base);
      const choisis = [{ libelle: base.nom_propose, p: base }, ...vs].slice(0, SEGMENTS_MAX);
      segments.push(...(await Promise.all(choisis.map((c) => chiffrer(s, c.libelle, c.p)))));
      if (choisis.length < 2) notes.push("Un seul segment : aucune variante simple (zone, taille) n'a pu être chiffrée pour cette description.");
    }
  }
  const sortie: Sortie = {
    segments: segments.slice(0, SEGMENTS_MAX),
    ...(client !== undefined ? { entreprise_du_client: client } : {}),
    non_compris,
    ...(aChoisir.length ? { a_choisir: aChoisir } : {}),
    notes,
    suite: segments.length
      ? "Le client en garde un ou plusieurs : creer_segment avec `libelle` comme nom et `filtre` tel quel. Rien n'est créé par cet outil."
      : aChoisir.length
        ? "Demandez au client lesquelles des activités d'`a_choisir` il vise, puis creer_segment avec un filtre { champ: \"naf\", op: \"dans\", valeur: [codes] }, sa zone et sa taille."
      : e.site !== undefined || e.siren !== undefined
        ? "Déduisez des cibles de l'identité de son entreprise, écrivez-les en phrases, puis rappelez segments_proposer avec `cibles`."
        : "Reformulez, ou rappelez avec `cibles` (1 à 5 phrases : métier, zone, taille).",
  };
  return sansCoordonnees(sortie);
}
