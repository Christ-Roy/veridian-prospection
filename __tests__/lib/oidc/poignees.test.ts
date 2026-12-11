/**
 * Poignées d'une connexion OIDC (VER-275) : demandées au Hub avec l'id_token, appel signé comme /api/delegation/paires.
 * Refus ou silence du Hub : aucune poignée, jamais d'exception (on entre quand même).
 */
import { createHmac } from "node:crypto";

import { describe, expect, test, vi } from "vitest";

import { poigneesOidc } from "@/lib/liaisons/hub";

const env = { HUB_API_SECRET: "s".repeat(64), HUB_API_URL: "https://app.veridian.site" } as unknown as NodeJS.ProcessEnv;

describe("poigneesOidc", () => {
  test("signé ts.nonce.corps, corps = id_token, rend les délégations", async () => {
    let vu: { url: string; h: Record<string, string>; corps: string } | null = null;
    const fetchImpl = (async (url: string, o: RequestInit) => {
      vu = { url, h: o.headers as Record<string, string>, corps: String(o.body) };
      return new Response(JSON.stringify({ delegations: [{ hub_tenant_id: "t", grant: "g", expire_le: "x" }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const d = await poigneesOidc("eyJ.id.token", { env, fetchImpl });
    expect(d).toEqual([{ hub_tenant_id: "t", grant: "g", expire_le: "x" }]);
    const v = vu!;
    expect(v.url).toBe("https://app.veridian.site/api/delegation/poignees");
    expect(JSON.parse(v.corps)).toEqual({ id_token: "eyJ.id.token" });
    expect(v.h["X-Veridian-App"]).toBe("prospection");
    const attendu = createHmac("sha256", "s".repeat(64)).update(`${v.h["X-Veridian-Timestamp"]}.${v.h["X-Veridian-Nonce"]}.${v.corps}`).digest("hex");
    expect(v.h["X-Veridian-Hub-Signature"]).toBe(attendu);
  });
  test("refus du Hub (401) : aucune poignée", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = (async () => new Response("{}", { status: 401 })) as unknown as typeof fetch;
    expect(await poigneesOidc("x", { env, fetchImpl })).toEqual([]);
    warn.mockRestore();
  });
  test("Hub injoignable : aucune poignée, pas d'exception", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = (async () => { throw new Error("réseau"); }) as unknown as typeof fetch;
    expect(await poigneesOidc("x", { env, fetchImpl })).toEqual([]);
    warn.mockRestore();
  });
});
