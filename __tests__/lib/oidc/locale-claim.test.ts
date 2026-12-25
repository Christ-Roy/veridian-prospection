/** Le claim OIDC standard `locale` (portée profile) est lu dans l'id_token, réduit à « fr » ou « en ». */
import { beforeEach, describe, expect, test, vi } from "vitest";

const grant = vi.hoisted(() => vi.fn());
vi.mock("openid-client", () => ({
  discovery: async () => ({}),
  ClientSecretBasic: () => ({}),
  authorizationCodeGrant: grant,
}));

import { SCOPES, echangerCode } from "@/lib/oidc/client";

const tx = { state: "s", nonce: "n", verifier: "v" };
const jetons = (claims: Record<string, unknown>) => ({ claims: () => ({ sub: "u", email: "A@x.fr", ...claims }), id_token: "jwt" });

beforeEach(() => {
  process.env.OIDC_CLIENT_ID = "id";
  process.env.OIDC_CLIENT_SECRET = "secret";
  process.env.APP_URL = "https://prospection.test";
});

describe("claim locale", () => {
  test("la portée profile est demandée", () => expect(SCOPES.split(" ")).toContain("profile"));
  test.each([
    ["en", "en"],
    ["fr-FR", "fr"],
    ["en-GB", "en"],
    ["de", undefined],
    [undefined, undefined],
    [42, undefined],
  ])("locale %j lu comme %j", async (brut, attendu) => {
    grant.mockResolvedValue(jetons({ locale: brut }));
    const c = await echangerCode(new URL("https://prospection.test/auth/callback?code=x"), tx);
    expect(c.locale).toBe(attendu);
    expect(c.email).toBe("a@x.fr");
  });
});
