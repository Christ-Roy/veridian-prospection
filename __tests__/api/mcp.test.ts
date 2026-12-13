/**
 * POST /api/mcp : sans jeton du Hub valide, ou pour un compte inconnu, rien ne passe.
 */
import { beforeEach, describe, expect, test, vi } from "vitest";

const { verifier, verifierApp, findFirst, tenantFind, buildCtx, espace, presence } = vi.hoisted(() => ({
  tenantFind: vi.fn(),
  presence: vi.fn(async () => {}),
  verifier: vi.fn(),
  verifierApp: vi.fn(),
  findFirst: vi.fn(),
  buildCtx: vi.fn(),
  espace: vi.fn(),
}));
vi.mock("@/lib/mcp/jeton-hub", async (orig) => ({ ...(await orig<typeof import("@/lib/mcp/jeton-hub")>()), verifierJetonHub: verifier, verifierJetonApp: verifierApp }));
vi.mock("@/lib/prisma", () => ({ prisma: { user: { findFirst }, tenant: { findFirst: tenantFind } } }));
vi.mock("@/lib/auth/user-context", () => ({ buildUserContext: buildCtx, espaceHub: espace, resolveInsertWorkspaceId: vi.fn(async () => "ws-1") }));
vi.mock("@/lib/rate-limit", () => ({ isRateLimited: vi.fn(() => false) }));
vi.mock("@/atlas/presence-ia", () => ({ noterPresence: presence }));
vi.mock("@/lib/mcp/protocole", () => ({
  traiter: vi.fn(async (m: { id?: number }) => (m.id === undefined ? null : { jsonrpc: "2.0", id: m.id, result: { ok: true } })),
}));

import { POST, GET } from "@/app/api/mcp/route";
import { traiter } from "@/lib/mcp/protocole";
import { JetonRefuse } from "@/lib/mcp/jeton-hub";
import { NextRequest } from "next/server";

const req = (corps: unknown, jeton?: string) =>
  new NextRequest("https://prospection.test/api/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", ...(jeton ? { authorization: `Bearer ${jeton}` } : {}) },
    body: JSON.stringify(corps),
  });
const INIT = { jsonrpc: "2.0", id: 1, method: "initialize", params: {} };

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => {});
});

describe("POST /api/mcp", () => {
  test("sans jeton : 401", async () => {
    expect((await POST(req(INIT))).status).toBe(401);
    expect(verifier).not.toHaveBeenCalled();
  });

  test("jeton refusé : 401 avec le motif", async () => {
    verifier.mockRejectedValue(new JetonRefuse("jeton destiné à une autre app"));
    const r = await POST(req(INIT, "x.y.z"));
    expect(r.status).toBe(401);
    expect((await r.json()).error.message).toMatch(/autre app/);
  });

  test("utilisateur inconnu de Prospection : 401, aucun compte créé", async () => {
    verifier.mockResolvedValue({ hubUserId: "3f1c2b9e-8a7d-4c6b-9e5f-1a2b3c4d5e6f", email: "a@b.fr" });
    findFirst.mockResolvedValue(null);
    const r = await POST(req(INIT, "x.y.z"));
    expect(r.status).toBe(401);
    // Le Hub reconnaît ce code pour créer le compte et réessayer.
    expect(await r.text()).toContain("hub_user_unknown");
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { hubUserId: "3f1c2b9e-8a7d-4c6b-9e5f-1a2b3c4d5e6f", deletedAt: null } }));
  });

  test("compte sans espace : 403", async () => {
    verifier.mockResolvedValue({ hubUserId: "3f1c2b9e-8a7d-4c6b-9e5f-1a2b3c4d5e6f", email: "a@b.fr" });
    findFirst.mockResolvedValue({ id: "u-1", email: "a@b.fr" });
    buildCtx.mockResolvedValue(null);
    expect((await POST(req(INIT, "x.y.z"))).status).toBe(403);
  });

  test("compte connu : réponse JSON-RPC ; notification seule : 202", async () => {
    verifier.mockResolvedValue({ hubUserId: "3f1c2b9e-8a7d-4c6b-9e5f-1a2b3c4d5e6f", email: "a@b.fr", clientId: "claude", tenantId: "t-signe" });
    findFirst.mockResolvedValue({ id: "u-1", email: "a@b.fr" });
    espace.mockResolvedValue({ id: "t-1" });
    buildCtx.mockResolvedValue({ userId: "u-1", tenantId: "t-1", workspaces: [], isAdmin: false });
    const r = await POST(req(INIT, "x.y.z"));
    expect(r.status).toBe(200);
    expect(buildCtx).toHaveBeenCalledWith({ id: "u-1", email: "a@b.fr" }, null, "t-1");
    // L'espace signé est résolu vers le tenant local relié, appartenance vérifiée, puis imposé.
    expect(espace).toHaveBeenCalledWith("u-1", "t-signe");
    expect(await r.json()).toEqual({ jsonrpc: "2.0", id: 1, result: { ok: true } });
    expect((await POST(req({ jsonrpc: "2.0", method: "notifications/initialized" }, "x.y.z"))).status).toBe(202);
  });

  test("chaque appel authentifié note l'IA branchée ; une panne de cette écriture ne bloque rien", async () => {
    verifier.mockResolvedValue({ hubUserId: "3f1c2b9e-8a7d-4c6b-9e5f-1a2b3c4d5e6f", email: "a@b.fr", clientId: "mcpc_x", clientNom: "Claude", tenantId: null });
    findFirst.mockResolvedValue({ id: "u-1", email: "a@b.fr" });
    buildCtx.mockResolvedValue({ userId: "u-1", tenantId: "t-1", workspaces: [], isAdmin: false });
    vi.spyOn(console, "error").mockImplementation(() => {});
    presence.mockRejectedValueOnce(new Error("base muette"));
    expect((await POST(req(INIT, "x.y.z"))).status).toBe(200);
    expect(presence).toHaveBeenCalledWith("u-1", "mcpc_x", "Claude");
  });

  test("jeton refusé : aucune présence notée", async () => {
    presence.mockClear();
    verifier.mockRejectedValue(new JetonRefuse("jeton expiré"));
    expect((await POST(req(INIT, "x.y.z"))).status).toBe(401);
    expect(presence).not.toHaveBeenCalled();
  });

  test.each([
    ["tenant_not_linked", "espace Hub relié à rien"],
    ["tenant_forbidden", "espace d'un autre"],
  ])("tenant_id signé %s (%s) : 403 avec le code, jamais l'espace par défaut", async (code) => {
    verifier.mockResolvedValue({ hubUserId: "3f1c2b9e-8a7d-4c6b-9e5f-1a2b3c4d5e6f", email: "a@b.fr", tenantId: "9b2d1c3e-4f5a-4b6c-8d7e-0f1a2b3c4d5e" });
    findFirst.mockResolvedValue({ id: "u-1", email: "a@b.fr" });
    espace.mockResolvedValue(code);
    const r = await POST(req(INIT, "x.y.z"));
    expect(r.status).toBe(403);
    expect(await r.text()).toContain(code);
    expect(buildCtx).not.toHaveBeenCalled();
  });

  test("le contexte retombe sur un autre espace que celui demandé : 403, pas de repli", async () => {
    verifier.mockResolvedValue({ hubUserId: "3f1c2b9e-8a7d-4c6b-9e5f-1a2b3c4d5e6f", email: "a@b.fr", tenantId: "9b2d1c3e-4f5a-4b6c-8d7e-0f1a2b3c4d5e" });
    findFirst.mockResolvedValue({ id: "u-1", email: "a@b.fr" });
    espace.mockResolvedValue({ id: "t-demande" });
    buildCtx.mockResolvedValue({ userId: "u-1", tenantId: "t-defaut", workspaces: [], isAdmin: false });
    const r = await POST(req(INIT, "x.y.z"));
    expect(r.status).toBe(403);
    expect(await r.text()).toContain("tenant_forbidden");
  });

  test("sans tenant_id : espace par défaut, aucune résolution d'espace", async () => {
    verifier.mockResolvedValue({ hubUserId: "3f1c2b9e-8a7d-4c6b-9e5f-1a2b3c4d5e6f", email: "a@b.fr", tenantId: null });
    findFirst.mockResolvedValue({ id: "u-1", email: "a@b.fr" });
    buildCtx.mockResolvedValue({ userId: "u-1", tenantId: "t-defaut", workspaces: [], isAdmin: false });
    expect((await POST(req(INIT, "x.y.z"))).status).toBe(200);
    expect(espace).not.toHaveBeenCalled();
    expect(buildCtx).toHaveBeenCalledWith({ id: "u-1", email: "a@b.fr" }, null, null);
  });

  test("GET : 405, pas de flux serveur", async () => {
    expect((await GET()).status).toBe(405);
  });
});

describe("POST /api/mcp avec le JWT d'app (veridian jeton prospection, contrat CLI §8)", () => {
  // Seule l'audience annoncée choisit le vérificateur ; la vérification réelle est dans jeton-hub (signatures éprouvées).
  const JETON_APP = `e30.${Buffer.from(JSON.stringify({ aud: "prospection" })).toString("base64url")}.sig`;
  const ORG = "97bca36b-0000-4000-8000-000000000001";
  const reqApp = (corps: unknown, entetes: Record<string, string> = {}) =>
    new NextRequest("https://prospection.test/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${JETON_APP}`, ...entetes },
      body: JSON.stringify(corps),
    });
  const PERSONNE = { hubUserId: "3f1c2b9e-8a7d-4c6b-9e5f-1a2b3c4d5e6f", email: "a@b.fr", clientId: "veridian-cli", tenantId: null, ecriture: true };

  test("aud prospection : vérifié par le jeton d'app, jamais par la porte ; organisation choisie par X-Veridian-Org", async () => {
    verifierApp.mockResolvedValue(PERSONNE);
    findFirst.mockResolvedValue({ id: "u-1", email: "a@b.fr" });
    espace.mockResolvedValue({ id: "t-org" });
    buildCtx.mockResolvedValue({ userId: "u-1", tenantId: "t-org", workspaces: [], isAdmin: false });
    const r = await POST(reqApp(INIT, { "x-veridian-org": ORG.toUpperCase() }));
    expect(r.status).toBe(200);
    expect(verifier).not.toHaveBeenCalled();
    expect(espace).toHaveBeenCalledWith("u-1", ORG);
    expect(vi.mocked(traiter).mock.calls[0][1]).toMatchObject({ porteeLecture: false });
  });

  test("personne hors de l'organisation demandée : 403 tenant_forbidden, aucun outil", async () => {
    verifierApp.mockResolvedValue(PERSONNE);
    findFirst.mockResolvedValue({ id: "u-1", email: "a@b.fr" });
    espace.mockResolvedValue("tenant_forbidden");
    const r = await POST(reqApp(INIT, { "x-veridian-org": ORG }));
    expect(r.status).toBe(403);
    expect(await r.text()).toContain("tenant_forbidden");
    expect(traiter).not.toHaveBeenCalled();
  });

  test("autre audience ou compte de service : refus dit avec son statut", async () => {
    verifierApp.mockRejectedValue(new JetonRefuse("compte de service : données d'espace fermées (hub open)", 403));
    expect((await POST(reqApp(INIT))).status).toBe(403);
    verifierApp.mockRejectedValue(new JetonRefuse("jeton destiné à une autre app"));
    expect((await POST(reqApp(INIT))).status).toBe(401);
    expect(traiter).not.toHaveBeenCalled();
  });

  test("portée lecture seule : les outils reçoivent porteeLecture ; X-Veridian-Org invalide : 400", async () => {
    verifierApp.mockResolvedValue({ ...PERSONNE, ecriture: false });
    findFirst.mockResolvedValue({ id: "u-1", email: "a@b.fr" });
    buildCtx.mockResolvedValue({ userId: "u-1", tenantId: "t-1", workspaces: [], isAdmin: false });
    expect((await POST(reqApp(INIT))).status).toBe(200);
    expect(espace).not.toHaveBeenCalled();
    expect(vi.mocked(traiter).mock.calls[0][1]).toMatchObject({ porteeLecture: true });
    expect((await POST(reqApp(INIT, { "x-veridian-org": "pas-un-uuid" }))).status).toBe(400);
  });
});

describe("POST /api/mcp avec le JWT d'app d'un compte de service d'organisation (contrat CLI §6.5)", () => {
  const JETON_APP = `e30.${Buffer.from(JSON.stringify({ aud: "prospection" })).toString("base64url")}.sig`;
  const ORG = "97bca36b-7881-47ae-83e4-d3e47c4ecebf";
  const SVC = { compte: "5e1f0c3a-1b2c-4d3e-8f4a-5b6c7d8e9f00", org: ORG, ecriture: true, clientId: "svc-1", jti: "j-9", scope: "" };
  const reqApp = (entetes: Record<string, string> = {}) =>
    new NextRequest("https://prospection.test/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${JETON_APP}`, ...entetes },
      body: JSON.stringify(INIT),
    });

  test("agit sur SON espace, avec les droits de l'organisation, signé « compte de service »", async () => {
    verifierApp.mockResolvedValue(SVC);
    tenantFind.mockResolvedValue({ id: "t-org", userId: "u-proprio", status: "active" });
    findFirst.mockResolvedValue({ id: "u-proprio", email: "p@org.fr" });
    buildCtx.mockResolvedValue({ userId: "u-proprio", tenantId: "t-org", workspaces: [], isAdmin: false });
    const r = await POST(reqApp({ "x-veridian-org": ORG }));
    expect(r.status).toBe(200);
    expect(tenantFind).toHaveBeenCalledWith(expect.objectContaining({ where: { hubTenantId: ORG, deletedAt: null } }));
    expect(buildCtx).toHaveBeenCalledWith({ id: "u-proprio", email: "p@org.fr" }, null, "t-org");
    expect(vi.mocked(traiter).mock.calls[0][1]).toMatchObject({ client: "compte de service 5e1f0c3a", porteeLecture: false });
    expect(espace).not.toHaveBeenCalled();
    expect(presence).not.toHaveBeenCalled();
  });

  test("refusé sur une autre organisation que la sienne", async () => {
    verifierApp.mockResolvedValue(SVC);
    // Tout est réglé pour qu'un code qui ne borne pas le service à son organisation le laisse entrer ailleurs.
    findFirst.mockResolvedValue({ id: "u-autre", email: "x@autre.fr" });
    espace.mockResolvedValue({ id: "t-autre" });
    tenantFind.mockResolvedValue({ id: "t-autre", userId: "u-autre", status: "active" });
    buildCtx.mockResolvedValue({ userId: "u-autre", tenantId: "t-autre", workspaces: [], isAdmin: false });
    const r = await POST(reqApp({ "x-veridian-org": "11111111-1111-4111-8111-111111111111" }));
    expect(r.status).toBe(403);
    expect(await r.text()).toContain("tenant_forbidden");
    expect(tenantFind).not.toHaveBeenCalled();
    expect(traiter).not.toHaveBeenCalled();
  });

  test("organisation non reliée, ou suspendue : 403, aucun outil", async () => {
    verifierApp.mockResolvedValue(SVC);
    tenantFind.mockResolvedValue(null);
    expect((await POST(reqApp())).status).toBe(403);
    tenantFind.mockResolvedValue({ id: "t-org", userId: "u-proprio", status: "suspended" });
    const r = await POST(reqApp());
    expect(r.status).toBe(403);
    expect(await r.text()).toContain("tenant_suspended");
    expect(traiter).not.toHaveBeenCalled();
  });
});
