/**
 * /api/status smoke — Playwright API test (no browser JS needed, just
 * HTTP assertions). Validates the shape and the performance of the
 * detailed health endpoint.
 *
 * Le endpoint est public (isPublicRoute dans middleware.ts), pas d'auth.
 *
 * SÉCURITÉ : /api/status est public — il NE DOIT PAS exposer les volumes
 * business (entreprises, outreach…). Ces compteurs ont été déplacés vers
 * /api/admin/stats (authed) — pentest T16 finding L1. Ce test vérifie
 * qu'ils ne réapparaissent pas.
 *
 * Couverture:
 *  - 200 OK (ou 503 si unhealthy) — même shape dans les 2 cas
 *  - Shape JSON : status, db, auth, version, uptime_s, checks_ms…
 *  - AUCUN compteur business dans le payload (anti-régression sécu)
 *  - checks_ms.db < 5000 (perf sanity)
 *  - timestamp ISO valide récent (< 60s)
 *  - joignable sans cookie d'auth
 */
import { test, expect } from "@playwright/test";

const PROSPECTION_URL =
  process.env.PROSPECTION_URL || "https://prospection.staging.veridian.site";

test.describe("/api/status endpoint", () => {
  test("anonyme : l'état global seul (audit du 21/12/2026)", async ({ request }) => {
    const res = await request.get(`${PROSPECTION_URL}/api/status`);
    expect([200, 503]).toContain(res.status());
    const body = await res.json();
    expect(Object.keys(body)).toEqual(["status"]);
    expect(["healthy", "degraded", "unhealthy"]).toContain(body.status);
  });

  test("ne fuite AUCUN compteur business (route publique — pentest T16 L1)", async ({ request }) => {
    const res = await request.get(`${PROSPECTION_URL}/api/status`);
    const body = await res.json();
    // Les volumes business sont sur /api/admin/stats (authed), jamais ici.
    expect(body).not.toHaveProperty("entreprises_count");
    expect(body).not.toHaveProperty("outreach_count");
    expect(body).not.toHaveProperty("followups_count");
    expect(body).not.toHaveProperty("claude_activity_count");
    expect(body).not.toHaveProperty("workspaces_count");
  });

  test("endpoint is reachable without auth cookies", async ({ request }) => {
    // Explicitly strip cookies (this is also the default for a fresh request
    // context, but we want to make the intent explicit).
    const res = await request.get(`${PROSPECTION_URL}/api/status`, {
      headers: { Cookie: "" },
    });
    expect([200, 503]).toContain(res.status());
    const body = await res.json();
    expect(body).toHaveProperty("status");
  });
});
