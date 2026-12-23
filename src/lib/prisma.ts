import { PrismaClient } from "@prisma/client";
import { appliquerBornesDb } from "@/lib/db-bornes";
import { suivreRequete } from "@/lib/pool-vivant";

// Aussi hors du serveur Next (scripts, tests) : jamais de requête sans borne de temps.
appliquerBornesDb();

// Chaque requête (modèles et SQL brut) est suivie du début à la fin : la sonde de vie /api/vivant y lit si le pool est
// figé (src/lib/pool-vivant.ts), sans jamais interroger la base.
// L'extension n'ajoute ni modèle ni champ (seulement `query`) : le client garde exactement les types de PrismaClient. On le
// type comme tel, sinon les signatures `Tx` / `TransactionClient` du code refusent le client étendu (types distincts, mêmes formes).
function creer(): PrismaClient {
  const base = new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });
  return base.$extends({
    name: "pool-vivant",
    query: { $allOperations: ({ args, query }) => suivreRequete(() => query(args)) },
  }) as unknown as PrismaClient;
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma = globalForPrisma.prisma ?? creer();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
