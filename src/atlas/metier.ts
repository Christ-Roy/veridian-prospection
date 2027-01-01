/**
 * Du métier en mots aux codes NAF, sans modèle de langage (01/01/2027, relevé du Hub : « fabricants d'horlogerie » donnait les syndicats de
 * fabricants, « magasins de maroquinerie » les supermarchés). La cause : faute d'entreprise portant TOUS les mots, on cherchait le premier
 * seul, et le premier mot d'une telle phrase dit le genre d'activité, pas le métier.
 *
 * Règles :
 *  - un mot de GENRE (fabricant, magasin, grossiste, installateur, réparateur, loueur) restreint aux divisions du genre, jamais cherché seul ;
 *  - un mot PASSE-PARTOUT (matériel, machine, article, industrie…) départage deux activités, il n'en désigne aucune ;
 *  - les autres mots sont le métier : tous reconnus, l'activité est retenue ; sinon elle est PROPOSÉE, et l'utilisateur choisit.
 * Un segment faux qui paraît juste est pire qu'une question.
 */
import { codesParLibelle, motifMot, motsCles, normaliser } from "./activites";
import { NAF_LIBELLES } from "./naf";

/** Recherche des codes NAF par l'usage réel (noms d'entreprises), fournie par la source ClickHouse. */
export type ChercheActivites = (radicaux: readonly string[], codesLibelle: readonly string[], limite: number) => Promise<{ naf: string; par_nom: number; signaux: readonly string[]; entreprises_actives?: number }[]>;

/** `codes` : retenus. `choix` : à proposer, rien n'est retenu. Jamais les deux. */
export type Metier = { codes: string[]; choix: string[]; source: "libelle" | "usage" | null; mots: string[] };

const CHOIX_MAX = 8;
const plage = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => String(a + i).padStart(2, "0"));
/** `divisions` : débuts de code. Un magasin n'est ni un étal de marché (478) ni la vente à distance (479). */
const GENRES: { mots: RegExp; divisions: readonly string[] }[] = [
  { mots: /^(fabri(cants?|cations?|ques?)|usines?|manufactures?)$/, divisions: plage(10, 33) },
  { mots: /^(magasins?|boutiques?)$/, divisions: ["471", "472", "473", "474", "475", "476", "477"] },
  { mots: /^(commerces?|commercants?|detaillants?|detail)$/, divisions: ["47"] },
  { mots: /^(grossistes?|negoces?|negociants?|importateurs?|gros)$/, divisions: ["46"] },
  { mots: /^(installateurs?|installations?|poseurs?)$/, divisions: ["33", "43"] },
  { mots: /^(reparateurs?|reparations?|depannages?|depanneurs?)$/, divisions: ["33", "45", "95"] },
  { mots: /^(loueurs?|locations?)$/, divisions: ["77"] },
];
/** Départagent, ne désignent pas. Un même groupe se vaut : « machines d'emballage » et « équipements d'emballage ». */
const PASSE_PARTOUT: RegExp[] = [/^(machines?|materiels?|equipements?|appareils?|outils?|outillages?)$/, /^(articles?|produits?|accessoires?|fournitures?)$/, /^(industries?|industriels?|industrielles?)$/, /^(services?|prestations?|prestataires?|travaux|specialises?|specialistes?)$/];
/** Mots du métier que les libellés officiels écrivent autrement. */
const AUTREMENT: Record<string, string[]> = { medical: ["medico"], medicaux: ["medico"], viticulteur: ["vigne"], viticulteurs: ["vigne"], viticulture: ["vigne"] };
/**
 * Codes où n'importe quel métier met son nom : syndicats et associations, holdings, sociétés civiles de moyens (un tiers des « infirmiers »), sociétés immobilières, code inconnu. Ils ne disent rien du
 * métier, sauf s'ils le sont (« associations », « syndicats professionnels » : leurs libellés le disent).
 */
const SANS_METIER = new Set(["0000Z", "6420Z", "6430Z", "6619A", "6820A", "6820B", "9411Z", "9412Z", "9420Z", "9499Z"]);

const dansGenre = (divisions: readonly string[] | null, code: string) => !divisions || divisions.some((d) => code.startsWith(d));
const jetons = (s: string) => normaliser(s).split(/[^a-z0-9]+/).filter((m) => m.length >= 3);
/** Libellé cherchable : « agro-alimentaire » se trouve aussi en un mot. */
const LIBELLES = Object.entries(NAF_LIBELLES).map(([code, l]) => ({ code, texte: `${normaliser(l)} ${normaliser(l).replace(/-/g, "")}` }));

/** Note de chaque libellé : combien de mots du métier il porte, et de mots passe-partout. */
function noterLibelles(metier: readonly string[], communs: readonly RegExp[], divisions: readonly string[] | null) {
  const motifs = metier.map((m) => [...motsCles(m), ...(AUTREMENT[m] ?? [])].map((r) => new RegExp(motifMot(r))));
  return LIBELLES.filter((l) => dansGenre(divisions, l.code))
    .map(({ code, texte }) => {
      const mots = texte.split(/[^a-z0-9]+/);
      return { code, n: motifs.filter((l) => l.some((r) => r.test(texte))).length, communs: communs.filter((g) => mots.some((m) => g.test(m))).length };
    })
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || b.communs - a.communs);
}

/**
 * Codes portés par les entreprises dont le nom contient les mots : ceux qui en font 90 %, 8 au plus, sans la traîne. Un code dont la PART vaut
 * moins du quart de celle du meilleur est écarté (25/12 : « plombiers » gardait l'électricité, gros code où le mot est rare).
 * `sur` est faux quand la plupart de ces entreprises sont des syndicats ou des holdings : leur nom ne désigne alors aucun métier.
 */
function lireUsage(brut: Awaited<ReturnType<ChercheActivites>>, divisions: readonly string[] | null, libelles: ReadonlySet<string>): { codes: string[]; sur: boolean } {
  const tous = brut.filter((c) => c.par_nom > 0);
  let usage = tous.filter((c) => !SANS_METIER.has(c.naf) && dansGenre(divisions, c.naf)).sort((a, b) => b.par_nom - a.par_nom);
  const total = (l: typeof tous) => l.reduce((s, c) => s + c.par_nom, 0);
  const vu = total(usage);
  const part = (c: (typeof usage)[number]) => (c.entreprises_actives ? c.par_nom / Math.max(c.entreprises_actives, c.par_nom) : null);
  // La part de référence vient d'un code qui compte : 4 des 11 « métallurgie du plomb » ne valent pas 1 514 plombiers.
  const meilleure = Math.max(0, ...usage.filter((c) => c.par_nom >= usage[0].par_nom / 20).map((c) => part(c) ?? 0));
  if (meilleure > 0) usage = usage.filter((c) => part(c) === null || part(c)! >= meilleure / 4);
  // Le code le plus porté nomme lui-même le métier (« Services des traiteurs ») : ceux qui ne le nomment pas sont des voisins.
  if (usage.length && libelles.has(usage[0].naf)) usage = usage.filter((c) => libelles.has(c.naf));
  const somme = total(usage);
  const codes: string[] = [];
  let cumul = 0;
  for (const c of usage) {
    if (codes.length >= CHOIX_MAX || (codes.length && cumul >= 0.9 * somme)) break;
    if (c.par_nom < Math.max(3, somme * 0.02)) break;
    codes.push(c.naf);
    cumul += c.par_nom;
  }
  return { codes, sur: codes.length > 0 && vu >= 5 && (divisions ? vu >= 0.2 * total(tous) : vu >= 0.5 * total(tous)) };
}

export async function codesMetier(mots: string[], chercher?: ChercheActivites): Promise<Metier> {
  const tous = [...new Set(mots.flatMap(jetons))];
  const radicaux = motsCles(tous.join(" "));
  const rien: Metier = { codes: [], choix: [], source: null, mots: radicaux };
  if (!radicaux.length) return rien;
  const genres = GENRES.filter((g) => tous.some((m) => g.mots.test(m)));
  const divisions = genres.length ? genres.flatMap((g) => g.divisions) : null;
  const communs = PASSE_PARTOUT.filter((g) => tous.some((m) => g.test(m)));
  const metier = tous.filter((m) => !GENRES.some((g) => g.mots.test(m)) && !PASSE_PARTOUT.some((g) => g.test(m)) && motsCles(m).length > 0).slice(0, 5);
  // « Magasins », « industrie » : un genre sans métier ne désigne rien.
  if (!metier.length) return rien;
  const cles = motsCles(metier.join(" "));
  const notes = noterLibelles(metier, communs, divisions);
  const complets = notes.filter((x) => x.n === metier.length);
  const precis = complets.filter((x) => x.communs === complets[0].communs).map((x) => x.code);
  const retenir = (codes: string[], source: "libelle" | "usage"): Metier => ({ codes, choix: [], source, mots: radicaux });

  // Avec un genre, le libellé officiel dit les deux (« Fabrication de… », « Commerce de détail de… ») : il passe devant les noms.
  if (divisions && precis.length && precis.length <= 3) return retenir(precis, "libelle");
  const nomme = chercher ? lireUsage(await chercher(cles, codesParLibelle(cles).slice(0, 12), 40), divisions, new Set(complets.map((x) => x.code))) : { codes: [], sur: false };
  if (nomme.sur) return retenir(nomme.codes, "usage");
  if (!nomme.codes.length && precis.length && precis.length <= (divisions ? CHOIX_MAX : 12)) return retenir(precis, "libelle");

  // Incertain : ce que disent les noms, les libellés les plus proches, puis chaque mot du métier pris seul. On propose, on ne retient rien.
  const choix = new Set([...nomme.codes, ...(precis.length <= CHOIX_MAX ? precis : [])]);
  if (chercher && metier.length > 1) for (const m of metier) for (const c of lireUsage(await chercher(motsCles(m), [], 40), divisions, new Set()).codes.slice(0, 3)) choix.add(c);
  for (const x of notes) if (choix.size < CHOIX_MAX && x.n === notes[0].n) choix.add(x.code);
  return { ...rien, choix: [...choix].slice(0, CHOIX_MAX) };
}
