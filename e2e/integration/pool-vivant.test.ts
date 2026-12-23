/**
 * Le client Prisma partagé (src/lib/prisma.ts) suit bien ses requêtes (l'extension `$allOperations` couvre modèles et SQL brut) : sans cela, /api/vivant ne
 * verrait jamais un pool figé. Exige DATABASE_URL (Postgres de la CI).
 */
import { afterAll, describe, expect, test } from "vitest";
import { prisma } from "@/lib/prisma";
import { etatPool } from "@/lib/pool-vivant";

afterAll(async () => {
  await prisma.$disconnect();
});

describe("suivi des requêtes du client partagé", () => {
  test("une requête SQL brute en cours est comptée, puis sort du suivi", async () => {
    // Une PrismaPromise ne part qu'à son premier `then` : on la lance tout de suite.
    // pg_sleep rend une colonne `void`, que Prisma ne sait pas lire (P2010) : la requête rend un entier.
    const enVol = prisma.$queryRaw`SELECT 1 AS fait FROM pg_sleep(0.5)`.then((r) => r);
    await new Promise((r) => setTimeout(r, 150));
    expect(etatPool().en_cours).toBeGreaterThanOrEqual(1);
    await enVol;
    expect(etatPool().en_cours).toBe(0);
  });
});
