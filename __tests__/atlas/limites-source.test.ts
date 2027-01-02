/**
 * Limites et pannes de ClickHouse, telles que l'écran et l'IA les voient (23/12) :
 *  - limite du compte dépassée (15 M lignes lues) : 400 avec un message qui dit comment resserrer, pas « Erreur interne » ;
 *  - ClickHouse injoignable (coupure de 11:44 à 11:46) : 503 « momentanément indisponibles », pas « Erreur du serveur » ;
 *  - recherche par nom : le NAF et le département du filtre restreignent la sous-requête de la base maître.
 */
import { beforeEach, describe, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";

vi.hoisted(() => {
  process.env.ATLAS_SIMULE = "1";
});
const { panne, getCtx } = vi.hoisted(() => ({ panne: { mode: "" as "" | "limite" | "injoignable" | "vraie", vraie: null as null | ((f: unknown) => Promise<number>) }, getCtx: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/rate-limit", () => ({ isRateLimited: vi.fn(() => false) }));
vi.mock("@/lib/auth/user-context", () => ({ getUserContext: getCtx, resolveInsertWorkspaceId: vi.fn(async () => "w"), refusSansContexte: vi.fn() }));
vi.mock("@/atlas/source", async (orig) => {
  const vrai = await orig<typeof import("@/atlas/source")>();
  const { SourceIndisponible } = await import("@/lib/mcp/erreur");
  const simulee = new vrai.SourceSimulee(200);
  const compter = simulee.compter.bind(simulee);
  simulee.compter = async (f: unknown) => {
    if (panne.mode === "limite") throw new vrai.LimiteDepassee("ClickHouse 500 : Code: 158. DB::Exception: Limit for rows (controlled by 'max_rows_to_read' setting) exceeded");
    if (panne.mode === "injoignable") throw new SourceIndisponible("TypeError : fetch failed");
    if (panne.mode === "vraie") return panne.vraie!(f);
    return compter(f);
  };
  return { ...vrai, sourceMarche: () => simulee };
});

import { POST } from "@/app/api/atlas/[outil]/route";
import { FileAttente, LimiteDepassee, MESSAGE_TROP_LARGE, SourceClickHouse } from "@/atlas/source";
import { compilerFiltre } from "@/atlas/filtres";
import { MESSAGE_INDISPONIBLE, SourceIndisponible } from "@/lib/mcp/erreur";
import { messageErreur } from "@/components/atlas/api";

const source = (reponse: () => Promise<Response>) =>
  new SourceClickHouse({ url: "http://ch.test/", user: "u", password: "p" }, (async () => reponse()) as unknown as typeof fetch);
const erreur = (status: number, corps: string) => async () => new Response(corps, { status });
const filtre = { conditions: [{ champ: "departement", op: "dans", valeur: ["69"] }] };

describe("source ClickHouse : chaque échec a sa classe", () => {
  test("limite du compte (code 158) : LimiteDepassee, qui garde le texte de ClickHouse pour les replis", async () => {
    const e = await source(erreur(500, "Code: 158. DB::Exception: Limit for rows (controlled by 'max_rows_to_read' setting) exceeded, max rows: 15.00 million. (TOO_MANY_ROWS)"))
      .compter(filtre).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(LimiteDepassee);
    expect((e as Error).message).toMatch(/Code: 158/);
  });

  test("connexion refusée ou 15 s sans réponse : SourceIndisponible, 503", async () => {
    const e = await source(async () => { throw new TypeError("fetch failed"); }).compter(filtre).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(SourceIndisponible);
    expect((e as SourceIndisponible).status).toBe(503);
    expect((e as Error).message).toBe(MESSAGE_INDISPONIBLE);
  });

  test("relais en 502 sans réponse de ClickHouse, ou mémoire épuisée (241) : SourceIndisponible", async () => {
    expect(await source(erreur(502, "<html>Bad Gateway</html>")).compter(filtre).catch((x: unknown) => x)).toBeInstanceOf(SourceIndisponible);
    expect(await source(erreur(500, "Code: 241. DB::Exception: User memory limit exceeded (MEMORY_LIMIT_EXCEEDED)")).compter(filtre).catch((x: unknown) => x)).toBeInstanceOf(SourceIndisponible);
  });

  test("erreur de requête (code 62, 184) : ni limite ni panne, elle reste une erreur interne à corriger chez nous", async () => {
    const e = await source(erreur(400, "Code: 184. DB::Exception: Aggregate function found in WHERE. (ILLEGAL_AGGREGATION)")).compter(filtre).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(SourceIndisponible);
    expect(e).not.toBeInstanceOf(LimiteDepassee);
  });
});

/** Un faux ClickHouse qui répond dans l'ordre donné, puis répète la dernière réponse. Pauses de 1 ms. */
function occupe(...reponses: (() => Promise<Response>)[]) {
  const vu = { appels: 0 };
  const s = new SourceClickHouse({ url: "http://ch.test/", user: "u", password: "p" }, (async () => reponses[Math.min(vu.appels++, reponses.length - 1)]()) as unknown as typeof fetch, new FileAttente(3), 1);
  return { s, vu };
}
const SEPT = async () => new Response(JSON.stringify({ data: [{ n: "7" }] }));
const PLEIN = "Code: 241. DB::Exception: (total) memory limit exceeded: would use 3.36 GiB, maximum: 4.50 GiB. (MEMORY_LIMIT_EXCEEDED)";
const OCCUPE = "Code: 202. DB::Exception: Too many simultaneous queries (TOO_MANY_SIMULTANEOUS_QUERIES)";

describe("ClickHouse trop occupé (241, 202) : la lecture est rejouée, puis dite clairement", () => {
  test.each([["241", PLEIN], ["202", OCCUPE]])("%s : refusée deux fois, acceptée à la troisième, la personne ne voit rien", async (_c, texte) => {
    const { s, vu } = occupe(erreur(500, texte), erreur(500, texte), SEPT);
    expect(await s.compter(filtre)).toBe(7);
    expect(vu.appels).toBe(3);
  });

  test.each([["241", PLEIN], ["202", OCCUPE]])("%s sans fin : quatre envois en tout, puis « momentanément indisponibles », jamais le texte de ClickHouse", async (_c, texte) => {
    const { s, vu } = occupe(erreur(500, texte));
    const e = await s.compter(filtre).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(SourceIndisponible);
    expect((e as Error).message).toBe(MESSAGE_INDISPONIBLE);
    expect(vu.appels).toBe(4);
  });

  test("refus arrivé en cours de réponse, sous un statut 200 : rejoué, jamais une liste tronquée prise pour entière", async () => {
    for (const corps of [JSON.stringify({ data: [{ n: "3" }], exception: PLEIN }), `{"data":[{"n":"3"},\n${PLEIN}`]) {
      const { s, vu } = occupe(async () => new Response(corps), SEPT);
      expect(await s.compter(filtre)).toBe(7);
      expect(vu.appels).toBe(2);
    }
  });

  test("réponse coupée : aucune coordonnée dans le message technique", async () => {
    for (const fin of [`\n${PLEIN}`, ""]) {
      const e = await occupe(async () => new Response(`{"data":[{"email":"jean@exemple.fr"},${fin}`)).s.compter(filtre).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(SourceIndisponible);
      expect((e as SourceIndisponible).cause_technique).not.toContain("exemple.fr");
    }
  });

  test("ni une limite, ni une panne de réseau, ni une requête fausse ne se rejoue", async () => {
    for (const r of [erreur(500, "Code: 158. (TOO_MANY_ROWS)"), erreur(400, "Code: 62. Syntax error"), erreur(502, "<html>"), async () => { throw new TypeError("fetch failed"); }]) {
      const { s, vu } = occupe(r);
      await s.compter(filtre).catch(() => undefined);
      expect(vu.appels).toBe(1);
    }
  });
});

describe("POST /api/atlas/explorer_marche : ce que l'écran reçoit", () => {
  const appel = () =>
    POST(new NextRequest("https://p.test/api/atlas/explorer_marche", { method: "POST", body: JSON.stringify({ filtre }), headers: { "content-type": "application/json" } }), { params: Promise.resolve({ outil: "explorer_marche" }) });
  beforeEach(() => {
    panne.mode = "";
    getCtx.mockResolvedValue({ userId: "u-1", email: "a@b.fr", tenantId: "t-1", tenantOwnerId: "u-0", isAdmin: false, activeWorkspaceId: "w", workspaces: [{ id: "w", name: "W", slug: "w", role: "member", visibilityScope: "all" }] });
  });

  test("limite dépassée : 400 et le message qui dit comment resserrer", async () => {
    panne.mode = "limite";
    const r = await appel();
    expect(r.status).toBe(400);
    expect((await r.json()).error).toBe(MESSAGE_TROP_LARGE);
  });

  test("ClickHouse injoignable : 503, et l'écran affiche « momentanément indisponibles »", async () => {
    panne.mode = "injoignable";
    const r = await appel();
    expect(r.status).toBe(503);
    const corps = await r.json();
    expect(corps.error).toBe(MESSAGE_INDISPONIBLE);
    expect(messageErreur(503, corps)).toMatch(/momentanément indisponibles/);
    expect(messageErreur(500, { error: "Erreur interne" })).toBe("Erreur du serveur, réessayez.");
  });
});

describe("de ClickHouse plein jusqu'à l'écran", () => {
  const appel = () =>
    POST(new NextRequest("https://p.test/api/atlas/explorer_marche", { method: "POST", body: JSON.stringify({ filtre }), headers: { "content-type": "application/json" } }), { params: Promise.resolve({ outil: "explorer_marche" }) });
  test("un refus puis une réponse : 200 ; refus sans fin : 503 et une phrase claire", async () => {
    panne.mode = "vraie";
    const un = occupe(erreur(500, PLEIN), SEPT);
    panne.vraie = (f) => un.s.compter(f);
    expect((await appel()).status).toBe(200);
    const jamais = occupe(erreur(500, PLEIN));
    panne.vraie = (f) => jamais.s.compter(f);
    const r = await appel();
    expect(r.status).toBe(503);
    const corps = await r.json();
    expect(messageErreur(503, corps)).toBe(MESSAGE_INDISPONIBLE);
    expect(JSON.stringify(corps)).not.toMatch(/Code|GiB|ClickHouse/);
    panne.mode = "";
  });
});

describe("recherche par nom : NAF et département restreignent la base maître", () => {
  const sousRequete = (conditions: unknown[]) => {
    const { where, params } = compilerFiltre({ conditions });
    // La sous-requête s'arrête à la parenthèse qui ferme la sienne (les paramètres {pN:Array(String)} en contiennent).
    const debut = where.indexOf("siren IN (SELECT siren FROM odh.company_master_current WHERE ");
    let dedans = "";
    if (debut >= 0) {
      let prof = 1;
      for (const ch of where.slice(where.indexOf("WHERE ", debut) + 6)) {
        prof += ch === "(" ? 1 : ch === ")" ? -1 : 0;
        if (prof === 0) break;
        dedans += ch;
      }
    }
    return { dedans, params };
  };

  test("le cas du 23/12 (« mariage » sur 14 départements) : le département entre dans la sous-requête", () => {
    const { dedans } = sousRequete([
      { champ: "nom", op: "contient", valeur: "mariage" },
      { champ: "departement", op: "dans", valeur: ["69", "01", "38", "42", "71", "73", "74", "26", "07", "39", "43", "63", "03", "21"] },
    ]);
    expect(dedans).toMatch(/hasAnyTokens\(name_terms, \{p\d+:Array\(String\)\}\) AND department IN \{p\d+:Array\(String\)\}/);
  });

  test("le NAF normalisé, et les codes de la base maître pour la Corse et l'outre-mer", () => {
    const { dedans, params } = sousRequete([
      { champ: "nom", op: "contient", valeur: "boulangerie" },
      { champ: "naf", op: "dans", valeur: ["10.71C"] },
      { champ: "departement", op: "dans", valeur: ["2A", "98"] },
    ]);
    expect(dedans).toMatch(/naf_code IN/);
    const valeurs = Object.values(params).map((p) => p.valeur);
    expect(valeurs).toContainEqual(["1071C"]);
    expect(valeurs).toContainEqual(["2A", "20", "98", "987", "988"]);
  });

  test("« hors » ne restreint pas la sous-requête, et un nom seul la laisse telle quelle", () => {
    expect(sousRequete([{ champ: "nom", op: "contient", valeur: "mariage" }, { champ: "departement", op: "hors", valeur: ["69"] }]).dedans).not.toMatch(/department/);
    expect(sousRequete([{ champ: "nom", op: "contient", valeur: "mariage" }]).dedans).not.toMatch(/ AND /);
  });
});
