/**
 * La purge d'un espace (§5.8.3) n'oublie aucune table. Jusqu'au 02/01/2027, clients, ventes, rapports, envois et clés API y survivaient : la ligne du
 * tenant étant gardée, aucune cascade ne partait. Un modèle ajouté demain avec un `tenantId` échoue ici tant que la purge ne l'efface pas.
 */
import { readFileSync } from "node:fs";

import { Prisma } from "@prisma/client";
import { expect, test } from "vitest";

/** Pourquoi la purge n'a pas à effacer ce modèle. */
const GARDES: Record<string, string> = {
  Tenant: "la preuve de la purge, rendue anonyme",
  Workspace: "effacé, sous le nom de variable du bilan",
  PlanHistory: "effacé, sous le nom de variable du bilan",
  AtlasListeMail: "part en cascade avec son segment",
  AdminPlateforme: "qui a administré l'espace : trace de sécurité, aucun contenu du client",
  AuditLog: "table absente de la production",
  PushSubscription: "table absente de la production",
};

test("chaque modèle rattaché à un espace est effacé par la purge, ou gardé pour une raison écrite", () => {
  const route = readFileSync("src/app/api/tenants/[id]/purge/route.ts", "utf8");
  const rattaches = Prisma.dmmf.datamodel.models.filter((m) => m.fields.some((f) => f.name === "tenantId")).map((m) => m.name);
  expect(rattaches.length).toBeGreaterThan(12);
  const efface = (m: string) => route.includes(`tx.${m[0].toLowerCase()}${m.slice(1)}.deleteMany({ where: { tenantId } })`);
  expect(rattaches.filter((m) => !efface(m) && !GARDES[m])).toEqual([]);
});
