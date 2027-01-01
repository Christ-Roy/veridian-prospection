/**
 * Compte du Hub qui n'a pas encore d'espace ici (01/01/2027) : renvoyé au Hub pour l'ouvrir, il revient et doit entrer seul. La marque
 * « connexion silencieuse déjà essayée » le laissait devant l'écran de connexion.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { AUTO_BOUNCE_COOKIE } from "@/lib/auth/auto-bounce";

const etat = vi.hoisted(() => ({ motif: "inconnu" }));
vi.mock("@/lib/oidc/client", () => ({ echangerCode: async () => ({ sub: "x", sid: "s" }) }));
vi.mock("@/lib/oidc/jetons", () => ({ COOKIE_TRANSACTION: "tx", cleTransaction: () => "k", dechiffrerTransaction: async () => ({ state: "s", nonce: "n", verifier: "v", retour: "/", silencieux: true }) }));
vi.mock("@/lib/auth/session-hub", () => ({ ouvrirSession: async () => "sid", trouverCompte: async () => ({ ok: false, motif: etat.motif }) }));
vi.mock("@/lib/auth/espaces", () => ({ COOKIE_ESPACE: "espace", cookieEspace: () => ({}), entreeEspace: () => ({ action: "garder" }), espacesDe: async () => [] }));
vi.mock("@/lib/liaisons/hub", () => ({ poigneesOidc: async () => [] }));
vi.mock("@/lib/liaisons/poignee", () => ({ attacherASession: async () => undefined, lireDelegations: () => [] }));

import { GET } from "@/app/auth/callback/route";

const retour = async () => {
  const r = await GET(new NextRequest("https://prospection.app.veridian.site/auth/callback?code=c&state=s", { headers: { cookie: `tx=t; ${AUTO_BOUNCE_COOKIE}=1` } }));
  return { vers: r.headers.get("location") ?? "", efface: r.headers.getSetCookie().some((c) => c.startsWith(`${AUTO_BOUNCE_COOKIE}=;`)) };
};

describe("retour du Hub sans espace ici", () => {
  beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => {}));

  test.each(["inconnu", "sans_espace"])("%s : tableau de bord du Hub, et la connexion silencieuse pourra se retenter", async (motif) => {
    etat.motif = motif;
    const r = await retour();
    expect(r.vers).toMatch(/\/dashboard\?app=prospection&hint=signup$/);
    expect(r.efface).toBe(true);
  });
  test("un autre refus garde la marque : l'écran de connexion, jamais une boucle", async () => {
    etat.motif = "conflit";
    const r = await retour();
    expect(r.vers).toContain("/login?error=conflit");
    expect(r.efface).toBe(false);
  });
});
