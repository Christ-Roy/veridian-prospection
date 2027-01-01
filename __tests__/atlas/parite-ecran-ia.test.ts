/**
 * Tout geste possible à l'écran existe pour l'IA, avec les mêmes droits (Robert et la parente, 01/01/2027). Deux listes comparées : ce que l'écran
 * appelle, et les outils. Un geste d'écran sans outil fait échouer ce test : ajoutez l'outil, ou écrivez ici pourquoi il n'en faut pas.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

import { ACTIONS } from "@/atlas/actions-liaisons";
import { OUTILS_ATLAS } from "@/atlas/outils-mcp";

const noms = new Set(OUTILS_ATLAS.map((o) => o.name));

/** Routes appelées par l'écran hors `/api/atlas/<outil>` (un outil par construction) et `/api/liaisons/<geste>` (ACTIONS). */
const ROUTES: Record<string, { outil: string } | { sans: string }> = {
  "/api/atlas": { outil: "explorer_marche" },
  "/api/liaisons": { outil: "envoyer_vers_mail" },
  "/api/atlas/export": { outil: "preparer_export" },
  "/api/atlas/rapport": { outil: "creer_rapport" },
  "/api/atlas/communes": { sans: "contours de la carte : du dessin, les chiffres sont dans repartir_communes" },
  "/api/liaisons/etat": { sans: "quels boutons montrer ; l'IA lit les outils visibles" },
  "/api/espaces": { sans: "choix de l'espace : l'IA choisit son organisation à la porte du Hub" },
  "/api/errors": { sans: "journal d'une erreur du navigateur" },
  "/api/oidc/logout": { sans: "fermer la session du navigateur" },
  "/api/oidc/login": { sans: "ouvrir la session du navigateur" },
};

const fichiers = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? fichiers(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []));
/** « /api/atlas/communes/${dep} » → « /api/atlas/communes » ; la partie variable tombe. */
const appels = (source: string) => [...source.matchAll(/["'`](\/api\/[a-z0-9/-]*)/g)].map((m) => m[1].replace(/\/$/, ""));

test("chaque route appelée par l'écran a son outil, ou une raison écrite", () => {
  const ecran = [...fichiers("src/components"), ...fichiers("src/app").filter((f) => f.endsWith(".tsx"))];
  const vues = new Map<string, string>();
  for (const f of ecran) for (const a of appels(readFileSync(f, "utf8"))) vues.set(a, f);
  expect(vues.size).toBeGreaterThan(4); // la lecture trouve bien les appels de l'écran
  expect([...vues].filter(([a]) => !ROUTES[a]).map(([a, f]) => `${a} (${f})`)).toEqual([]);
  for (const [route, r] of Object.entries(ROUTES)) if ("outil" in r) expect(noms, route).toContain(r.outil);
});

test("chaque outil nommé par l'écran existe", () => {
  const nommes = [...fichiers("src/components")].flatMap((f) => [...readFileSync(f, "utf8").matchAll(/\b(?:appeler|outil)(?:<[^()]*>)?\(\s*"([a-z_]+)"/g)].map((m) => m[1]));
  expect(nommes.length).toBeGreaterThan(3);
  expect(nommes.filter((n) => !noms.has(n))).toEqual([]);
});

test("chaque geste vers le CRM et Mail a son outil, écriture contre écriture", () => {
  expect(Object.keys(ACTIONS).length).toBeGreaterThanOrEqual(11);
  for (const [geste, a] of Object.entries(ACTIONS)) expect(noms, geste).toContain(a.outil);
});

test("aucun outil d'envoi ne demande l'autorisation à l'IA : elle est jointe par le Hub", () => {
  for (const nom of new Set(Object.values(ACTIONS).map((a) => a.outil))) {
    const o = OUTILS_ATLAS.find((x) => x.name === nom)!;
    expect(Object.keys(o.input.shape), nom).not.toContain("subject_grant");
  }
});
