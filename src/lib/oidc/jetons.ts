/**
 * Transaction OIDC (entre /api/oidc/login et /auth/callback) : JWE A256GCM de 10 minutes dans un cookie, qui porte state,
 * nonce, PKCE et la page de retour. Clé dérivée d'AUTH_SECRET (HKDF, usage propre) : rien de neuf à poser.
 * Vérification du logout_token de la déconnexion back-channel (OIDC Back-Channel Logout 1.0), ES256 seul.
 * Purs : la clé est un paramètre, donc testables sans réseau.
 */
import { hkdfSync } from "node:crypto";

import { EncryptJWT, jwtDecrypt, jwtVerify, type JWTVerifyGetKey } from "jose";

export const COOKIE_TRANSACTION = "__Host-prospection_oidc";
export const DUREE_TRANSACTION_S = 10 * 60;

export type TransactionOidc = { state: string; nonce: string; verifier: string; retour: string; silencieux: boolean };

export function cleTransaction(secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET): Uint8Array {
  if (!secret) throw new Error("AUTH_SECRET absent");
  return new Uint8Array(hkdfSync("sha256", secret, "", "prospection-oidc-tx-jwe", 32));
}

export async function chiffrerTransaction(cle: Uint8Array, tx: TransactionOidc): Promise<string> {
  return new EncryptJWT({ ...tx })
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuedAt()
    .setExpirationTime(`${DUREE_TRANSACTION_S}s`)
    .encrypt(cle);
}

/** La transaction si elle est intacte et récente, sinon null. Ne lève jamais. */
export async function dechiffrerTransaction(cle: Uint8Array, jeton: string | undefined): Promise<TransactionOidc | null> {
  if (!jeton) return null;
  try {
    const { payload } = await jwtDecrypt(jeton, cle, { contentEncryptionAlgorithms: ["A256GCM"], keyManagementAlgorithms: ["dir"] });
    const { state, nonce, verifier, retour, silencieux } = payload as Record<string, unknown>;
    if (typeof state !== "string" || typeof nonce !== "string" || typeof verifier !== "string") return null;
    if (typeof retour !== "string" || typeof silencieux !== "boolean") return null;
    return { state, nonce, verifier, retour, silencieux };
  } catch {
    return null;
  }
}

export const EVENEMENT_LOGOUT = "http://schemas.openid.net/event/backchannel-logout";

/** Le `sid` et/ou le `sub` visés. Lève si le jeton est faux, expiré, d'un autre émetteur, d'une autre audience ou mal formé. */
export async function verifierLogoutToken(
  jeton: string,
  p: { issuer: string; audience: string; cle: CryptoKey | JWTVerifyGetKey },
): Promise<{ sid?: string; sub?: string }> {
  const options = { issuer: p.issuer, audience: p.audience, algorithms: ["ES256"] };
  const { payload, protectedHeader } =
    typeof p.cle === "function" ? await jwtVerify(jeton, p.cle, options) : await jwtVerify(jeton, p.cle, options);
  if (protectedHeader.typ !== undefined && protectedHeader.typ !== "logout+jwt") throw new Error("typ inattendu");
  const ev = payload.events as Record<string, unknown> | undefined;
  if (!ev || typeof ev !== "object" || !(EVENEMENT_LOGOUT in ev)) throw new Error("événement absent");
  // Un logout_token ne porte jamais de nonce : un id_token détourné ne vaut pas déconnexion.
  if (payload.nonce !== undefined) throw new Error("nonce interdit dans un logout_token");
  const sid = typeof payload.sid === "string" ? payload.sid : undefined;
  const sub = typeof payload.sub === "string" ? payload.sub : undefined;
  if (!sid && !sub) throw new Error("ni sid ni sub");
  return { sid, sub };
}
