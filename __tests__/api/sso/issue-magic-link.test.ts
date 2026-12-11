/**
 * POST /api/sso/issue-magic-link : l'ancien rebond du Hub est COUPÉ (VER-275). Même signé correctement, aucun lien n'est
 * émis : 410 `rebond_coupe`, la base n'est pas lue, aucun jeton n'est créé.
 */
import { createHmac } from "node:crypto";

import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";

const prisma = vi.hoisted(() => new Proxy({}, { get: () => { throw new Error("la base ne doit pas être lue"); } }));
vi.mock("@/lib/prisma", () => ({ prisma }));

import { POST } from "@/app/api/sso/issue-magic-link/route";

const SECRET = "s".repeat(64);
beforeEach(() => {
  vi.stubEnv("HUB_API_SECRET", SECRET);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

test.each([["signé par le Hub", SECRET], ["non signé", null]])("%s : 410 rebond_coupe, aucun lien", async (_n, secret) => {
  const corps = JSON.stringify({ hub_user_id: "11111111-1111-4111-8111-111111111111", email: "a@exemple.fr", email_proven: true });
  const ts = String(Date.now());
  const h: Record<string, string> = { "content-type": "application/json" };
  if (secret) Object.assign(h, { "x-veridian-timestamp": ts, "x-veridian-hub-signature": createHmac("sha256", secret).update(`${ts}.${corps}`).digest("hex") });
  const r = await POST(new NextRequest("https://prospection.app.veridian.site/api/sso/issue-magic-link", { method: "POST", body: corps, headers: h }));
  expect(r.status).toBe(410);
  const j = await r.json();
  expect(j.error).toBe("rebond_coupe");
  expect(JSON.stringify(j)).not.toMatch(/magic_link_url|auth\/token/);
});
