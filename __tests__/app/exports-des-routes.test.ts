/**
 * Un fichier route.ts n'exporte que ce que Next accepte : les verbes HTTP et les réglages de segment. Tout autre export
 * (une constante, un type) fait échouer `next build` en CI (« does not match the required types of a Next.js Route »)
 * alors que tsc passe : vu le 12/12 sur issue-magic-link (REBOND_COUPE exporté), le déploiement est tombé au build.
 * Ce test tourne avant le push et attrape la classe entière.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";

const PERMIS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "dynamic", "dynamicParams", "revalidate", "fetchCache", "runtime", "preferredRegion", "maxDuration", "generateStaticParams"]);

const racine = path.resolve(__dirname, "../../src/app");
const routes = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = path.join(d, f); return statSync(p).isDirectory() ? routes(p) : f === "route.ts" ? [p] : []; });

/** Les noms exportés d'un fichier (déclarations et `export const { A, B } = …`), commentaires retirés. */
export function exportes(source: string): string[] {
  const s = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const noms = [...s.matchAll(/^export\s+(?:async\s+)?(?:function|const|let|var|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
  for (const m of s.matchAll(/^export\s+const\s*\{([^}]*)\}/gm)) noms.push(...m[1].split(",").map((x) => x.trim().split(/\s*:\s*/).pop()!).filter(Boolean));
  for (const m of s.matchAll(/^export\s*\{([^}]*)\}/gm)) noms.push(...m[1].split(",").map((x) => x.trim().split(/\s+as\s+/).pop()!).filter(Boolean));
  if (/^export\s+default\b/m.test(s)) noms.push("default");
  return noms;
}

test("le relevé voit les exports, y compris un export interdit (contrôle positif)", () => {
  expect(exportes('export const REBOND_COUPE = 1;\nexport async function POST() {}')).toEqual(["REBOND_COUPE", "POST"]);
  expect(exportes("export const { GET, POST } = handlers;")).toEqual(["GET", "POST"]);
  expect(exportes("// export const X = 1\nexport const dynamic = 'force-dynamic';")).toEqual(["dynamic"]);
});

test("chaque route.ts n'exporte que des verbes HTTP et des réglages de segment", () => {
  const fichiers = routes(racine);
  expect(fichiers.length).toBeGreaterThan(40);
  const fautes = fichiers.flatMap((f) => exportes(readFileSync(f, "utf8")).filter((n) => !PERMIS.has(n)).map((n) => `${path.relative(racine, f)} exporte ${n}`));
  expect(fautes).toEqual([]);
});
