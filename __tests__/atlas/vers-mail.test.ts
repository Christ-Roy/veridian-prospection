/**
 * segment_vers_mail (onboarding IA du freemium, 25/12) : deux temps, 30 contacts par jour au gratuit, jeton Mail du Hub contre
 * la poignée `subject_grant` du Hub (un seul échange), drapeau ATLAS_ONBOARDING_MAIL. Base en mémoire, source simulée, faux Hub et faux Mail (fetch injecté,
 * qui appliquent le contrat : jeton à usage unique, autorisation fraîche refusée, import idempotent par adresse).
 */
import { createHmac, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.hoisted(() => {
  process.env.ATLAS_SIMULE = "1";
  process.env.HUB_API_SECRET = "secret-partage-hub-epreuve-0123456789";
  process.env.ATLAS_ONBOARDING_MAIL = "1";
  process.env.ATLAS_LIAISONS = "crm=*;notifuse=*";
});

type Row = Record<string, unknown> & { id?: string };
const db = vi.hoisted(() => ({ t: {} as Record<string, Row[]>, segs: new Map<string, { nom: string; filtre: unknown; supprime?: boolean }>(), plan: "freemium", hubTenant: "11111111-1111-4111-8111-111111111111" as string | null }));
const compteurs = vi.hoisted(() => new Map<string, number>());

vi.mock("@/lib/compteurs", () => ({
  minuitParis: async () => new Date("2026-12-24T23:00:00Z"),
  consommer: async (cle: string, _f: Date, n: number, plafond: number) => {
    const t = compteurs.get(cle) ?? 0;
    if (t + n > plafond) return { accepte: false, total: t };
    compteurs.set(cle, t + n);
    return { accepte: true, total: t + n };
  },
  rendre: async (cle: string, _f: Date, n: number) => void compteurs.set(cle, Math.max(0, (compteurs.get(cle) ?? 0) - n)),
  lireCompteur: async (cle: string) => compteurs.get(cle) ?? 0,
}));

vi.mock("@/lib/prisma", () => {
  const ok = (r: Row, w: Record<string, unknown> = {}) =>
    Object.entries(w).every(([k, v]) => {
      if (v && typeof v === "object" && !(v instanceof Date)) {
        const o = v as Record<string, unknown>;
        if ("gte" in o) return (r[k] as Date) >= (o.gte as Date);
        if ("gt" in o) return (r[k] as Date) > (o.gt as Date);
        if ("lt" in o) return (r[k] as Date) < (o.lt as Date);
        if ("in" in o) return (o.in as unknown[]).includes(r[k]);
        return true;
      }
      return r[k] === v;
    });
  const modele = (nom: string, unique?: string[]) => {
    const t = () => (db.t[nom] ??= []);
    const trouver = (w: Record<string, unknown>) => {
      const cle = Object.keys(w).find((k) => k.includes("_"));
      return t().find((r) => (cle ? Object.entries(w[cle] as Record<string, unknown>).every(([k, v]) => r[k] === v) : ok(r, w)));
    };
    return {
      findFirst: async ({ where, orderBy }: { where?: Record<string, unknown>; orderBy?: Record<string, "asc" | "desc"> } = {}) => {
        const l = t().filter((r) => ok(r, where));
        if (orderBy) l.sort((a, b) => ((a[Object.keys(orderBy)[0]] as number) > (b[Object.keys(orderBy)[0]] as number) ? 1 : -1) * (Object.values(orderBy)[0] === "desc" ? -1 : 1));
        return l[0] ?? null;
      },
      findMany: async ({ where }: { where: Record<string, unknown> }) => t().filter((r) => ok(r, where)),
      findUnique: async ({ where }: { where: Record<string, unknown> }) => trouver(where) ?? null,
      findUniqueOrThrow: async ({ where }: { where: Record<string, unknown> }) => {
        const r = trouver(where);
        if (!r) throw new Error("introuvable");
        return r;
      },
      create: async ({ data }: { data: Row }) => {
        const r = { id: randomUUID(), creeLe: new Date(), majLe: new Date(), ...data };
        t().push(r);
        return r;
      },
      createMany: async ({ data }: { data: Row[] }) => {
        let count = 0;
        for (const d of data) {
          if (unique && t().some((r) => unique.every((k) => r[k] === d[k]))) continue;
          t().push({ id: randomUUID(), creeLe: new Date(), majLe: new Date(), ...d });
          count++;
        }
        return { count };
      },
      update: async ({ where, data }: { where: { id: string }; data: Row }) => Object.assign(t().find((r) => r.id === where.id)!, data),
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Row }) => {
        const l = t().filter((r) => ok(r, where));
        l.forEach((r) => Object.assign(r, data));
        return { count: l.length };
      },
      delete: async ({ where }: { where: { id: string } }) => void (db.t[nom] = t().filter((r) => r.id !== where.id)),
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        const avant = t().length;
        db.t[nom] = t().filter((r) => !ok(r, where));
        return { count: avant - db.t[nom].length };
      },
      aggregate: async ({ where }: { where: Record<string, unknown> }) => ({ _sum: { lignes: t().filter((r) => ok(r, { tenantId: where.tenantId })).reduce((s, r) => s + (r.lignes as number), 0) } }),
    };
  };
  const prisma = {
    tenant: { findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, plan: db.plan, hubTenantId: db.hubTenant }) },
    atlasSegment: { findFirst: async ({ where }: { where: { id: string } }) => (db.segs.has(where.id) ? { deletedAt: db.segs.get(where.id)!.supprime ? new Date() : null } : null) },
    atlasExtraction: modele("atlasExtraction"),
    atlasEnvoi: modele("atlasEnvoi", ["tenantId", "geste", "etape"]),
    atlasExport: modele("atlasExport"),
    atlasVerseMail: modele("atlasVerseMail", ["tenantId", "siren"]),
    atlasListeMailMembre: modele("atlasListeMailMembre"),
    $transaction: async (f: (tx: unknown) => unknown) => f(prisma),
    $queryRaw: async () => [{ j: new Date(Date.now() - 86_400_000), v: "" }],
  };
  return { prisma };
});
// Les segments : un par identifiant, filtre figé (la base de segments a ses propres épreuves).
vi.mock("@/atlas/segments", async (o) => ({
  ...(await o<typeof import("@/atlas/segments")>()),
  lireSegment: async (_t: string, id: string) => {
    const s = db.segs.get(id);
    if (!s) throw new (await o<typeof import("@/atlas/segments")>()).Introuvable("segment introuvable");
    return { id, nom: s.nom, version: 1, filtre: s.filtre, scoring: null, colonnes: [], dossier_id: null, parent_id: null };
  },
  filtreEffectif: async (_t: string, id: string) => db.segs.get(id)!.filtre,
  scoringCourant: async () => null,
}));
vi.mock("@/lib/auth/user-context", () => ({ getUserContext: async () => ctx().ctx, refusSansContexte: () => new Response("{}", { status: 401 }), resolveInsertWorkspaceId: async () => "w" }));

import { OUTILS_ATLAS } from "@/atlas/outils-mcp";
import { extraireSegment, RefusExtraction } from "@/atlas/extraction";
import { appelDe, segmentVersCrm, segmentVersMail } from "@/atlas/liaisons";
import { dedoublonner, reseau } from "@/atlas/vers-mail";
import { sourceMarche } from "@/atlas/source";
import { traiter } from "@/lib/mcp/protocole";
import { jetonMailPourMcp } from "@/lib/liaisons/hub";
import type { UserContext } from "@/lib/auth/user-context";

const TENANT = "tenant-A";
function ctx(extra: object = {}) {
  const c: UserContext = { userId: "u-1", email: "a@b.fr", tenantId: TENANT, tenantOwnerId: "u-1", workspaces: [{ id: "w", name: "W", slug: "w", role: "member", visibilityScope: "all" }], isAdmin: false, activeWorkspaceId: "w" };
  return { ctx: c, workspaceId: "w", client: "claude", ...extra };
}
let id = 0;
const direct = (nom: string, args: Record<string, unknown>, c = ctx()) => OUTILS_ATLAS.find((o) => o.name === nom)!.run(OUTILS_ATLAS.find((o) => o.name === nom)!.input.parse(args), c);
const refus = async (f: () => Promise<unknown>) => f().then(() => null, (e: Error & { status?: number }) => ({ message: e.message, status: e.status }));
async function appel(nom: string, args: Record<string, unknown>, c = ctx()) {
  const r = await traiter({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name: nom, arguments: args } }, c);
  if (r?.error) return { erreur: r.error.message };
  const res = r!.result as { isError?: boolean; content: { text: string }[] };
  return res.isError ? { erreur: res.content[0].text } : JSON.parse(res.content[0].text);
}
const segment = (filtre: unknown, nom = "Mon segment") => {
  const sid = randomUUID();
  db.segs.set(sid, { nom, filtre });
  return sid;
};
const DEP = (d: string) => ({ conditions: [{ champ: "departement", op: "dans", valeur: [d] }, { champ: "email", op: "renseigne", valeur: true }] });
const TOUS = { conditions: [{ champ: "email", op: "renseigne", valeur: true }] };
const COORDONNEE = /@|\b0[1-9](?:[ .]?\d{2}){4}\b/;

// ---------------------------------------------------------------- faux Hub et faux Mail

const hub = {
  grants: new Set<string>(),
  demandes: [] as { corps: string; entetes: Record<string, string> }[],
  tenantRendu: null as string | null,
  refus: null as null | { status: number; code: string; retryAfter?: string },
};
/** Une poignée émise par le Hub au clic « Lancer » : valable 15 min, elle couvre plusieurs échanges (Hub, 25/12). */
const G = () => {
  const g = `grant-${randomUUID().replaceAll("-", "")}`;
  hub.grants.add(g);
  return g;
};
const mail = { appels: [] as { action: string; args: Record<string, unknown>; cle: string; auth: string }[], contacts: new Set<string>(), listes: new Map<string, string>(), jetons: new Set<string>(), sansAppel: false };
const json = (status: number, corps: unknown, entetes: Record<string, string> = {}) => new Response(JSON.stringify(corps), { status, headers: { "Content-Type": "application/json", ...entetes } });
const domaine = (e: string) => e.split("@")[1]?.toLowerCase();
reseau.fetchImpl = (async (url: string | URL, init: RequestInit) => {
  const u = new URL(String(url));
  const brut = String(init.body);
  const h = init.headers as Record<string, string>;
  if (u.hostname === "app.veridian.site" && u.pathname === "/api/delegation/jeton") {
    hub.demandes.push({ corps: brut, entetes: h });
    // Le contrat du Hub : en-têtes et signature sur le corps brut.
    const ts = h["X-Veridian-Timestamp"], nonce = h["X-Veridian-Nonce"];
    const bon = h["X-Veridian-App"] === "prospection" && /^\d{13}$/.test(ts) && /^[A-Za-z0-9_-]{16,128}$/.test(nonce) && h["X-Veridian-Hub-Signature"] === createHmac("sha256", process.env.HUB_API_SECRET!).update(`${ts}.${nonce}.${brut}`).digest("hex");
    if (!bon) return json(401, { error: "signature" });
    const corps = JSON.parse(brut);
    if (hub.refus) return json(hub.refus.status, { error: hub.refus.code }, hub.refus.retryAfter ? { "Retry-After": hub.refus.retryAfter } : {});
    if (!hub.grants.has(corps.subject_grant)) return json(403, { error: "grant_invalid" });
    const jeton = `jeton-mail-${randomUUID()}`;
    mail.jetons.add(jeton);
    return json(200, { access_token: jeton, expires_in: 120, url: "https://notifuse.app.veridian.site/api/veridian/actions", tenant_id: hub.tenantRendu ?? db.hubTenant });
  }
  // Mail : jeton du Hub, portée de contacts.ecrire, import idempotent par adresse ; deux contacts d'un même domaine dans un lot : un seul.
  const t = /^Bearer (.+)$/.exec(h.Authorization)?.[1] ?? "";
  // Jeton de 120 s à usage unique chez Mail : un second appel avec le même jeton est refusé.
  if (!mail.jetons.delete(t)) return json(401, { error: "jeton" });
  const corps = JSON.parse(brut);
  const action = u.pathname.split("/").pop()!;
  mail.appels.push({ action, args: corps, cle: h["Idempotency-Key"], auth: t });
  if (action === "listes.creer") {
    mail.listes.set(corps.id, corps.name);
    return json(200, { action, resultat: { id: corps.id, name: corps.name } });
  }
  let crees = 0, existants = 0, ecartes = 0;
  const domaines = new Set<string>();
  for (const c of corps.contacts as { email: string }[]) {
    if (domaines.has(domaine(c.email)!)) ecartes++;
    else {
      domaines.add(domaine(c.email)!);
      mail.contacts.has(c.email) ? existants++ : (mail.contacts.add(c.email), crees++);
    }
  }
  return json(200, { action, rejoue: false, resultat: { dry_run: corps.dry_run, received: corps.contacts.length, created: crees, existing: existants, skipped: ecartes ? { meme_domaine: ecartes } : {} } });
}) as typeof fetch;

beforeEach(() => {
  for (const k of Object.keys(db.t)) db.t[k] = [];
  db.segs.clear();
  db.plan = "freemium";
  db.hubTenant = "11111111-1111-4111-8111-111111111111";
  process.env.ATLAS_ONBOARDING_MAIL = "1";
  compteurs.clear();
  Object.assign(hub, { demandes: [], tenantRendu: null, refus: null });
  hub.grants.clear();
  mail.jetons.clear();
  mail.appels.length = 0;
  mail.contacts.clear();
  mail.listes.clear();
});

describe("segment_vers_mail : simuler", () => {
  test("rend la liste figée, le nombre, ce qui part aujourd'hui, 5 lignes au plus sans coordonnée ; n'appelle ni le Hub ni Mail", async () => {
    const s = segment(DEP("69"));
    const r = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    expect(r.erreur).toBeUndefined();
    expect(r.liste_figee_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.nombre).toBeGreaterThan(30);
    expect(r.partiront_aujourd_hui).toBe(30);
    expect(r.plafond_par_jour).toBe(30);
    expect(r.echantillon.length).toBeGreaterThan(0);
    expect(r.echantillon.length).toBeLessThanOrEqual(5);
    expect(Object.keys(r.echantillon[0]).sort()).toEqual(["commune", "naf", "nom"]);
    expect(JSON.stringify(r)).not.toMatch(COORDONNEE);
    expect(hub.demandes).toHaveLength(0);
    expect(mail.appels).toHaveLength(0);
    // La même simulation, le même jour : la même liste.
    expect((await appel("segment_vers_mail", { segment_id: s, simuler: true })).liste_figee_id).toBe(r.liste_figee_id);
  });

  test("le reste du jour entre dans la simulation : min(nombre, reste)", async () => {
    compteurs.set(`onboarding-mail:${TENANT}`, 25);
    const r = await appel("segment_vers_mail", { segment_id: segment(DEP("38")), simuler: true });
    expect(r.reste_aujourd_hui).toBe(5);
    expect(r.partiront_aujourd_hui).toBe(5);
  });

  test("entrées incohérentes ou segment d'un autre espace : erreur lisible", async () => {
    const s = segment(TOUS);
    expect((await appel("segment_vers_mail", { segment_id: s })).erreur).toMatch(/un seul des deux/);
    expect((await appel("segment_vers_mail", { segment_id: s, simuler: true, confirmer: randomUUID(), subject_grant: G() })).erreur).toMatch(/un seul des deux/);
    expect((await appel("segment_vers_mail", { segment_id: randomUUID(), simuler: true })).erreur).toMatch(/introuvable/i);
  });
});

describe("segment_vers_mail : confirmer", () => {
  test("segment supprimé entre-temps : refus clair, avant tout quota et toute autorisation", async () => {
    const s = segment(DEP("69"));
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    db.segs.get(s)!.supprime = true;
    expect(await refus(() => direct("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id, subject_grant: G() }))).toMatchObject({ status: 409, message: expect.stringContaining("segment_supprime") });
    expect((await appel("segment_vers_mail", { segment_id: s, simuler: true })).erreur).toContain("segment_supprime");
    expect(hub.demandes).toHaveLength(0);
    expect(mail.appels).toHaveLength(0);
    expect(compteurs.size).toBe(0);
  });

  test("importe exactement la liste figée (30 au gratuit), dans une liste de Mail créée, avec un jeton par appel ; rejoué = premier résultat", async () => {
    const s = segment(DEP("69"));
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    const r = await appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id, subject_grant: G() });
    expect(r.erreur).toBeUndefined();
    expect(r.envoyes).toBe(30);
    expect(r.crees).toBe(30);
    expect(r.reste_aujourd_hui).toBe(0);
    expect(r.liste.nom).toBe("Atlas · Mon segment");
    expect(JSON.stringify(r)).not.toMatch(COORDONNEE);
    // Un échange par appel à Mail (Hub, 25/12) : deux échanges au corps strict, deux jetons distincts, aucun réutilisé.
    expect(hub.demandes).toHaveLength(2);
    expect(new Set(mail.appels.map((a) => a.auth)).size).toBe(mail.appels.length);
    expect(Object.keys(JSON.parse(hub.demandes[0].corps)).sort()).toEqual(["audience", "grant_type", "motif", "scope", "subject_grant"]);
    expect(JSON.parse(hub.demandes[0].corps)).toMatchObject({ grant_type: "urn:ietf:params:oauth:grant-type:token-exchange", audience: "notifuse", scope: "notifuse:contacts.ecrire", motif: "segment_vers_mail" });
    const [creer, importer] = mail.appels;
    expect(creer.action).toBe("listes.creer");
    expect(importer.action).toBe("contacts.importer");
    expect(importer.args.list_ids).toEqual([creer.args.id]);
    expect(importer.args).not.toHaveProperty("allow_triggers");
    // Exactement la liste figée : les 30 premières adresses du segment, dans l'ordre de la liste.
    const figee = db.t.atlasExtraction.find((e) => e.id === sim.liste_figee_id)!.sirens as string[];
    const attendues = (await sourceMarche().extraire(figee.slice(0, 30))).map((l) => l.email);
    expect((importer.args.contacts as { email: string }[]).map((c) => c.email)).toEqual(attendues);
    // Rejoué : le premier résultat, ni Hub ni Mail rappelés.
    const n = mail.appels.length;
    const bis = await appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id, subject_grant: G() });
    expect(bis).toMatchObject({ envoyes: 30, rejoue: true });
    expect(mail.appels).toHaveLength(n);
  });

  test("deux appels simultanés : un seul travaille", async () => {
    const s = segment(DEP("69"));
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    const [a, b] = await Promise.all([appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id, subject_grant: G() }), appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id, subject_grant: G() })]);
    const gagnants = [a, b].filter((x) => !x.erreur);
    expect(gagnants.length + [a, b].filter((x) => /déjà en cours/.test(x.erreur ?? "")).length).toBe(2);
    expect(mail.appels.filter((x) => x.action === "contacts.importer")).toHaveLength(1);
    expect(compteurs.get(`onboarding-mail:${TENANT}`)).toBe(30);
  });

  test("au-delà de 30 par jour : 429 lisible, sans rien appeler ; le lendemain (compteur remis) ça repart", async () => {
    const s1 = segment(DEP("69"));
    const s2 = segment(DEP("38"), "Isère");
    const sim1 = await appel("segment_vers_mail", { segment_id: s1, simuler: true });
    await appel("segment_vers_mail", { segment_id: s1, confirmer: sim1.liste_figee_id, subject_grant: G() });
    const sim2 = await appel("segment_vers_mail", { segment_id: s2, simuler: true });
    expect(sim2.partiront_aujourd_hui).toBe(0);
    const n = hub.demandes.length;
    const e = await refus(() => direct("segment_vers_mail", { segment_id: s2, confirmer: sim2.liste_figee_id, subject_grant: G() }));
    expect(e).toMatchObject({ status: 429 });
    expect(e!.message).toMatch(/Quota du jour atteint : 30 contacts/);
    expect(hub.demandes).toHaveLength(n);
    compteurs.clear();
    expect((await appel("segment_vers_mail", { segment_id: s2, confirmer: sim2.liste_figee_id, subject_grant: G() })).envoyes).toBe(30);
  });

  test("poignée absente : refus net autorisation_absente (403), sans appeler le Hub, sans débiter, sans import partiel", async () => {
    const s = segment(DEP("69"));
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    const e = await refus(() => direct("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id }));
    expect(e).toMatchObject({ status: 403 });
    expect(e!.message).toMatch(/^autorisation_absente : le lancement passe par le Hub/);
    expect(hub.demandes).toHaveLength(0);
    expect(mail.appels).toHaveLength(0);
    expect(compteurs.get(`onboarding-mail:${TENANT}`) ?? 0).toBe(0);
  });

  test("le Hub répond grant_invalid (périmée, inconnue ou déjà servie) : 403 autorisation_absente, rien d'importé, quota rendu ; une poignée neuve passe", async () => {
    const s = segment(DEP("69"));
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    const e = await refus(() => direct("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id, subject_grant: "grant-inconnue-du-hub-0123456789" }));
    expect(e).toMatchObject({ status: 403 });
    expect(e!.message).toMatch(/^autorisation_absente : Autorisation de lancement expirée ou déjà utilisée$/);
    expect(hub.demandes).toHaveLength(1);
    expect(mail.appels).toHaveLength(0);
    expect(mail.contacts.size).toBe(0);
    expect(compteurs.get(`onboarding-mail:${TENANT}`) ?? 0).toBe(0);
    // Une poignée neuve, valide, passe (elle couvre tous les échanges du lancement).
    expect((await appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id, subject_grant: G() })).envoyes).toBe(30);
  });

  test("refus du Hub traduits en messages lisibles, 429 avec Retry-After", async () => {
    const s = segment(DEP("69"));
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    const attendus: [number, string, RegExp][] = [
      [403, "pair_not_allowed", /n'est pas encore ouverte/], [403, "integration_off", /indisponible dans votre organisation/], [403, "app_not_open", /pas encore accès à Mail/],
      [403, "not_member", /plus membre/], [403, "tenant_suspended", /suspendue/], [429, "rate_limited", /Trop d'envois/],
    ];
    for (const [status, code, msg] of attendus) {
      hub.refus = { status, code, retryAfter: "17" };
      const e = await refus(() => direct("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id, subject_grant: G() }));
      expect(e, code).toMatchObject({ status: status === 429 ? 429 : 403 });
      expect(e!.message, code).toMatch(msg);
    }
    expect(mail.appels).toHaveLength(0);
    expect(compteurs.get(`onboarding-mail:${TENANT}`) ?? 0).toBe(0);
  });

  test("le corps et les en-têtes de l'échange respectent le contrat du Hub (signature sur le corps brut, 13 chiffres, nonce)", async () => {
    const s = segment(DEP("69"));
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    const g = G();
    await appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id, subject_grant: g });
    const { corps, entetes } = hub.demandes[0];
    expect(corps).toBe(JSON.stringify({ grant_type: "urn:ietf:params:oauth:grant-type:token-exchange", subject_grant: g, audience: "notifuse", scope: "notifuse:contacts.ecrire", motif: "segment_vers_mail" }));
    expect(entetes["X-Veridian-App"]).toBe("prospection");
    expect(entetes["X-Veridian-Timestamp"]).toMatch(/^\d{13}$/);
    expect(entetes["X-Veridian-Nonce"]).toMatch(/^[A-Za-z0-9_-]{16,128}$/);
    // (la signature est vérifiée par le faux Hub : un en-tête faux donne 401 et l'import échoue)
  });

  test("la poignée n'est ni journalisée, ni gardée en base, ni citée dans une erreur", async () => {
    const traces: string[] = [];
    const espions = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void traces.push(a.map(String).join(" "))));
    const s = segment(DEP("69"));
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    const grants: string[] = [];
    const bonne = G();
    grants.push(bonne);
    hub.refus = { status: 429, code: "rate_limited" };
    const mauvaise = "grant-refusee-par-le-hub-0123456789";
    grants.push(mauvaise);
    const messages = [
      (await refus(() => direct("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id, subject_grant: mauvaise })))!.message,
    ];
    hub.refus = null;
    const r = await appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id, subject_grant: bonne });
    expect(r.erreur).toBeUndefined();
    hub.refus = { status: 403, code: "grant_invalid" };
    messages.push((await refus(() => direct("segment_vers_mail", { segment_id: segment(DEP("38")), confirmer: sim.liste_figee_id, subject_grant: "grant-x-0123456789012345678901" })))!.message);
    espions.forEach((e) => e.mockRestore());
    const tout = JSON.stringify({ traces, messages, r, envois: db.t.atlasEnvoi, exports: db.t.atlasExport, extractions: db.t.atlasExtraction });
    for (const g of [...grants, "grant-x-0123456789012345678901"]) expect(tout).not.toContain(g);
  });

  test("jeton du Hub pour un autre espace : 403, aucun appel à Mail, quota rendu", async () => {
    const s = segment(DEP("69"));
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    hub.tenantRendu = "22222222-2222-4222-8222-222222222222";
    const e = await refus(() => direct("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id, subject_grant: G() }));
    expect(e).toMatchObject({ status: 403 });
    expect(e!.message).toMatch(/autre organisation/);
    expect(mail.appels).toHaveLength(0);
    expect(compteurs.get(`onboarding-mail:${TENANT}`) ?? 0).toBe(0);
  });

  test("liste figée d'un autre segment ou inconnue : refusée", async () => {
    const s = segment(DEP("69"));
    const autre = segment(DEP("38"));
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    expect((await appel("segment_vers_mail", { segment_id: autre, confirmer: sim.liste_figee_id, subject_grant: G() })).erreur).toMatch(/introuvable ou expirée/);
    expect((await appel("segment_vers_mail", { segment_id: s, confirmer: randomUUID(), subject_grant: G() })).erreur).toMatch(/introuvable ou expirée/);
    expect(mail.appels).toHaveLength(0);
  });

  test("seuls les envoyables, dédoublonnés : deux sociétés sur la même adresse n'en font qu'un contact", async () => {
    const s = segment(DEP("69"));
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    const vraie = sourceMarche().extraire.bind(sourceMarche());
    const spy = vi.spyOn(sourceMarche(), "extraire").mockImplementation(async (sirens) => {
      const l = await vraie(sirens);
      return [l[0], { ...l[1], email: l[0].email.toUpperCase() }, ...l.slice(2)];
    });
    const r = await appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id, subject_grant: G() });
    spy.mockRestore();
    expect(r.envoyes).toBe(29);
    const emails = (mail.appels.find((x) => x.action === "contacts.importer")!.args.contacts as { email: string }[]).map((c) => c.email.toLowerCase());
    expect(new Set(emails).size).toBe(emails.length);
    // La place des doublons est rendue au plafond du jour.
    expect(compteurs.get(`onboarding-mail:${TENANT}`)).toBe(29);
    expect(dedoublonner([{ email: "A@b.fr" }, { email: "a@B.fr " }, { email: "" }])).toEqual([{ email: "A@b.fr" }]);
  });

  test("le plafond n'est débité que de ce que Mail a réellement créé (deux contacts du même domaine dans un lot : un seul)", async () => {
    const s = segment(DEP("69"));
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    const vraie = sourceMarche().extraire.bind(sourceMarche());
    const spy = vi.spyOn(sourceMarche(), "extraire").mockImplementation(async (sirens) => {
      const l = await vraie(sirens);
      return [l[0], { ...l[1], email: `autre@${domaine(l[0].email)}` }, { ...l[2], email: `autre2@${domaine(l[0].email)}` }, ...l.slice(3)];
    });
    const r = await appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id, subject_grant: G() });
    spy.mockRestore();
    expect(r.envoyes).toBe(30);
    expect(r.crees).toBe(28);
    expect(r.ecartes).toEqual({ meme_domaine: 2 });
    expect(compteurs.get(`onboarding-mail:${TENANT}`)).toBe(28);
    expect(r.reste_aujourd_hui).toBe(2);
    expect(db.t.atlasExport.filter((x) => x.format === "onboarding-mail").map((x) => x.lignes)).toEqual([28]);
    // Rejeu : le premier résultat, ni Hub ni Mail rappelés, rien de plus débité.
    const n = mail.appels.length, h = hub.demandes.length;
    expect(await appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id, subject_grant: G() })).toMatchObject({ crees: 28, rejoue: true });
    expect(mail.appels).toHaveLength(n);
    expect(hub.demandes).toHaveLength(h);
    expect(compteurs.get(`onboarding-mail:${TENANT}`)).toBe(28);
  });

  test("plan payant : les plafonds de l'extraction (5 000), pas 30", async () => {
    db.plan = "enterprise";
    const s = segment(TOUS);
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    expect(sim.plafond_par_jour).toBe(5000);
    expect(sim.partiront_aujourd_hui).toBe(Math.min(sim.nombre, 5000));
    const r = await appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id, subject_grant: G() });
    expect(r.erreur).toBeUndefined();
    expect(r.envoyes).toBeGreaterThan(30);
    expect(compteurs.has(`onboarding-mail:${TENANT}`)).toBe(false);
  });
});

describe("d'un jour à l'autre (Hub, 01/01/2027)", () => {
  const importes = () => mail.appels.filter((x) => x.action === "contacts.importer").map((x) => (x.args.contacts as { siren: string }[]).map((c) => c.siren));
  const simuler = (s: string) => appel("segment_vers_mail", { segment_id: s, simuler: true });
  const verser = async (s: string, plus: object = {}) => appel("segment_vers_mail", { segment_id: s, confirmer: (await simuler(s)).liste_figee_id, subject_grant: G(), ...plus });
  /** Minuit passe : le compteur repart, la liste figée d'hier n'est plus celle du jour. */
  const demain = () => {
    compteurs.clear();
    for (const k of ["atlasExtraction", "atlasExport"]) for (const r of db.t[k] ?? []) r.creeLe = new Date(Date.now() - 3 * 86_400_000);
  };

  test("le lendemain : les 30 suivantes, dans la même liste de Mail ; restant baisse d'autant", async () => {
    const s = segment(DEP("69"));
    const total = (await simuler(s)).restant;
    const a = await verser(s);
    demain();
    const sim = await simuler(s);
    expect(sim).toMatchObject({ nombre: total - 30, restant: total - 30, epuise: false });
    const b = await verser(s);
    const [j1, j2] = importes();
    expect([j1.length, j2.length > 0, j2.filter((x) => j1.includes(x))]).toEqual([30, true, []]);
    expect(b.liste.id).toBe(a.liste.id);
    expect(b.restant).toBe(total - 30 - j2.length);
  });

  test("écartées par Mail, ou seconde société sur la même boîte : on avance, elles ne reviennent pas", async () => {
    const s = segment(DEP("69"));
    const vraie = sourceMarche().extraire.bind(sourceMarche());
    const spy = vi.spyOn(sourceMarche(), "extraire").mockImplementation(async (sirens) => {
      const l = await vraie(sirens);
      return l.length < 4 ? l : [l[0], { ...l[1], email: `autre@${domaine(l[0].email)}` }, { ...l[2], email: l[0].email }, ...l.slice(3)];
    });
    expect(await verser(s)).toMatchObject({ envoyes: 29, crees: 28 });
    const lot = (db.t.atlasEnvoi.find((x) => x.etape === "onboarding:lot")!.resultat as { sirens: string[] }).sirens;
    demain();
    await verser(s);
    spy.mockRestore();
    expect(importes()[1].filter((x) => lot.includes(x))).toEqual([]);
  });

  test("segment épuisé : dit, et la confirmation n'use ni quota, ni poignée, ni appel à Mail", async () => {
    const s = segment(DEP("69"));
    const figee = (await simuler(s)).liste_figee_id;
    const tous = db.t.atlasExtraction.find((x) => x.id === figee)!.sirens as string[];
    // Une moitié versée par ce chemin, l'autre déjà dans une liste reliée.
    db.t.atlasVerseMail = tous.filter((_, i) => i % 2).map((siren) => ({ tenantId: TENANT, siren }));
    db.t.atlasListeMailMembre = tous.filter((_, i) => !(i % 2)).map((siren) => ({ siren }));
    expect(await simuler(s)).toMatchObject({ nombre: 0, restant: 0, epuise: true, avertissement: expect.stringMatching(/déjà été versées/) });
    expect(await verser(s)).toMatchObject({ liste: null, envoyes: 0, restant: 0, epuise: true, reste_aujourd_hui: 30 });
    expect([hub.demandes.length, mail.appels.length, compteurs.get(`onboarding-mail:${TENANT}`) ?? 0]).toEqual([0, 0, 0]);
    // Un autre espace n'en sait rien.
    db.t.atlasVerseMail.forEach((r) => (r.tenantId = "tenant-B"));
    db.t.atlasListeMailMembre = [];
    expect((await simuler(s)).restant).toBe(tous.length);
  });

  test("nombre : plafonne un versement payant, le suivant reprend après ; au gratuit, 30 restent 30", async () => {
    db.plan = "enterprise";
    const s = segment(TOUS);
    expect(await verser(s, { nombre: 12 })).toMatchObject({ envoyes: 12 });
    expect(db.t.atlasExport.map((x) => x.lignes)).toEqual([12]);
    demain();
    await verser(s, { nombre: 12 });
    expect(new Set(importes().flat()).size).toBe(24);
    db.plan = "freemium";
    demain();
    expect(await verser(s, { nombre: 400 })).toMatchObject({ envoyes: 30 });
    expect((await appel("segment_vers_mail", { segment_id: s, simuler: true, nombre: 5 })).erreur).toMatch(/nombre ne va qu'avec confirmer/);
  });

  test("gratuit, trois cibles qui se recoupent : 10, 10 et 10 le même jour, aucune entreprise deux fois ; la quatrième attend demain", async () => {
    const [s1, s2, s3] = [segment(DEP("69"), "Rhône"), segment(TOUS, "France"), segment(DEP("69"), "Rhône bis")];
    for (const s of [s1, s2, s3]) expect(await verser(s, { nombre: 10 })).toMatchObject({ envoyes: 10 });
    expect(new Set(importes().flat()).size).toBe(30);
    expect(mail.listes.size).toBe(3);
    expect((await verser(segment(DEP("38"), "Isère"), { nombre: 10 })).erreur).toMatch(/Quota du jour atteint/);
  });

  test("panne après l'import : le même geste reprend le MÊME lot, rien n'est sauté ni renvoyé", async () => {
    const s = segment(DEP("69"));
    const figee = (await simuler(s)).liste_figee_id;
    const { prisma } = await import("@/lib/prisma");
    const spy = vi.spyOn(prisma.atlasExport, "create").mockRejectedValueOnce(new Error("base muette"));
    expect((await appel("segment_vers_mail", { segment_id: s, confirmer: figee, subject_grant: G() })).erreur).toBeTruthy();
    spy.mockRestore();
    expect(compteurs.get(`onboarding-mail:${TENANT}`)).toBe(0);
    expect(await appel("segment_vers_mail", { segment_id: s, confirmer: figee, subject_grant: G() })).toMatchObject({ envoyes: 30, crees: 30 });
    expect(importes()).toHaveLength(1);
    expect(db.t.atlasVerseMail).toHaveLength(30);
  });
});

describe("drapeau, droits, jeton", () => {
  test("ATLAS_ONBOARDING_MAIL vide : « pas encore disponible », 404 propre, ni Hub ni Mail", async () => {
    process.env.ATLAS_ONBOARDING_MAIL = "";
    const s = segment(DEP("69"));
    for (const args of [{ segment_id: s, simuler: true }, { segment_id: s, confirmer: randomUUID(), subject_grant: G() }]) {
      db.plan = "freemium"; // pas de bouton sur l'écran : on ne l'y envoie pas
      expect(await refus(() => direct("segment_vers_mail", args))).toEqual({ message: "segment_vers_mail n'est pas encore disponible. Le segment est gardé dans Atlas.", status: 404 });
      db.plan = "enterprise"; // le bouton marche : l'IA donne le lien du segment
      expect((await refus(() => direct("segment_vers_mail", args)))!.message).toContain(`/?segment=${s}, puis « Envoyer vers Mail »`);
      // Une IA a son propre outil (porte du Hub, 02/01/2027) : on l'y envoie d'abord ; l'écran, lui, n'en parle pas.
      expect((await refus(() => direct("segment_vers_mail", args, { ...ctx(), client: "claude" })))!.message).toMatch(/Utilisez envoyer_vers_mail .*S'il refuse, la personne peut le faire elle-même/);
      expect((await refus(() => direct("segment_vers_mail", args, { ...ctx(), client: null } as never)))!.message).not.toMatch(/envoyer_vers_mail/);
      expect((await appel("segment_vers_mail", args)).erreur).toMatch(/pas encore disponible/);
    }
    expect(hub.demandes).toHaveLength(0);
    expect(mail.appels).toHaveLength(0);
  });

  test("lecture seule : l'outil n'apparaît pas et un appel direct est refusé", async () => {
    const lecteur = ctx({ ctx: { ...ctx().ctx, lectureSeule: "member_frozen" } });
    const r = await traiter({ jsonrpc: "2.0", id: 1, method: "tools/list" }, lecteur);
    expect((r!.result as { tools: { name: string }[] }).tools.map((t) => t.name)).not.toContain("segment_vers_mail");
    expect((await appel("segment_vers_mail", { segment_id: segment(TOUS), simuler: true }, lecteur)).erreur).toBeTruthy();
  });

  test("subject_grant avec simuler : refusé par le schéma", async () => {
    expect((await appel("segment_vers_mail", { segment_id: segment(TOUS), simuler: true, subject_grant: "grant-0123456789012345678901" })).erreur).toMatch(/ne va qu'avec confirmer/);
  });

  test("jetonMailPourMcp : Hub injoignable ou en panne, jamais « poignée invalide » à tort ; une adresse hors Veridian ne reçoit rien", async () => {
    const o = (f: typeof fetch) => ({ fetchImpl: f });
    const G0 = "grant-0123456789012345678901";
    await expect(jetonMailPourMcp(G0, db.hubTenant!, o((async () => { throw new Error("réseau"); }) as typeof fetch))).rejects.toMatchObject({ code: "hub_injoignable", statut: 503 });
    await expect(jetonMailPourMcp(G0, db.hubTenant!, o((async () => json(500, {})) as typeof fetch))).rejects.toMatchObject({ code: "hub_refus" });
    await expect(jetonMailPourMcp(G0, db.hubTenant!, o((async () => json(429, {}, { "Retry-After": "17" })) as typeof fetch))).rejects.toMatchObject({ code: "plafond", statut: 429, attendre: 17 });
    await expect(jetonMailPourMcp(G0, db.hubTenant!, o((async () => json(403, { error: "grant_invalid" })) as typeof fetch))).rejects.toMatchObject({ code: "autorisation_absente", statut: 403 });
    await expect(jetonMailPourMcp(G0, db.hubTenant!, o((async () => json(200, { access_token: "x".repeat(30), url: "https://evil.example/x", tenant_id: db.hubTenant })) as typeof fetch))).rejects.toMatchObject({ code: "hub_refus" });
  });
});

describe("la règle « réservé au payant » ne bouge nulle part ailleurs", () => {
  test("plan gratuit : extraire_segment, export, boutons CRM et Mail de l'écran restent refusés ; seul segment_vers_mail passe", async () => {
    const s = segment(DEP("69"));
    // extraire_segment (outil MCP et fonction)
    expect((await appel("extraire_segment", { segment_id: s })).erreur).toMatch(/réservée aux plans payants/);
    await expect(extraireSegment({ tenantId: TENANT, userId: "u-1", client: null }, { segmentId: s, limite: 10 })).rejects.toBeInstanceOf(RefusExtraction);
    // /api/atlas/export
    const { GET } = await import("@/app/api/atlas/export/route");
    const { NextRequest } = await import("next/server");
    const res = await GET(new NextRequest(`http://localhost/api/atlas/export?segment_id=${s}&format=csv`));
    expect(res.status).toBe(402);
    expect((await res.json()).error).toBe("export_reserve_plan_payant");
    // Liens CRM et Mail de l'écran
    const a = await appelDe(ctx().ctx, "session-1");
    expect(a.payant).toBe(false);
    await expect(segmentVersMail(a, { geste: randomUUID(), segmentId: s, listeId: "x", simulation: true })).rejects.toMatchObject({ code: "plan", statut: 402 });
    await expect(segmentVersCrm(a, { geste: randomUUID(), segmentId: s })).rejects.toMatchObject({ code: "plan", statut: 402 });
    // Et pourtant, dans les 30 du jour, le chemin de l'onboarding passe.
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    expect((await appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id, subject_grant: G() })).envoyes).toBe(30);
    // Rien n'a ouvert les autres portes : le compteur gratuit ne vaut que pour cet outil.
    expect((await appel("extraire_segment", { segment_id: s })).erreur).toMatch(/réservée aux plans payants/);
  });
});

