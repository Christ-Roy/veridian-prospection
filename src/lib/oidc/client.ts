/**
 * Client OIDC du Hub (openid-client v6, panva ; modèle : Builder). Code + PKCE S256, client_secret_basic. La bibliothèque
 * vérifie state, PKCE, nonce, signature ES256 et revendications de l'id_token contre le JWKS du Hub. Ce module ne sait rien
 * des cookies ni de la base.
 */
import * as client from "openid-client";

import { langueDe } from "@/i18n/locale";
import { CHEMIN_RETOUR, EMETTEUR_DEFAUT, urlApp } from "./config";

export const SCOPES = "openid email profile veridian";

let configuration: Promise<client.Configuration> | undefined;

function exiger(nom: string): string {
  const v = process.env[nom]?.trim();
  if (!v) throw new Error(`${nom} absent`);
  return v;
}

/** Découverte mise en cache. Un échec n'est pas gardé : le prochain appel réessaie. */
export function configurationOidc(): Promise<client.Configuration> {
  configuration ??= client
    .discovery(
      new URL(process.env.OIDC_ISSUER || EMETTEUR_DEFAUT),
      exiger("OIDC_CLIENT_ID"),
      undefined,
      client.ClientSecretBasic(exiger("OIDC_CLIENT_SECRET")),
    )
    .catch((err: unknown) => {
      configuration = undefined;
      throw err;
    });
  return configuration;
}

export const redirectUri = () => `${urlApp()}${CHEMIN_RETOUR}`;

export async function nouvelleTransaction() {
  const verifier = client.randomPKCECodeVerifier();
  return {
    state: client.randomState(),
    nonce: client.randomNonce(),
    verifier,
    challenge: await client.calculatePKCECodeChallenge(verifier),
  };
}

export async function urlAutorisation(p: { state: string; nonce: string; challenge: string; silencieux: boolean }): Promise<URL> {
  const config = await configurationOidc();
  const params: Record<string, string> = {
    redirect_uri: redirectUri(),
    scope: SCOPES,
    response_type: "code",
    state: p.state,
    nonce: p.nonce,
    code_challenge: p.challenge,
    code_challenge_method: "S256",
  };
  if (p.silencieux) params.prompt = "none";
  return client.buildAuthorizationUrl(config, params);
}

export type ClaimsConnexion = {
  sub: string;
  sid: string | undefined;
  email: string;
  emailVerifie: boolean;
  nom: string | undefined;
  /** Langue du Hub (claim standard `locale`, portée `profile`) réduite à « fr » ou « en » ; `undefined` si absente ou inconnue. */
  locale: string | undefined;
  /** Organisations ouvertes au Hub (`veridian_orgs`), les fermées exclues par le Hub ; `null` si le claim est absent. */
  orgs: { id: string; role: string }[] | null;
  /** id_token brut, pour demander les poignées de délégation au Hub (jamais stocké ni journalisé). */
  idToken: string;
};

/** Échange le code contre les jetons ; `urlRetour` est l'URL PUBLIQUE du retour, telle qu'inscrite au Hub. */
export async function echangerCode(urlRetour: URL, t: { state: string; nonce: string; verifier: string }): Promise<ClaimsConnexion> {
  const config = await configurationOidc();
  const jetons = await client.authorizationCodeGrant(config, urlRetour, {
    pkceCodeVerifier: t.verifier,
    expectedState: t.state,
    expectedNonce: t.nonce,
  });
  const c = jetons.claims() as Record<string, unknown> | undefined;
  if (!c) throw new Error("id_token absent");
  const email = typeof c.email === "string" ? c.email.trim().toLowerCase() : "";
  if (!email) throw new Error("email absent du jeton");
  const orgs = Array.isArray(c.veridian_orgs)
    ? c.veridian_orgs.flatMap((o) => {
        const { id, role } = (o ?? {}) as Record<string, unknown>;
        return typeof id === "string" ? [{ id: id.toLowerCase(), role: typeof role === "string" ? role : "member" }] : [];
      })
    : null;
  return {
    sub: String(c.sub),
    sid: typeof c.sid === "string" ? c.sid : undefined,
    email,
    emailVerifie: c.email_verified === true,
    nom: typeof c.name === "string" ? c.name : undefined,
    locale: langueDe(c.locale) ?? undefined,
    orgs,
    idToken: String(jetons.id_token ?? ""),
  };
}

/**
 * Fin de session au Hub (RP-initiated) : le Hub prévient les autres apps par back-channel, puis revient sur /login.
 * Avec `id_token_hint`, le Hub conclut sans écran ; sans lui, il demande confirmation (une déconnexion forcée par un tiers).
 */
export async function urlDeconnexionHub(idTokenHint?: string | null): Promise<string> {
  const config = await configurationOidc();
  const params: Record<string, string> = { post_logout_redirect_uri: `${urlApp()}/login`, client_id: exiger("OIDC_CLIENT_ID") };
  if (idTokenHint) params.id_token_hint = idTokenHint;
  return client.buildEndSessionUrl(config, params).toString();
}

export async function parametresLogout() {
  const config = await configurationOidc();
  const meta = config.serverMetadata();
  if (!meta.jwks_uri) throw new Error("jwks_uri absent de la découverte");
  return { issuer: meta.issuer, jwksUri: meta.jwks_uri, clientId: exiger("OIDC_CLIENT_ID") };
}
