/**
 * Le secret partagé avec le Hub porte UN nom, celui du coffre (`PROSPECTION_HUB_API_SECRET` → `HUB_API_SECRET`), depuis
 * le renouvellement du 11/12 : le job le rend depuis la Variable Nomad, le code ne lit que lui. Remettre l'ancien nom
 * `TENANT_API_SECRET` dans le job ou en repli dans le code fait échouer ce fichier.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

import { secretCourant } from "@/lib/hub/secrets";

const job = readFileSync(path.join(__dirname, "../../../deploy/prospection.nomad.hcl"), "utf8");

describe("secret Hub : un seul nom", () => {
  test("le job rend HUB_API_SECRET depuis la Variable, jamais TENANT_API_SECRET", () => {
    expect(job).toContain("HUB_API_SECRET={{ .HUB_API_SECRET }}");
    expect(job).not.toMatch(/TENANT_API_SECRET/);
  });
  test("le code ne retombe pas sur l'ancien nom", () => {
    expect(secretCourant({ TENANT_API_SECRET: "x".repeat(64) })).toBeUndefined();
    expect(secretCourant({ HUB_API_SECRET: "y".repeat(64) })).toBe("y".repeat(64));
  });
});
