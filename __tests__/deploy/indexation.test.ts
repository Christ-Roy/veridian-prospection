/**
 * Une page du sitemap ne part jamais avec un en-tête noindex (01/01/2027 : le middleware `noindex`, posé sur tout l'hôte, a fermé les 500 pages
 * de marché à Google depuis le 21/12, alors que la page disait « index » et que robots.txt l'autorisait). L'application, elle, le garde.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";

const marche = vi.fn();
vi.mock("@/atlas/source", () => ({ sourceMarche: () => ({ marche }) }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (k: string) => k, getFormatter: async () => ({ number: String }) }));

const prod = readFileSync(path.join(__dirname, "../../deploy/k8s/valeurs-prod.yaml"), "utf8");
type Route = { hotes: string[]; regle: string; priorite: number; middlewares: string[] };
const routes: Route[] = prod
  .slice(prod.indexOf("    routes:"), prod.indexOf("\n  migrations:"))
  .split(/\n {6}- nom: /)
  .slice(1)
  .map((b) => ({
    hotes: /^ +hotes: \[(.*)\]/m.exec(b)?.[1].split(/,\s*/) ?? [],
    regle: /^ +regle: "(.*)"/m.exec(b)?.[1] ?? "",
    priorite: Number(/^ +priorite: (\d+)/m.exec(b)?.[1] ?? 0),
    middlewares: /^ +middlewares: \[(.*)\]/m.exec(b)?.[1].split(/,\s*/) ?? [],
  }));
const HOTE = "prospection.app.veridian.site";
/** La route que Traefik choisit : la plus prioritaire de celles qui acceptent ce chemin. */
function routeDe(chemin: string): Route {
  const ok = routes.filter((r) => {
    if (!r.regle) return r.hotes.includes(HOTE);
    const exacts = [...r.regle.matchAll(/(?<!\w)Path\(`([^`]+)`\)/g)].map((m) => m[1]);
    const debuts = [...r.regle.matchAll(/PathPrefix\(`([^`]+)`\)/g)].map((m) => m[1]);
    return r.regle.includes(`Host(\`${HOTE}\`)`) && (exacts.includes(chemin) || debuts.some((d) => chemin.startsWith(d)));
  });
  return ok.sort((a, b) => b.priorite - a.priorite)[0];
}
const ligne = (cle: string, entreprises: number) => ({ cle, libelle: cle, entreprises });

beforeEach(async () => {
  vi.stubEnv("ATLAS_PUBLIC_INDEX", "1");
  vi.resetModules();
  marche.mockReset();
});

describe("indexation", () => {
  test("chaque adresse du sitemap, et le sitemap, sortent sans noindex ; un marché vide n'y est pas", async () => {
    marche.mockResolvedValue({ lignes: [ligne("7500Z", 12), ligne("2562A", 9), ligne("0114Z", 0)] });
    const urls = (await (await import("@/app/sitemap")).default()).map((u) => new URL(u.url).pathname);
    expect(urls).toHaveLength(3);
    expect(urls.some((u) => u.includes("0114z"))).toBe(false);
    for (const u of [...urls, "/sitemap.xml"]) expect(routeDe(u).middlewares, u).toEqual(["nouvel-essai"]);
  });
  test.each(["/", "/login", "/api/health", "/api/mcp", "/espaces", "/marchesx", "/marche"])("%s garde noindex", (u) => {
    expect(routeDe(u).middlewares).toContain("noindex");
  });
  test("comptes illisibles ou marché vide : la page se dit noindex ; sinon index", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const meta = async (naf: string) => (await import("@/app/marche/[naf]/page")).generateMetadata({ params: Promise.resolve({ naf }) });
    const rend = (n: number) => ({ total: { entreprises: n }, lignes: [], provenance: null });
    marche.mockRejectedValue(new Error("injoignable"));
    expect((await meta("7500z")).robots).toMatchObject({ index: false });
    marche.mockResolvedValue(rend(0));
    expect((await meta("0114z")).robots).toMatchObject({ index: false });
    marche.mockResolvedValue(rend(12));
    expect((await meta("2562a")).robots).toMatchObject({ index: true });
  });
});
