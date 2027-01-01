/**
 * Pages du site d'une entreprise pour `profil_societe` (Robert, 25/12) : ODH n'a pas le texte des pages, Atlas lit lui-même, au
 * moment de l'appel, jusqu'à 5 pages du site déclaré (accueil, services, à propos), trouvées par les liens de l'accueil puis par
 * /sitemap.xml. C'est une sortie réseau vers une adresse qui vient d'un tiers : tout passe par `lireUrlSure` (src/lib/fetch-sur.ts :
 * https:443, http:80 en repli, même domaine, 3 redirections revérifiées, DNS résolu ici, IP publique vérifiée, 4 s par page, 1 Mo,
 * text/html). L'adresse nue muette, `www.` est essayé. Un accueil qui redirige vers un autre domaine (la société a changé d'adresse) est suivi UNE
 * fois, repris à zéro avec le robots.txt du nouveau domaine, et `domaine_lu` dit lequel a été lu. robots.txt respecté pour VeridianAtlas ou *. Cache de 24 h par domaine. Tout échec rend `pages: []` et un statut :
 * jamais une erreur.
 */
import { domaineDe } from "./actions";
import { ErreurFetch, lireUrlSure, type OptionsLecture, type Reponse } from "@/lib/fetch-sur";

export const USER_AGENT = "VeridianAtlas/1.0 (+https://prospection.app.veridian.site)";
export const PAGES_MAX = 5;
export const TEXTE_MAX = 1500;
export const DELAI_PAGE_MS = 4000;
export const DELAI_TOTAL_MS = 10_000;
export const OCTETS_MAX = 1_000_000;
const CACHE_MS = 24 * 3600 * 1000;
const CACHE_ECHEC_MS = 10 * 60 * 1000;
const CACHE_TAILLE = 500;

export type Page = { url: string; titre: string; description: string; texte: string };
export type StatutPages = "ok" | "aucun_site" | "site_injoignable" | "refuse_robots" | "refuse" | "delai_depasse";
/** `domaine_lu` : le domaine réellement lu, sans `www.` ; présent si `statut` est « ok », et parfois différent du site déclaré. */
export type Lecture = { pages: Page[]; statut: StatutPages; domaine_lu?: string };
export type Lecteur = (url: string, o: OptionsLecture) => Promise<Reponse>;
export type Deps = { lire?: Lecteur; maintenant?: () => number; cache?: Map<string, { jusqua: number; lecture: Lecture }>; options?: Partial<OptionsLecture> };

const CACHE = new Map<string, { jusqua: number; lecture: Lecture }>();

// ---------------------------------------------------------------- extraction

/** Entités de Latin-1, dans l'ordre des codes 160 à 255 (HTML 4), puis celles que les sites français emploient encore. La casse compte : Eacute, eacute. */
const LATIN1 = "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml";
const ENTITES: Record<string, string> = {
  ...Object.fromEntries(LATIN1.split(" ").map((n, i) => [n, String.fromCharCode(160 + i)])),
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", shy: "", euro: "€", rsquo: "'", lsquo: "'", sbquo: "'", ldquo: '"', rdquo: '"', bdquo: '"', hellip: "…", ndash: "-", mdash: "-",
  // Écrites ainsi, une adresse ou un numéro échapperaient au retrait des coordonnées.
  commat: "@", period: ".", lowbar: "_", hyphen: "-", dash: "-", plus: "+",
  oelig: "œ", OElig: "Œ", trade: "™", bull: "•", Yuml: "Ÿ", scaron: "š", Scaron: "Š", ensp: " ", emsp: " ", thinsp: " ", zwnj: "", zwj: "", rarr: "→", larr: "←", check: "✓",
};
/** &#146; est une apostrophe : les navigateurs lisent 128 à 159 en windows-1252. */
const W1252 = new TextDecoder("windows-1252");
const decoder = (s: string) =>
  s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (n >= 128 && n < 160) return W1252.decode(new Uint8Array([n]));
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : " ";
    }
    return [e, e.toLowerCase()].filter((n) => Object.hasOwn(ENTITES, n)).map((n) => ENTITES[n])[0] ?? m;
  });

/** Le texte dans ce jeu de caractères ; null si le nom est inconnu ou si les octets n'en sont pas. Une page coupée à 1 Mo peut finir au milieu d'une lettre. */
function lireEn(corps: Buffer, jeu: string): string | null {
  try {
    return new TextDecoder(jeu, { fatal: true }).decode(corps, { stream: true });
  } catch {
    return null;
  }
}
/**
 * Le jeu de caractères : l'en-tête, sinon la page (`<meta charset>`, `http-equiv`), sinon UTF-8 ; et quand les octets démentent l'annonce,
 * windows-1252, qui lit tout (01/01/2027 : 8 sites sur 28 perdaient leurs accents).
 */
export function texteDe(r: Pick<Reponse, "headers" | "corps">): string {
  const annonce = /charset\s*=\s*["']?\s*([\w:.-]{2,40})/i;
  const dansPage = () => [...r.corps.subarray(0, 4096).toString("latin1").matchAll(/<meta\s[^<>]{0,500}>/gi)].map((m) => annonce.exec(m[0])?.[1]).find(Boolean);
  for (const jeu of [annonce.exec(r.headers["content-type"] ?? "")?.[1], dansPage(), "utf-8"]) {
    const t = jeu ? lireEn(r.corps, jeu) : null;
    if (t !== null) return t;
  }
  return W1252.decode(r.corps);
}

// Une page publique porte souvent un mail et un téléphone : ils ne sortent JAMAIS par les pages (les coordonnées ne sortent que par
// `coordonnees`, sous contrôle du domaine). Longueurs bornées : un texte énorme ne bloque pas le processeur.
const EMAIL = /[\p{L}\d._%+'-]{1,64}@[\p{L}\d-]{1,63}(?:\.[\p{L}\d-]{1,63})+/gu;
const TELEPHONE = /(?<![\w+])(?:\+\d{1,3}[ .-]?(?:\(0\)[ .-]?)?\d(?:[ .-]?\d){6,12}|0[1-9](?:[ .-]?\d{2}){4}|0[1-9]\d{8}|00\d{1,3}(?:[ .-]?\d){7,12})(?!\w)/g;
/** « contact [at] x [dot] fr », « contact(at)x.fr », « contact＠x.fr » : les formes masquées sont ramenées à une adresse avant d'être retirées. */
const DEMASQUER: [RegExp, string][] = [
  [/\s{0,3}[[({<]\s{0,3}(?:at|arobase|arobas)\s{0,3}[\])}>]\s{0,3}/gi, "@"],
  [/\s{0,3}[[({<]\s{0,3}(?:dot|point)\s{0,3}[\])}>]\s{0,3}/gi, "."],
  [/[＠﹫]/g, "@"],
  [/\s{1,3}@\s{1,3}(?=[\p{L}\d-]{1,63}\.[\p{L}]{2,})/gu, "@"],
];
export const sansCoordonnees = (t: string) => DEMASQUER.reduce((x, [re, par]) => x.replace(re, par), t).replace(EMAIL, " ").replace(TELEPHONE, " ").replace(/\s+/g, " ").trim();
/**
 * Aucun chevron ni caractère invisible ne sort : `&lt;system&gt;` redevenait une balise une fois décodé, et un texte caché (largeur nulle, sens
 * d'écriture, « tags » Unicode) se lit par une IA sans se voir à l'écran. Décodé deux fois : `&amp;lt;` aussi.
 */
const INVISIBLES = /[\p{Cf}\p{Co}\p{Cn}\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}]/gu;
const compacter = (s: string) =>
  decoder(decoder(s)).replace(INVISIBLES, "").replace(/<\/?[a-z!?|][^<>]{0,200}>/gi, " ").replace(/[<>]/g, " ").replace(/\s+/g, " ").trim();
const couper = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n).replace(/\s+\S*$/, "")}…`.slice(0, n));

function attribut(balise: string, nom: string): string | null {
  const m = new RegExp(`\\b${nom}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(balise);
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : null;
}

// Un site tiers écrit ce qu'il veut, 1 Mo au plus : chaque lecture ci-dessous passe UNE fois sur la page. `<x>[\s\S]*?</x>` la relisait jusqu'au
// bout pour chaque balise jamais fermée (01/01/2027, plus de 30 s dans un test) : un site hostile bloquait le serveur pour tout le monde.

/** Cherche la fermeture d'une balise depuis une position. Une fermeture absente une fois l'est pour toute la suite : on ne la recherche plus. */
function fermetures(h: string) {
  const absentes = new Set<string>();
  return (nom: string, depuis: number): { debut: number; fin: number } | null => {
    const n = nom.toLowerCase();
    if (absentes.has(n)) return null;
    const re = new RegExp(`</${n}\\s{0,20}>`, "gi");
    re.lastIndex = depuis;
    const m = re.exec(h);
    if (!m) absentes.add(n);
    return m ? { debut: m.index, fin: re.lastIndex } : null;
  };
}

/** La page sans ses commentaires ni ses blocs de bruit ; une ouverture jamais fermée reste, comme du texte. */
function sansBruit(h: string): string {
  const fermer = fermetures(h);
  const ouvre = /<!--|<(script|style|noscript|svg|template|iframe|head|nav|footer|form|select|button)\b/gi;
  const garde: string[] = [];
  let pos = 0;
  let commentaires = true;
  for (let m = ouvre.exec(h); m; m = ouvre.exec(h)) {
    let fin = -1;
    if (m[1]) fin = fermer(m[1], ouvre.lastIndex)?.fin ?? -1;
    else if (commentaires) {
      const i = h.indexOf("-->", ouvre.lastIndex);
      if (i < 0) commentaires = false;
      else fin = i + 3;
    }
    if (fin < 0) continue;
    garde.push(h.slice(pos, m.index));
    pos = ouvre.lastIndex = fin;
  }
  garde.push(h.slice(pos));
  return garde.join(" ");
}

/** Le contenu du premier <main> ou <article> fermé, sinon tout ce qui suit <body>, sinon la page. */
function principal(h: string): string {
  const fermer = fermetures(h);
  for (const m of h.matchAll(/<(main|article)\b[^<>]*>/gi)) {
    const debut = m.index + m[0].length;
    const f = fermer(m[1], debut);
    if (f) return h.slice(debut, f.debut);
  }
  const corps = /<body\b[^<>]*>/i.exec(h);
  return corps ? h.slice(corps.index + corps[0].length) : h;
}

function titreDe(h: string): string {
  const m = /<title\b[^<>]*>/i.exec(h);
  if (!m) return "";
  const debut = m.index + m[0].length;
  const f = fermetures(h)("title", debut);
  return f && f.debut - debut <= 2000 ? h.slice(debut, f.debut) : "";
}

/** Assez pour 1 500 caractères utiles une fois les coordonnées retirées. */
const TEXTE_LU = 20_000;

/** Titre, meta description et texte principal (sans scripts ni styles), réduit à 1 500 caractères. */
export function extrairePage(html: string, url: string): Page {
  const h = html.slice(0, OCTETS_MAX);
  const titre = compacter(titreDe(h));
  let description = "";
  for (const m of h.matchAll(/<meta\s[^<>]{0,1000}>/gi)) {
    const nom = (attribut(m[0], "name") ?? attribut(m[0], "property") ?? "").toLowerCase();
    if (nom === "description" || (nom === "og:description" && !description)) description = compacter(attribut(m[0], "content") ?? "");
    if (nom === "description" && description) break;
  }
  const texte = compacter(principal(sansBruit(h)).replace(/<[^<>]*>/g, " ")).slice(0, TEXTE_LU);
  return { url, titre: couper(sansCoordonnees(titre), 200), description: couper(sansCoordonnees(description), 300), texte: couper(sansCoordonnees(texte), TEXTE_MAX) };
}

const sansAccent = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const SERVICES = /service|prestation|solution|offre|activit|metier|expertise|produit|savoir-faire|realisation|specialit|nos-/;
const APROPOS = /propos|about|qui-sommes|qui-sommes-nous|societe|equipe|histoire|presentation|entreprise|notre-/;
const IGNORE = /\.(pdf|jpe?g|png|gif|webp|svg|zip|docx?|xlsx?|mp4|mp3)(\?|$)|^(mailto|tel|javascript):|\/(wp-admin|wp-login|login|connexion|panier|cart|mentions-legales|cgv|cgu|politique|confidentialite|cookies)\b/;

function noterLien(chemin: string, texteAncre: string): number {
  const t = sansAccent(`${chemin} ${texteAncre}`);
  return SERVICES.test(t) ? 3 : APROPOS.test(t) ? 2 : 0;
}

/** Une page de services, une à propos, une de services… : un site de 20 pages de services ne chasse pas sa page « à propos ». */
function entrelacer(notes: Map<string, number>): string[] {
  const par = (n: number) => [...notes].filter(([, x]) => x === n).map(([p]) => p);
  const [svc, apr] = [par(3), par(2)];
  const sortie: string[] = [];
  for (let i = 0; i < Math.max(svc.length, apr.length); i++) sortie.push(...[svc[i], apr[i]].filter((x): x is string => !!x));
  return sortie;
}

/** Liens de l'accueil qui mènent à une page utile du MÊME domaine, les plus utiles d'abord. */
export function lienUtiles(html: string, base: URL, domaineOk: (h: string) => boolean): string[] {
  const vus = new Map<string, number>();
  let n = 0;
  const h = html.slice(0, OCTETS_MAX);
  for (const m of h.matchAll(/<a\s[^<>]{0,2000}>/gi)) {
    const href = attribut(m[0], "href");
    if (href === null) continue;
    if (++n > 2000) break;
    const brut = href.trim();
    if (!brut || brut.startsWith("#") || IGNORE.test(brut.toLowerCase())) continue;
    let u: URL;
    try {
      u = new URL(brut, base);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol) || !domaineOk(u.hostname) || u.pathname === "/" || IGNORE.test(u.pathname.toLowerCase())) continue;
    const suite = h.slice(m.index + m[0].length, m.index + m[0].length + 300);
    const note = noterLien(u.pathname, suite.split(/<\/a>/i)[0].replace(/<[^<>]*>/g, " "));
    if (note > 0) vus.set(u.pathname, Math.max(vus.get(u.pathname) ?? 0, note));
  }
  return entrelacer(vus);
}

export function lienDuSitemap(xml: string, domaineOk: (h: string) => boolean): string[] {
  const vus = new Map<string, number>();
  let n = 0;
  for (const m of xml.slice(0, OCTETS_MAX).matchAll(/<loc>\s*([^<\s]{1,500})\s*<\/loc>/gi)) {
    if (++n > 500) break;
    try {
      const u = new URL(decoder(m[1]));
      if (!/^https?:$/.test(u.protocol) || !domaineOk(u.hostname) || u.pathname === "/" || IGNORE.test(u.pathname.toLowerCase())) continue;
      const note = noterLien(u.pathname, "");
      if (note > 0) vus.set(u.pathname, Math.max(vus.get(u.pathname) ?? 0, note));
    } catch {
      /* loc illisible */
    }
  }
  return entrelacer(vus);
}

// ---------------------------------------------------------------- robots.txt

/** Vrai si VeridianAtlas (ou, à défaut, *) peut lire ce chemin. Règle la plus longue gagne, Allow l'emporte à égalité. */
export function robotsAutorise(txt: string, chemin: string): boolean {
  const groupes: { agents: string[]; regles: { allow: boolean; motif: string }[] }[] = [];
  let courant: (typeof groupes)[number] | null = null;
  let enTete = false;
  for (const brute of txt.slice(0, 500_000).split(/\r?\n/)) {
    const ligne = brute.replace(/#.*/, "").trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(ligne);
    if (!m) continue;
    const cle = m[1].toLowerCase();
    if (cle === "user-agent") {
      if (!enTete || !courant) groupes.push((courant = { agents: [], regles: [] }));
      courant.agents.push(m[2].trim().toLowerCase());
      enTete = true;
    } else if (cle === "allow" || cle === "disallow") {
      enTete = false;
      if (courant) courant.regles.push({ allow: cle === "allow", motif: m[2].trim() });
    } else enTete = false;
  }
  const g = groupes.find((x) => x.agents.some((a) => a !== "*" && "veridianatlas".includes(a) && a.length >= 4)) ?? groupes.find((x) => x.agents.includes("*"));
  if (!g) return true;
  let meilleure: { allow: boolean; longueur: number } | null = null;
  for (const r of g.regles) {
    if (!r.motif) continue; // « Disallow: » vide : tout est permis
    const re = new RegExp(`^${r.motif.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}`.replace(/\\\$$/, "$"));
    if (re.test(chemin) && (!meilleure || r.motif.length > meilleure.longueur || (r.motif.length === meilleure.longueur && r.allow))) meilleure = { allow: r.allow, longueur: r.motif.length };
  }
  return meilleure ? meilleure.allow : true;
}

// ---------------------------------------------------------------- lecture

class Fin extends Error {
  constructor(readonly statut: StatutPages) {
    super(statut);
  }
}

export async function lirePagesSite(site: string | null | undefined, d: Deps = {}): Promise<Lecture> {
  const domaine = site ? domaineDe(site) : null;
  if (!domaine) return { pages: [], statut: "aucun_site" };
  const maintenant = d.maintenant ?? Date.now;
  const cache = d.cache ?? CACHE;
  const connu = cache.get(domaine);
  if (connu && connu.jusqua > maintenant()) return connu.lecture;

  const fin = maintenant() + DELAI_TOTAL_MS;
  let lecture = await lireDomaine(domaine, fin, d);
  // Une seule fois : un second changement de domaine n'est pas suivi.
  if (lecture.ailleurs) lecture = await lireDomaine(lecture.ailleurs, fin, d);
  const { ailleurs: _ailleurs, ...rendue } = lecture;
  if (cache.size >= CACHE_TAILLE) cache.delete(cache.keys().next().value!);
  cache.set(domaine, { jusqua: maintenant() + (rendue.statut === "ok" || rendue.statut === "refuse_robots" ? CACHE_MS : CACHE_ECHEC_MS), lecture: rendue });
  return rendue;
}

const sansWww = (h: string) => h.toLowerCase().replace(/^www\./, "");

/** Un domaine, de son robots.txt à ses pages. `ailleurs` : son accueil redirige vers cet autre domaine, rien n'a été lu. */
async function lireDomaine(domaine: string, fin: number, d: Deps): Promise<Lecture & { ailleurs?: string }> {
  const maintenant = d.maintenant ?? Date.now;
  const lire = d.lire ?? lireUrlSure;
  let hote = domaine;
  let schema: "https" | "http" = "https";
  let trouve = false;
  const dansDomaine = (h: string) => h.toLowerCase().replace(/^www\./, "") === domaine.replace(/^www\./, "") || h.toLowerCase().endsWith(`.${domaine.replace(/^www\./, "")}`) || domaineSimple(h) === domaineSimple(domaine);

  async function obtenir(chemin: string, types: string[]): Promise<Reponse> {
    const essayer = async (h: string, s: "https" | "http") => {
      const restant = fin - maintenant();
      if (restant <= 0) throw new Fin("delai_depasse");
      try {
        return await lire(`${s}://${h}${chemin}`, { delaiMs: Math.min(DELAI_PAGE_MS, restant), octetsMax: OCTETS_MAX, types, userAgent: USER_AGENT, http: true, ...d.options });
      } catch (e) {
        if (e instanceof ErreurFetch && e.code === "delai" && fin - maintenant() <= 0) throw new Fin("delai_depasse");
        throw e;
      }
    };
    // Replis tant que rien n'a répondu : http:80, puis `www.` (un certificat ou un nom qui ne couvre que lui). Jamais pour un refus de
    // sécurité (IP interdite, autre domaine). Une fois une adresse trouvée, on n'en change plus.
    const essais: [string, "https" | "http"][] = [[hote, schema]];
    if (!trouve) {
      essais.push([hote, "http"]);
      if (!/^www\./i.test(hote)) essais.push([`www.${hote}`, "https"], [`www.${hote}`, "http"]);
    }
    let derniere: unknown;
    for (const [h, s] of essais) {
      // Un nom inconnu l'est aussi en http.
      if (derniere instanceof ErreurFetch && derniere.code === "dns" && h === hote) continue;
      try {
        const r = await essayer(h, s);
        [hote, schema, trouve] = [h, s, true];
        return r;
      } catch (e) {
        if (!(e instanceof ErreurFetch) || !["reseau", "delai", "dns"].includes(e.code)) {
          // Il a répondu (autre type de contenu, redirection refusée) : c'est la bonne adresse.
          if (e instanceof ErreurFetch && e.code === "type") [hote, schema, trouve] = [h, s, true];
          throw e;
        }
        derniere = e;
      }
    }
    throw derniere;
  }

  try {
    // robots.txt : 4xx = tout permis, 5xx ou site muet = injoignable.
    let robots = "";
    let robotsAilleurs = false;
    try {
      const r = await obtenir("/robots.txt", ["text/"]);
      if (r.status >= 500) throw new Fin("site_injoignable");
      if (r.status >= 200 && r.status < 300 && (r.headers["content-type"] ?? "").toLowerCase().startsWith("text/plain")) robots = r.corps.toString("utf8");
    } catch (e) {
      if (e instanceof Fin) throw e;
      if (e instanceof ErreurFetch && e.code === "type") robots = ""; // une page HTML à la place : pas de règles
      else if (e instanceof ErreurFetch && e.vers) robotsAilleurs = true; // tout le site a sans doute déménagé : l'accueil le dira
      else throw new Fin("site_injoignable");
    }
    if (!robotsAutorise(robots, "/")) return { pages: [], statut: "refuse_robots" };

    const accueil = await obtenir("/", ["text/html"]).catch((e) => {
      // L'hôte exact que le site donne, `www.` compris : sans lui, certains renvoient à l'ancien domaine (service-public.fr, 01/01/2027).
      if (e instanceof ErreurFetch && e.vers) return { ailleurs: e.vers.toLowerCase() };
      throw e instanceof Fin ? e : new Fin("site_injoignable");
    });
    if ("ailleurs" in accueil) return { pages: [], statut: "site_injoignable", ailleurs: accueil.ailleurs };
    // Ses règles sont ailleurs, pas son accueil : sans elles, on ne lit pas.
    if (robotsAilleurs) throw new Fin("site_injoignable");
    if (accueil.status === 401 || accueil.status === 403) throw new Fin("refuse");
    if (accueil.status < 200 || accueil.status >= 300) throw new Fin("site_injoignable");
    const racine = new URL(accueil.url);
    const html = texteDe(accueil);
    const pages: Page[] = [extrairePage(html, accueil.url)];

    try {
      let chemins = lienUtiles(html, racine, dansDomaine);
      if (chemins.length < PAGES_MAX - 1) {
        try {
          const sm = await obtenir("/sitemap.xml", ["text/xml", "application/xml", "text/plain"]);
          if (sm.status === 200) chemins = [...new Set([...chemins, ...lienDuSitemap(sm.corps.toString("utf8"), dansDomaine)])];
        } catch (e) {
          if (e instanceof Fin) throw e;
        }
      }
      for (const chemin of chemins.filter((c) => robotsAutorise(robots, c)).slice(0, PAGES_MAX - 1)) {
        try {
          const r = await obtenir(chemin, ["text/html"]);
          if (r.status >= 200 && r.status < 300) pages.push(extrairePage(texteDe(r), r.url));
        } catch (e) {
          if (e instanceof Fin) break; // le délai total est épuisé : on garde ce qu'on a lu
        }
      }
    } catch (e) {
      if (!(e instanceof Fin)) throw e; // le délai total est épuisé : on garde ce qui est lu
    }
    return { pages, statut: "ok", domaine_lu: sansWww(racine.hostname) };
  } catch (e) {
    return { pages: [], statut: e instanceof Fin ? e.statut : "site_injoignable" };
  }
}

const domaineSimple = (h: string) => h.toLowerCase().replace(/^www\./, "").split(".").slice(-2).join(".");
