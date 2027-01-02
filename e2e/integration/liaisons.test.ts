/**
 * Liaisons (VER-246) de bout en bout contre un Hub, un CRM et un Mail simulés sur de vrais serveurs HTTP, et une vraie
 * base PostgreSQL : rebond avec poignée, session, jeton d'action signé et à usage unique, envoi, rejeu, refus.
 * Les simulés appliquent le contrat (INTEGRATIONS-NATIVES §2.1 à 2.3) : ils refusent, ils n'approuvent pas tout.
 */
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

vi.hoisted(() => {
  process.env.AUTH_SECRET = "secret-de-session-epreuve-0123456789";
  process.env.HUB_API_SECRET = "secret-partage-hub-epreuve-0123456789";
  process.env.ATLAS_LIAISONS = "crm=*;notifuse=*";
});

const odh = vi.hoisted(() => ({ n: 0, bloques: new Set<string>(), horsFiltre: new Set<string>() }));
vi.mock("@/atlas/source", async (o) => {
  const ligne = (siren: string) => ({
    siren, email: `contact@e${siren}.invalid`, domaine: `e${siren}.invalid`, raison_sociale: `SOCIETE ${siren}`, dirigeant: "CAROLE GABARROCA", role_dirigeant: "Gérant",
    activite: "Élevage", naf: "01.49Z", code_postal: "69001", commune: "LYON", departement: "69", telephone: "0400000000",
  });
  const tous = () => Array.from({ length: odh.n }, (_, i) => String(100000000 + i));
  return {
    ...(await o<typeof import("@/atlas/source")>()),
    sourceMarche: () => ({
      compterEmails: async () => ({ contactables: odh.n + 14, sans_email: 14, telephone_seul: 14, email_inutilisable: 0 }),
      sirensEnvoyables: async (_f: unknown, _s: unknown, max: number) => {
        const l = tous().filter((x) => !odh.horsFiltre.has(x));
        return { sirens: l.slice(0, max), total: l.length, version: "R1" };
      },
      encoreEnvoyables: async (s: string[]) => s.filter((x) => tous().includes(x) && !odh.bloques.has(x)),
      enseignes: async (s: string[]) => new Map(s.slice(0, 1).map((x) => [x, { enseigne: "AU BON ACCUEIL", forme: "5710" }])),
      extraire: async (s: string[]) => s.filter((x) => tous().includes(x) && !odh.bloques.has(x)).map(ligne),
      pourCrm: async (s: string) => (odh.bloques.has(s) ? null : ligne(s)),
    }),
  };
});

import { ouvrirSession } from "@/lib/auth/session-hub";
import { attacherASession, lireDelegations } from "@/lib/liaisons/poignee";
import { NextResponse } from "next/server";
import type { UserContext } from "@/lib/auth/user-context";
import { sessionId } from "@/lib/liaisons/session";
import { poigneeDe } from "@/lib/liaisons/poignee";
import { prisma } from "@/lib/prisma";
import * as li from "@/atlas/liaisons";
import * as lr from "@/atlas/liste-reliee";
import { OUTILS_LIAISONS } from "@/atlas/outils-liaisons";
import * as seg from "@/atlas/segments";

const SECRET = process.env.HUB_API_SECRET!;
const id = randomUUID().slice(0, 8);

// ---------------------------------------------------------------- les simulés

type Etat = { poignees: Map<string, { user: string; tenant: string }>; nonces: Set<string>; jetons: Map<string, { tenant: string; cible: string; scope: string }>; paire: Record<string, boolean>; plafond: string | null; forcer: null | { status: number; corps: unknown }; tenantRendu: string | null; etats: Record<string, string> | "panne"; demandes: { cible: string; motif: string; headers: IncomingMessage["headers"] }[] };
const hub: Etat = { poignees: new Map(), nonces: new Set(), jetons: new Map(), paire: {}, plafond: null, forcer: null, tenantRendu: null, etats: {}, demandes: [] };
const crm = { fiches: new Map<string, string>(), appels: 0, corbeille: new Set<string>(), tenants: new Set<string>(), panne: 0, lenteur: 0, refus: [] as [number, string][], echecs: new Map<string, string>(), oubli: false, droits: false, cles: [] as string[], sse: false };
const mail = { contacts: new Map<string, Record<string, unknown>>(), listes: new Map<string, string>(), appels: [] as { outil: string; args: Record<string, unknown>; cle: string }[], mails: 0, desinscrits: new Set<string>(), sequence: new Set<string>(), sautePage: 0, ment: "" as "" | "dry_run" | "http", garde: new Map<string, string>(), tenants: new Set<string>() };

const lire = (r: IncomingMessage) => new Promise<string>((ok) => { let s = ""; r.on("data", (d) => (s += d)); r.on("end", () => ok(s)); });
const serveurs: Server[] = [];
async function servir(f: (r: IncomingMessage, corps: string) => { status: number; corps: unknown; entetes?: Record<string, string>; brut?: string }): Promise<string> {
  const s = createServer(async (req, res) => {
    const r = f(req, await lire(req));
    res.writeHead(r.status, { "Content-Type": "application/json", ...r.entetes }).end(r.brut ?? JSON.stringify(r.corps));
  });
  serveurs.push(s);
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}
/** Un jeton ne sert qu'une fois, chez sa cible, avec sa portée. */
function jetonValable(r: IncomingMessage, cible: string) {
  const t = /^Bearer (.+)$/.exec(r.headers.authorization ?? "")?.[1] ?? "";
  const j = hub.jetons.get(t);
  if (!j || j.cible !== cible) return null;
  hub.jetons.delete(t);
  return j;
}
const outil = (v: unknown, erreur = false) => ({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify(v) }], isError: erreur } });

const T: Record<string, { t: string; hub: string; u: string; hubUser: string; email: string; ctx: UserContext }> = {};

beforeAll(async () => {
  const urlCrm = await servir((req, corps) => {
    const j = jetonValable(req, "crm");
    if (!j) return { status: 401, corps: { jsonrpc: "2.0", id: 1, error: { code: -32001, message: "token_replayed" } } };
    if (!crm.tenants.has(j.tenant)) return { status: 403, corps: { jsonrpc: "2.0", id: 1, error: { code: -32003, message: "x", data: { error: "tenant_not_linked" } } } };
    crm.appels++;
    crm.cles.push(String(req.headers["idempotency-key"]));
    const ref = crm.refus.shift();
    if (ref) return { status: ref[0], corps: { jsonrpc: "2.0", id: 1, error: { code: -32000, message: "x", data: { error: ref[1] } } } };
    if (crm.panne > 0) {
      crm.panne--;
      return { status: 500, corps: { error: "panne" } };
    }
    const { params } = JSON.parse(corps);
    if (params.name !== "app_envoyer_au_crm") return { status: 200, corps: outil({ error: "Tool not found" }, true) };
    const a = params.arguments;
    const un = (e: { siren: string }) => {
      const ech = crm.echecs.get(e.siren);
      if (ech) return { ok: false, erreur: "echec", raison: ech, message: "Cet envoi a échoué." };
      if (crm.corbeille.has(e.siren)) return { ok: false, erreur: "corbeille", message: "Cette société est dans la corbeille du CRM." };
      const neuf = !crm.fiches.has(e.siren);
      crm.fiches.set(e.siren, j.tenant);
      return { ok: true, rejoue: !neuf, societe: { id: "x", etat: neuf ? "creee" : "inchangee", url: `https://banc.crm.app.veridian.site/object/company/${e.siren}` }, contact: null, tache: null };
    };
    let resultat: unknown;
    if (Array.isArray(a.envois)) {
      if (a.envois.length < 1 || a.envois.length > 20) resultat = { ok: false, erreur: "lot_invalide", message: "Un lot contient de 1 à 20 envois." };
      else {
        const l = a.envois.map((e: { siren: string }, i: number) => ({ siren: e.siren, ...(crm.lenteur > 0 && i >= 10 ? { ok: false, erreur: "non_traite", message: "Pas traité à temps" } : crm.droits ? { ok: false, erreur: "droits", message: "Votre rôle dans ce CRM ne permet pas cet envoi." } : un(e)) }));
        if (crm.lenteur > 0) crm.lenteur--;
        resultat = { ok: true, lot: true, reussis: l.length, total: l.length, resultats: crm.oubli ? l.slice(1) : l };
      }
    } else resultat = un(a);
    const r = outil({ result: resultat });
    return crm.sse ? { status: 200, corps: null, entetes: { "Content-Type": "text/event-stream" }, brut: `event: message\ndata: ${JSON.stringify(r)}\n\n` } : { status: 200, corps: r };
  });
  const urlMail = await servir((req, corps) => {
    const j = jetonValable(req, "notifuse");
    if (!j) return { status: 401, corps: { error: "jeton" } };
    const action = /^\/api\/veridian\/actions\/([a-z.]+)$/.exec(req.url ?? "")?.[1] ?? "";
    const a = JSON.parse(corps) as Record<string, unknown>;
    const cle = String(req.headers["idempotency-key"] ?? "");
    mail.appels.push({ outil: action, args: a, cle });
    if (j.scope !== (action === "listes.retirer" ? "notifuse:listes.retirer" : "notifuse:contacts.ecrire")) return { status: 403, corps: { error: "portee_insuffisante" } };
    if (!a.dry_run && (cle.length < 8 || cle.length > 128)) return { status: 400, corps: { error: "cle_requise" } };
    const fait = (resultat: unknown) => ({ status: 200, corps: { action, rejoue: false, simulation: !!a.dry_run, resultat } });
    if (action === "listes.lister") return fait(mail.ment === "http" ? { lists: null } : { lists: [...mail.listes].map(([id, name]) => ({ id, name, starts_sequence: mail.sequence.has(id) })) });
    if (action === "listes.creer") {
      mail.listes.set(String(a.id), String(a.name));
      return fait({ id: a.id, name: a.name, existait: false });
    }
    if (action === "listes.retirer") {
      const sirens = a.sirens as string[];
      if (Object.keys(a).sort().join() !== "dry_run,list_id,sirens,vider_autorise" || !sirens.length || sirens.length > 1000) return { status: 400, corps: { error: "demande_invalide" } };
      const de = (s: string) => [...mail.contacts].find(([, c]) => c.siren === s)?.[0];
      const sort = sirens.map((siren) => ({ siren, motif: mail.garde.get(siren) ?? (de(siren) ? "" : "origine_inconnue") }));
      const sortent = sort.filter((x) => !x.motif);
      if (sortent.length && sortent.length === mail.contacts.size && !a.vider_autorise) return { status: 409, corps: { error: "refus_de_l_app", detail: { code: "viderait_la_liste", error: "x" } } };
      for (const x of sortent) mail.contacts.delete(de(x.siren)!);
      return fait({ dry_run: false, recus: sirens.length, retires: mail.ment === "dry_run" ? [] : sortent.map((x) => x.siren), gardes: {}, details: sort.filter((x) => x.motif) });
    }
    if (action !== "contacts.importer") return { status: 404, corps: { error: "action_inconnue" } };
    if (Object.keys(a).some((k) => !["list_ids", "contacts", "dry_run"].includes(k))) return { status: 400, corps: { error: "demande_invalide" } };
    const contacts = a.contacts as { email: string }[];
    if (contacts.length > 1000) return { status: 400, corps: { error: "trop" } };
    const liste = (a.list_ids as string[])[0];
    if (mail.sequence.has(liste) && !a.dry_run) return { status: 409, corps: { error: "refus_de_l_app", reason: "x", detail: { code: "would_trigger", error: "x" } } };
    if (!a.dry_run && mail.sautePage > 0 && --mail.sautePage === 0) return { status: 502, corps: { error: "coupure" } };
    let crees = 0, existants = 0, exclus = 0;
    for (const c of contacts) {
      if (mail.desinscrits.has(c.email)) exclus++;
      else if (mail.contacts.has(c.email)) existants++;
      else {
        crees++;
        if (!a.dry_run) mail.contacts.set(c.email, c);
      }
    }
    if (mail.ment === "http") return { status: 500, corps: { resultat: { dry_run: a.dry_run, received: 1, created: 1 } } };
    return fait({ dry_run: mail.ment === "dry_run" ? !a.dry_run : a.dry_run, received: contacts.length, created: crees, updated: 0, existing: existants, subscribed: a.dry_run ? 0 : crees, skipped: exclus ? { desinscrit: exclus } : {}, ...(mail.sequence.has(liste) ? { triggers: [{ id: "s", name: "Séquence" }] } : {}) });
  });
  process.env.HUB_API_URL = await servir((req, corps) => {
    const h = req.headers;
    if (!["/api/delegation/jeton", "/api/delegation/paires"].includes(req.url ?? "") || h["x-veridian-app"] !== "prospection") return { status: 404, corps: { error: "x" } };
    const ts = String(h["x-veridian-timestamp"]), nonce = String(h["x-veridian-nonce"]);
    const sig = createHmac("sha256", SECRET).update(`${ts}.${nonce}.${corps}`).digest("hex");
    if (sig !== h["x-veridian-hub-signature"] || Math.abs(Date.now() - Number(ts)) > 300_000 || !/^[0-9a-f]{32}$/.test(nonce) || hub.nonces.has(nonce)) return { status: 401, corps: { error: "invalid_signature" } };
    hub.nonces.add(nonce);
    const d = JSON.parse(corps);
    if (req.url === "/api/delegation/paires") {
      const p = hub.poignees.get(d.subject_grant);
      if (!p) return { status: 403, corps: { error: "grant_invalid" } };
      if (hub.etats === "panne") return { status: 500, corps: {} };
      return { status: 200, corps: { tenant_id: hub.tenantRendu ?? p.tenant, paires: [
        ...Object.entries(hub.etats).map(([audience, etat]) => ({ audience, etat, portees: audience === "crm" ? ["crm:societe.ecrire", "crm:tache.ecrire"] : ["notifuse:contacts.ecrire"] })),
        // Comme le vrai Hub : le lien de retrait, éteint par défaut, vient après celui de l'ajout.
        { audience: "notifuse", etat: "eteinte", portees: ["notifuse:listes.retirer"] },
      ] } };
    }
    hub.demandes.push({ cible: d.audience, motif: d.motif, headers: h });
    if (hub.forcer) return { status: hub.forcer.status, corps: hub.forcer.corps, entetes: { "Retry-After": "30" } };
    const p = hub.poignees.get(d.subject_grant);
    if (!p) return { status: 403, corps: { error: "grant_invalid" } };
    if (hub.plafond === d.scope) return { status: 429, corps: { error: "rate_limited" }, entetes: { "Retry-After": "60" } };
    if (hub.paire[d.scope] === false) return { status: 403, corps: { error: "integration_off" } };
    if (hub.paire[d.audience] === false) return { status: 403, corps: { error: "integration_off" } };
    if (d.audience === "crm" ? d.scope !== "crm:societe.ecrire crm:tache.ecrire" : !["notifuse:contacts.ecrire", "notifuse:listes.retirer"].includes(d.scope)) return { status: 403, corps: { error: "pair_not_allowed" } };
    const jeton = randomBytes(24).toString("base64url");
    hub.jetons.set(jeton, { tenant: p.tenant, cible: d.audience, scope: d.scope });
    return { status: 200, corps: { access_token: jeton, expires_in: 120, tenant_id: hub.tenantRendu ?? p.tenant, url: d.audience === "crm" ? `${urlCrm}/mcp` : `${urlMail}/api/veridian/actions` } };
  });

  for (const [nom, plan] of [["paye", "business"], ["gratuit", "freemium"], ["autre", "business"]]) {
    const hubUser = randomUUID(), hubTenant = randomUUID(), email = `liaison-${nom}-${id}@exemple.invalid`;
    const u = await prisma.user.create({ data: { email, hubUserId: hubUser } });
    const t = await prisma.tenant.create({ data: { userId: u.id, name: nom, slug: `liaison-${nom}-${id}`, plan, hubTenantId: hubTenant } });
    T[nom] = { t: t.id, hub: hubTenant, u: u.id, hubUser, email, ctx: { userId: u.id, email, tenantId: t.id, tenantOwnerId: u.id, workspaces: [], isAdmin: true, activeWorkspaceId: null } };
  }
});

const tenants = () => Object.values(T).map((x) => x.t);
beforeEach(async () => {
  await prisma.atlasEnvoi.deleteMany({ where: { tenantId: { in: tenants() } } });
  await prisma.atlasExport.deleteMany({ where: { tenantId: { in: tenants() } } });
  await prisma.atlasExtraction.deleteMany({ where: { tenantId: { in: tenants() } } });
  await prisma.sessionDelegation.deleteMany({ where: { userId: { in: Object.values(T).map((x) => x.u) } } });
  await prisma.compteur.deleteMany({ where: { cle: { in: Object.values(T).map((x) => `sso:issue-magic-link:${x.hubUser}`) } } });
  Object.assign(hub, { poignees: new Map(), jetons: new Map(), paire: {}, plafond: null, forcer: null, tenantRendu: null, etats: {}, demandes: [] });
  Object.assign(crm, { fiches: new Map(), appels: 0, corbeille: new Set(), tenants: new Set(Object.values(T).map((x) => x.hub)), panne: 0, lenteur: 0, refus: [], echecs: new Map(), oubli: false, droits: false, cles: [], sse: false });
  Object.assign(mail, { contacts: new Map(), listes: new Map([["reserve", "Réserve"]]), appels: [], desinscrits: new Set(), sequence: new Set(), sautePage: 0, ment: "", garde: new Map() });
  process.env.ATLAS_LISTE_RETRAIT = "";
  odh.n = 45;
  odh.bloques.clear();
  odh.horsFiltre.clear();
  await prisma.atlasListeMail.deleteMany({ where: { tenantId: { in: tenants() } } });
  process.env.ATLAS_LISTE_RELIEE = "1";
  process.env.ATLAS_LIAISONS = "crm=*;notifuse=*";
});
afterAll(async () => {
  await prisma.atlasEnvoi.deleteMany({ where: { tenantId: { in: tenants() } } });
  await prisma.atlasExport.deleteMany({ where: { tenantId: { in: tenants() } } });
  await prisma.atlasExtraction.deleteMany({ where: { tenantId: { in: tenants() } } });
  await prisma.user.deleteMany({ where: { id: { in: Object.values(T).map((x) => x.u) } } }).catch(() => undefined);
  serveurs.forEach((s) => s.close());
  await prisma.$disconnect();
});

// ---------------------------------------------------------------- le parcours

/**
 * L'entrée OIDC (VER-275), telle que /auth/callback la fait après l'échange du code : session ouverte, puis poignées rendues
 * par le Hub (même format que l'ancien rebond) attachées à cette session. Rend le cookie.
 */
async function rebond(nom: string, plus: Record<string, unknown> = {}, autres: unknown[] = []): Promise<{ cookie: string; poignee: string }> {
  const x = T[nom];
  const poignee = randomBytes(32).toString("base64url");
  hub.poignees.set(poignee, { user: x.hubUser, tenant: x.hub });
  const delegations = [{ hub_tenant_id: x.hub, grant: poignee, expire_le: new Date(Date.now() + 3600_000).toISOString(), ...plus }, ...autres];
  const r = NextResponse.redirect("http://localhost:3000/");
  const s = await ouvrirSession(r, x.u, `hub-${randomUUID()}`);
  await attacherASession(lireDelegations(delegations), s, x.u);
  const c = r.cookies.getAll().find((k) => k.name.endsWith("session-token"));
  expect(c?.value).toBeTruthy();
  return { cookie: `${c!.name}=${c!.value}`, poignee };
}
const sid = (cookie: string) => sessionId(new NextRequest("http://localhost:3000/api/liaisons/etat", { headers: { cookie } }));
async function appel(nom = "paye", plus: Record<string, unknown> = {}) {
  const { cookie } = await rebond(nom, plus);
  return li.appelDe(T[nom].ctx, await sid(cookie));
}
const refus = (code: string) => expect.objectContaining({ code });
const segment = async (nom = "paye") => (await seg.creerSegment(T[nom].t, { nom: `S ${randomUUID()}`, filtre: { conditions: [{ champ: "departement", op: "dans", valeur: ["69"] }] } }, { id: "h", via: "interface" })).id;
const lignesTracees = async (nom = "paye") => (await prisma.atlasExport.findMany({ where: { tenantId: T[nom].t, canal: "liaison" } })).reduce((s, l) => s + l.lignes, 0);

describe("poignée et session", () => {
  test("la poignée va à la session, chiffrée, jamais au cookie", async () => {
    const { cookie, poignee } = await rebond("paye");
    const s = await sid(cookie);
    const l = await prisma.sessionDelegation.findFirstOrThrow({ where: { sessionId: s! } });
    expect(l.poignee).not.toContain(poignee);
    expect(cookie).not.toContain(poignee);
    expect(await poigneeDe(s, T.paye.u, T.paye.hub)).toBe(poignee);
  });
  test("une autre session, un autre utilisateur, un autre espace, une poignée expirée : rien", async () => {
    const { cookie } = await rebond("paye");
    const s = await sid(cookie);
    expect(await poigneeDe(randomUUID(), T.paye.u, T.paye.hub)).toBeNull();
    expect(await poigneeDe(null, T.paye.u, T.paye.hub)).toBeNull();
    expect(await poigneeDe(s, T.autre.u, T.paye.hub)).toBeNull();
    expect(await poigneeDe(s, T.paye.u, T.autre.hub)).toBeNull();
    await prisma.sessionDelegation.updateMany({ where: { sessionId: s! }, data: { expireLe: new Date(Date.now() - 1) } });
    expect(await poigneeDe(s, T.paye.u, T.paye.hub)).toBeNull();
  });
  test("un chiffré recopié sur une autre session ne s'ouvre pas", async () => {
    const a = await sid((await rebond("paye")).cookie);
    const b = await sid((await rebond("paye")).cookie);
    const l = await prisma.sessionDelegation.findFirstOrThrow({ where: { sessionId: a! } });
    await prisma.sessionDelegation.updateMany({ where: { sessionId: b! }, data: { poignee: l.poignee } });
    expect(await poigneeDe(b, T.paye.u, T.paye.hub)).toBeNull();
  });
  test.each([
    ["trop courte", { grant: "court" }],
    ["tenant illisible", { hub_tenant_id: "pas-un-uuid" }],
    ["déjà expirée", { expire_le: "2020-01-01T00:00:00Z" }],
    ["date illisible", { expire_le: "demain" }],
    ["absente", { grant: undefined }],
  ])("poignée %s : on entre quand même, sans liaison", async (_n, plus) => {
    const s = await sid((await rebond("paye", plus)).cookie);
    expect(s).toBeTruthy();
    expect(await prisma.sessionDelegation.findFirst({ where: { sessionId: s! } })).toBeNull();
    await expect(li.ficheVersCrm(await li.appelDe(T.paye.ctx, s), { geste: randomUUID(), siren: "100000001" })).rejects.toEqual(refus("rebond"));
    expect(hub.demandes).toEqual([]);
  });
});

test("une poignée par organisation : chacune ne sert que dans la sienne, une entrée mal formée n'en fait perdre aucune autre", async () => {
  const g = randomBytes(32).toString("base64url");
  const { cookie, poignee } = await rebond("paye", {}, [{ hub_tenant_id: T.autre.hub, grant: g, expire_le: new Date(Date.now() + 3600_000).toISOString() }, { hub_tenant_id: randomUUID(), grant: "x" }, { hub_tenant_id: "pas-un-uuid", grant: "g".repeat(43), expire_le: new Date(Date.now() + 3600_000).toISOString() }, null]);
  const s = await sid(cookie);
  expect(await poigneeDe(s, T.paye.u, T.paye.hub)).toBe(poignee);
  expect(await poigneeDe(s, T.paye.u, T.autre.hub)).toBe(g);
  expect(await prisma.sessionDelegation.count({ where: { sessionId: s! } })).toBe(2);
  // Recopiée sur l'autre organisation de la même session, elle ne s'ouvre pas.
  const l = await prisma.sessionDelegation.findFirstOrThrow({ where: { sessionId: s!, hubTenantId: T.autre.hub } });
  await prisma.sessionDelegation.updateMany({ where: { sessionId: s!, hubTenantId: T.paye.hub }, data: { poignee: l.poignee } });
  expect(await poigneeDe(s, T.paye.u, T.paye.hub)).toBeNull();
});

describe("ce que l'écran montre", () => {
  test.each([
    ["allumées", { crm: "allumee", notifuse: "allumee" }, { crm: true, notifuse: true, eteintes: [] }],
    ["une éteinte", { crm: "eteinte", notifuse: "allumee" }, { crm: false, notifuse: true, eteintes: ["crm"] }],
    ["une indisponible : ni bouton ni phrase", { crm: "allumee", notifuse: "indisponible" }, { crm: true, notifuse: false, eteintes: [] }],
    ["Hub en panne : le clic dira", "panne", { crm: true, notifuse: true, eteintes: [] }],
    ["état inconnu : le clic dira", { crm: "bizarre" }, { crm: true, notifuse: true, eteintes: [] }],
  ])("paires %s", async (_n, etats, attendu) => {
    hub.etats = etats as Etat["etats"];
    expect(await li.etatLiaisons(await appel())).toMatchObject({ ...attendu, connexion: true });
  });
  test("poignée révoquée au Hub : l'écran le sait, elle est oubliée ; un état d'un autre espace ne s'emploie pas ; drapeau éteint, aucune question au Hub", async () => {
    const a = await appel();
    hub.etats = { crm: "eteinte" };
    hub.tenantRendu = T.autre.hub;
    expect(await li.etatLiaisons(a)).toMatchObject({ crm: true, eteintes: [] });
    hub.tenantRendu = null;
    process.env.ATLAS_LIAISONS = "";
    const avant = hub.nonces.size;
    expect(await li.etatLiaisons(a)).toEqual({ crm: false, notifuse: false, eteintes: [], payant: true, connexion: false });
    expect(hub.nonces.size).toBe(avant);
    process.env.ATLAS_LIAISONS = "crm=*";
    hub.poignees.clear();
    expect(await li.etatLiaisons(a)).toMatchObject({ crm: true, notifuse: false, connexion: false });
    expect(await prisma.sessionDelegation.count({ where: { sessionId: a.sessionId! } })).toBe(0);
  });
});

describe("fiche vers le CRM", () => {
  test("un clic crée, le même geste rend le premier résultat, un second clic ne recrée rien ; une ligne tracée par geste", async () => {
    const a = await appel();
    const geste = randomUUID();
    expect(await li.ficheVersCrm(a, { geste, siren: "100000001" })).toMatchObject({ sort: "cree", url: "https://banc.crm.app.veridian.site/object/company/100000001" });
    expect(await li.ficheVersCrm(a, { geste, siren: "100000001" })).toMatchObject({ sort: "cree", rejoue: true });
    expect(crm.appels).toBe(1);
    expect(await li.ficheVersCrm(a, { geste: randomUUID(), siren: "100000001" })).toMatchObject({ sort: "deja" });
    expect(crm.fiches.size).toBe(1);
    expect(await lignesTracees()).toBe(2);
    expect(crm.cles[0]).toBe(`${geste}:100000001`);
  });
  test("réponse en flux SSE lue pareil", async () => {
    crm.sse = true;
    expect(await li.ficheVersCrm(await appel(), { geste: randomUUID(), siren: "100000001" })).toMatchObject({ sort: "cree" });
  });
  test("une panne du CRM puis un nouvel essai du même geste : envoyé une fois, compté une fois", async () => {
    const a = await appel();
    const geste = randomUUID();
    crm.panne = 1;
    await expect(li.ficheVersCrm(a, { geste, siren: "100000001" })).rejects.toEqual(refus("cible_refus"));
    expect(await li.ficheVersCrm(a, { geste, siren: "100000001" })).toMatchObject({ sort: "cree" });
    expect(await lignesTracees()).toBe(1);
  });
  test("le CRM installe la liaison : repris tout seul, un jeton neuf par essai, compté une fois ; au-delà, dit", async () => {
    li.attenteReprise.ms = 5;
    const a = await appel();
    crm.refus = [[503, "app_installing"], [503, "app_install_failed"]];
    expect(await li.ficheVersCrm(a, { geste: randomUUID(), siren: "100000001" })).toMatchObject({ sort: "cree" });
    expect([crm.appels, hub.demandes.length, await lignesTracees()]).toEqual([3, 3, 1]);
    crm.refus = Array.from({ length: 5 }, () => [503, "app_installing"] as [number, string]);
    await expect(li.ficheVersCrm(a, { geste: randomUUID(), siren: "100000002" })).rejects.toEqual(refus("cible_installe"));
    for (const c of ["app_uninstalled", "app_not_available"]) {
      crm.refus = [[403, c]];
      const avant = crm.appels;
      await expect(li.ficheVersCrm(a, { geste: randomUUID(), siren: "100000002" })).rejects.toEqual(refus("cible_absente"));
      expect(crm.appels).toBe(avant + 1);
    }
  });
  test("dix clics simultanés du même geste : un seul appel", async () => {
    const a = await appel();
    const geste = randomUUID();
    const r = await Promise.allSettled(Array.from({ length: 10 }, () => li.ficheVersCrm(a, { geste, siren: "100000002" })));
    expect(r.some((x) => x.status === "fulfilled")).toBe(true);
    expect(r.filter((x) => x.status === "rejected").every((x) => (x as PromiseRejectedResult).reason.code === "en_cours")).toBe(true);
    expect(crm.appels).toBe(1);
  });
  test("un geste ne se réemploie pas pour une autre entreprise", async () => {
    const a = await appel();
    const geste = randomUUID();
    await li.ficheVersCrm(a, { geste, siren: "100000001" });
    await expect(li.ficheVersCrm(a, { geste, siren: "100000002" })).rejects.toEqual(refus("geste_reutilise"));
  });
  test.each([
    ["integration_off", 403, "paire_eteinte"],
    ["pair_not_allowed", 403, "paire_absente"],
    ["target_not_served", 403, "paire_absente"],
    ["grant_invalid", 403, "rebond"],
    ["not_member", 403, "membre_requis"],
    ["tenant_suspended", 403, "tenant_suspendu"],
    ["app_not_open", 403, "app_non_ouverte"],
    ["organisation_fournisseur", 403, "fournisseur_requis"],
    ["rate_limited", 429, "plafond"],
    ["invalid_signature", 401, "hub_refus"],
    ["inconnu", 500, "hub_refus"],
  ])("le Hub répond %s : message clair, rien chez le CRM", async (error, status, code) => {
    hub.forcer = { status: status as number, corps: { error } };
    await expect(li.ficheVersCrm(await appel(), { geste: randomUUID(), siren: "100000001" })).rejects.toEqual(refus(code));
    expect(crm.appels).toBe(0);
  });
  test("poignée refusée par le Hub : oubliée, l'écran sait qu'il faut un rebond", async () => {
    const a = await appel();
    hub.poignees.clear();
    await expect(li.ficheVersCrm(a, { geste: randomUUID(), siren: "100000001" })).rejects.toEqual(refus("rebond"));
    expect((await li.etatLiaisons(a)).connexion).toBe(false);
  });
  test("paire éteinte dans l'organisation : dit à qui s'adresser", async () => {
    hub.paire.crm = false;
    await expect(li.ficheVersCrm(await appel(), { geste: randomUUID(), siren: "100000001" })).rejects.toThrow(/pas ouverte.*administrateur a coupé/);
  });
  test("le Hub rend un jeton d'un autre espace : refusé avant tout appel", async () => {
    hub.tenantRendu = T.autre.hub;
    await expect(li.ficheVersCrm(await appel(), { geste: randomUUID(), siren: "100000001" })).rejects.toEqual(refus("autre_espace"));
    expect(crm.appels).toBe(0);
  });
  test("CRM non relié, entreprise bloquée, société en corbeille", async () => {
    const a = await appel();
    crm.tenants.clear();
    await expect(li.ficheVersCrm(a, { geste: randomUUID(), siren: "100000001" })).rejects.toEqual(refus("cible_non_reliee"));
    crm.tenants.add(T.paye.hub);
    odh.bloques.add("100000003");
    await expect(li.ficheVersCrm(a, { geste: randomUUID(), siren: "100000003" })).rejects.toEqual(refus("non_prospectable"));
    crm.corbeille.add("100000004");
    expect(await li.ficheVersCrm(a, { geste: randomUUID(), siren: "100000004" })).toMatchObject({ sort: "refuse" });
  });
  test("drapeau éteint, lecture seule, plan gratuit, espace non relié : rien ne part", async () => {
    const a = await appel();
    const e = () => ({ geste: randomUUID(), siren: "100000001" });
    await expect(li.ficheVersCrm({ ...a, ctx: { ...a.ctx, isAdmin: false, workspaces: [{ id: "w", name: "w", slug: "w", role: "viewer", visibilityScope: "all" }] } }, e())).rejects.toEqual(refus("lecture_seule"));
    await expect(li.ficheVersCrm(await appel("gratuit"), e())).rejects.toEqual(refus("plan"));
    await expect(li.ficheVersCrm({ ...a, hubTenantId: null }, e())).rejects.toEqual(refus("eteinte"));
    for (const v of ["", "crm", "notifuse=*", `crm=${T.autre.hub}`]) {
      process.env.ATLAS_LIAISONS = v;
      await expect(li.ficheVersCrm(a, e())).rejects.toEqual(refus("eteinte"));
      expect((await li.etatLiaisons(a)).crm).toBe(false);
    }
    process.env.ATLAS_LIAISONS = `crm=${T.paye.hub}`;
    expect(await li.etatLiaisons(a)).toMatchObject({ crm: true, notifuse: false, connexion: true });
    expect(hub.demandes).toEqual([]);
  });
  test("quota du jour commun avec l'extraction", async () => {
    await prisma.atlasExport.create({ data: { tenantId: T.paye.t, userId: T.paye.u, canal: "mcp", format: "json", segmentId: randomUUID(), segmentVersion: 1, lignes: 4999 } });
    const a = await appel();
    await li.ficheVersCrm(a, { geste: randomUUID(), siren: "100000001" });
    await expect(li.ficheVersCrm(a, { geste: randomUUID(), siren: "100000002" })).rejects.toThrow(/Quota du jour/);
    expect(crm.appels).toBe(1);
  });
});

describe("segment vers le CRM", () => {
  test("page par page, tout arrive une fois ; rejoué, rien de neuf ; un refus général arrête et se reprend", async () => {
    const a = await appel();
    const s = await segment();
    const geste = randomUUID();
    const p1 = await li.segmentVersCrm(a, { geste, segmentId: s });
    expect(p1).toMatchObject({ traitees: 20, creees: 20, total: 45 });
    crm.panne = 1;
    await expect(li.segmentVersCrm(a, { geste, segmentId: s, curseur: p1.curseur_suivant })).rejects.toEqual(refus("cible_refus"));
    const p2 = await li.segmentVersCrm(a, { geste, segmentId: s, curseur: p1.curseur_suivant });
    const p3 = await li.segmentVersCrm(a, { geste, segmentId: s, curseur: p2.curseur_suivant });
    expect([p2.traitees, p3.traitees, p3.curseur_suivant]).toEqual([20, 5, null]);
    expect(crm.fiches.size).toBe(45);
    expect(await lignesTracees()).toBe(45);
    // Un jeton et un appel par lot de 20 : trois lots, plus celui de la panne.
    expect([crm.appels, hub.demandes.length]).toEqual([4, 4]);
    const avant = crm.appels;
    expect(await li.segmentVersCrm(a, { geste, segmentId: s })).toMatchObject({ rejoue: true, creees: 20 });
    expect(crm.appels).toBe(avant);
    expect(new Set(hub.demandes.map((d) => d.headers["x-veridian-nonce"])).size).toBe(hub.demandes.length);
  });
  test("le CRM n'a pas tout traité à temps : la page se reprend, rien n'est compté ni créé deux fois", async () => {
    const a = await appel();
    const s = await segment();
    const geste = randomUUID();
    crm.lenteur = 1;
    await expect(li.segmentVersCrm(a, { geste, segmentId: s })).rejects.toEqual(refus("a_reprendre"));
    expect(crm.fiches.size).toBe(10);
    expect(await li.segmentVersCrm(a, { geste, segmentId: s })).toMatchObject({ traitees: 20, creees: 10, deja: 10 });
    expect([crm.fiches.size, await lignesTracees()]).toEqual([20, 20]);
  });
  test("le CRM oublie une société dans sa réponse : jamais lu comme un succès", async () => {
    crm.oubli = true;
    await expect(li.segmentVersCrm(await appel(), { geste: randomUUID(), segmentId: await segment() })).rejects.toEqual(refus("a_reprendre"));
  });
  test("échec définitif d'une société : dit, les autres passent ; échec passager : la page se reprend", async () => {
    const a = await appel();
    const s = await segment();
    crm.echecs.set("100000003", "coordonnee_refusee");
    const p = await li.segmentVersCrm(a, { geste: randomUUID(), segmentId: s });
    expect([p.creees, p.refusees]).toEqual([19, [{ siren: "100000003", message: "Le CRM a refusé une coordonnée de cette société." }]]);
    for (const r of ["crm_injoignable", "crm_en_mise_a_jour", "interne", "raison_neuve"]) {
      crm.echecs.set("100000003", r);
      await expect(li.segmentVersCrm(a, { geste: randomUUID(), segmentId: s })).rejects.toEqual(refus("a_reprendre"));
    }
  });
  test("société en corbeille : les autres passent ; rôle CRM insuffisant : tout s'arrête", async () => {
    const a = await appel();
    const s = await segment();
    crm.corbeille.add("100000003");
    const p = await li.segmentVersCrm(a, { geste: randomUUID(), segmentId: s });
    expect([p.creees, p.refusees]).toEqual([19, [{ siren: "100000003", message: "Cette société est dans la corbeille du CRM." }]]);
    crm.droits = true;
    await expect(li.segmentVersCrm(a, { geste: randomUUID(), segmentId: s })).rejects.toEqual(refus("cible_droits"));
  });
  test("100 sociétés au plus par geste", async () => {
    odh.n = 150;
    const a = await appel();
    const s = await segment();
    const geste = randomUUID();
    let curseur: string | null = null;
    for (let i = 0; i < 5; i++) curseur = (await li.segmentVersCrm(a, { geste, segmentId: s, curseur })).curseur_suivant;
    expect(crm.fiches.size).toBe(100);
    await expect(li.segmentVersCrm(a, { geste, segmentId: s, curseur })).rejects.toEqual(refus("lot_plein"));
    expect(await li.segmentVersCrm(a, { geste: randomUUID(), segmentId: s, curseur })).toMatchObject({ traitees: 20 });
  });
  test("le segment d'un autre espace est introuvable", async () => {
    const s = await segment("autre");
    await expect(li.segmentVersCrm(await appel(), { geste: randomUUID(), segmentId: s })).rejects.toThrow(seg.Introuvable);
    expect(crm.appels).toBe(0);
  });
});

describe("vers Mail", () => {
  const simuler = async (a: li.Appel, geste: string, segmentId: string, listeId = "reserve") => {
    const pages = [];
    let curseur: string | null = null;
    do {
      const p: Awaited<ReturnType<typeof li.segmentVersMail>> = await li.segmentVersMail(a, { geste, segmentId, listeId, curseur, simulation: true });
      pages.push(p);
      curseur = p.curseur_suivant;
    } while (curseur);
    return pages;
  };

  test("simulation puis confirmation : pages de 1 000, exclusions de Mail, aucun doublon au rejeu, compté une fois", async () => {
    odh.n = 2300;
    mail.desinscrits.add("contact@e100000000.invalid");
    const a = await appel();
    const s = await segment();
    const geste = randomUUID();
    const sim = await simuler(a, geste, s);
    expect(sim.map((p) => p.recus)).toEqual([1000, 1000, 300]);
    expect(mail.contacts.size).toBe(0);
    expect(sim[0]).toMatchObject({ crees: 999, ecartes: { desinscrit: 1 } });
    expect(await lignesTracees()).toBe(2300);
    for (const p of sim) await li.segmentVersMail(a, { geste, segmentId: s, listeId: "reserve", curseur: p.curseur_page, simulation: false });
    expect(mail.contacts.size).toBe(2299);
    expect(mail.contacts.has("contact@e100000000.invalid")).toBe(false);
    expect(await lignesTracees()).toBe(2300);
    const geste2 = randomUUID();
    const sim2 = await simuler(a, geste2, s);
    for (const p of sim2) await li.segmentVersMail(a, { geste: geste2, segmentId: s, listeId: "reserve", curseur: p.curseur_page, simulation: false });
    expect(mail.contacts.size).toBe(2299);
    expect(await lignesTracees()).toBe(2300);
    expect(mail.appels.every((x) => !("allow_triggers" in x.args))).toBe(true);
    expect(mail.appels.every((x) => x.outil === "contacts.importer")).toBe(true);
    expect([...mail.contacts.values()][0]).toMatchObject({ siren: expect.stringMatching(/^\d{9}$/), source: "Veridian Atlas", first_name: "CAROLE", last_name: "GABARROCA" });
  });
  test("sans simulation, ou vers une autre liste que celle simulée : refusé", async () => {
    const a = await appel();
    const s = await segment();
    const geste = randomUUID();
    const importer = (listeId: string, curseur?: string | null, g = geste) => li.segmentVersMail(a, { geste: g, segmentId: s, listeId, curseur, simulation: false });
    await expect(importer("reserve")).rejects.toEqual(refus("simuler"));
    const [p] = await simuler(a, geste, s);
    await expect(importer("autre", p.curseur_page)).rejects.toEqual(refus("simuler"));
    await expect(importer("reserve", p.curseur_page, randomUUID())).rejects.toEqual(refus("simuler"));
    expect(mail.contacts.size).toBe(0);
    await importer("reserve", p.curseur_page);
    expect(mail.contacts.size).toBe(45);
  });
  test("coupure au milieu : la page reprend, rien n'est compté deux fois", async () => {
    odh.n = 1500;
    const a = await appel();
    const s = await segment();
    const geste = randomUUID();
    const [p1, p2] = await simuler(a, geste, s);
    const importer = (p: { curseur_page?: string }) => li.segmentVersMail(a, { geste, segmentId: s, listeId: "reserve", curseur: p.curseur_page, simulation: false });
    await importer(p1);
    mail.sautePage = 1;
    await expect(importer(p2)).rejects.toEqual(refus("cible_refus"));
    await importer(p2);
    expect(mail.contacts.size).toBe(1500);
    expect(await lignesTracees()).toBe(1500);
  });
  test("une liste qui déclenche une séquence : vue à la simulation, refusée à l'import", async () => {
    mail.sequence.add("reserve");
    const a = await appel();
    const s = await segment();
    const geste = randomUUID();
    const [p] = await simuler(a, geste, s);
    expect(p.declenche).toBe(true);
    await expect(li.segmentVersMail(a, { geste, segmentId: s, listeId: "reserve", curseur: p.curseur_page, simulation: false })).rejects.toEqual(refus("sequence"));
    expect(mail.contacts.size).toBe(0);
  });
  test("une fiche : comptée à l'import seulement ; sans email utilisable, refusée", async () => {
    const a = await appel();
    const geste = randomUUID();
    const e = { geste, siren: "100000005", listeId: "reserve" };
    expect(await li.ficheVersMail(a, { ...e, simulation: true })).toMatchObject({ crees: 1 });
    expect([mail.contacts.size, await lignesTracees()]).toEqual([0, 0]);
    expect(await li.ficheVersMail(a, { ...e, simulation: false })).toMatchObject({ crees: 1 });
    expect([mail.contacts.size, await lignesTracees()]).toEqual([1, 1]);
    odh.bloques.add("100000006");
    await expect(li.ficheVersMail(a, { geste: randomUUID(), siren: "100000006", listeId: "reserve", simulation: true })).rejects.toEqual(refus("sans_email"));
  });
  test.each([["dry_run", "reponse_invalide"], ["http", "cible_refus"]] as const)("Mail répond à côté (%s) : jamais présenté comme réussi", async (ment, code) => {
    mail.ment = ment;
    await expect(li.ficheVersMail(await appel(), { geste: randomUUID(), siren: "100000005", listeId: "reserve", simulation: true })).rejects.toEqual(refus(code));
  });
  test("listes lues et créées chez Mail, une seule fois par geste", async () => {
    const a = await appel();
    expect((await li.listesMail(a)).listes).toEqual([{ id: "reserve", nom: "Réserve", sequence: false }]);
    mail.sequence.add("reserve");
    expect((await li.listesMail(a)).listes[0].sequence).toBe(true);
    mail.ment = "http";
    await expect(li.listesMail(a)).rejects.toEqual(refus("reponse_invalide"));
    mail.ment = "";
    const geste = randomUUID();
    const l = await li.creerListeMail(a, { geste, nom: "Éleveurs" });
    expect((await li.creerListeMail(a, { geste, nom: "Éleveurs" })).id).toBe(l.id);
    expect(l.id).toMatch(/^[a-z0-9]{1,32}$/);
    expect(mail.listes.size).toBe(2);
  });
  test("le journal des envois ne garde ni email ni téléphone", async () => {
    const a = await appel();
    await li.ficheVersCrm(a, { geste: randomUUID(), siren: "100000001" });
    await simuler(a, randomUUID(), await segment());
    const brut = JSON.stringify(await prisma.atlasEnvoi.findMany({ where: { tenantId: T.paye.t } }));
    expect(brut).not.toMatch(/@|0400000000/);
  });
});

describe("liste de Mail reliée à un segment (VER-323)", () => {
  const maj = async (a: li.Appel, segmentId: string, geste = randomUUID()) => {
    for (let page = 0; ; page++) {
      const r = await lr.mettreAJourListe(a, { geste, page, segmentId });
      if (!r.reste) return r;
    }
  };
  const imports = () => mail.appels.filter((x) => x.outil === "contacts.importer");
  const relie = async () => {
    const a = await appel();
    const s = await segment();
    await lr.relierListe(a, { segmentId: s, listeId: "reserve" });
    return { a, s };
  };

  test("relier n'écrit rien chez Mail ; un clic ajoute tout ; affiner puis recliquer n'ajoute que les nouvelles", async () => {
    const { a, s } = await relie();
    expect(imports()).toHaveLength(0);
    expect((await lr.etatListe(a, { segmentId: s })).reliee).toMatchObject({ liste: { id: "reserve", nom: "Réserve" }, maj_le: null, a_ajouter: 45, a_sortir: 0 });
    expect(await maj(a, s)).toMatchObject({ entres: 45, reste: 0 });
    odh.n = 50;
    expect((await lr.etatListe(a, { segmentId: s })).reliee).toMatchObject({ a_ajouter: 5, membres: 45 });
    expect(await maj(a, s)).toMatchObject({ entres: 5 });
    expect(imports().map((x) => (x.args.contacts as unknown[]).length)).toEqual([45, 5]);
    for (const x of imports()) expect(Object.keys(x.args).sort()).toEqual(["contacts", "dry_run", "list_ids"]);
    const noms = (imports()[0].args.contacts as Record<string, string>[]).map((x) => x.nom_affiche);
    expect(noms[0]).toBe("Au Bon Accueil");
    // Inconnues de la base maître : aucun nom plutôt qu'un nom douteux.
    expect(noms.slice(1).every((n) => n === undefined)).toBe(true);
    expect(await lignesTracees()).toBe(50);
    const e = (await lr.etatListe(a, { segmentId: s })).reliee!;
    expect(e).toMatchObject({ a_ajouter: 0, en_cours: false, derniere: { entres: 5, ecartes: {} } });
    expect(Date.parse(e.maj_le!)).toBeGreaterThan(Date.now() - 60_000);
  });

  test("les sorties se comptent, celles qui ne se prospectent plus à part (radiée), et rien n'est retiré ; revenue, elle n'est ni renvoyée ni recomptée", async () => {
    const { a, s } = await relie();
    await maj(a, s);
    odh.horsFiltre = new Set(["100000001", "100000002", "100000003"]);
    odh.bloques.add("100000003");
    expect((await lr.etatListe(a, { segmentId: s })).reliee).toMatchObject({ a_ajouter: 0, a_sortir: 3, dont_non_prospectables: 1, sorties_appliquees: false });
    await maj(a, s);
    expect(mail.contacts.size).toBe(45);
    odh.horsFiltre.clear();
    expect((await lr.etatListe(a, { segmentId: s })).reliee).toMatchObject({ a_ajouter: 0, a_sortir: 0 });
    expect(await lignesTracees()).toBe(45);
  });

  test("un désinscrit est écarté par Mail, compté, et pas reproposé à chaque mise à jour", async () => {
    mail.desinscrits.add("contact@e100000004.invalid");
    const { a, s } = await relie();
    expect(await maj(a, s)).toMatchObject({ entres: 44, ecartes: { desinscrit: 1 } });
    expect((await lr.etatListe(a, { segmentId: s })).reliee).toMatchObject({ a_ajouter: 0 });
  });

  test("deux personnes cliquent en même temps : une seule mise à jour, rien en double", async () => {
    const { a, s } = await relie();
    const b = await appel();
    const r = await Promise.allSettled([maj(a, s), maj(b, s)]);
    expect(r.filter((x) => x.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    for (const x of r) if (x.status === "rejected") expect(x.reason).toEqual(refus("en_cours"));
    expect(imports()).toHaveLength(1);
    expect(await lignesTracees()).toBe(45);
  });

  test("verrou tenu par un collègue : refus dit, pas d'import ; abandonné depuis sept minutes, il se reprend", async () => {
    const { a, s } = await relie();
    await prisma.atlasListeMail.update({ where: { segmentId: s }, data: { geste: randomUUID(), gesteDepuis: new Date() } });
    await expect(maj(a, s)).rejects.toEqual(refus("en_cours"));
    expect((await lr.etatListe(a, { segmentId: s })).reliee).toMatchObject({ en_cours: true });
    await expect(lr.delierListe(a, { segmentId: s })).rejects.toEqual(refus("en_cours"));
    expect(imports()).toHaveLength(0);
    await prisma.atlasListeMail.update({ where: { segmentId: s }, data: { gesteDepuis: new Date(Date.now() - 500_000) } });
    expect(await maj(a, s)).toMatchObject({ entres: 45 });
  });

  test("par pages de 1 000 ; une panne à la deuxième ne perd ni ne double rien, et rend la main", async () => {
    odh.n = 2300;
    const { a, s } = await relie();
    mail.sautePage = 2;
    await expect(maj(a, s)).rejects.toBeTruthy();
    expect((await lr.etatListe(a, { segmentId: s })).reliee).toMatchObject({ membres: 1000, a_ajouter: 1300, en_cours: false });
    expect(await maj(await appel(), s)).toMatchObject({ entres: 1300, reste: 0 });
    expect(mail.contacts.size).toBe(2300);
    expect(await lignesTracees()).toBe(2300);
  });

  test("quota du jour : la mise à jour s'arrête à 5 000, et le reste attend", async () => {
    odh.n = 5200;
    const { a, s } = await relie();
    await expect(maj(a, s)).rejects.toThrow(/Quota du jour/);
    expect((await lr.etatListe(a, { segmentId: s })).reliee).toMatchObject({ membres: 5000, a_ajouter: 200, en_cours: false });
    expect(await lignesTracees()).toBe(5000);
  });

  test("refus : liste qui démarre une séquence, liste inconnue, segment trop grand, déjà reliée, plan gratuit, réglage éteint", async () => {
    const a = await appel();
    const s = await segment();
    await expect(lr.relierListe(a, { segmentId: s, listeId: "absente" })).rejects.toEqual(refus("liste_inconnue"));
    mail.sequence.add("reserve");
    await expect(lr.relierListe(a, { segmentId: s, listeId: "reserve" })).rejects.toEqual(refus("sequence"));
    mail.sequence.clear();
    odh.n = lr.LISTE_MAX + 1;
    await expect(lr.relierListe(a, { segmentId: s, listeId: "reserve" })).rejects.toEqual(refus("segment_trop_grand"));
    odh.n = 45;
    mail.listes.set("autre", "Autre");
    await lr.relierListe(a, { segmentId: s, listeId: "reserve" });
    await lr.relierListe(a, { segmentId: s, listeId: "reserve" }); // réponse perdue : la même liaison passe
    await expect(lr.relierListe(a, { segmentId: s, listeId: "autre" })).rejects.toEqual(refus("deja_reliee"));
    await expect(lr.relierListe(a, { segmentId: await segment(), listeId: "reserve" })).rejects.toEqual(refus("deja_reliee"));
    await expect(lr.relierListe(await appel("gratuit"), { segmentId: await segment("gratuit"), listeId: "reserve" })).rejects.toEqual(refus("plan"));
    process.env.ATLAS_LISTE_RELIEE = "";
    await expect(lr.etatListe(a, { segmentId: s })).rejects.toEqual(refus("eteinte"));
    expect(await li.etatLiaisons(a)).not.toHaveProperty("listeReliee");
  });

  test("la séquence posée APRÈS la liaison bloque la mise à jour : rien n'est écrit, rien n'est compté", async () => {
    const { a, s } = await relie();
    mail.sequence.add("reserve");
    await expect(maj(a, s)).rejects.toEqual(refus("sequence"));
    expect(mail.contacts.size).toBe(0);
    expect(await lignesTracees()).toBe(0);
  });

  test("ce qui attend un clic, pour le tableau de bord du Hub : le nombre que l'écran montre, sans rien écrire ni retirer", async () => {
    const { a, s } = await relie();
    const lire = () => lr.listesAMettreAJour(a.ctx.tenantId);
    expect(await lire()).toEqual([{ segmentId: s, segmentNom: (await prisma.atlasSegment.findUniqueOrThrow({ where: { id: s } })).nom, nombre: 45 }]);
    await maj(a, s);
    expect(await lire()).toEqual([]);
    // Retrait éteint : un clic n'y ferait rien, rien n'attend. Allumé : il attend le clic.
    odh.horsFiltre = new Set(["100000001", "100000002"]);
    odh.bloques.add("100000002");
    expect(await lire()).toEqual([]);
    process.env.ATLAS_LISTE_RETRAIT = "1";
    const avant = mail.appels.length;
    expect(await lire()).toMatchObject([{ nombre: 2 }]);
    expect(mail.appels).toHaveLength(avant);
    expect(mail.contacts.size).toBe(45);
    expect(await lr.listesAMettreAJour(randomUUID())).toEqual([]);
    process.env.ATLAS_LISTE_RELIEE = "";
    expect(await lire()).toEqual([]);
  });

  describe("sorties (ATLAS_LISTE_RETRAIT)", () => {
    const retraits = () => mail.appels.filter((x) => x.outil === "listes.retirer").map((x) => x.args.sirens as string[]);
    const nettoyer = (a: li.Appel, segmentId: string) => lr.nettoyerListe(a, { geste: randomUUID(), segmentId });
    const pleine = async () => {
      process.env.ATLAS_LISTE_RETRAIT = "1";
      const x = await relie();
      await maj(x.a, x.s);
      return x;
    };
    const etat = async (x: { a: li.Appel; s: string }) => (await lr.etatListe(x.a, { segmentId: x.s })).reliee!;

    test("un clic retire ce qui ne correspond plus ; revenue dans le segment, l'entreprise revient dans la liste", async () => {
      const x = await pleine();
      odh.horsFiltre = new Set(["100000001", "100000002"]);
      expect(await etat(x)).toMatchObject({ a_ajouter: 0, a_sortir: 2, sorties_appliquees: true });
      expect(await maj(x.a, x.s)).toMatchObject({ entres: 0, sortis: 2, gardes: {}, reste: 0 });
      expect(mail.contacts.size).toBe(43);
      expect(await etat(x)).toMatchObject({ a_sortir: 0, membres: 43, derniere: { sortis: 2 } });
      odh.horsFiltre.clear();
      expect(await etat(x)).toMatchObject({ a_ajouter: 2 });
      expect(await maj(x.a, x.s)).toMatchObject({ entres: 2, sortis: 0 });
      expect(mail.contacts.size).toBe(45);
    });

    test("à l'ouverture, seules celles qui ne se prospectent plus partent, et une seule fois", async () => {
      const x = await pleine();
      odh.horsFiltre = new Set(["100000001", "100000002", "100000003"]);
      odh.bloques.add("100000003");
      odh.bloques.add("100000002");
      mail.garde.set("100000002", "desinscrit");
      expect(await nettoyer(x.a, x.s)).toMatchObject({ sortis: 1, gardes: { desinscrit: 1 } });
      expect(await nettoyer(x.a, x.s)).toMatchObject({ sortis: 0, gardes: {} });
      expect(retraits().map((l) => l.sort())).toEqual([["100000002", "100000003"]]);
      // Celle qui a seulement quitté le filtre attend le clic.
      expect(await etat(x)).toMatchObject({ a_sortir: 1, dont_non_prospectables: 0 });
    });

    test("gardée pour un envoi en cours : redemandée au clic suivant, une fois par clic ; gardée pour de bon : plus jamais", async () => {
      const x = await pleine();
      odh.horsFiltre = new Set(["100000001", "100000002"]);
      mail.garde.set("100000001", "sequence_en_cours");
      mail.garde.set("100000002", "remis_par_un_autre");
      expect(await maj(x.a, x.s)).toMatchObject({ sortis: 0, gardes: { sequence_en_cours: 1, remis_par_un_autre: 1 } });
      expect(retraits()).toHaveLength(1);
      expect(await etat(x)).toMatchObject({ a_sortir: 1, en_envoi: 1 });
      mail.garde.clear();
      expect(await maj(x.a, x.s)).toMatchObject({ sortis: 1 });
      expect(retraits()[1]).toEqual(["100000001"]);
      expect(await etat(x)).toMatchObject({ a_sortir: 0, en_envoi: 0 });
    });

    test("un segment vidé ne vide pas la liste sans confirmation", async () => {
      const x = await pleine();
      odh.horsFiltre = new Set([...mail.contacts.values()].map((c) => String(c.siren)));
      for (const s of odh.horsFiltre) odh.bloques.add(s);
      await expect(nettoyer(x.a, x.s)).rejects.toEqual(refus("viderait"));
      await expect(maj(x.a, x.s)).rejects.toEqual(refus("viderait"));
      expect(mail.contacts.size).toBe(45);
      expect(await etat(x)).toMatchObject({ en_cours: false, membres: 45 });
      expect(await lr.mettreAJourListe(x.a, { geste: randomUUID(), page: 0, segmentId: x.s, vider: true })).toMatchObject({ sortis: 45, reste: 0 });
      expect(mail.contacts.size).toBe(0);
    });

    test("retrait coupé au Hub : les ajouts passent, l'écran le sait ; réponse incohérente de Mail : rien n'est oublié", async () => {
      const x = await pleine();
      odh.horsFiltre = new Set(["100000001"]);
      odh.n = 50;
      hub.paire["notifuse:listes.retirer"] = false;
      expect(await maj(x.a, x.s)).toMatchObject({ entres: 5, sortis: 0, retrait_refuse: true, reste: 0 });
      expect(await etat(x)).toMatchObject({ a_ajouter: 0, a_sortir: 1, en_cours: false });
      hub.paire = {};
      mail.ment = "dry_run";
      await expect(maj(x.a, x.s)).rejects.toEqual(refus("reponse_invalide"));
      expect(await etat(x)).toMatchObject({ membres: 50, a_sortir: 1 });
    });

    test("trop de demandes au Hub en plein retrait : « patientez », pas « non autorisé » ; les ajouts restent, le clic suivant finit", async () => {
      const x = await pleine();
      odh.horsFiltre = new Set(["100000001"]);
      odh.n = 50;
      hub.plafond = "notifuse:listes.retirer";
      await expect(maj(x.a, x.s)).rejects.toEqual(refus("plafond"));
      expect(await etat(x)).toMatchObject({ a_ajouter: 0, a_sortir: 1, membres: 50, en_cours: false });
      hub.plafond = null;
      expect(await maj(x.a, x.s)).toMatchObject({ entres: 0, sortis: 1, retrait_refuse: false });
    });

    test("réglage éteint : rien ne part, ni au clic ni à l'ouverture", async () => {
      const x = await relie();
      await maj(x.a, x.s);
      odh.horsFiltre = new Set(["100000001"]);
      odh.bloques.add("100000001");
      await maj(x.a, x.s);
      expect(await nettoyer(x.a, x.s)).toMatchObject({ sortis: 0 });
      expect(retraits()).toEqual([]);
    });
  });

  test("l'empreinte de l'aperçu change à chaque liaison, mise à jour et filtre, et seulement là", async () => {
    const lire = () => lr.empreinteListes(T.paye.t);
    const { a, s } = await relie();
    const vues = [await lire()];
    expect(await lire()).toBe(vues[0]);
    await maj(a, s);
    vues.push(await lire());
    await seg.modifierSegment(T.paye.t, s, { filtre: { conditions: [{ champ: "departement", op: "dans", valeur: ["38"] }] } }, { id: "h", via: "interface" });
    vues.push(await lire());
    await lr.delierListe(a, { segmentId: s });
    vues.push(await lire());
    expect(new Set(vues).size).toBe(4);
  });

  test("un autre espace ne voit ni ne touche la liaison ; segment supprimé : la liste redevient libre ; aucune coordonnée en base", async () => {
    const { a, s } = await relie();
    await maj(a, s);
    const autre = await appel("autre");
    await expect(lr.etatListe(autre, { segmentId: s })).rejects.toBeTruthy();
    await lr.delierListe(autre, { segmentId: s });
    const l = await prisma.atlasListeMail.findUniqueOrThrow({ where: { segmentId: s }, include: { membres: true } });
    expect(JSON.stringify(l)).not.toMatch(/@|0400000000|GABARROCA/);
    await seg.supprimerSegment(T.paye.t, s, false, { id: "epreuve" });
    expect(await prisma.atlasListeMailMembre.count({ where: { relieeId: l.id } })).toBe(0);
    await lr.relierListe(a, { segmentId: await segment(), listeId: "reserve" });
  });
});

describe("les mêmes gestes par l'IA de la personne (01/01/2027) : l'autorisation vient du Hub, jamais d'une session", () => {
  const ia = (nom = "paye", plus: Record<string, unknown> = {}) => {
    const poigneeIa = randomBytes(32).toString("base64url");
    hub.poignees.set(poigneeIa, { user: T[nom].hubUser, tenant: T[nom].hub });
    return { ctx: T[nom].ctx, workspaceId: null, client: "Claude", poigneeIa, ...plus } as unknown as Parameters<(typeof OUTILS_LIAISONS)[number]["run"]>[1];
  };
  const outilIa = async (nom: string, args: Record<string, unknown>, c = ia()) => {
    const o = OUTILS_LIAISONS.find((x) => x.name === nom)!;
    return (await o.run(o.input.parse(args), c)) as Record<string, unknown>;
  };

  test("parcours entier : liste créée, segment relié, rempli, élargi, réduit ; l'historique dit que c'est l'IA", async () => {
    process.env.ATLAS_LISTE_RETRAIT = "1";
    const s = await segment();
    const l = await outilIa("creer_liste_mail", { nom: "Par l'IA" });
    expect((await outilIa("lister_listes_mail", {})).listes).toContainEqual({ id: l.id, nom: "Par l'IA", sequence: false });
    await outilIa("relier_liste_mail", { segment_id: s, liste_id: l.id });
    expect(await outilIa("mettre_a_jour_liste_mail", { segment_id: s })).toMatchObject({ entres: 45, reste: 0 });
    odh.n = 50;
    expect((await outilIa("lire_liste_reliee", { segment_id: s })).reliee).toMatchObject({ a_ajouter: 5 });
    await outilIa("mettre_a_jour_liste_mail", { segment_id: s });
    odh.n = 48;
    expect(await outilIa("mettre_a_jour_liste_mail", { segment_id: s })).toMatchObject({ sortis: 2, reste: 0 });
    expect(mail.contacts.size).toBe(48);
    const traces = await prisma.atlasExport.findMany({ where: { tenantId: T.paye.t, canal: "liaison" }, select: { client: true } });
    expect(traces.length).toBeGreaterThan(0);
    expect(new Set(traces.map((x) => x.client))).toEqual(new Set(["Claude"]));
    expect(await prisma.sessionDelegation.count({ where: { userId: T.paye.u } })).toBe(0); // l'autorisation n'est jamais gardée
  });

  test("plus de 1 000 entreprises : un seul appel suffit, rien en double", async () => {
    odh.n = 2300;
    const s = await segment();
    await outilIa("relier_liste_mail", { segment_id: s, liste_id: "reserve" });
    expect(await outilIa("mettre_a_jour_liste_mail", { segment_id: s })).toMatchObject({ entres: 2300, reste: 0 });
    expect(mail.contacts.size).toBe(2300);
  });

  test("segment vers une liste : simuler n'écrit rien, envoyer suit sans second appel ; reprendre le même geste n'ajoute ni ne compte rien", async () => {
    const s = await segment();
    expect(await outilIa("envoyer_vers_mail", { segment_id: s, liste_id: "reserve", simuler: true })).toMatchObject({ total: 45, entreprises_contactables: 59, sans_email: 14, telephone_seul: 14, explication: expect.stringMatching(/^45 contacts à verser, sur 59 entreprises contactables : 14 n'ont qu'un téléphone/) });
    expect(mail.contacts.size).toBe(0);
    const r = await outilIa("envoyer_vers_mail", { segment_id: s, liste_id: "reserve" });
    expect(r.explication).toMatch(/^45 contacts versés/);
    expect(r).toMatchObject({ crees: 45, curseur_suivant: null });
    await outilIa("envoyer_vers_mail", { segment_id: s, liste_id: "reserve", geste: r.geste });
    expect(mail.contacts.size).toBe(45);
    expect(await lignesTracees()).toBe(45);
  });

  test("vers le CRM : une fiche, puis un segment page après page avec le même geste", async () => {
    const s = await segment();
    let r = await outilIa("envoyer_au_crm", { segment_id: s });
    const geste = r.geste;
    while (r.curseur_suivant) r = await outilIa("envoyer_au_crm", { segment_id: s, curseur: r.curseur_suivant, geste });
    expect(crm.fiches.size).toBe(45);
    expect(await outilIa("envoyer_au_crm", { siren: [...crm.fiches.keys()][0] })).toMatchObject({ sort: "deja" });
  });

  test("mêmes refus que l'écran : sans autorisation, autorisation d'un autre espace, rôle lecteur ; rien ne part", async () => {
    const s = await segment();
    const essai = (c: ReturnType<typeof ia>, seg_ = s) => outilIa("envoyer_vers_mail", { segment_id: seg_, liste_id: "reserve" }, c).then(() => "parti", (e: { code?: string }) => e.code);
    expect(await essai(ia("paye", { poigneeIa: null }))).toBe("autorisation_absente");
    // L'IA sait quoi dire à la personne : le bouton de l'écran, lui, marche.
    await expect(outilIa("envoyer_vers_mail", { segment_id: s, liste_id: "reserve" }, ia("paye", { poigneeIa: null }))).rejects.toThrow(/Elle peut le faire elle-même maintenant : ouvrir https?:/);
    expect(await essai(ia("paye", { poigneeIa: (ia("autre") as unknown as { poigneeIa: string }).poigneeIa }))).not.toBe("parti");
    const lecteur = { ...T.paye.ctx, isAdmin: false, workspaces: T.paye.ctx.workspaces.map((w) => ({ ...w, role: "viewer" })) };
    expect(await essai(ia("paye", { ctx: lecteur }))).toBe("lecture_seule");
    expect(mail.contacts.size).toBe(0);
    expect(mail.appels).toHaveLength(0);
  });

  test("aucune réponse à l'IA ne porte d'email ni de téléphone", async () => {
    const s = await segment();
    const r = [await outilIa("envoyer_vers_mail", { segment_id: s, liste_id: "reserve" }), await outilIa("envoyer_au_crm", { segment_id: s }), await outilIa("lister_listes_mail", {})];
    expect(JSON.stringify(r)).not.toMatch(/@|0400000000|GABARROCA/);
  });
});
