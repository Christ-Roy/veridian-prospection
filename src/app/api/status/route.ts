/**
 * GET /api/status — detailed state snapshot for monitoring.
 *
 * Public : `{ status }` seul (200, ou 503 si la base tombe). Le détail ci-dessous
 * (base, authentification, durées, version, uptime) ne part que sur un appel signé
 * comme le Hub (HMAC v2, `prospection-admin statut`) : l'audit du 21/12/2026 a relevé
 * qu'un anonyme lisait l'état interne. Le résultat est gardé 5 s, pour qu'un flot
 * d'appels anonymes ne devienne pas un flot de requêtes en base.
 *
 * SÉCURITÉ — cette route est PUBLIQUE : elle NE DOIT PAS exposer les
 * volumes business (entreprises, outreach, workspaces…). Ça divulgue la
 * taille du business à n'importe qui (pentest T16 finding L1). Les
 * compteurs sont servis par GET /api/admin/stats, derrière requireAdmin().
 *
 * Forme du détail (appel signé) :
 *   {
 *     status: 'healthy' | 'degraded' | 'unhealthy',
 *     db: 'ok' | 'fail',
 *     auth: 'ok' | 'fail',
 *     version: string,
 *     commit: string | null,
 *     uptime_s: number,
 *     timestamp: string,
 *     checks_ms: { db, auth },
 *   }
 */
import { NextRequest, NextResponse } from "next/server";
import { verifierAppelHub } from "@/lib/hub/secrets";
import { releverEtat } from "@/lib/etat-service";

const STARTED_AT = Date.now();

export async function GET(request: NextRequest) {
  const { db, auth } = await releverEtat();

  const allOk = db.ok && auth.ok;
  const critical = !db.ok;
  const status: "healthy" | "degraded" | "unhealthy" = critical
    ? "unhealthy"
    : allOk
      ? "healthy"
      : "degraded";

  const code = critical ? 503 : 200;
  const signe = request.headers.has("x-veridian-hub-signature") && (await verifierAppelHub(request, "")).ok;
  if (!signe) return NextResponse.json({ status }, { status: code });

  const body = {
    status,
    db: db.ok ? "ok" : "fail",
    auth: auth.ok ? "ok" : "fail",
    version: process.env.NEXT_PUBLIC_APP_VERSION || process.env.npm_package_version || "unknown",
    commit: process.env.GIT_SHA || process.env.NEXT_PUBLIC_COMMIT_SHA || null,
    uptime_s: Math.round((Date.now() - STARTED_AT) / 1000),
    timestamp: new Date().toISOString(),
    checks_ms: {
      db: db.ms,
      auth: auth.ms,
    },
  };

  return NextResponse.json(body, { status: code });
}
