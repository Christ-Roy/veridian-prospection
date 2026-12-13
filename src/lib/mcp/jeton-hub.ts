/**
 * Vérification du jeton que la porte MCP du Hub présente à Prospection (veridian-hub/docs/CONTRAT-MCP.md) :
 * JWT ES256 de 5 min, clé publique sur le JWKS du Hub, `iss` = le Hub, `aud` = l'URL MCP de Prospection,
 * `sub` = hub_user_id. Aucun secret partagé : la seule chose que Prospection connaît, c'est l'adresse du Hub.
 *
 * WebCrypto natif plutôt qu'une bibliothèque : une signature ES256 JWT est déjà au format r||s (IEEE P1363)
 * qu'attend `crypto.subtle.verify` pour ECDSA.
 */
import { webcrypto } from "node:crypto";

export class JetonRefuse extends Error {
  /** 401 : le jeton ne vaut rien ; 403 : il est valable mais n'ouvre pas ce qu'il demande (portée, compte de service). */
  constructor(message: string, readonly status: 401 | 403 = 401) {
    super(message);
  }
}

/** `tenantId` : espace Hub signé par la porte après vérification d'appartenance ; l'app revérifie. */
export type IdentiteHub = { hubUserId: string; email: string; scope: string; clientId: string | null; clientNom: string | null; jti: string | null; tenantId: string | null };

type Jwk = JsonWebKey & { kid?: string; use?: string; alg?: string };
type Fetch = typeof fetch;

const DERIVE_S = 30; // tolérance d'horloge
const JWKS_TTL_MS = 60 * 60 * 1000; // contrat : cache ≤ 1 h
const RELECTURE_MIN_MS = 60 * 1000; // kid inconnu : une relecture forcée par minute au plus

export function hubIssuer(env: NodeJS.ProcessEnv = process.env): string {
  return (env.HUB_MCP_ISSUER || "https://app.veridian.site").replace(/\/+$/, "");
}
export function mcpAudience(env: NodeJS.ProcessEnv = process.env): string {
  return env.MCP_PUBLIC_URL || "https://prospection.app.veridian.site/api/mcp";
}
function jwksUrl(env: NodeJS.ProcessEnv): string {
  return env.HUB_JWKS_URL || `${hubIssuer(env)}/.well-known/jwks.json`;
}

let cache: { url: string; cles: Map<string, CryptoKey>; lu: number } | null = null;
let derniereRelecture = 0;

/** Tests : oublie les clés en cache. */
export function _viderCacheJwks(): void {
  cache = null;
  derniereRelecture = 0;
}

async function lireJwks(url: string, fetchImpl: Fetch): Promise<Map<string, CryptoKey>> {
  let res: Response;
  try {
    res = await fetchImpl(url, { signal: AbortSignal.timeout(5000), headers: { Accept: "application/json" } });
  } catch (err) {
    throw new JetonRefuse(`clés du Hub injoignables (${err instanceof Error ? err.message : "réseau"})`);
  }
  if (!res.ok) throw new JetonRefuse(`clés du Hub injoignables (HTTP ${res.status})`);
  const corps = (await res.json().catch(() => null)) as { keys?: Jwk[] } | null;
  const cles = new Map<string, CryptoKey>();
  for (const jwk of corps?.keys ?? []) {
    if (jwk.kty !== "EC" || jwk.crv !== "P-256" || !jwk.kid || jwk.d) continue;
    if (jwk.use && jwk.use !== "sig") continue;
    const { kid, ...cle } = jwk;
    cles.set(kid, await webcrypto.subtle.importKey("jwk", cle, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]));
  }
  return cles;
}

async function cle(kid: string, env: NodeJS.ProcessEnv, fetchImpl: Fetch, maintenant: number): Promise<CryptoKey> {
  const url = jwksUrl(env);
  if (!cache || cache.url !== url || maintenant - cache.lu > JWKS_TTL_MS) {
    cache = { url, cles: await lireJwks(url, fetchImpl), lu: maintenant };
  }
  let c = cache.cles.get(kid);
  // Rotation de clé côté Hub : un kid inconnu provoque une relecture, bornée pour qu'un jeton
  // forgé ne transforme pas Prospection en relais de requêtes vers le Hub.
  if (!c && maintenant - derniereRelecture > RELECTURE_MIN_MS) {
    derniereRelecture = maintenant;
    cache = { url, cles: await lireJwks(url, fetchImpl), lu: maintenant };
    c = cache.cles.get(kid);
  }
  if (!c) throw new JetonRefuse("clé de signature inconnue");
  return c;
}

function b64url(segment: string): Buffer {
  if (!/^[A-Za-z0-9_-]*$/.test(segment)) throw new JetonRefuse("jeton mal formé");
  return Buffer.from(segment, "base64url");
}

function json(segment: string): Record<string, unknown> {
  try {
    const v = JSON.parse(b64url(segment).toString("utf8"));
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    /* plus bas */
  }
  throw new JetonRefuse("jeton mal formé");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type OptsJeton = { env?: NodeJS.ProcessEnv; fetchImpl?: Fetch; maintenant?: number; exigerAdresse?: boolean };

/** Signature, émetteur, audience, dates, sujet et adresse prouvée : le socle commun aux jetons MCP et aux jetons d'action. */
export async function verifierJwtHub(jeton: string, audience: string, opts: OptsJeton = {}): Promise<Record<string, unknown> & { sub: string; email: string; exp: number }> {
  const env = opts.env ?? process.env;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const maintenant = opts.maintenant ?? Date.now();

  const parts = jeton.split(".");
  if (parts.length !== 3) throw new JetonRefuse("jeton mal formé");
  const [h, p, s] = parts;
  const entete = json(h);
  if (entete.alg !== "ES256") throw new JetonRefuse("algorithme refusé");
  if (typeof entete.kid !== "string" || !entete.kid) throw new JetonRefuse("kid absent");

  const signature = b64url(s);
  if (signature.length !== 64) throw new JetonRefuse("signature mal formée");
  const ok = await webcrypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    await cle(entete.kid, env, fetchImpl, maintenant),
    signature,
    Buffer.from(`${h}.${p}`, "ascii"),
  );
  if (!ok) throw new JetonRefuse("signature invalide");

  const c = json(p);
  const sec = Math.floor(maintenant / 1000);
  if (c.iss !== hubIssuer(env)) throw new JetonRefuse("émetteur inattendu");
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.includes(audience)) throw new JetonRefuse("jeton destiné à une autre app");
  if (typeof c.exp !== "number" || c.exp + DERIVE_S < sec) throw new JetonRefuse("jeton expiré");
  if (typeof c.nbf === "number" && c.nbf - DERIVE_S > sec) throw new JetonRefuse("jeton pas encore valide");
  if (typeof c.iat === "number" && c.iat - DERIVE_S > sec) throw new JetonRefuse("jeton émis dans le futur");
  if (typeof c.sub !== "string" || !UUID.test(c.sub)) throw new JetonRefuse("sujet invalide");
  if (opts.exigerAdresse !== false && (c.email_verified !== true || typeof c.email !== "string")) throw new JetonRefuse("adresse non prouvée");
  return c as Record<string, unknown> & { sub: string; email: string; exp: number };
}

export async function verifierJetonHub(jeton: string, opts: OptsJeton = {}): Promise<IdentiteHub> {
  const c = await verifierJwtHub(jeton, mcpAudience(opts.env ?? process.env), opts);
  // Un jeton d'action (une autre app agit pour l'utilisateur) n'ouvre jamais les 36 outils, même adressé ici par erreur.
  if (c.act !== undefined) throw new JetonRefuse("jeton d'action refusé ici");
  return {
    hubUserId: c.sub.toLowerCase(),
    email: c.email,
    scope: typeof c.scope === "string" ? c.scope : "",
    clientId: typeof c.client_id === "string" ? c.client_id : null,
    // Nom du client OAuth (« Claude », « ChatGPT »), si le Hub le fournit ; affichage seulement.
    clientNom: typeof c.client_name === "string" && c.client_name.trim() ? c.client_name.trim().slice(0, 80) : null,
    jti: typeof c.jti === "string" ? c.jti : null,
    tenantId: typeof c.tenant_id === "string" && UUID.test(c.tenant_id) ? c.tenant_id.toLowerCase() : null,
  };
}

/** Clé courte de Prospection dans le registre des apps du Hub (veridian-hub/docs/CONTRAT-CLI.md §2). */
export function appAudience(env: NodeJS.ProcessEnv = process.env): string {
  return env.HUB_APP_AUDIENCE || "prospection";
}

/**
 * Audience annoncée par un jeton, SANS vérification : sert seulement à choisir le vérificateur (porte MCP ou jeton d'app),
 * qui revérifie tout, signature comprise. Illisible : liste vide.
 */
export function audienceAnnoncee(jeton: string): string[] {
  try {
    const c = JSON.parse(Buffer.from(jeton.split(".")[1] ?? "", "base64url").toString("utf8")) as { aud?: unknown };
    const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
    return aud.filter((a): a is string => typeof a === "string");
  } catch {
    return [];
  }
}

const VIE_MAX_APP_S = 900; // contrat CLI §3 : un JWT d'app vit 15 min au plus

/** Jeton d'app d'une personne (contrat CLI §4, §5, §8) : ses droits réels dans Prospection, bornés par la portée du jeton. */
export type IdentiteApp = IdentiteHub & { ecriture: boolean };

/**
 * Jeton d'app d'un compte de service d'ORGANISATION (contrat CLI §6.5) : administrateur (écriture) ou lecteur (lecture) sur
 * les espaces de `veridian_org`, jamais au-delà. Aucune personne derrière : `compte` (= `sub` = `veridian_compte`) se journalise.
 */
export type IdentiteService = { compte: string; org: string; ecriture: boolean; clientId: string | null; jti: string | null; scope: string };

/**
 * JWT d'app émis par l'échange RFC 8693 du Hub (`veridian jeton prospection`, contrat CLI §7.2). Dans l'ordre du contrat :
 * signature, `iss`, `aud` = « prospection » (jamais l'URL MCP ni l'audience d'une autre app), `exp`, sujet, portée.
 * Une personne agit avec SES droits ; un compte de service n'ouvre jamais les données d'un espace (§6.5 : `hub open`).
 */
export async function verifierJetonApp(jeton: string, opts: OptsJeton = {}): Promise<IdentiteApp | IdentiteService> {
  const env = opts.env ?? process.env;
  const app = appAudience(env);
  const c = await verifierJwtHub(jeton, app, { ...opts, exigerAdresse: false });
  if (c.act !== undefined) throw new JetonRefuse("jeton d'action refusé ici");
  const sec = Math.floor((opts.maintenant ?? Date.now()) / 1000);
  const debut = typeof c.iat === "number" ? c.iat : sec;
  if (c.exp - debut > VIE_MAX_APP_S + DERIVE_S || c.exp - sec > VIE_MAX_APP_S + DERIVE_S) throw new JetonRefuse("durée de vie excessive");

  if (c.veridian_sujet !== "personne" && c.veridian_sujet !== "service") throw new JetonRefuse("sujet du jeton inconnu");

  const portees = typeof c.scope === "string" ? c.scope.split(/\s+/) : [];
  const ecriture = portees.includes(`apps:ecriture:${app}`);
  // L'écriture inclut la lecture ; la lecture n'ouvre jamais une écriture (même règle que Mail).
  if (!ecriture && !portees.includes(`apps:lecture:${app}`)) throw new JetonRefuse(`portée insuffisante : apps:lecture:${app} requise`, 403);

  if (c.veridian_sujet === "service") {
    // Un service n'est jamais présenté comme une personne (§4) : ni adresse, ni rôle de plateforme.
    if (c.email !== undefined || c.email_verified !== undefined || c.veridian_role !== undefined) throw new JetonRefuse("compte de service présenté comme une personne");
    if (c.veridian_compte !== c.sub) throw new JetonRefuse("compte de service sans identifiant stable");
    // Compte PLATEFORME (sans organisation) : administration seulement, jamais les données d'un espace (§6.5).
    if (typeof c.veridian_org !== "string" || !UUID.test(c.veridian_org)) throw new JetonRefuse("compte de service : données d'espace fermées (hub open)", 403);
    return {
      compte: c.sub.toLowerCase(),
      org: c.veridian_org.toLowerCase(),
      ecriture,
      clientId: typeof c.client_id === "string" ? c.client_id : null,
      jti: typeof c.jti === "string" ? c.jti : null,
      scope: typeof c.scope === "string" ? c.scope : "",
    };
  }
  if (c.email_verified !== true || typeof c.email !== "string") throw new JetonRefuse("adresse non prouvée");

  return {
    hubUserId: c.sub.toLowerCase(),
    email: c.email,
    scope: typeof c.scope === "string" ? c.scope : "",
    clientId: typeof c.client_id === "string" ? c.client_id : null,
    clientNom: null,
    jti: typeof c.jti === "string" ? c.jti : null,
    tenantId: null,
    ecriture,
  };
}
