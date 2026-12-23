import { NextResponse } from "next/server";
import { etatPool } from "@/lib/pool-vivant";

/**
 * Sonde de VIE (k3s, deploy/k8s/valeurs.yaml) : 503 seulement quand le pool Prisma est figé (une requête en cours depuis plus
 * de 90 s, src/lib/pool-vivant.ts). Base ou ClickHouse absents : 200, l'app reste en vie et /api/health dit la panne.
 * N'interroge ni la base ni ClickHouse, ne lit aucune session.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const e = etatPool();
  return NextResponse.json(
    { vivant: !e.fige, en_cours: e.en_cours, plus_vieille_ms: e.plus_vieille_ms },
    { status: e.fige ? 503 : 200, headers: { "Cache-Control": "no-store" } },
  );
}
