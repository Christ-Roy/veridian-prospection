/**
 * Sessions ouvertes par l'OIDC du Hub (VER-275) : la déconnexion back-channel les tue, même si le cookie vit encore.
 */
import { beforeEach, describe, expect, test, vi } from "vitest";

const m = vi.hoisted(() => ({
  user: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  sessionHub: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
  workspaceMember: { findMany: vi.fn() },
  tenant: { findFirst: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: m }));

import { applyActiveUser, invalidateActiveUser } from "@/lib/auth/active-user";
import { NextResponse } from "next/server";

import { indiceDeconnexion, invaliderRevocation, ouvrirSession, revoquerPourLogout, sessionVivante, trouverCompte } from "@/lib/auth/session-hub";

const SID = "11111111-1111-4111-8111-111111111111";
const SUB = "22222222-2222-4222-8222-222222222222";
const futur = () => new Date(Date.now() + 3600_000);

beforeEach(() => {
  vi.clearAllMocks();
  invaliderRevocation(SID);
  invalidateActiveUser("u1");
  m.user.findFirst.mockResolvedValue({ email: "a@x.fr", name: "A", sessionsValidAfter: null });
});

describe("session OIDC dans le contrôle de chaque requête", () => {
  test("vivante : la session garde son utilisateur", async () => {
    m.sessionHub.findUnique.mockResolvedValue({ revoqueeLe: null, expireLe: futur() });
    expect((await applyActiveUser({ user: { email: "a@x.fr" } }, "u1", Date.now(), SID)).user).toBeDefined();
  });
  test("révoquée par le Hub : plus d'utilisateur, donc 401", async () => {
    m.sessionHub.findUnique.mockResolvedValue({ revoqueeLe: new Date(), expireLe: futur() });
    expect((await applyActiveUser({ user: { email: "a@x.fr" } }, "u1", Date.now(), SID)).user).toBeUndefined();
  });
  test("ligne absente : fermée par défaut", async () => {
    m.sessionHub.findUnique.mockResolvedValue(null);
    expect(await sessionVivante(SID)).toBe(false);
  });
  test("session d'avant l'OIDC (sans sid OIDC) : la table n'est pas lue", async () => {
    await applyActiveUser({ user: { email: "a@x.fr" } }, "u1", Date.now());
    expect(m.sessionHub.findUnique).not.toHaveBeenCalled();
  });
});

describe("déconnexion back-channel", () => {
  test("par sid : seules ses sessions", async () => {
    m.sessionHub.findMany.mockResolvedValue([{ sid: SID }]);
    m.sessionHub.updateMany.mockResolvedValue({ count: 1 });
    expect(await revoquerPourLogout({ sid: "hub-sid" })).toEqual({ sids: [SID], compte: false });
    expect(m.sessionHub.updateMany.mock.calls[0][0].where).toEqual({ hubSid: "hub-sid", revoqueeLe: null });
    expect(m.user.update).not.toHaveBeenCalled();
  });
  test("par sub seul : toutes les sessions du compte, anciennes comprises", async () => {
    m.user.findFirst.mockResolvedValue({ id: "u1" });
    m.sessionHub.findMany.mockResolvedValue([]);
    m.sessionHub.updateMany.mockResolvedValue({ count: 0 });
    expect(await revoquerPourLogout({ sub: SUB })).toEqual({ sids: [], compte: true });
    expect(m.user.update.mock.calls[0][0].data.sessionsValidAfter).toBeInstanceOf(Date);
  });
});

describe("compte retrouvé, jamais créé", () => {
  const c = { sub: SUB, email: "a@x.fr", emailVerifie: true };
  test("sub non UUID : refus", async () => {
    expect(await trouverCompte({ ...c, sub: "cuid123" })).toEqual({ ok: false, motif: "sub_invalide" });
  });
  test("inconnu : refus, aucune création", async () => {
    m.user.findFirst.mockResolvedValue(null);
    expect(await trouverCompte(c)).toEqual({ ok: false, motif: "inconnu" });
  });
  test("adresse non prouvée : pas de rattachement par l'adresse", async () => {
    m.user.findFirst.mockResolvedValueOnce(null);
    expect(await trouverCompte({ ...c, emailVerifie: false })).toEqual({ ok: false, motif: "inconnu" });
    expect(m.user.findFirst).toHaveBeenCalledTimes(1);
  });
  test("relié à une autre identité du Hub : refus", async () => {
    m.user.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "u1", hubUserId: "33333333-3333-4333-8333-333333333333" });
    expect(await trouverCompte(c)).toEqual({ ok: false, motif: "conflit" });
  });
  test("relié, avec un espace : entre", async () => {
    m.user.findFirst.mockResolvedValue({ id: "u1", hubUserId: SUB });
    m.workspaceMember.findMany.mockResolvedValue([]);
    m.tenant.findFirst.mockResolvedValue({ id: "t1" });
    expect(await trouverCompte(c)).toEqual({ ok: true, userId: "u1" });
  });
  test("sans espace actif : refus", async () => {
    m.user.findFirst.mockResolvedValue({ id: "u1", hubUserId: SUB });
    m.workspaceMember.findMany.mockResolvedValue([]);
    m.tenant.findFirst.mockResolvedValue(null);
    expect(await trouverCompte(c)).toEqual({ ok: false, motif: "sans_espace" });
  });
});

describe("id_token gardé pour la fin de session sans écran (id_token_hint)", () => {
  test("stocké chiffré, relu pour SA session seulement, jamais dans le cookie", async () => {
    vi.stubEnv("AUTH_SECRET", "secret-de-session-epreuve-0123456789");
    const ID = "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.signature-du-hub";
    m.user.findFirst.mockResolvedValue({ id: "u1", email: "a@x.fr", name: null, image: null });
    m.sessionHub.create.mockResolvedValue({});
    const r = NextResponse.redirect("https://prospection.app.veridian.site/");
    const sid = await ouvrirSession(r, "u1", "hub-sid", ID);
    const stocke = m.sessionHub.create.mock.calls[0][0].data.idToken as string;
    expect(stocke).toBeTruthy();
    expect(stocke).not.toContain(ID);
    expect(r.headers.get("set-cookie") ?? "").not.toContain(ID);
    m.sessionHub.findUnique.mockResolvedValue({ idToken: stocke });
    expect(await indiceDeconnexion(sid)).toBe(ID);
    expect(await indiceDeconnexion(SID)).toBeNull(); // recopié sur une autre session : illisible
    m.sessionHub.findUnique.mockResolvedValue({ idToken: null });
    expect(await indiceDeconnexion(sid)).toBeNull();
    expect(await indiceDeconnexion("pas-un-uuid")).toBeNull();
    vi.unstubAllEnvs();
  });
});
