/** Corbeille : tout ce qui se supprime se rétablit 30 jours, par l'écran ou par une IA, dans son espace seulement. Vraie base. Exige DATABASE_URL. */
import { randomUUID } from "node:crypto";
import { afterAll, expect, test, vi } from "vitest";

vi.hoisted(() => Object.assign(process.env, { ATLAS_SIMULE: "1" }));
vi.mock("@/lib/auth-config", () => ({ auth: async () => null }));

import { importerClients, sirensClients } from "@/atlas/clients";
import { delierListe } from "@/atlas/liste-reliee";
import * as seg from "@/atlas/segments";
import { importerVentes, totaux } from "@/atlas/ventes";
import { traiter } from "@/lib/mcp/protocole";
import { prisma } from "@/lib/prisma";

const espaces: string[] = [];
/** Un vrai espace : la base de production exige qu'il existe (clé étrangère des segments). */
async function neuf() {
  const id = randomUUID();
  await prisma.user.create({ data: { id, email: `corbeille-${id}@exemple.invalid` } });
  await prisma.tenant.create({ data: { id, userId: id, name: "Corbeille", slug: `corbeille-${id}` } });
  espaces.push(id);
  return id;
}
const MOI = { id: randomUUID(), via: "interface" as const };
async function appel(tenantId: string, name: string, args: object = {}, role: "member" | "viewer" = "member") {
  const r = await traiter({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, {
    ctx: { userId: MOI.id, email: "x@y.invalid", tenantId, tenantOwnerId: null, workspaces: [{ id: "w", name: "W", slug: "w", role, visibilityScope: "all" }], isAdmin: false, activeWorkspaceId: "w" }, workspaceId: "w", client: "claude",
  });
  if (r?.error) return { erreur: r.error.message };
  const x = r!.result as { isError?: boolean; content: { text: string }[] };
  return x.isError ? { erreur: x.content[0].text } : JSON.parse(x.content[0].text);
}
const annuler = (t: string, corbeille_id: string) => appel(t, "annuler_suppression", { corbeille_id });
const DEP = (d: string) => ({ conditions: [{ champ: "departement", op: "dans", valeur: [d] }] });

afterAll(async () => {
  const ou = { where: { tenantId: { in: espaces } } };
  await prisma.atlasCorbeille.deleteMany(ou);
  await prisma.atlasListeMail.deleteMany(ou);
  const s = (await prisma.atlasSegment.findMany({ ...ou, select: { id: true } })).map((x) => x.id);
  await prisma.atlasSegmentVersion.deleteMany({ where: { segmentId: { in: s } } });
  await prisma.atlasSegment.deleteMany(ou);
  await prisma.atlasDossier.deleteMany(ou);
  await prisma.atlasEpingle.deleteMany(ou);
  await prisma.atlasVente.deleteMany(ou);
  await prisma.atlasClient.deleteMany(ou);
  await prisma.tenant.deleteMany({ where: { id: { in: espaces } } });
  await prisma.user.deleteMany({ where: { id: { in: espaces } } });
  await prisma.$disconnect();
});

test("segment supprimé par une IA avec sa cible et sa liste de Mail : tout revient, une seule fois, et l'historique dit qui", async () => {
  const t = await neuf();
  const m = await seg.creerSegment(t, { nom: "Rhône", filtre: DEP("69") }, MOI);
  const c = await seg.creerSegment(t, { nom: "Avec site", filtre: { conditions: [{ champ: "site", op: "renseigne", valeur: true }] }, parentId: m.id }, MOI);
  const l = await prisma.atlasListeMail.create({ data: { tenantId: t, segmentId: c.id, listeId: "l1", listeNom: "Liste", userId: MOI.id, majLe: new Date() } });
  await prisma.atlasListeMailMembre.createMany({ data: [{ relieeId: l.id, siren: "552032534" }, { relieeId: l.id, siren: "542107651", garde: "desinscrit" }] });
  const r = await appel(t, "supprimer_segment", { segment_id: m.id, avec_cibles: true });
  expect(r).toMatchObject({ supprime: true, cibles_supprimees: 1, corbeille_id: expect.any(String) });
  expect((await seg.listerArbre(t)).segments).toHaveLength(0);
  expect((await appel(t, "lister_corbeille")).suppressions).toMatchObject([{ nature: "segment", nom: "Rhône", nombre: 2, par_ia: "claude", retabli_le: null }]);
  // Un autre espace ne voit ni n'annule ; un lecteur n'annule pas.
  const autre = await neuf();
  expect((await appel(autre, "lister_corbeille")).suppressions).toEqual([]);
  expect((await annuler(autre, r.corbeille_id)).erreur).toMatch(/introuvable/);
  expect((await appel(t, "annuler_suppression", { corbeille_id: r.corbeille_id }, "viewer")).erreur).toMatch(/outil inconnu/);
  const deux = await Promise.all([annuler(t, r.corbeille_id), annuler(t, r.corbeille_id)]);
  expect(deux.map((x) => x.deja ?? false).sort()).toEqual([false, true]);
  expect((await seg.listerArbre(t)).segments.map((x) => x.id).sort()).toEqual([m.id, c.id].sort());
  const liste = await prisma.atlasListeMail.findUniqueOrThrow({ where: { segmentId: c.id }, include: { membres: { orderBy: { siren: "asc" } } } });
  expect(liste).toMatchObject({ listeId: "l1", membres: [{ siren: "542107651", garde: "desinscrit" }, { siren: "552032534", garde: null }] });
  expect((await appel(t, "lister_corbeille")).suppressions[0].retabli_le).not.toBeNull();
});

test("cible dont le marché est parti depuis : refus clair, rien à moitié ; le marché rétabli, elle revient. Liste reprise ailleurs : le nouveau lien gagne", async () => {
  const t = await neuf();
  const m = await seg.creerSegment(t, { nom: "M", filtre: DEP("69") }, MOI);
  const c = await seg.creerSegment(t, { nom: "C", filtre: {}, parentId: m.id }, MOI);
  await prisma.atlasListeMail.create({ data: { tenantId: t, segmentId: c.id, listeId: "l2", listeNom: "L", userId: MOI.id } });
  const rc = await appel(t, "supprimer_segment", { segment_id: c.id });
  const rm = await appel(t, "supprimer_segment", { segment_id: m.id });
  expect((await annuler(t, rc.corbeille_id)).erreur).toMatch(/rétablissez d'abord le marché/);
  await annuler(t, rm.corbeille_id);
  await prisma.atlasListeMail.create({ data: { tenantId: t, segmentId: m.id, listeId: "l2", listeNom: "L", userId: MOI.id } });
  expect(await annuler(t, rc.corbeille_id)).toMatchObject({ retabli: true, listes_mail_reliees: 0, avertissement: expect.stringMatching(/autre segment/) });
  expect((await prisma.atlasListeMail.findMany({ where: { tenantId: t } })).map((x) => x.segmentId)).toEqual([m.id]);
});

test("dossier : ses marchés y retournent, sauf celui rangé ailleurs depuis", async () => {
  const t = await neuf();
  const d = await seg.creerDossier(t, "D");
  const e = await seg.creerDossier(t, "E");
  const [a, b] = [await seg.creerSegment(t, { nom: "a", filtre: DEP("69"), dossierId: d.id }, MOI), await seg.creerSegment(t, { nom: "b", filtre: DEP("38"), dossierId: d.id }, MOI)];
  const r = await appel(t, "supprimer_dossier", { dossier_id: d.id });
  await prisma.atlasSegment.update({ where: { id: b.id }, data: { dossierId: e.id } });
  expect(await annuler(t, r.corbeille_id)).toMatchObject({ marches_ranges: 1 });
  const s = await prisma.atlasSegment.findMany({ where: { tenantId: t }, select: { id: true, dossierId: true } });
  expect(Object.fromEntries(s.map((x) => [x.id, x.dossierId]))).toEqual({ [a.id]: d.id, [b.id]: e.id });
});

test("clients et ventes : tout retirer puis tout retrouver, montants et dates compris ; ce qui a été réimporté garde sa valeur", async () => {
  const t = await neuf();
  await importerVentes(t, "u", [{ numero: "552032534", montant: 1200.5, date: "2026-03-01", reference: "F1" }, { numero: "542107651", montant: -40, reference: "F2" }, { numero: "552032534", montant: 10 }]);
  const avant = [await sirensClients(t), await totaux(t), await prisma.atlasVente.findMany({ where: { tenantId: t }, orderBy: { reference: "asc" } })];
  const r = await appel(t, "retirer_clients", { tous: true });
  expect(r).toMatchObject({ retires: 2, ventes_retirees: 3, total: 0 });
  await annuler(t, r.corbeille_id);
  expect([await sirensClients(t), await totaux(t), await prisma.atlasVente.findMany({ where: { tenantId: t }, orderBy: { reference: "asc" } })]).toEqual(avant);
  // Ventes seules ; le client part ensuite : la vente rétablie le ramène. F1 réimportée à 5 : reste à 5.
  const v = await appel(t, "retirer_ventes", { references: ["F1", "F2"] });
  expect(v.retirees).toBe(2);
  await appel(t, "retirer_clients", { numeros: ["542107651"] });
  await importerVentes(t, "u", [{ numero: "552032534", montant: 5, reference: "F1" }]);
  expect(await annuler(t, v.corbeille_id)).toMatchObject({ clients_retablis: 1, ventes_retablies: 1 });
  expect(Number((await prisma.atlasVente.findUniqueOrThrow({ where: { tenantId_reference: { tenantId: t, reference: "ref:F1" } } })).montant)).toBe(5);
  expect(await sirensClients(t)).toEqual(["542107651", "552032534"]);
  // Rien à retirer : rien dans la corbeille.
  expect((await appel(t, "retirer_ventes", { references: ["inconnue"] })).corbeille_id).toBeUndefined();
});

test("au maximum de clients : refus, et la suppression reste annulable", async () => {
  const t = await neuf();
  await importerClients(t, "u", ["552032534"]);
  const r = await appel(t, "retirer_clients", { tous: true });
  await prisma.$executeRaw`INSERT INTO atlas_clients (tenant_id, siren, ajoute_par) SELECT ${t}::uuid, lpad(g::text, 9, '0'), 'u' FROM generate_series(1, 20000) g`;
  expect((await annuler(t, r.corbeille_id)).erreur).toMatch(/maximum/);
  expect((await appel(t, "lister_corbeille")).suppressions[0].retabli_le).toBeNull();
  expect(await prisma.atlasClient.count({ where: { tenantId: t } })).toBe(20_000);
});

test("entreprise épinglée : sa note revient. Après 30 jours : ni listée, ni annulable, puis effacée", async () => {
  const t = await neuf();
  await seg.epingler(t, { siren: "552032534", nom: "Danone", note: "rappeler" }, MOI);
  const r = await appel(t, "retirer_epingle", { siren: "552032534" });
  await annuler(t, r.corbeille_id);
  expect(await seg.listerEpingles(t)).toMatchObject([{ siren: "552032534", note: "rappeler", auteur: MOI.id }]);
  const v = await appel(t, "retirer_epingle", { siren: "552032534" });
  await prisma.atlasCorbeille.update({ where: { id: v.corbeille_id }, data: { creeLe: new Date(Date.now() - 31 * 86_400_000) } });
  expect((await appel(t, "lister_corbeille")).suppressions.map((x: { corbeille_id: string }) => x.corbeille_id)).toEqual([r.corbeille_id]);
  expect((await annuler(t, v.corbeille_id)).erreur).toMatch(/30 jours/);
  const autre = await neuf();
  await seg.epingler(autre, { siren: "542107651", nom: "X" }, MOI);
  await appel(autre, "retirer_epingle", { siren: "542107651" });
  expect(await prisma.atlasCorbeille.count({ where: { id: v.corbeille_id } })).toBe(0);
});

test("vente remplacée : l'ancienne valeur revient, sauf si elle a encore changé depuis", async () => {
  const t = await neuf();
  const poser = (montant: number, date: string | null = null) => appel(t, "importer_ventes", { ventes: [{ numero: "552032534", montant, date, reference: "F1" }] });
  const lire = async () => { const v = await prisma.atlasVente.findUniqueOrThrow({ where: { tenantId_reference: { tenantId: t, reference: "ref:F1" } } }); return [Number(v.montant), v.date?.toISOString().slice(0, 10) ?? null]; };
  expect((await poser(1200.5, "2026-03-01")).corbeille_id).toBeUndefined();
  const un = await poser(3);
  expect(un).toMatchObject({ changees: 1, corbeille_id: expect.any(String) });
  const deux = await poser(4, "2026-05-01");
  expect(await annuler(t, un.corbeille_id)).toMatchObject({ ventes_retablies: 0 });
  expect(await lire()).toEqual([4, "2026-05-01"]);
  await annuler(t, deux.corbeille_id);
  expect(await lire()).toEqual([3, null]);
  // Le client parti entre-temps avec sa vente : rien à rendre, rien d'inventé.
  const trois = await poser(5);
  await appel(t, "retirer_clients", { tous: true });
  expect(await annuler(t, trois.corbeille_id)).toMatchObject({ ventes_retablies: 0 });
  expect(await sirensClients(t)).toEqual([]);
});

test("note remplacée : elle revient ; changée de nouveau depuis : refus, rien d'écrasé", async () => {
  const t = await neuf();
  const noter = (note: string) => appel(t, "epingler", { siren: "552032534", nom: "Danone", note });
  const note = async () => (await seg.listerEpingles(t))[0].note;
  expect((await noter("rappeler lundi")).corbeille_id).toBeUndefined();
  const r = await noter("");
  expect((await appel(t, "epingler", { siren: "552032534", nom: "Danone" })).corbeille_id).toBeUndefined();
  await annuler(t, r.corbeille_id);
  expect(await note()).toBe("rappeler lundi");
  const a = await noter("x");
  await noter("y");
  expect((await annuler(t, a.corbeille_id)).erreur).toMatch(/a changé depuis/);
  expect(await note()).toBe("y");
});

test("nom, colonnes, rangement changés par une IA : ils reviennent ; par une personne, rien dans la corbeille ; un filtre refusé ne renomme pas", async () => {
  const t = await neuf();
  const [d, e] = [await seg.creerDossier(t, "D"), await seg.creerDossier(t, "E")];
  const s = await seg.creerSegment(t, { nom: "Rhône", filtre: DEP("69"), dossierId: d.id }, MOI);
  const lire = () => prisma.atlasSegment.findUniqueOrThrow({ where: { id: s.id }, select: { nom: true, colonnes: true, dossierId: true } });
  const avant = await lire();
  await seg.modifierSegment(t, s.id, { nom: "Rhône" }, MOI);
  expect((await appel(t, "lister_corbeille")).suppressions).toEqual([]);
  const r = await appel(t, "modifier_segment", { segment_id: s.id, nom: "Autre", colonnes: ["nom"], dossier_id: e.id });
  await seg.modifierSegment(t, s.id, { nom: "Choisi depuis" }, MOI);
  expect(await annuler(t, r.corbeille_id)).toMatchObject({ retablis: expect.toSatisfy((x: string[]) => [...x].sort().join() === "colonnes,dossier") });
  expect(await lire()).toEqual({ ...avant, nom: "Choisi depuis" });
  expect((await appel(t, "modifier_segment", { segment_id: s.id, nom: "Non", filtre: { conditions: [{ champ: "inconnu", op: "dans", valeur: ["1"] }] } })).erreur).toBeTruthy();
  expect((await lire()).nom).toBe("Choisi depuis");
  const n = await appel(t, "renommer_dossier", { dossier_id: d.id, nom: "Z" });
  await annuler(t, n.corbeille_id);
  expect((await prisma.atlasDossier.findUniqueOrThrow({ where: { id: d.id } })).nom).toBe("D");
});

test("lien vers Mail délié : il revient avec ce qu'Atlas y a mis ; relié ailleurs depuis : refus. Une corbeille pleine se lit en entier", async () => {
  process.env.ATLAS_LISTE_RELIEE = "1";
  const t = await neuf();
  const s = await seg.creerSegment(t, { nom: "S", filtre: DEP("69") }, MOI);
  const l = await prisma.atlasListeMail.create({ data: { tenantId: t, segmentId: s.id, listeId: "l9", listeNom: "Liste", userId: MOI.id } });
  await prisma.atlasListeMailMembre.create({ data: { relieeId: l.id, siren: "552032534", garde: "desinscrit" } });
  const a = { ctx: { userId: MOI.id, tenantId: t }, client: "claude" } as never;
  const delier = async () => (await delierListe(a, { segmentId: s.id })) as unknown as { corbeille_id: string };
  const r = await delier();
  expect(await prisma.atlasListeMail.count({ where: { tenantId: t } })).toBe(0);
  await annuler(t, r.corbeille_id);
  expect(await prisma.atlasListeMail.findUniqueOrThrow({ where: { segmentId: s.id }, include: { membres: true } })).toMatchObject({ listeId: "l9", membres: [{ siren: "552032534", garde: "desinscrit" }] });
  const v = await delier();
  await prisma.atlasListeMail.create({ data: { tenantId: t, segmentId: s.id, listeId: "autre", listeNom: "A", userId: MOI.id } });
  expect((await annuler(t, v.corbeille_id)).erreur).toMatch(/relié autrement/);
  await prisma.$executeRaw`INSERT INTO atlas_corbeille (tenant_id, auteur, nature, nombre, contenu) SELECT ${t}::uuid, 'ia:x', 'note', 1, '{}' FROM generate_series(1, 30)`;
  await prisma.$executeRaw`INSERT INTO atlas_corbeille (tenant_id, auteur, nature, libelle, nombre, contenu) SELECT ${t}::uuid, 'ia:x', CASE WHEN g > 30 THEN 'note' ELSE 'segment' END, repeat('é', 200), 1, '{}' FROM generate_series(1, 60) g`;
  // Page par page, chacune lisible par une IA même avec les noms les plus longs, et rien ne manque.
  const vus = new Set<string>();
  for (let page: number | null = 1; page; ) {
    const r = await appel(t, "lister_corbeille", { page });
    r.suppressions.forEach((x: { corbeille_id: string }) => vus.add(x.corbeille_id));
    page = r.page_suivante;
  }
  expect(vus.size).toBe(await prisma.atlasCorbeille.count({ where: { tenantId: t } }));
  expect(vus).toContain(v.corbeille_id);
});
