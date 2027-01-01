/**
 * Préproduction (01/01/2027) : même image que la production, donc toute adresse de production oubliée dans ses réglages, ou figée au build,
 * enverrait ses visiteurs et ses contacts d'essai vers de vrais espaces.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";

import { placesOdh } from "@/atlas/source";
import { urlHub, urlSite } from "@/lib/adresses";
import { politique } from "@/lib/csp";

const lire = (f: string) => readFileSync(path.join(__dirname, "../../deploy/k8s", f), "utf8").replace(/(^|\s)#.*$/gm, "");
const commun = lire("valeurs.yaml");
const staging = lire("valeurs-staging.yaml");
const cle = (yaml: string, nom: string) => yaml.match(new RegExp(`^\\s+${nom}:\\s*"?([^"\\n]*?)"?\\s*$`, "m"))?.[1];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("réglages de préproduction", () => {
  test("aucune adresse ni base de production", () => {
    expect(staging).not.toMatch(/\.app\.veridian\.site|\/\/app\.veridian\.site|prospection-pg|pg-saas/);
  });
  test("chaque adresse de production des réglages communs est remplacée", () => {
    const noms = [...commun.matchAll(/^ {6}([A-Z_]+):.*(?:app\.veridian\.site|prospection-pg)/gm)].map((m) => m[1]);
    expect(noms).toEqual(expect.arrayContaining(["HUB_API_URL", "OIDC_ISSUER", "LIAISON_URL_NOTIFUSE", "DATABASE_URL"]));
    for (const n of noms) expect(cle(staging, n), n).toMatch(/\.staging\.veridian\.site|non-prod-rw\.bases\.svc/);
  });
  test("adresses que le code remplace par la production quand elles manquent", () => {
    for (const n of ["APP_URL", "NEXTAUTH_URL", "HUB_PUBLIC_URL", "HUB_MCP_ISSUER", "MCP_PUBLIC_URL"]) expect(cle(staging, n), n).toContain(".staging.veridian.site");
  });
  test("compte ODH à part, deux requêtes à la fois ; jamais indexée", () => {
    expect(cle(staging, "CLICKHOUSE_USER")).toBe("prospection_staging_ro");
    expect(placesOdh({ CLICKHOUSE_SIMULTANEES: cle(staging, "CLICKHOUSE_SIMULTANEES") } as unknown as NodeJS.ProcessEnv)).toBe(2);
    expect(cle(staging, "ATLAS_PUBLIC_INDEX")).toBe("");
  });
  test("le lancement de l'onboarding vers Mail n'est réglé ni en commun ni en production", () => {
    expect(commun + lire("valeurs-prod.yaml")).not.toContain("ATLAS_ONBOARDING_MAIL");
  });
});

test("le bridage ODH ne peut que réduire", () => {
  for (const [v, n] of [[undefined, 4], ["", 4], ["2", 2], ["1", 1], ["0", 4], ["12", 4], ["abc", 4], ["2.5", 4]] as const) {
    expect(placesOdh({ CLICKHOUSE_SIMULTANEES: v } as unknown as NodeJS.ProcessEnv), String(v)).toBe(n);
  }
});

describe("adresses lues à l'exécution, pas celles du build", () => {
  test("serveur : APP_URL et HUB_PUBLIC_URL passent devant les valeurs figées", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://prospection.app.veridian.site");
    vi.stubEnv("NEXT_PUBLIC_HUB_URL", "https://app.veridian.site");
    vi.stubEnv("APP_URL", "https://prospection.staging.veridian.site/");
    vi.stubEnv("HUB_PUBLIC_URL", "https://hub.staging.veridian.site");
    expect(urlSite()).toBe("https://prospection.staging.veridian.site");
    expect(urlHub()).toBe("https://hub.staging.veridian.site");
    expect(politique("n", false)).toContain("frame-src https://hub.staging.veridian.site;");
  });
  test("navigateur : l'adresse donnée par la page", () => {
    vi.stubEnv("NEXT_PUBLIC_HUB_URL", "https://app.veridian.site");
    vi.stubGlobal("document", { documentElement: { dataset: { hub: "https://hub.staging.veridian.site" } } });
    expect(urlHub()).toBe("https://hub.staging.veridian.site");
  });
});
