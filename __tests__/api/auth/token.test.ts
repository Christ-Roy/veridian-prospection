/**
 * GET /api/auth/token : l'ancien lien de connexion du rebond est COUPÉ (VER-275). Aucun jeton n'ouvre plus de session,
 * même présent et valide en base : la route ne lit pas la base, ne pose aucun cookie de session, renvoie vers /login.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

const prisma = vi.hoisted(() => new Proxy({}, { get: () => { throw new Error("la base ne doit pas être lue"); } }));
vi.mock("@/lib/prisma", () => ({ prisma }));

import { GET } from "@/app/api/auth/token/route";

beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => undefined));

describe("rebond coupé", () => {
  test.each([["avec un jeton", "?t=" + "a".repeat(64)], ["avec retour et espace", "?t=x&next=%2Fpipeline&espace=e"], ["sans rien", ""]])("%s : /login?error=rebond_coupe, aucune session", async (_n, q) => {
    const r = await GET(new NextRequest(`https://prospection.app.veridian.site/api/auth/token${q}`));
    expect(r.status).toBe(307);
    expect(new URL(r.headers.get("location")!).pathname + new URL(r.headers.get("location")!).search).toBe("/login?error=rebond_coupe");
    expect(r.headers.get("set-cookie") ?? "").not.toMatch(/authjs\.session-token/);
  });
});
