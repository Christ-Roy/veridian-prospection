/**
 * segment_vers_mail (onboarding IA du freemium, 25/12) : deux temps, 30 contacts par jour au gratuit, jeton Mail du Hub contre
 * le JWT de l'utilisateur, drapeau ATLAS_ONBOARDING_MAIL. Base en mémoire, source simulée, faux Hub et faux Mail (fetch injecté,
 * qui appliquent le contrat : jeton à usage unique, autorisation fraîche refusée, import idempotent par adresse).
 */
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.hoisted(() => {
  process.env.ATLAS_SIMULE = "1";
  process.env.HUB_API_SECRET = "secret-partage-hub-epreuve-0123456789";
  process.env.ATLAS_ONBOARDING_MAIL = "1";
  process.env.ATLAS_LIAISONS = "crm=*;notifuse=*";
});

type Row = Record<string, unknown> & { id?: string };
const db = vi.hoisted(() => ({ t: {} as Record<string, Row[]>, segs: new Map<string, { nom: string; filtre: unknown }>(), plan: "freemium", hubTenant: "11111111-1111-4111-8111-111111111111" as string | null }));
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
    atlasExtraction: modele("atlasExtraction"),
    atlasEnvoi: modele("atlasEnvoi", ["tenantId", "geste", "etape"]),
    atlasExport: modele("atlasExport"),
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
const JWT = "jwt-de-l-utilisateur-0123456789";
function ctx(extra: object = {}) {
  const c: UserContext = { userId: "u-1", email: "a@b.fr", tenantId: TENANT, tenantOwnerId: "u-1", workspaces: [{ id: "w", name: "W", slug: "w", role: "member", visibilityScope: "all" }], isAdmin: false, activeWorkspaceId: "w" };
  return { ctx: c, workspaceId: "w", client: "claude", jeton: JWT, ...extra };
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

const hub = { autorisations: 0, demandes: [] as Record<string, unknown>[], tenantRendu: null as string | null };
const mail = { jetons: new Set<string>(), appels: [] as { action: string; args: Record<string, unknown>; cle: string }[], contacts: new Set<string>(), listes: new Map<string, string>() };
const json = (status: number, corps: unknown) => new Response(JSON.stringify(corps), { status, headers: { "Content-Type": "application/json" } });
reseau.fetchImpl = (async (url: string | URL, init: RequestInit) => {
  const u = new URL(String(url));
  const corps = JSON.parse(String(init.body));
  if (u.hostname === "app.veridian.site" && u.pathname === "/api/delegation/jeton") {
    expect((init.headers as Record<string, string>)["X-Veridian-Hub-Signature"]).toMatch(/^[0-9a-f]{64}$/);
    hub.demandes.push(corps);
    if (hub.autorisations <= 0) return json(403, { error: "no_fresh_authorization" });
    hub.autorisations--;
    const jeton = `jeton-mail-${randomUUID()}`;
    mail.jetons.add(jeton);
    return json(200, { access_token: jeton, url: "https://notifuse.app.veridian.site/api/veridian/actions", tenant_id: hub.tenantRendu ?? corps.tenant_id });
  }
  // Mail : jeton à usage unique, portée de contacts.ecrire, import idempotent par adresse.
  const t = /^Bearer (.+)$/.exec((init.headers as Record<string, string>).Authorization)?.[1] ?? "";
  if (!mail.jetons.delete(t)) return json(401, { error: "jeton" });
  const action = u.pathname.split("/").pop()!;
  mail.appels.push({ action, args: corps, cle: (init.headers as Record<string, string>)["Idempotency-Key"] });
  if (action === "listes.creer") {
    mail.listes.set(corps.id, corps.name);
    return json(200, { action, resultat: { id: corps.id, name: corps.name } });
  }
  let crees = 0, existants = 0;
  for (const c of corps.contacts as { email: string }[]) mail.contacts.has(c.email) ? existants++ : (mail.contacts.add(c.email), crees++);
  return json(200, { action, rejoue: false, resultat: { dry_run: corps.dry_run, received: corps.contacts.length, created: crees, existing: existants, skipped: {} } });
}) as typeof fetch;

beforeEach(() => {
  for (const k of Object.keys(db.t)) db.t[k] = [];
  db.segs.clear();
  db.plan = "freemium";
  db.hubTenant = "11111111-1111-4111-8111-111111111111";
  process.env.ATLAS_ONBOARDING_MAIL = "1";
  compteurs.clear();
  Object.assign(hub, { autorisations: 0, demandes: [], tenantRendu: null });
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
    expect((await appel("segment_vers_mail", { segment_id: s, simuler: true, confirmer: randomUUID() })).erreur).toMatch(/un seul des deux/);
    expect((await appel("segment_vers_mail", { segment_id: randomUUID(), simuler: true })).erreur).toMatch(/introuvable/i);
  });
});

describe("segment_vers_mail : confirmer", () => {
  test("importe exactement la liste figée (30 au gratuit), dans une liste de Mail créée, avec un jeton par appel ; rejoué = premier résultat", async () => {
    const s = segment(DEP("69"));
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    hub.autorisations = 5;
    const r = await appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id });
    expect(r.erreur).toBeUndefined();
    expect(r.envoyes).toBe(30);
    expect(r.crees).toBe(30);
    expect(r.reste_aujourd_hui).toBe(0);
    expect(r.liste.nom).toBe("Atlas · Mon segment");
    expect(JSON.stringify(r)).not.toMatch(COORDONNEE);
    // Les jetons demandés au Hub portent le JWT de l'utilisateur et l'espace Hub, rien d'autre.
    expect(hub.demandes.every((d) => d.subject_token === JWT && d.tenant_id === db.hubTenant && d.audience === "notifuse")).toBe(true);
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
    const bis = await appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id });
    expect(bis).toMatchObject({ envoyes: 30, rejoue: true });
    expect(mail.appels).toHaveLength(n);
  });

  test("deux appels simultanés : un seul travaille", async () => {
    const s = segment(DEP("69"));
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    hub.autorisations = 10;
    const [a, b] = await Promise.all([appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id }), appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id })]);
    const gagnants = [a, b].filter((x) => !x.erreur);
    expect(gagnants.length + [a, b].filter((x) => /déjà en cours/.test(x.erreur ?? "")).length).toBe(2);
    expect(mail.appels.filter((x) => x.action === "contacts.importer")).toHaveLength(1);
    expect(compteurs.get(`onboarding-mail:${TENANT}`)).toBe(30);
  });

  test("au-delà de 30 par jour : 429 lisible, sans rien appeler ; le lendemain (compteur remis) ça repart", async () => {
    hub.autorisations = 10;
    const s1 = segment(DEP("69"));
    const s2 = segment(DEP("38"), "Isère");
    const sim1 = await appel("segment_vers_mail", { segment_id: s1, simuler: true });
    await appel("segment_vers_mail", { segment_id: s1, confirmer: sim1.liste_figee_id });
    const sim2 = await appel("segment_vers_mail", { segment_id: s2, simuler: true });
    expect(sim2.partiront_aujourd_hui).toBe(0);
    const n = hub.demandes.length;
    const e = await refus(() => direct("segment_vers_mail", { segment_id: s2, confirmer: sim2.liste_figee_id }));
    expect(e).toMatchObject({ status: 429 });
    expect(e!.message).toMatch(/Quota du jour atteint : 30 contacts/);
    expect(hub.demandes).toHaveLength(n);
    compteurs.clear();
    expect((await appel("segment_vers_mail", { segment_id: s2, confirmer: sim2.liste_figee_id })).envoyes).toBe(30);
  });

  test("le Hub refuse (pas d'autorisation fraîche) : 403 « Lancement non validé par le client », rien d'importé, quota rendu ; relancé après validation, ça passe", async () => {
    const s = segment(DEP("69"));
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    const e = await refus(() => direct("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id }));
    expect(e).toEqual({ message: "Lancement non validé par le client", status: 403 });
    expect(mail.appels).toHaveLength(0);
    expect(mail.contacts.size).toBe(0);
    expect(compteurs.get(`onboarding-mail:${TENANT}`) ?? 0).toBe(0);
    hub.autorisations = 5;
    expect((await appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id })).envoyes).toBe(30);
  });

  test("jeton du Hub pour un autre espace : refusé, rien d'importé", async () => {
    const s = segment(DEP("69"));
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    hub.autorisations = 5;
    hub.tenantRendu = "22222222-2222-4222-8222-222222222222";
    expect((await appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id })).erreur).toMatch(/autre organisation/);
    expect(mail.appels).toHaveLength(0);
  });

  test("liste figée d'un autre segment ou inconnue : refusée", async () => {
    hub.autorisations = 5;
    const s = segment(DEP("69"));
    const autre = segment(DEP("38"));
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    expect((await appel("segment_vers_mail", { segment_id: autre, confirmer: sim.liste_figee_id })).erreur).toMatch(/introuvable ou expirée/);
    expect((await appel("segment_vers_mail", { segment_id: s, confirmer: randomUUID() })).erreur).toMatch(/introuvable ou expirée/);
    expect(mail.appels).toHaveLength(0);
  });

  test("seuls les envoyables, dédoublonnés : deux sociétés sur la même adresse n'en font qu'un contact", async () => {
    hub.autorisations = 5;
    const s = segment(DEP("69"));
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    const vraie = sourceMarche().extraire.bind(sourceMarche());
    const spy = vi.spyOn(sourceMarche(), "extraire").mockImplementation(async (sirens) => {
      const l = await vraie(sirens);
      return [l[0], { ...l[1], email: l[0].email.toUpperCase() }, ...l.slice(2)];
    });
    const r = await appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id });
    spy.mockRestore();
    expect(r.envoyes).toBe(29);
    const emails = (mail.appels.find((x) => x.action === "contacts.importer")!.args.contacts as { email: string }[]).map((c) => c.email.toLowerCase());
    expect(new Set(emails).size).toBe(emails.length);
    // La place des doublons est rendue au plafond du jour.
    expect(compteurs.get(`onboarding-mail:${TENANT}`)).toBe(29);
    expect(dedoublonner([{ email: "A@b.fr" }, { email: "a@B.fr " }, { email: "" }])).toEqual([{ email: "A@b.fr" }]);
  });

  test("plan payant : les plafonds de l'extraction (5 000), pas 30", async () => {
    db.plan = "enterprise";
    hub.autorisations = 20;
    const s = segment(TOUS);
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    expect(sim.plafond_par_jour).toBe(5000);
    expect(sim.partiront_aujourd_hui).toBe(Math.min(sim.nombre, 5000));
    const r = await appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id });
    expect(r.erreur).toBeUndefined();
    expect(r.envoyes).toBeGreaterThan(30);
    expect(compteurs.has(`onboarding-mail:${TENANT}`)).toBe(false);
  });
});

describe("drapeau, droits, jeton", () => {
  test("ATLAS_ONBOARDING_MAIL vide : « pas encore disponible », 404 propre, ni Hub ni Mail", async () => {
    process.env.ATLAS_ONBOARDING_MAIL = "";
    const s = segment(DEP("69"));
    for (const args of [{ segment_id: s, simuler: true }, { segment_id: s, confirmer: randomUUID() }]) {
      expect(await refus(() => direct("segment_vers_mail", args))).toEqual({ message: "segment_vers_mail n'est pas encore disponible.", status: 404 });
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

  test("sans JWT de l'utilisateur (écran, clé API) : refusé, rien d'appelé", async () => {
    const s = segment(DEP("69"));
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    const e = await refus(() => direct("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id }, ctx({ jeton: undefined })));
    expect(e).toMatchObject({ status: 401 });
    expect(hub.demandes).toHaveLength(0);
  });

  test("jetonMailPourMcp : Hub injoignable ou en panne, jamais « lancement non validé » à tort ; 429 dit d'attendre", async () => {
    const o = (f: typeof fetch) => ({ fetchImpl: f });
    await expect(jetonMailPourMcp(JWT, db.hubTenant!, o((async () => { throw new Error("réseau"); }) as typeof fetch))).rejects.toMatchObject({ code: "hub_injoignable", statut: 503 });
    await expect(jetonMailPourMcp(JWT, db.hubTenant!, o((async () => json(500, {})) as typeof fetch))).rejects.toMatchObject({ code: "hub_refus" });
    await expect(jetonMailPourMcp(JWT, db.hubTenant!, o((async () => json(429, {})) as typeof fetch))).rejects.toMatchObject({ code: "plafond", statut: 429 });
    await expect(jetonMailPourMcp(JWT, db.hubTenant!, o((async () => json(403, { error: "x" })) as typeof fetch))).rejects.toMatchObject({ code: "lancement_non_valide", statut: 403 });
    // Une adresse de Mail hors de Veridian ne reçoit jamais le jeton.
    await expect(jetonMailPourMcp(JWT, db.hubTenant!, o((async () => json(200, { access_token: "x".repeat(30), url: "https://evil.example/x", tenant_id: db.hubTenant })) as typeof fetch))).rejects.toMatchObject({ code: "hub_refus" });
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
    hub.autorisations = 5;
    const sim = await appel("segment_vers_mail", { segment_id: s, simuler: true });
    expect((await appel("segment_vers_mail", { segment_id: s, confirmer: sim.liste_figee_id })).envoyes).toBe(30);
    // Rien n'a ouvert les autres portes : le compteur gratuit ne vaut que pour cet outil.
    expect((await appel("extraire_segment", { segment_id: s })).erreur).toMatch(/réservée aux plans payants/);
  });
});
