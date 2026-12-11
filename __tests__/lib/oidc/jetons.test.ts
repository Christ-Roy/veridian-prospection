/**
 * OIDC du Hub (VER-275) : transaction chiffrée et logout_token de la déconnexion back-channel. Chaque refus est vu tomber.
 */
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { describe, expect, test } from "vitest";

import { chiffrerTransaction, cleTransaction, dechiffrerTransaction, EVENEMENT_LOGOUT, verifierLogoutToken } from "@/lib/oidc/jetons";

const TX = { state: "s", nonce: "n", verifier: "v".repeat(43), retour: "/marches", silencieux: true };

describe("transaction", () => {
  test("aller-retour avec la même clé", async () => {
    const cle = cleTransaction("a".repeat(40));
    expect(await dechiffrerTransaction(cle, await chiffrerTransaction(cle, TX))).toEqual(TX);
  });
  test("autre clé, jeton altéré, absent : null", async () => {
    const j = await chiffrerTransaction(cleTransaction("a".repeat(40)), TX);
    expect(await dechiffrerTransaction(cleTransaction("b".repeat(40)), j)).toBeNull();
    expect(await dechiffrerTransaction(cleTransaction("a".repeat(40)), `${j.slice(0, -3)}AAA`)).toBeNull();
    expect(await dechiffrerTransaction(cleTransaction("a".repeat(40)), undefined)).toBeNull();
  });
  test("la clé de transaction n'est pas AUTH_SECRET lui-même", () => {
    expect(Buffer.from(cleTransaction("a".repeat(40))).toString()).not.toContain("aaaa");
  });
});

describe("logout_token", async () => {
  const ISS = "https://app.veridian.site/oidc", AUD = "prospection-client";
  const { privateKey, publicKey } = await generateKeyPair("ES256");
  const autre = await generateKeyPair("ES256");
  const signer = (claims: Record<string, unknown>, o: { cle?: CryptoKey; aud?: string; iss?: string; typ?: string } = {}) =>
    new SignJWT({ events: { [EVENEMENT_LOGOUT]: {} }, ...claims })
      .setProtectedHeader({ alg: "ES256", typ: o.typ ?? "logout+jwt" })
      .setIssuer(o.iss ?? ISS)
      .setAudience(o.aud ?? AUD)
      .setIssuedAt()
      .setExpirationTime("2m")
      .setJti(crypto.randomUUID())
      .sign(o.cle ?? privateKey);
  const verifier = (j: string) => verifierLogoutToken(j, { issuer: ISS, audience: AUD, cle: publicKey });

  test("valide : rend sid et sub", async () => {
    expect(await verifier(await signer({ sid: "hub-sid", sub: "u" }))).toEqual({ sid: "hub-sid", sub: "u" });
  });
  test.each([
    ["autre clé", () => signer({ sid: "x" }, { cle: autre.privateKey })],
    ["autre audience", () => signer({ sid: "x" }, { aud: "builder" })],
    ["autre émetteur", () => signer({ sid: "x" }, { iss: "https://evil.example/oidc" })],
    ["avec un nonce (id_token détourné)", () => signer({ sid: "x", nonce: "n" })],
    ["sans événement", () => signer({ sid: "x", events: {} })],
    ["ni sid ni sub", () => signer({})],
    ["typ inattendu", () => signer({ sid: "x" }, { typ: "JWT+id" })],
  ])("%s : refusé", async (_n, fab) => {
    await expect(verifier(await fab())).rejects.toThrow();
  });
  test("HS256 : refusé (pas de confusion d'algorithme)", async () => {
    const j = await new SignJWT({ events: { [EVENEMENT_LOGOUT]: {} }, sid: "x" }).setProtectedHeader({ alg: "HS256" }).setIssuer(ISS).setAudience(AUD).setIssuedAt().setExpirationTime("2m").sign(new TextEncoder().encode("k".repeat(32)));
    await expect(verifier(j)).rejects.toThrow();
  });
  test("le JWK public s'exporte (le Hub publie le sien)", async () => {
    expect((await exportJWK(publicKey)).crv).toBe("P-256");
  });
});
