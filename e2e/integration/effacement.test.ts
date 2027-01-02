/** Effacement d'un espace et d'une personne (CONTRAT-HUB §5.8.7). Vraies routes, vraie signature, vraie base. Exige DATABASE_URL. */
import { createHmac, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, expect, test, vi } from "vitest";

const SECRET = vi.hoisted(() => {
  Object.assign(process.env, { APP_URL: "http://localhost:3000", AUTH_SECRET: "secret-de-session-epreuve-0123456789" });
  return (process.env.HUB_API_SECRET = "secret-epreuve-effacement-0123456789");
});
vi.mock("@/lib/auth-config", () => ({ auth: async () => null }));

import { POST as synchroniser } from "@/app/api/hub/users/sync/route";
import { POST as provisionner } from "@/app/api/tenants/provision/route";
import { POST as retablir } from "@/app/api/tenants/[id]/restore/route";
import { POST as supprimer } from "@/app/api/tenants/[id]/soft-delete/route";
import { effacerEchus, planifierEffacements } from "@/lib/hub/effacement";
import { prisma } from "@/lib/prisma";

const JOUR = 86_400_000;
const utilisateurs: string[] = [];
const espaces: string[] = [];
let hub: string, org: string, email: string;
type Reponse = { s: number; j: Record<string, unknown> };
async function poster(route: (r: NextRequest, p: never) => Promise<Response>, chemin: string, corps: object, id = ""): Promise<Reponse> {
  const c = JSON.stringify(corps), ts = String(Date.now());
  const r = await route(new NextRequest(`https://x${chemin}`, { method: "POST", body: c, headers: { "content-type": "application/json", "x-veridian-timestamp": ts, "x-veridian-hub-signature": createHmac("sha256", SECRET).update(`${ts}.${c}`).digest("hex") } }), { params: Promise.resolve({ id }) } as never);
  return { s: r.status, j: await r.json() };
}
async function ouvrir(o: object = {}) {
  const r = await poster(provisionner as never, "/api/tenants/provision", { email, user_id: hub, hub_tenant_id: org, plan: "pro", name: "Boulangerie", email_proven: true, ...o });
  if (r.s === 200) { espaces.push(r.j.tenant_id as string); utilisateurs.push(r.j.user_id as string); }
  return r;
}
const PASSE = () => new Date().toISOString();
const DANS = (j: number) => new Date(Date.now() + j * JOUR).toISOString();
const retirer = (corps: object, id = org) => poster(supprimer as never, `/api/tenants/${id}/soft-delete`, corps, id);
const IMMEDIAT = () => ({ effacement: "immediat", cause: "compte_efface", purge_eligible_at: PASSE() });
const DIFFERE = (j = 30) => ({ effacement: "differe", cause: "espace_supprime", purge_eligible_at: DANS(j) });
const ligne = (id: string) => prisma.tenant.findUniqueOrThrow({ where: { id } });
async function remplir(tenantId: string) {
  await prisma.atlasSegment.create({ data: { tenantId, nom: "S", versions: { create: { numero: 1, filtre: {}, auteur: "h" } } } });
  await prisma.atlasClient.create({ data: { tenantId, siren: "552032534", ajoutePar: "h" } });
  await prisma.atlasCorbeille.create({ data: { tenantId, auteur: "h", nature: "note", nombre: 1, contenu: {} } });
}
const contenu = async (tenantId: string) => (await Promise.all([prisma.atlasSegment.count({ where: { tenantId } }), prisma.atlasClient.count({ where: { tenantId } }), prisma.atlasCorbeille.count({ where: { tenantId } }), prisma.workspace.count({ where: { tenantId } })])).join();

beforeEach(() => {
  hub = randomUUID();
  org = randomUUID();
  email = `eff-${randomUUID().slice(0, 8)}@exemple.invalid`;
});
afterAll(async () => {
  const ou = { where: { tenantId: { in: espaces } } };
  await prisma.atlasSegment.deleteMany(ou);
  await prisma.atlasClient.deleteMany(ou);
  await prisma.atlasCorbeille.deleteMany(ou);
  await prisma.workspace.deleteMany(ou);
  await prisma.planHistory.deleteMany(ou);
  await prisma.tenant.deleteMany({ where: { id: { in: espaces } } });
  await prisma.user.deleteMany({ where: { id: { in: utilisateurs } } });
  await prisma.$disconnect();
});

test("sans les champs : comme avant, et jamais effacé à l'échéance", async () => {
  const t = (await ouvrir()).j.tenant_id as string;
  await remplir(t);
  const r = await retirer({ purge_eligible_at: PASSE() });
  expect(r).toMatchObject({ s: 200, j: { previous_status: "active" } });
  expect(r.j).not.toHaveProperty("deleted");
  await effacerEchus(new Date(Date.now() + 400 * JOUR));
  expect(await contenu(t)).toBe("1,1,1,1");
  expect((await ligne(t)).purgedAt).toBeNull();
  // Le signal arrive ensuite : là, l'espace part.
  expect(await retirer(IMMEDIAT())).toMatchObject({ s: 200, j: { deleted: true, purged: true } });
  expect(await contenu(t)).toBe("0,0,0,0");
});

test("couple hors contrat : 400, rien d'écrit", async () => {
  const t = (await ouvrir()).j.tenant_id as string;
  for (const x of [{ effacement: "immediat", cause: "espace_supprime" }, { effacement: "differe", cause: "compte_efface" }, { effacement: "immediat" }, { cause: "compte_efface" }, { effacement: "tout", cause: "toString" }]) {
    expect(await retirer({ ...x, purge_eligible_at: PASSE() })).toMatchObject({ s: 400, j: { error: "invalid_payload" } });
  }
  expect((await ligne(t)).deletedAt).toBeNull();
});

test("immédiat : tout part dans l'appel, la ligne reste sans rien de personnel ; un renvoi trouve « déjà absent »", async () => {
  const t = (await ouvrir()).j.tenant_id as string;
  await remplir(t);
  const r = await retirer(IMMEDIAT());
  expect(r).toMatchObject({ s: 200, j: { tenant_id: t, deleted: true, purged: true } });
  expect(Math.abs(Date.parse(r.j.efface_le as string) - Date.now())).toBeLessThan(60_000);
  expect(await contenu(t)).toBe("0,0,0,0");
  const l = await ligne(t);
  expect(l).toMatchObject({ status: "deleted", hubTenantId: null, plan: null });
  expect(JSON.stringify(l)).not.toMatch(new RegExp(`Boulangerie|${email.split("@")[0]}`));
  expect((await retirer(IMMEDIAT())).s).toBe(404);
  expect(await retirer(IMMEDIAT(), t)).toMatchObject({ s: 200, j: { deleted: true, efface_le: r.j.efface_le } });
  expect((await poster(retablir as never, `/api/tenants/${t}/restore`, {}, t)).s).toBe(404);
});

test("différé : 30 jours au moins, même réponse au renvoi, rétabli dans l'état d'avant, même bien après ; l'échéance n'efface que si on l'allume", async () => {
  const t = (await ouvrir()).j.tenant_id as string;
  await remplir(t);
  const r = await retirer(DIFFERE(5));
  expect(r).toMatchObject({ s: 200, j: { deleted: true, purged: false } });
  const reste = (Date.parse(r.j.purge_eligible_at as string) - Date.now()) / JOUR;
  expect(reste).toBeGreaterThan(29.9);
  expect(reste).toBeLessThanOrEqual(30);
  expect(r.j).not.toHaveProperty("efface_le");
  expect((await retirer(DIFFERE(40))).j.purge_eligible_at).toBe(r.j.purge_eligible_at);
  // Trente jours passés : toujours là, toujours rétablissable.
  await prisma.tenant.update({ where: { id: t }, data: { purgeEligibleAt: new Date(Date.now() - JOUR) } });
  expect(await poster(retablir as never, `/api/tenants/${org}/restore`, {}, org)).toMatchObject({ s: 200, j: { new_status: "active" } });
  expect(await ligne(t)).toMatchObject({ status: "active", deletedAt: null, purgeEligibleAt: null });
  // Éteinte : aucun passage n'est même programmé.
  const horloge = vi.spyOn(globalThis, "setInterval");
  planifierEffacements();
  expect(horloge).not.toHaveBeenCalled();
  horloge.mockRestore();
  // Allumée un jour. Rétabli : l'ancienne échéance ne vaut plus.
  await effacerEchus(new Date(Date.now() + 31 * JOUR));
  expect(await contenu(t)).toBe("1,1,1,1");
  await retirer(DIFFERE());
  await effacerEchus(new Date(Date.now() + 29 * JOUR));
  expect(await contenu(t)).toBe("1,1,1,1");
  await Promise.all([effacerEchus(new Date(Date.now() + 31 * JOUR)), effacerEchus(new Date(Date.now() + 31 * JOUR))]);
  expect(await contenu(t)).toBe("0,0,0,0");
  expect((await ligne(t)).purgedAt).not.toBeNull();
});

test("espace neuf ouvert pendant les 30 jours : l'ancien ne revient pas par-dessus ; la personne part : les deux s'effacent", async () => {
  const a = (await ouvrir()).j.tenant_id as string;
  await remplir(a);
  await retirer(DIFFERE());
  const b = (await ouvrir()).j.tenant_id as string;
  expect(b).not.toBe(a);
  for (const id of [org, a]) expect(await poster(retablir as never, `/api/tenants/${id}/restore`, {}, id)).toMatchObject({ s: 409, j: { error: "espace_remplace" } });
  expect((await ligne(b)).deletedAt).toBeNull();
  await remplir(b);
  await retirer(IMMEDIAT());
  expect([await contenu(a), await contenu(b)]).toEqual(["0,0,0,0", "0,0,0,0"]);
});

test("espace partagé : refus, rien d'effacé ; l'autre membre parti, il s'efface", async () => {
  const r = await ouvrir();
  const t = r.j.tenant_id as string;
  await remplir(t);
  const autre = await prisma.user.create({ data: { email: `autre-${email}` } });
  utilisateurs.push(autre.id);
  await prisma.workspaceMember.create({ data: { workspaceId: r.j.workspace_id as string, userId: autre.id, role: "member" } });
  expect(await retirer(IMMEDIAT())).toMatchObject({ s: 409, j: { error: "espace_partage" } });
  expect(await contenu(t)).toBe("1,1,1,1");
  expect((await ligne(t)).deletedAt).toBeNull();
  await prisma.user.update({ where: { id: autre.id }, data: { deletedAt: new Date() } });
  expect((await retirer(IMMEDIAT())).s).toBe(200);
  expect(await contenu(t)).toBe("0,0,0,0");
});

test("personne effacée : ses fils et ses clés partent, l'espace des autres garde tout ; rejouable ; sans `cause`, rien de plus qu'avant", async () => {
  const t = (await ouvrir()).j.tenant_id as string;
  await remplir(t);
  const h = randomUUID();
  const u = await prisma.user.create({ data: { email: `m-${email}`, name: "Camille", hubUserId: h } });
  utilisateurs.push(u.id);
  await prisma.iaFil.create({ data: { sessionId: randomUUID(), tenantId: t, userId: u.id, messages: [] } });
  await prisma.atlasCleApi.create({ data: { tenantId: t, userId: u.id, nom: "ERP", prefixe: "atl_x", empreinte: randomUUID() } });
  const sync = (o: object) => poster(synchroniser as never, "/api/hub/users/sync", { hub_user_id: h, ...o });
  expect((await sync({ cause: "compte_efface" })).s).toBe(400);
  expect((await sync({ deleted: true })).j).toEqual({ updated: true });
  expect(await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).toMatchObject({ name: "Camille", email: `m-${email}` });
  for (let i = 0; i < 2; i++) expect(await sync({ deleted: true, cause: "compte_efface" })).toMatchObject({ s: 200, j: { efface: true } });
  const l = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
  expect(l).toMatchObject({ name: "Compte supprimé", email: `efface.${u.id}@adresse.invalid`, hubUserId: h });
  expect([await prisma.iaFil.count({ where: { userId: u.id } }), await prisma.atlasCleApi.count({ where: { userId: u.id } })]).toEqual([0, 0]);
  expect(await contenu(t)).toBe("1,1,1,1");
});
