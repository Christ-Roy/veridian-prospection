/**
 * Limites du plan gratuit sur les deux routes de fichier (audit du 25/12) :
 *  - GET /api/atlas/export : plans payants seulement, jamais une lecture d'ODH ni une réservation de quota pour un gratuit, un plan
 *    inconnu ou illisible, un membre gelé ;
 *  - GET /api/atlas/rapport : ouvert à tous les plans (des comptes, aucune coordonnée) MAIS sans compter sur le texte d'un email ou
 *    d'un téléphone pour un compte gratuit : un filtre de segment enregistré avant la fin d'un plan payant ne devient pas un oracle.
 */
import { beforeEach, describe, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";

vi.hoisted(() => {
  Object.assign(process.env, { ATLAS_SIMULE: "1", ATLAS_GRATUIT_COORDONNEES: "fiches:20" });
});
const ID = vi.hoisted(() => "9b2d1c3e-4f5a-4b6c-8d7e-0f1a2b3c4d5e");
const m = vi.hoisted(() => ({
  ctx: null as unknown,
  plan: "freemium" as string | null | undefined,
  tenantNul: false,
  filtre: { conditions: [] } as unknown,
  apercu: vi.fn(),
  reserver: vi.fn(),
  compter: vi.fn(),
}));
vi.mock("@/lib/auth/user-context", () => ({ getUserContext: async () => m.ctx, refusSansContexte: async () => new (await import("next/server")).NextResponse(JSON.stringify({ error: "Unauthorized" }), { status: 401 }) }));
vi.mock("@/lib/rate-limit", () => ({ isRateLimited: vi.fn(() => false) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    tenant: { findUnique: async () => (m.tenantNul ? null : { plan: m.plan, accesAvance: false }) },
    user: { findUnique: async () => ({ atlasAdmin: false }) },
  },
}));
vi.mock("@/atlas/extraction", async (orig) => ({ ...(await orig<typeof import("@/atlas/extraction")>()), reserverExport: m.reserver }));
vi.mock("@/atlas/clients", () => ({
  avecClients: async (_t: string, f: () => unknown) => f(),
  penetration: async () => ({ clients_importes: 0, clients_dans_le_marche: 0, taux_pct: null, lignes: [] }),
}));
vi.mock("@/atlas/segments", async (orig) => ({
  ...(await orig<typeof import("@/atlas/segments")>()),
  lireSegment: async () => ({ id: ID, nom: "Segment", version: 1, colonnes: ["taille"] }),
  filtreEffectif: async () => m.filtre,
  scoringCourant: async () => null,
}));
vi.mock("@/atlas/source", async (orig) => {
  const o = await orig<typeof import("@/atlas/source")>();
  return {
    ...o,
    sourceMarche: () => {
      const s = o.sourceMarche();
      return new Proxy(s, { get: (t, k) => (k === "apercu" ? m.apercu : k === "compter" ? (...a: unknown[]) => (m.compter(...a), (t as never as Record<string, (...x: unknown[]) => unknown>).compter(...a)) : Reflect.get(t, k)) });
    },
  };
});

import { GET as EXPORT } from "@/app/api/atlas/export/route";
import { GET as RAPPORT } from "@/app/api/atlas/rapport/route";
import { oublierDroits } from "@/atlas/acces";

const ctx = (extra: Record<string, unknown> = {}) => ({ userId: "u-1", email: "a@b.fr", tenantId: "t-1", workspaces: [], isAdmin: true, ...extra });
const get = (route: typeof EXPORT, chemin: string) => route(new NextRequest(`https://p.test/api/atlas/${chemin}`));
const EMAIL_TEXTE = { conditions: [{ champ: "email", op: "contient", valeur: "contact@" }] };

beforeEach(() => {
  m.ctx = ctx();
  m.plan = "freemium";
  m.tenantNul = false;
  m.filtre = { conditions: [{ champ: "departement", op: "dans", valeur: ["69"] }] };
  m.apercu.mockReset().mockResolvedValue({ colonnes: ["siren", "nom"], lignes: [{ siren: "900000001", nom: "A" }] });
  m.reserver.mockReset().mockResolvedValue({ taille: 5000, reste: 5000, ajuster: async () => ({}), annuler: async () => ({}) });
  m.compter.mockReset();
  oublierDroits();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/atlas/export", () => {
  test.each([["freemium"], [null], [undefined], [""], ["plan_inconnu"], ["constructor"], ["toString"], ["__proto__"]])("plan %j : 402, ODH n'est pas lu, rien n'est réservé", async (plan) => {
    m.plan = plan as string | null;
    const r = await get(EXPORT, `export?segment_id=${ID}&format=csv`);
    expect(r.status).toBe(402);
    expect(((await r.json()) as { error: string }).error).toBe("export_reserve_plan_payant");
    expect(m.apercu).not.toHaveBeenCalled();
    expect(m.reserver).not.toHaveBeenCalled();
  });

  test("espace sans ligne en base : 402 aussi", async () => {
    m.tenantNul = true;
    expect((await get(EXPORT, `export?segment_id=${ID}`)).status).toBe(402);
    expect(m.apercu).not.toHaveBeenCalled();
  });

  test("membre gelé ou espace suspendu : 402 même en plan payant, rien n'est lu", async () => {
    m.plan = "pro";
    for (const lectureSeule of ["member_frozen", "workspace_suspended"]) {
      m.ctx = ctx({ lectureSeule });
      const r = await get(EXPORT, `export?segment_id=${ID}&format=xlsx`);
      expect(r.status, lectureSeule).toBe(402);
      expect(((await r.json()) as { error: string }).error).toBe(lectureSeule);
    }
    expect(m.apercu).not.toHaveBeenCalled();
    expect(m.reserver).not.toHaveBeenCalled();
  });

  test("témoin : plan payant, le fichier est servi", async () => {
    m.plan = "pro";
    expect((await get(EXPORT, `export?segment_id=${ID}&format=csv`)).status).toBe(200);
    expect(m.apercu).toHaveBeenCalled();
  });
});

describe("GET /api/atlas/rapport", () => {
  test.each([["freemium"], [null], ["plan_inconnu"]])("plan %j : un segment au filtre sur le texte d'un email n'est pas compté (400), un segment ordinaire s'ouvre", async (plan) => {
    m.plan = plan as string | null;
    expect((await get(RAPPORT, `rapport?segment_id=${ID}`)).status).toBe(200);
    m.compter.mockClear();
    m.filtre = EMAIL_TEXTE;
    const r = await get(RAPPORT, `rapport?segment_id=${ID}`);
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toMatch(/ne se filtre ici que par « renseigne »/);
    m.filtre = { conditions: [{ champ: "telephone", op: "egal", valeur: "0400000000" }] };
    expect((await get(RAPPORT, `rapport?segment_id=${ID}`)).status).toBe(400);
  });

  test("témoin : plan payant, le même segment s'ouvre en PDF (le refus d'au-dessus tient donc au plan)", async () => {
    m.plan = "pro";
    m.filtre = EMAIL_TEXTE;
    const r = await get(RAPPORT, `rapport?segment_id=${ID}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/pdf");
    expect(m.compter).toHaveBeenCalled();
  });
});
