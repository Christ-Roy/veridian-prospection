/**
 * Relevé de l'état du service pour GET /api/status, gardé 5 s : un flot d'appels anonymes ne devient pas un flot de
 * requêtes en base (audit du 21/12/2026).
 */
import { prisma } from "@/lib/prisma";

export type Controle = { ok: boolean; ms: number };
const GARDE_MS = 5_000;
let dernier: { a: number; db: Controle; auth: Controle } | null = null;

async function mesurer(f: () => Promise<boolean>): Promise<Controle> {
  const debut = Date.now();
  try {
    return { ok: await f(), ms: Date.now() - debut };
  } catch {
    return { ok: false, ms: Date.now() - debut };
  }
}

export async function releverEtat(): Promise<{ db: Controle; auth: Controle }> {
  if (!dernier || Date.now() - dernier.a > GARDE_MS) {
    const [db, auth] = await Promise.all([
      mesurer(async () => (await prisma.$queryRaw<[{ ok: number }]>`SELECT 1 as ok`)[0]?.ok === 1),
      // Auth.js v5 : la table users répond.
      mesurer(async () => (await prisma.user.count(), true)),
    ]);
    dernier = { a: Date.now(), db, auth };
  }
  return { db: dernier.db, auth: dernier.auth };
}

/** Pour les tests : oublie le dernier relevé. */
export function oublierReleve() {
  dernier = null;
}
