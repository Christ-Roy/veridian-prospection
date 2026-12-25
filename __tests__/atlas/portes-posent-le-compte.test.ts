/**
 * Une requête ODH sans compte échappe à la part par espace et au plafond d'attente (voulu pour les tâches internes).
 * Chaque porte UTILISATEUR doit donc poser le compte : l'écran (/api/atlas/[outil]) et le MCP passent par avecClients,
 * qui pose avecCompte ; l'export pose le sien. Une porte qui l'oublie fait échouer ce fichier.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

const lire = (f: string) => readFileSync(path.resolve(__dirname, "../..", f), "utf8");

describe("toutes les portes utilisateur posent le compte", () => {
  test("avecClients pose avecCompte sur ses deux chemins", () => {
    const c = lire("src/atlas/clients.ts");
    const corps = c.slice(c.indexOf("export async function avecClients"), c.indexOf("export async function importerClients"));
    expect(corps.match(/avecCompte\(tenantId,/g)?.length).toBe(2);
    expect(corps).not.toMatch(/return f\(\);/);
  });
  test.each([["src/app/api/atlas/[outil]/route.ts"], ["src/lib/mcp/protocole.ts"]])("%s lance chaque outil dans avecClients", (f) => {
    const s = lire(f);
    const lancements = s.match(/(selonPlan|outil\.run)\(/g) ?? [];
    expect(lancements.length).toBeGreaterThan(0);
    for (const ligne of s.split("\n").filter((l) => /(selonPlan|outil\.run)\(/.test(l) && !l.trim().startsWith("//") && !/function selonPlan/.test(l))) {
      expect(ligne).toMatch(/avecClients\(/);
    }
  });
  test("l'export (porte à part) pose le compte", () => {
    expect(lire("src/app/api/atlas/export/route.ts")).toMatch(/avecCompte\(|avecClients\(/);
  });
});
