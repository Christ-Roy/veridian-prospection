/**
 * Limites du plan gratuit aux portes d'entrée, côté serveur (audit du 25/12), réglage de prod `fiches:20` :
 *  - POST /api/atlas/[outil] (écran, clé `atl_`) et POST /api/mcp (IA, programme du Hub), mêmes outils, mêmes limites ;
 *  - un compte gratuit, au plan inconnu ou illisible, ne lit aucune coordonnée hors des 20 fiches du jour ;
 *  - aucun filtrage sur le texte d'un email ou d'un téléphone ;
 *  - extraction, SQL et clés API fermés ; membre gelé en lecture seule.
 * Un test qui passe quand la limite est retirée ne prouve rien : chacun a été vu échouer (voir le compte rendu de l'audit).
 */
import { beforeEach, describe, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";

vi.hoisted(() => {
  Object.assign(process.env, { ATLAS_SIMULE: "1", ATLAS_GRATUIT_COORDONNEES: "fiches:20" });
});
const etat = vi.hoisted(() => ({
  plan: "freemium" as string | null,
  avance: false,
  admin: false,
  cle: null as null | { id: string; userId: string; tenantId: string; revoqueeLe: null },
  ctx: null as unknown,
  segment: { id: "9b2d1c3e-4f5a-4b6c-8d7e-0f1a2b3c4d5e", nom: "Segment", version: 1, colonnes: ["nom", "email", "telephone", "site"] },
  filtre: { conditions: [{ champ: "departement", op: "dans", valeur: ["69"] }] } as unknown,
  compteurs: new Map<string, number>(),
}));
vi.mock("@/lib/auth/user-context", () => ({
  getUserContext: async () => etat.ctx,
  buildUserContext: async () => etat.ctx,
  espaceHub: async () => ({ id: "t-1" }),
  resolveInsertWorkspaceId: async () => "w",
  refusSansContexte: async () => new (await import("next/server")).NextResponse(JSON.stringify({ error: "Unauthorized" }), { status: 401 }),
}));
vi.mock("@/lib/rate-limit", () => ({ isRateLimited: vi.fn(() => false) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    tenant: { findUnique: async () => ({ plan: etat.plan, accesAvance: etat.avance, hubTenantId: null }) },
    user: { findUnique: async () => ({ atlasAdmin: etat.admin }), findFirst: async () => ({ id: "u-1", email: "a@b.fr" }) },
    atlasCleApi: { findUnique: async () => etat.cle, count: async () => 0, create: async () => ({ id: "k-1", nom: "Clé", prefixe: "atl_xxxxxxxx", creeLe: new Date() }), update: async () => ({}) },
  },
}));
vi.mock("@/lib/compteurs", () => ({
  minuitParis: async () => new Date("2026-12-24T23:00:00Z"),
  consommer: async (cle: string, _f: Date, n: number, plafond: number) => {
    const t = etat.compteurs.get(cle) ?? 0;
    if (t + n > plafond) return { accepte: false, total: t };
    etat.compteurs.set(cle, t + n);
    return { accepte: true, total: t + n };
  },
  rendre: async (cle: string, _f: Date, n: number) => void etat.compteurs.set(cle, Math.max(0, (etat.compteurs.get(cle) ?? 0) - n)),
  lireCompteur: async (cle: string) => etat.compteurs.get(cle) ?? 0,
}));
vi.mock("@/atlas/presence-ia", () => ({ noterPresence: async () => {} }));
vi.mock("@/lib/mcp/jeton-hub", async (orig) => ({
  ...(await orig<typeof import("@/lib/mcp/jeton-hub")>()),
  verifierJetonHub: async () => ({ hubUserId: "3f1c2b9e-8a7d-4c6b-9e5f-1a2b3c4d5e6f", tenantId: null, clientId: "claude", clientNom: "Claude" }),
}));
vi.mock("@/atlas/segments", async (orig) => ({
  ...(await orig<typeof import("@/atlas/segments")>()),
  lireSegment: async () => etat.segment,
  filtreEffectif: async () => etat.filtre,
  scoringCourant: async () => null,
}));

import { POST as POST_MCP } from "@/app/api/mcp/route";
import { POST } from "@/app/api/atlas/[outil]/route";
import { oublierDroits } from "@/atlas/acces";
import { sourceMarche } from "@/atlas/source";

const COORD = /@entreprise-|0400000000/;
const DEP69 = { conditions: [{ champ: "departement", op: "dans", valeur: ["69"] }] };
const EMAIL_TEXTE = { conditions: [{ champ: "email", op: "contient", valeur: "contact@" }] };
const TEL_TEXTE = { conditions: [{ champ: "telephone", op: "egal", valeur: "0400000000" }] };
const ID = etat.segment.id;

const contexte = (extra: Record<string, unknown> = {}) => ({
  userId: "u-1", email: "a@b.fr", tenantId: "t-1", tenantOwnerId: "u-0", isAdmin: false, activeWorkspaceId: "w",
  workspaces: [{ id: "w", name: "W", slug: "w", role: "member", visibilityScope: "all" }], ...extra,
});
const post = (outil: string, corps: unknown = {}, entetes: Record<string, string> = { "content-type": "application/json" }) =>
  POST(new NextRequest(`https://p.test/api/atlas/${outil}`, { method: "POST", body: JSON.stringify(corps), headers: entetes }), { params: Promise.resolve({ outil }) });
const lire = async (r: Response) => ({ status: r.status, brut: await r.text() });

beforeEach(() => {
  etat.plan = "freemium";
  etat.avance = false;
  etat.admin = false;
  etat.cle = null;
  etat.ctx = contexte();
  etat.filtre = DEP69;
  etat.compteurs.clear();
  oublierDroits();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

/** Les sirens du jeu simulé dont la fiche porte un email : de quoi compter les fiches qui s'ouvrent. */
async function sirensAvecEmail(n: number): Promise<string[]> {
  const trouvees: string[] = [];
  for (let i = 0; trouvees.length < n && i < 4000; i++) {
    const siren = String(900000000 + i);
    if ((await sourceMarche().fiche(siren))?.contact?.email) trouvees.push(siren);
  }
  return trouvees;
}

describe.each([["freemium"], [null], ["plan_inconnu"]])("compte gratuit (plan %s) : /api/atlas/[outil]", (plan) => {
  beforeEach(() => {
    etat.plan = plan;
  });

  test("aucune liste ne rend un email ni un téléphone, colonnes demandées ou segment enregistré", async () => {
    const liste = await lire(await post("explorer_marche", { filtre: DEP69, colonnes: ["nom", "email", "telephone", "site"], par_page: 50 }));
    expect(liste.status).toBe(200);
    expect(liste.brut).not.toMatch(COORD);
    expect(liste.brut).toContain("coordonnees_retirees");
    const rang = await lire(await post("classer_segment", { segment_id: ID, par_page: 50 }));
    expect(rang.status).toBe(200);
    expect(rang.brut).not.toMatch(COORD);
    expect(rang.brut).toContain("coordonnees_retirees");
  });

  test("aucun filtrage sur le texte d'un email ou d'un téléphone : direct, répartition, carte, segment déjà enregistré", async () => {
    for (const [outil, corps] of [
      ["explorer_marche", { filtre: EMAIL_TEXTE }],
      ["explorer_marche", { filtre: TEL_TEXTE }],
      ["repartir_marche", { filtre: EMAIL_TEXTE, champ: "departement" }],
      ["points_carte", { filtre: TEL_TEXTE, departement: "69" }],
      ["creer_segment", { nom: "Contact", filtre: EMAIL_TEXTE }],
    ] as const) {
      const r = await lire(await post(outil, corps));
      expect(r.status, outil).toBe(400);
      expect(r.brut, outil).toMatch(/ne se filtre ici que par « renseigne »/);
    }
    etat.filtre = EMAIL_TEXTE; // filtre enregistré avant : lu, il se refuse aussi
    for (const outil of ["classer_segment", "lire_segment"]) {
      const r = await lire(await post(outil, { segment_id: ID }));
      expect(r.status, outil).toBe(400);
      expect(r.brut, outil).toMatch(/ne se filtre ici que par « renseigne »/);
    }
    // « renseigne » (présent ou non) reste permis : ce n'est pas le texte.
    expect((await post("explorer_marche", { filtre: { conditions: [{ champ: "email", op: "renseigne", valeur: true }] } })).status).toBe(200);
  });

  test("20 fiches distinctes par jour montrent leurs coordonnées, la 21e non ; rouvrir une fiche vue ne recompte pas", async () => {
    const sirens = await sirensAvecEmail(22);
    expect(sirens).toHaveLength(22);
    const voit = async (siren: string) => COORD.test((await lire(await post("fiche_entreprise_atlas", { siren }))).brut);
    const vues: boolean[] = [];
    for (const s of sirens) vues.push(await voit(s));
    expect(vues.filter(Boolean)).toHaveLength(20);
    expect(vues.slice(0, 20).every(Boolean)).toBe(true);
    expect(await voit(sirens[0])).toBe(true);
    const masquee = await lire(await post("fiche_entreprise_atlas", { siren: sirens[21] }));
    expect(masquee.status).toBe(200);
    expect(masquee.brut).toContain("identite");
    expect(masquee.brut).toMatch(/réservés aux plans payants/);
  });

  test("extraction, export, SQL, clés API : refusés", async () => {
    const ex = await lire(await post("extraire_segment", { segment_id: ID }));
    expect(ex.status).toBe(400);
    expect(ex.brut).toMatch(/réservée aux plans payants/);
    expect(ex.brut).not.toMatch(COORD);
    for (const outil of ["requete_sql", "schema_odh", "lister_cles_api", "creer_cle_api", "revoquer_cle_api", "accorder_acces_avance", "lister_acces_avances"]) {
      expect((await post(outil, { requete: "SELECT 1", nom: "k", cle_id: ID, email: "a@b.fr", actif: true })).status, outil).toBe(404);
    }
    const lien = await lire(await post("preparer_export", { segment_id: ID }));
    expect(lien.status).toBe(200);
    expect(JSON.parse(lien.brut)).toMatchObject({ autorise: false });
    expect(lien.brut).not.toMatch(/api\/atlas\/export\?/);
  });

  test("vérification de listes : 50 SIREN par jour au plus", async () => {
    const sirens = Array.from({ length: 60 }, (_, i) => String(900000000 + i));
    expect((await post("verifier_entreprises", { sirens })).status).toBe(400);
    expect((await post("verifier_entreprises", { sirens: sirens.slice(0, 50) })).status).toBe(200);
    expect((await post("verifier_entreprises", { sirens: sirens.slice(0, 1) })).status).toBe(400);
  });
});

describe("témoins : le harnais voit les coordonnées quand le plan les permet", () => {
  test("plan payant : liste, filtre texte et fiche ouvrent les coordonnées", async () => {
    etat.plan = "pro";
    expect((await lire(await post("explorer_marche", { filtre: DEP69, colonnes: ["nom", "email", "telephone"], par_page: 50 }))).brut).toMatch(COORD);
    expect((await lire(await post("classer_segment", { segment_id: ID, par_page: 50 }))).brut).toMatch(COORD);
    expect((await post("explorer_marche", { filtre: EMAIL_TEXTE })).status).toBe(200);
  });
});

describe("clé API atl_", () => {
  test("clé inconnue, mal formée ou d'un espace sans accès avancé : 401, la session n'est jamais prise à la place", async () => {
    const avec = (authorization: string) => post("explorer_marche", { filtre: DEP69 }, { "content-type": "application/json", authorization });
    expect((await avec(`Bearer atl_${"a".repeat(40)}`)).status).toBe(401);
    expect((await avec("Bearer pas_une_cle")).status).toBe(401);
    etat.cle = { id: "k-1", userId: "u-1", tenantId: "t-1", revoqueeLe: null };
    etat.avance = false;
    oublierDroits();
    const r = await avec(`Bearer atl_${"a".repeat(40)}`);
    expect(r.status).toBe(401);
    expect(await r.text()).toMatch(/espace sans accès avancé/);
  });
});

describe("membre gelé ou espace suspendu : lecture seule, accès avancé et rôle d'administrateur compris", () => {
  test("402 sur toute écriture et sur l'extraction ; la lecture reste servie", async () => {
    etat.plan = "pro";
    etat.avance = true;
    etat.admin = true;
    etat.ctx = contexte({ isAdmin: true, lectureSeule: "member_frozen" });
    for (const [outil, corps] of [
      ["creer_cle_api", { nom: "k" }],
      ["revoquer_cle_api", { cle_id: ID }],
      ["accorder_acces_avance", { email: "a@b.fr", actif: true }],
      ["extraire_segment", { segment_id: ID }],
      ["creer_segment", { nom: "x", filtre: DEP69 }],
    ] as const) {
      const r = await lire(await post(outil, corps));
      expect(r.status, outil).toBe(402);
      expect(r.brut, outil).toContain("member_frozen");
    }
    expect((await post("explorer_marche", { filtre: DEP69, par_page: 1 })).status).toBe(200);
  });
});

describe("POST /api/mcp (IA, programme du Hub)", () => {
  const mcp = async (outil: string, args: Record<string, unknown>, entetes: Record<string, string> = {}) => {
    const r = await POST_MCP(
      new NextRequest("https://p.test/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer x.y.z", ...entetes },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: outil, arguments: args } }),
      }),
    );
    return lire(r);
  };

  test("gratuit : liste sans coordonnées, filtre sur le texte refusé, extraction refusée ; la 21e fiche masquée", async () => {
    const l = await mcp("explorer_marche", { filtre: DEP69, colonnes: ["nom", "email", "telephone"], par_page: 50 });
    expect(l.status).toBe(200);
    expect(l.brut).not.toMatch(COORD);
    expect(l.brut).toContain("coordonnees_retirees");
    expect((await mcp("explorer_marche", { filtre: EMAIL_TEXTE })).brut).toMatch(/ne se filtre ici que par/);
    expect((await mcp("extraire_segment", { segment_id: ID })).brut).toMatch(/réservée aux plans payants/);
    const sirens = await sirensAvecEmail(21);
    const vues: boolean[] = [];
    for (const s of sirens) vues.push(COORD.test((await mcp("fiche_entreprise_atlas", { siren: s })).brut));
    expect(vues.filter(Boolean)).toHaveLength(20);
    expect(vues[20]).toBe(false);
  });

  test("gratuit, en programme : mêmes refus, jamais une coordonnée même sur les 20 fiches", async () => {
    const sirens = await sirensAvecEmail(1);
    const p = { "x-veridian-mcp-appel": "programme" };
    expect((await mcp("fiche_entreprise_atlas", { siren: sirens[0] }, p)).brut).not.toMatch(COORD);
    expect((await mcp("explorer_marche", { filtre: DEP69, colonnes: ["nom", "email"] }, p)).brut).toMatch(/Colonne refusée ici/);
    expect((await mcp("extraire_segment", { segment_id: ID }, p)).brut).toMatch(/réservée aux plans payants/);
  });

  test("gratuit : requête SQL, clés API et accès avancé n'existent pas pour lui", async () => {
    for (const outil of ["requete_sql", "schema_odh", "creer_cle_api", "lister_cles_api", "accorder_acces_avance"]) {
      expect((await mcp(outil, { requete: "SELECT 1", nom: "k" })).brut, outil).toMatch(/outil inconnu/);
    }
  });

  test("témoin : plan payant, la fiche rend ses coordonnées (le harnais voit ce qu'il doit voir)", async () => {
    etat.plan = "pro";
    const [siren] = await sirensAvecEmail(1);
    expect((await mcp("fiche_entreprise_atlas", { siren })).brut).toMatch(COORD);
  });
});
