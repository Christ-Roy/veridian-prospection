/**
 * Le secret partagé avec le Hub porte UN nom, celui du coffre (`PROSPECTION_HUB_API_SECRET` → `HUB_API_SECRET`), depuis
 * le renouvellement du 11/12. Sur k3s (prod depuis le 23/12), l'app reçoit toutes les clés du Secret `prospection-app`
 * sous leur nom (`deploy/k8s/valeurs.yaml`, inventaire `deploy/k8s/SECRETS.md`) ; le code ne lit que `HUB_API_SECRET`.
 * Remettre l'ancien nom `TENANT_API_SECRET` dans le déploiement ou en repli dans le code fait échouer ce fichier.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

import { secretCourant } from "@/lib/hub/secrets";

const k8s = (f: string) => readFileSync(path.join(__dirname, "../../../deploy/k8s", f), "utf8");
const valeurs = k8s("valeurs.yaml");
const prod = k8s("valeurs-prod.yaml");
const inventaire = k8s("SECRETS.md");

describe("secret Hub : un seul nom", () => {
  test("l'app reçoit le Secret prospection-app, qui porte HUB_API_SECRET", () => {
    expect(valeurs).toMatch(/^\s*secrets:\s*\[\s*prospection-app\s*\]/m);
    const ligne = inventaire.split("\n").find((l) => l.startsWith("| `prospection-app`")) ?? "";
    expect(ligne).toContain("`HUB_API_SECRET`");
  });
  test("aucun fichier de déploiement ne parle de TENANT_API_SECRET", () => {
    for (const f of [valeurs, prod, inventaire]) expect(f).not.toMatch(/TENANT_API_SECRET/);
  });
  test("le code ne retombe pas sur l'ancien nom", () => {
    expect(secretCourant({ TENANT_API_SECRET: "x".repeat(64) })).toBeUndefined();
    expect(secretCourant({ HUB_API_SECRET: "y".repeat(64) })).toBe("y".repeat(64));
  });
});
