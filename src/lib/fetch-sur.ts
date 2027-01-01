/**
 * Lecture HTTP sortante vers une adresse qui vient d'un tiers (site déclaré d'une entreprise) : le garde-fou SSRF d'Atlas.
 *  - https sur le port 443 ; http sur le port 80 seulement si l'appelant l'autorise (repli des petits sites sans https) ; jamais
 *    d'identifiants dans l'URL, jamais une adresse IP en guise de nom ;
 *  - redirections : 3 au plus, chacune revérifiée en entier, et jamais hors du domaine d'origine ;
 *  - DNS résolu ICI, toutes les adresses vérifiées (une seule privée suffit à refuser), puis connexion à l'IP VÉRIFIÉE (le `lookup` de
 *    la socket rend cette IP, aucune seconde résolution) avec SNI et certificat du nom d'origine ;
 *  - interdits : privées, loopback, link-local (dont métadonnées 169.254.169.254), CGNAT 100.64/10 (le tailnet), ULA et loopback IPv6,
 *    adresses IPv4 mappées, multicast, réservées ;
 *  - délai par requête, taille coupée (le flux est interrompu), type de contenu vérifié.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest, type RequestOptions } from "node:https";
import { BlockList, isIP } from "node:net";

export class ErreurFetch extends Error {
  /** Code « domaine » sur une redirection : l'hôte visé, jamais contacté ici. À l'appelant de décider s'il le lit, avec tous les contrôles. */
  vers?: string;
  constructor(readonly code: "protocole" | "port" | "identifiants" | "ip_litterale" | "domaine" | "ip_interdite" | "dns" | "redirections" | "type" | "delai" | "reseau", message?: string) {
    super(message ?? code);
  }
}

const INTERDITS = new BlockList();
for (const [r, p] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as [string, number][]) INTERDITS.addSubnet(r, p, "ipv4");
for (const [r, p] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8], ["2001:db8::", 32], ["64:ff9b::", 96], ["100::", 64],
  // 6to4 et IPv4 « compatible » (relecture du 01/01/2027) : une IPv4 interne s'y écrit en IPv6.
  ["2002::", 16], ["::", 96]] as [string, number][]) INTERDITS.addSubnet(r, p, "ipv6");

/** Une adresse qu'on peut joindre : publique, ni réservée ni interne. Les IPv4 mappées en IPv6 sont jugées comme IPv4. */
export function ipPublique(ip: string): boolean {
  const mappee = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  const a = mappee ? mappee[1] : ip;
  const v = isIP(a);
  if (v === 0) return false;
  if (v === 6 && /^::ffff:/i.test(a)) return false; // forme hexadécimale d'une IPv4 mappée : refusée
  return !INTERDITS.check(a, v === 4 ? "ipv4" : "ipv6");
}

/** Domaine « enregistrable » approché (sans liste des suffixes publics) : deux étiquettes, trois sous les suffixes à deux niveaux courants. */
const SUFFIXES_2 = new Set(["co.uk", "org.uk", "ac.uk", "com.au", "co.nz", "co.jp", "com.br", "co.za", "com.mx", "com.tr", "com.fr", "asso.fr", "gouv.fr", "co.in"]);
export function domaineEnregistrable(hote: string): string {
  const e = hote.toLowerCase().replace(/\.$/, "").split(".");
  if (e.length <= 2) return e.join(".");
  const deux = e.slice(-2).join(".");
  return SUFFIXES_2.has(deux) ? e.slice(-3).join(".") : deux;
}

export type Reponse = { status: number; headers: Record<string, string>; corps: Buffer; url: string };
export type Resolveur = (hote: string) => Promise<{ address: string; family: number }[]>;
export type Requeteur = (url: URL, ip: { address: string; family: number }, o: { delaiMs: number; octetsMax: number; accept: string; userAgent: string }) => Promise<Omit<Reponse, "url">>;
export type OptionsLecture = {
  delaiMs: number;
  octetsMax: number;
  /** Types acceptés (début du Content-Type) : « text/html », « text/plain »… */
  types: readonly string[];
  userAgent: string;
  /** Accepte aussi http sur le port 80 (repli quand https ne répond pas). Mêmes garde-fous, après chaque saut. */
  http?: boolean;
  /** Redirections suivies, 3 au plus. */
  redirectionsMax?: number;
  /** Les tests injectent un DNS et une socket. */
  resoudre?: Resolveur;
  requete?: Requeteur;
  /** Domaine d'origine : une redirection qui en sort est refusée (par défaut, celui de l'URL demandée). */
  domaine?: string;
};

const resoudreDns: Resolveur = (h) => dnsLookup(h, { all: true, verbatim: true });

/** Options de la socket : connexion à l'IP vérifiée, nom d'origine pour SNI et certificat. Exportée pour s'éprouver. */
export function optionsHttps(url: URL, ip: { address: string; family: number }, o: { delaiMs: number; accept: string; userAgent: string }, portEpreuve?: number): RequestOptions {
  const http = url.protocol === "http:";
  return {
    protocol: http ? "http:" : "https:",
    host: url.hostname,
    port: portEpreuve ?? (http ? 80 : 443),
    path: `${url.pathname}${url.search}`,
    method: "GET",
    ...(http ? {} : { servername: url.hostname }),
    headers: { "User-Agent": o.userAgent, Accept: o.accept, "Accept-Encoding": "identity", Host: url.host },
    timeout: o.delaiMs,
    // Aucune seconde résolution : la socket n'ira que chez l'IP déjà vérifiée.
    lookup: (_h, _opt, cb) => (_opt && (_opt as { all?: boolean }).all ? (cb as unknown as (e: null, l: unknown) => void)(null, [{ address: ip.address, family: ip.family }]) : cb(null, ip.address, ip.family)),
  };
}

/** La socket réelle. `portEpreuve` ne sert qu'aux tests (serveur local) : `lireUrlSure` ne l'expose jamais, le port y est 443 ou 80. */
export const creerRequeteur = (portEpreuve?: number): Requeteur => (url, ip, o) =>
  new Promise((ok, ko) => {
    const fin = setTimeout(() => req.destroy(new ErreurFetch("delai")), o.delaiMs);
    const req = (url.protocol === "http:" ? httpRequest : httpsRequest)(optionsHttps(url, ip, o, portEpreuve), (res) => {
      const morceaux: Buffer[] = [];
      let n = 0;
      res.on("data", (d: Buffer) => {
        n += d.length;
        morceaux.push(n > o.octetsMax ? d.subarray(0, d.length - (n - o.octetsMax)) : d);
        if (n >= o.octetsMax) {
          clearTimeout(fin);
          res.destroy(); // le flux est coupé : au plus octetsMax octets lus
          ok({ status: res.statusCode ?? 0, headers: entetes(res.headers), corps: Buffer.concat(morceaux) });
        }
      });
      res.on("end", () => {
        clearTimeout(fin);
        ok({ status: res.statusCode ?? 0, headers: entetes(res.headers), corps: Buffer.concat(morceaux) });
      });
      res.on("error", () => undefined); // coupure volontaire
    });
    req.on("error", (e) => {
      clearTimeout(fin);
      ko(e instanceof ErreurFetch ? e : new ErreurFetch(/timeout|ETIMEDOUT/i.test(String(e)) ? "delai" : "reseau"));
    });
    req.on("timeout", () => req.destroy(new ErreurFetch("delai")));
    req.end();
  });
const requeteReelle = creerRequeteur();
const entetes = (h: Record<string, string | string[] | undefined>) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v.join(", ") : String(v ?? "")]));

/** Vérifie une URL avant toute connexion. */
export function verifierUrl(brut: string | URL, domaine: string, http = false): URL {
  let u: URL;
  try {
    u = new URL(brut);
  } catch {
    throw new ErreurFetch("protocole");
  }
  if (u.protocol !== "https:" && !(http && u.protocol === "http:")) throw new ErreurFetch("protocole");
  if (u.username || u.password) throw new ErreurFetch("identifiants");
  // `URL` efface le port par défaut du protocole : 443 en https, 80 en http ; tout autre port est refusé.
  if (u.port !== "") throw new ErreurFetch("port");
  if (isIP(u.hostname.replace(/^\[|\]$/g, "")) !== 0) throw new ErreurFetch("ip_litterale");
  if (domaineEnregistrable(u.hostname) !== domaine) throw new ErreurFetch("domaine");
  return u;
}

export async function lireUrlSure(depart: string, o: OptionsLecture): Promise<Reponse> {
  const domaine = o.domaine ?? domaineEnregistrable(new URL(depart).hostname);
  const resoudre = o.resoudre ?? resoudreDns;
  const requete = o.requete ?? requeteReelle;
  let u = verifierUrl(depart, domaine, o.http);
  for (let saut = 0; ; saut++) {
    let adresses: { address: string; family: number }[];
    try {
      adresses = await resoudre(u.hostname);
    } catch {
      throw new ErreurFetch("dns");
    }
    if (!adresses.length) throw new ErreurFetch("dns");
    if (!adresses.every((a) => ipPublique(a.address))) throw new ErreurFetch("ip_interdite");
    const r = await requete(u, adresses[0], { delaiMs: o.delaiMs, octetsMax: o.octetsMax, accept: o.types.join(", "), userAgent: o.userAgent });
    if ([301, 302, 303, 307, 308].includes(r.status) && r.headers.location) {
      if (saut >= (o.redirectionsMax ?? 3)) throw new ErreurFetch("redirections");
      let cible: URL | null = null;
      try {
        cible = new URL(r.headers.location, u);
        u = verifierUrl(cible, domaine, o.http); // chaque saut est revérifié en entier
      } catch (e) {
        if (!(e instanceof ErreurFetch)) throw new ErreurFetch("protocole");
        if (e.code === "domaine" && cible) e.vers = cible.hostname;
        throw e;
      }
      continue;
    }
    if (r.status >= 200 && r.status < 300 && !o.types.some((t) => (r.headers["content-type"] ?? "").toLowerCase().startsWith(t))) throw new ErreurFetch("type");
    return { ...r, url: u.href };
  }
}
