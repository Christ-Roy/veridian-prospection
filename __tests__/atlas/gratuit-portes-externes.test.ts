/**
 * Limites du plan gratuit aux portes qui sortent des coordonnées vers une autre application (audit du 25/12) :
 *  - les six gestes d'envoi vers le CRM et Mail (liaisons) : plan payant, avant toute autre chose, jamais un jeton demandé ;
 *  - l'action « enrichir » du CRM (jeton d'action du Hub) : sans plan payant, aucune coordonnée, seulement ce qui est masqué ;
 *  - la route des liaisons : un membre gelé reçoit 402 et rien ne part.
 */
import { beforeEach, describe, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";

vi.hoisted(() => {
  Object.assign(process.env, { ATLAS_SIMULE: "1", ATLAS_LIAISONS: "crm=*;notifuse=*" });
});
const m = vi.hoisted(() => ({ ctx: null as unknown, poignee: vi.fn(async () => null as string | null), jeton: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/liaisons/poignee", () => ({ poigneeDe: m.poignee, oublierPoignee: async () => {} }));
vi.mock("@/lib/liaisons/hub", () => ({ demanderJeton: m.jeton, etatDesPaires: async () => null }));
vi.mock("@/lib/auth/user-context", () => ({ getUserContext: async () => m.ctx }));
vi.mock("@/lib/rate-limit", () => ({ isRateLimited: vi.fn(() => false) }));
vi.mock("@/lib/liaisons/session", () => ({ sessionId: async () => "s-1" }));

import * as li from "@/atlas/liaisons";
import { ACTIONS } from "@/atlas/actions";
import { sourceMarche } from "@/atlas/source";
import { POST } from "@/app/api/liaisons/[action]/route";

const GESTE = "9b2d1c3e-4f5a-4b6c-8d7e-0f1a2b3c4d5e";
const SEGMENT = "0c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f";
const ctx = (extra: Record<string, unknown> = {}) => ({
  userId: "u-1", email: "a@b.fr", tenantId: "t-1", tenantOwnerId: "u-1", isAdmin: true, activeWorkspaceId: "w",
  workspaces: [{ id: "w", name: "W", slug: "w", role: "admin", visibilityScope: "all" }], ...extra,
});
const appel = (payant: boolean): li.Appel => ({ ctx: ctx() as never, sessionId: "s-1", hubTenantId: "hub-1", payant });

const GESTES: [string, (a: li.Appel) => Promise<unknown>][] = [
  ["crm-fiche", (a) => li.ficheVersCrm(a, { geste: GESTE, siren: "900000001" })],
  ["crm-segment", (a) => li.segmentVersCrm(a, { geste: GESTE, segmentId: SEGMENT })],
  ["mail-listes", (a) => li.listesMail(a)],
  ["mail-creer-liste", (a) => li.creerListeMail(a, { geste: GESTE, nom: "Liste" })],
  ["mail-fiche", (a) => li.ficheVersMail(a, { geste: GESTE, siren: "900000001", listeId: "liste1", simulation: false })],
  ["mail-segment", (a) => li.segmentVersMail(a, { geste: GESTE, segmentId: SEGMENT, listeId: "liste1", curseur: null, simulation: false })],
];

beforeEach(() => {
  m.jeton.mockReset();
  m.poignee.mockReset().mockResolvedValue(null);
  m.ctx = ctx();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("liaisons vers le CRM et Mail", () => {
  test.each(GESTES)("%s : un compte gratuit est refusé (plan) avant tout appel au Hub", async (_nom, geste) => {
    await expect(geste(appel(false))).rejects.toMatchObject({ code: "plan", statut: 402 });
    expect(m.poignee).not.toHaveBeenCalled();
    expect(m.jeton).not.toHaveBeenCalled();
  });

  test.each(GESTES)("%s : témoin, un plan payant passe la porte du plan (il s'arrête plus loin, sans connexion Veridian)", async (_nom, geste) => {
    await expect(geste(appel(true))).rejects.toMatchObject({ code: "rebond" });
  });

  test("l'état des liaisons dit « gratuit » aux écrans", async () => {
    expect((await li.etatLiaisons(appel(false))).payant).toBe(false);
  });
});

describe("liaisons : membre gelé", () => {
  const post = (action: string, corps: unknown) =>
    POST(new NextRequest(`https://p.test/api/liaisons/${action}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corps) }), { params: Promise.resolve({ action }) });

  test("402, aucun envoi n'est tenté, pour chaque geste", async () => {
    m.ctx = ctx({ lectureSeule: "member_frozen" });
    const corps: Record<string, unknown> = {
      "crm-fiche": { geste: GESTE, siren: "900000001" },
      "crm-segment": { geste: GESTE, segmentId: SEGMENT },
      "mail-listes": {},
      "mail-creer-liste": { geste: GESTE, nom: "L" },
      "mail-fiche": { geste: GESTE, siren: "900000001", listeId: "l1", simulation: false },
      "mail-segment": { geste: GESTE, segmentId: SEGMENT, listeId: "l1", simulation: false },
    };
    for (const [action, c] of Object.entries(corps)) {
      const r = await post(action, c);
      expect(r.status, action).toBe(402);
      expect(((await r.json()) as { code: string }).code, action).toBe("member_frozen");
    }
    expect(m.poignee).not.toHaveBeenCalled();
  });
});

describe("action « enrichir » du CRM", () => {
  const enrichir = ACTIONS["entreprises.enrichir"];
  const COORD = /@entreprise-|0400000000/;
  const jouer = (plan: string | null, siren: string) => enrichir.run({ siren } as never, { ctx: ctx() as never, app: "crm", plan, cle: "cle-1234567" });

  test.each([["freemium"], [null], ["plan_inconnu"], ["constructor"]])("plan %s : aucune coordonnée, seulement ce qui est masqué", async (plan) => {
    const [l] = (await sourceMarche().apercu({ conditions: [{ champ: "email_envoyable", op: "est", valeur: true }] }, { colonnes: ["email", "telephone"], page: 1, parPage: 1 })).lignes;
    const r = await jouer(plan, String(l.siren));
    expect(JSON.stringify(r)).not.toMatch(COORD);
    expect(r).toMatchObject({ coordonnees: "plan", masque: expect.arrayContaining(["email"]) });
    expect(r).not.toHaveProperty("contact");
  });
});
