/**
 * Demande d'un jeton d'action au Hub (INTEGRATIONS-NATIVES §2.2) : 120 s, une cible, une portée, au nom d'un
 * utilisateur dont Atlas tient la poignée. Le Hub décide (membre, organisation, interrupteur de la paire) à chaque fois.
 */
import { createHmac, randomBytes } from "node:crypto";

import { refusDuHub, RefusLiaison, type Cible } from "./erreurs";
import { secretCourant } from "@/lib/hub/secrets";

export const PORTEES: Record<Cible, string> = { crm: "crm:societe.ecrire crm:tache.ecrire", notifuse: "notifuse:contacts.ecrire" };

/** Retirer d'une liste : une portée et un lien à part au Hub (accord du 01/01/2027), donc un jeton à part. */
export const PORTEE_RETRAIT = "notifuse:listes.retirer";

/** `jti` : à rendre au Hub avec le sort de l'action (resultat.ts). Le Hub le met dans le jeton, pas à côté (préproduction, 01/01/2027 : aucun résultat ne partait). */
export type JetonAction = { jeton: string; url: string; jti?: string };
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Lu sans vérifier la signature : ce n'est qu'un numéro rendu à celui qui l'a émis. */
function jtiDuJeton(jeton: unknown): unknown {
  try {
    return (JSON.parse(Buffer.from(String(jeton).split(".")[1], "base64url").toString("utf8")) as { jti?: unknown } | null)?.jti;
  } catch {
    return undefined;
  }
}
const avecJti = (r: Record<string, unknown>) => {
  const jti = [r.jti, jtiDuJeton(r.access_token)].find((x): x is string => typeof x === "string" && UUID.test(x));
  return jti ? { jti } : {};
};
export type Opts = { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch; maintenant?: () => number };

const DELAI_MS = 8000;

/**
 * Le jeton ne part qu'en https vers un domaine Veridian, quoi que réponde le Hub. Hors production, http local pour les bancs.
 */
export function adresseSure(url: unknown, env: NodeJS.ProcessEnv = process.env): string | null {
  if (typeof url !== "string") return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.username || u.password) return null;
  if (env.NODE_ENV !== "production" && u.protocol === "http:" && u.hostname === "127.0.0.1") return u.href;
  return u.protocol === "https:" && u.port === "" && u.hostname.endsWith(".veridian.site") ? u.href : null;
}

export async function appelerHub(chemin: string, contenu: object, o: Opts, delaiMs: number): Promise<{ res: Response; r: Record<string, unknown> | null }> {
  const env = o.env ?? process.env;
  const secret = secretCourant(env);
  const hub = (env.HUB_API_URL || env.NEXT_PUBLIC_HUB_URL || "https://app.veridian.site").replace(/\/+$/, "");
  if (!secret) throw new RefusLiaison("config", "Les liaisons ne sont pas configurées sur ce serveur.", 503);
  const corps = JSON.stringify(contenu);
  const ts = String((o.maintenant ?? Date.now)());
  const nonce = randomBytes(16).toString("hex");
  try {
    const res = await (o.fetchImpl ?? fetch)(`${hub}${chemin}`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(delaiMs),
      headers: {
        "Content-Type": "application/json",
        "X-Veridian-App": "prospection",
        "X-Veridian-Timestamp": ts,
        "X-Veridian-Nonce": nonce,
        "X-Veridian-Hub-Signature": createHmac("sha256", secret).update(`${ts}.${nonce}.${corps}`).digest("hex"),
      },
      body: corps,
    });
    return { res, r: (await res.json().catch(() => null)) as Record<string, unknown> | null };
  } catch {
    throw new RefusLiaison("hub_injoignable", "Veridian ne répond pas : rien n'a été envoyé. Réessayez dans un instant.", 503);
  }
}

/**
 * Poignées de délégation d'une connexion OIDC (VER-275) : le Hub les rend contre l'id_token frais du retour (10 min au
 * plus, remis à notre client), jamais dans l'id_token lui-même (secret au porteur). Même format que le rebond.
 * Hub muet ou refus : aucune poignée, on entre quand même.
 */
export async function poigneesOidc(idToken: string, o: Opts = {}): Promise<unknown> {
  try {
    const { res, r } = await appelerHub("/api/delegation/poignees", { id_token: idToken }, o, 3000);
    if (!res.ok) {
      console.warn(`[oidc] poignées refusées statut=${res.status}`);
      return [];
    }
    return r?.delegations ?? [];
  } catch {
    console.warn("[oidc] poignées : Hub injoignable");
    return [];
  }
}

const memeEspace = (recu: unknown, voulu: string) => typeof recu === "string" && recu.toLowerCase() === voulu.toLowerCase();

export type EtatPaire = "allumee" | "eteinte" | "indisponible" | "inconnu";

/**
 * État des liaisons de cette organisation, de quoi ne pas montrer un bouton qui refusera. Hub muet ou réponse illisible :
 * « inconnu » partout, le clic dira. `null` : le Hub ne reconnaît plus cette poignée.
 */
export async function etatDesPaires(poignee: string, hubTenantId: string, o: Opts = {}): Promise<Record<Cible, EtatPaire> | null> {
  const etats: Record<Cible, EtatPaire> = { crm: "inconnu", notifuse: "inconnu" };
  try {
    const { res, r } = await appelerHub("/api/delegation/paires", { subject_grant: poignee }, o, 2500);
    if (res.status === 403 && r?.error === "grant_invalid") return null;
    if (!res.ok || !memeEspace(r?.tenant_id, hubTenantId) || !Array.isArray(r?.paires)) return etats;
    for (const p of r.paires as Record<string, unknown>[]) {
      const { audience, etat } = p ?? {};
      if ((audience !== "crm" && audience !== "notifuse") || (etat !== "allumee" && etat !== "eteinte" && etat !== "indisponible")) continue;
      // Une app peut porter plusieurs liens (ajout, retrait, d'autres demain) : seul celui de l'action principale décide du bouton
      // (01/01/2027). Une ligne sans portées (ancien Hub) ne compte que si rien de mieux n'est connu.
      const portees = Array.isArray(p.portees) ? p.portees : [];
      if (portees.length ? PORTEES[audience].split(" ").some((x) => portees.includes(x)) : etats[audience] === "inconnu") etats[audience] = etat;
    }
  } catch {
    // Hub injoignable : inconnu.
  }
  return etats;
}

export async function demanderJeton(
  d: { poignee: string; cible: Cible; hubTenantId: string; motif: string; portee?: string },
  o: Opts = {},
): Promise<JetonAction> {
  const env = o.env ?? process.env;
  const { res, r } = await appelerHub(
    "/api/delegation/jeton",
    { grant_type: "urn:ietf:params:oauth:grant-type:token-exchange", subject_grant: d.poignee, audience: d.cible, scope: d.portee ?? PORTEES[d.cible], motif: d.motif },
    o,
    DELAI_MS,
  );
  if (!res.ok) {
    const attendre = Number(res.headers.get("retry-after"));
    const code = res.status === 429 ? "rate_limited" : typeof r?.error === "string" ? r.error : `http_${res.status}`;
    console.warn(`[liaisons] hub refus cible=${d.cible} code=${code.slice(0, 40)} http=${res.status}`);
    throw refusDuHub(code, d.cible, Number.isFinite(attendre) && attendre > 0 ? Math.min(attendre, 3600) : undefined);
  }
  const url = adresseSure(r?.url ?? (d.cible === "crm" ? env.LIAISON_URL_CRM : env.LIAISON_URL_NOTIFUSE), env);
  if (typeof r?.access_token !== "string" || r.access_token.length < 20 || !url) {
    console.error(`[liaisons] réponse du Hub inutilisable cible=${d.cible} url=${!!url}`);
    throw refusDuHub("reponse_invalide", d.cible);
  }
  // L'espace du jeton doit être celui où l'utilisateur travaille ici : jamais les prospects d'un espace dans un autre.
  if (!memeEspace(r.tenant_id, d.hubTenantId)) {
    console.error(`[liaisons] confusion d'espace refusée cible=${d.cible}`);
    throw new RefusLiaison("autre_espace", "Votre connexion Veridian vise une autre organisation : rouvrez Atlas depuis la bonne.", 403);
  }
  return { jeton: r.access_token, url, ...avecJti(r) };
}

/**
 * Onboarding IA du freemium (Robert, 25/12) : il n'y a pas de session, donc pas de poignée stockée. Le Hub émet au clic « Lancer » une
 * poignée courte (`subject_grant`, 15 minutes, UN SEUL échange) que l'appel d'`segment_vers_mail` apporte. Elle n'est ni gardée, ni
 * journalisée, ni citée dans une erreur. Le Hub rend un jeton Mail (120 s) borné à l'espace, ou refuse.
 * Corps strict, rien d'autre (décision du Hub, 25/12) ; signature et en-têtes : `appelerHub`.
 */
export async function jetonMailPourMcp(subjectGrant: string, hubTenantId: string, o: Opts = {}): Promise<JetonAction> {
  const env = o.env ?? process.env;
  const { res, r } = await appelerHub(
    "/api/delegation/jeton",
    { grant_type: "urn:ietf:params:oauth:grant-type:token-exchange", subject_grant: subjectGrant, audience: "notifuse", scope: PORTEES.notifuse, motif: "segment_vers_mail" },
    o,
    DELAI_MS,
  );
  if (!res.ok) {
    const code = typeof r?.error === "string" ? r.error : `http_${res.status}`;
    console.warn(`[liaisons] hub refus onboarding code=${code.replace(/[^\w.-]/g, "").slice(0, 40)} http=${res.status}`);
    // Poignée absente, périmée ou déjà servie : le client n'a pas validé ce lancement. Jamais d'import.
    if (code === "grant_invalid") throw new RefusLiaison("autorisation_absente", "Autorisation de lancement expirée ou déjà utilisée", 403);
    const attendre = Number(res.headers.get("retry-after"));
    throw refusDuHub(res.status === 429 ? "rate_limited" : code, "notifuse", Number.isFinite(attendre) && attendre > 0 ? Math.min(attendre, 3600) : undefined);
  }
  const url = adresseSure(r?.url ?? env.LIAISON_URL_NOTIFUSE, env);
  if (typeof r?.access_token !== "string" || r.access_token.length < 20 || !url) {
    console.error(`[liaisons] réponse du Hub inutilisable onboarding url=${!!url}`);
    throw refusDuHub("reponse_invalide", "notifuse");
  }
  // L'espace du jeton doit être celui de l'appel MCP : aucun appel à Mail sinon.
  if (!memeEspace(r.tenant_id, hubTenantId)) {
    console.error("[liaisons] confusion d'espace refusée onboarding");
    throw new RefusLiaison("autre_espace", "Votre connexion Veridian vise une autre organisation : aucun envoi.", 403);
  }
  return { jeton: r.access_token, url, ...avecJti(r) };
}
