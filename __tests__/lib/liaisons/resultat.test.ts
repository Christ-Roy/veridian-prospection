/** Le sort de chaque action remonte au Hub (contrat §5.19.5 bis), sans jamais retarder ni faire échouer l'action. */
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { appelerCrm, appelerMail } from "@/lib/liaisons/action";
import { demanderJeton } from "@/lib/liaisons/hub";

const JTI = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const SECRET = "s".repeat(40);
const json = (status: number, corps: unknown) => new Response(corps === null ? null : JSON.stringify(corps), { status });
const a = { jeton: "j".repeat(30), url: "https://x.app.veridian.site/a", jti: JTI };
let recus: { corps: Record<string, unknown>; signe: boolean }[] = [];
let hub: () => Promise<Response>;

/** L'app d'arrivée répond `cible` ; le Hub note ce qu'il reçoit. */
const reseau = (cible: () => Response | Promise<Response>) =>
  (async (url: string, o: RequestInit) => {
    if (!String(url).endsWith("/api/delegation/resultat")) return cible();
    const h = o.headers as Record<string, string>;
    recus.push({ corps: JSON.parse(String(o.body)), signe: h["X-Veridian-Hub-Signature"] === createHmac("sha256", SECRET).update(`${h["X-Veridian-Timestamp"]}.${h["X-Veridian-Nonce"]}.${o.body}`).digest("hex") });
    return hub();
  }) as unknown as typeof fetch;
const calme = () => new Promise((ok) => setTimeout(ok, 20));
const mail = (action: string, corps: Record<string, unknown>, cible: () => Response | Promise<Response>, jeton: typeof a | Omit<typeof a, "jti"> = a) => appelerMail(jeton, action, corps, "cle-12345", { fetchImpl: reseau(cible) });
const crm = (rendu: unknown) => appelerCrm(a, "app_envoyer_au_crm", {}, "cle-12345", { fetchImpl: reseau(() => json(200, { result: { content: [{ type: "text", text: JSON.stringify({ result: rendu }) }] } })) });

beforeEach(() => {
  vi.stubEnv("HUB_API_SECRET", SECRET);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  recus = [];
  hub = async () => new Response(null, { status: 204 });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("ce qui remonte", () => {
  test("import rangé : réussi, trois champs exactement, signé", async () => {
    await mail("contacts.importer", { dry_run: false }, () => json(200, { resultat: { dry_run: false, received: 2, created: 2 } }));
    await calme();
    expect(recus).toEqual([{ corps: { jti: JTI, statut: "reussi", code: "ok" }, signe: true }]);
  });
  test.each<[string, number, unknown, string, string]>([
    ["jeton rejeté", 401, { error: "jeton_refuse" }, "panne", "porte_401"],
    ["portée refusée", 403, { error: "portee_insuffisante" }, "panne", "porte_403"],
    ["personne hors de l'espace", 403, { error: "non_membre" }, "refuse", "non_membre"],
    ["panne", 502, { error: "x" }, "panne", "http_5xx"],
    ["refus de la donnée", 409, { error: "viderait-la liste@x" }, "refuse", "viderait_la_liste_x"],
    ["réponse illisible", 200, { autre: 1 }, "refuse", "reponse_illisible"],
  ])("%s", async (_n, http, corps, statut, code) => {
    await expect(mail("contacts.importer", { dry_run: false }, () => json(http, corps))).rejects.toBeTruthy();
    await calme();
    expect(recus.map((r) => r.corps)).toEqual([{ jti: JTI, statut, code }]);
  });
  test("app muette : injoignable", async () => {
    await expect(mail("listes.creer", {}, () => Promise.reject(new Error("x")))).rejects.toMatchObject({ code: "cible_injoignable" });
    await calme();
    expect(recus[0].corps).toMatchObject({ statut: "panne", code: "injoignable" });
  });
  test("une lecture ou une simulation acceptée est « lue », jamais « réussie » ; refusée à la porte, c'est une panne", async () => {
    await mail("listes.lister", {}, () => json(200, { resultat: { lists: [] } }));
    await mail("contacts.importer", { dry_run: true }, () => json(200, { resultat: { dry_run: true, received: 1, created: 1 } }));
    await calme();
    expect(recus.map((r) => r.corps)).toEqual([{ jti: JTI, statut: "lu", code: "ok" }, { jti: JTI, statut: "lu", code: "ok" }]);
    recus = [];
    await expect(mail("listes.lister", {}, () => json(401, {}))).rejects.toBeTruthy();
    await calme();
    expect(recus[0].corps).toMatchObject({ code: "porte_401" });
  });
  test("lot dont tout est écarté : refus ; lot du CRM : une fiche rangée suffit", async () => {
    await mail("contacts.importer", { dry_run: false }, () => json(200, { resultat: { dry_run: false, received: 2, created: 0, existing: 0, skipped: { desinscrit: 2 } } }));
    await crm({ ok: true, lot: true, resultats: [{ ok: false, erreur: "corbeille" }, { ok: true }] });
    await crm({ ok: true, lot: true, resultats: [{ ok: false, erreur: "droits" }] });
    await calme();
    expect(recus.map((r) => r.corps.code)).toEqual(["tout_ecarte", "ok", "droits"]);
  });
});

describe("sans jamais gêner l'action", () => {
  const ok = () => json(200, { resultat: { id: "l" } });
  test("le Hub qui ne répond pas ne retarde rien ; en panne, un seul rejeu ; 404, 409 et 410, aucun", async () => {
    hub = () => new Promise(() => {});
    const debut = Date.now();
    expect(await mail("listes.creer", {}, ok)).toEqual({ id: "l" });
    expect(Date.now() - debut).toBeLessThan(1000);
    for (const [status, envois] of [[503, 2], [404, 1], [409, 1], [410, 1]] as const) {
      recus = [];
      hub = async () => json(status, {});
      expect(await mail("listes.creer", {}, ok)).toEqual({ id: "l" });
      await calme();
      expect(recus, String(status)).toHaveLength(envois);
    }
  });
  test("sans jti, rien ne part ; le jti de l'échange est gardé s'il est un UUID", async () => {
    await mail("listes.creer", {}, ok, { jeton: a.jeton, url: a.url });
    await calme();
    expect(recus).toEqual([]);
    const d = { poignee: "p".repeat(40), cible: "crm" as const, hubTenantId: "t", motif: "x" };
    const echange = (jti?: unknown) => demanderJeton(d, { fetchImpl: (async () => json(200, { access_token: a.jeton, tenant_id: "t", url: a.url, jti })) as unknown as typeof fetch });
    expect(await echange(JTI)).toEqual(a);
    for (const x of [undefined, "pas-un-uuid", 3]) expect(await echange(x)).not.toHaveProperty("jti");
    // Comme le vrai Hub : le numéro est dans le jeton, rien à côté.
    const jwt = (charge: unknown) => `${Buffer.from('{"alg":"ES256"}').toString("base64url")}.${Buffer.from(JSON.stringify(charge)).toString("base64url")}.signature`;
    const recu = (access_token: string) => demanderJeton(d, { fetchImpl: (async () => json(200, { access_token, tenant_id: "t", url: a.url })) as unknown as typeof fetch });
    expect(await recu(jwt({ jti: JTI, sub: "x" }))).toMatchObject({ jti: JTI });
    for (const x of [jwt({ sub: "x" }), jwt({ jti: "pas-un-uuid" }), jwt(null), `${"x".repeat(20)}.%%%.y`]) expect(await recu(x)).not.toHaveProperty("jti");
  });
});
