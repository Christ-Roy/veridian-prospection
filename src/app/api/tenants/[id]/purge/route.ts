/**
 * POST /api/tenants/{id}/purge — contrat §5.8.3
 *
 * ⚠️ HARD DELETE — IRRÉVERSIBLE.
 *
 * Auth : HMAC Hub (pattern A §6.1).
 *
 * Garde-fous critiques (TOUS DOIVENT PASSER pour exécuter) :
 *  1. tenant.deletedAt != null (déjà soft-deleted)
 *  2. tenant.purgeEligibleAt != null && tenant.purgeEligibleAt <= NOW
 *  3. tenant.purgedAt == null (pas déjà purgé)
 *  4. body.confirm_slug == tenant.slug (anti-erreur opérateur)
 *  5. body.reason présent (audit GDPR)
 *
 * Cascade DELETE explicite par table tenant_id-scoped. On garde la ligne
 * tenant elle-même avec status='purged' + purged_at=NOW + PII NULL pour
 * audit GDPR (cf §5.8.3 "preuve que la suppression a eu lieu").
 *
 * Émet webhook tenant.purged en fire-and-forget.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireHubHmac } from "@/lib/hub/auth";
import { effacerEspace } from "@/lib/hub/effacement";
import { prisma } from "@/lib/prisma";
import { resolveTenantByIdOrEmail } from "@/lib/hub/tenant-lookup";

type PurgeBody = {
  tenant_id?: string;
  confirm_slug?: string;
  reason?: string;
};

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireHubHmac<PurgeBody>(request);
  if (!auth.ok) return auth.response;

  const { id: tenantIdParam } = await params;
  if (!tenantIdParam) {
    return NextResponse.json(
      { error: "invalid_payload", message: "tenant id is required" },
      { status: 400 },
    );
  }

  const { confirm_slug, reason } = auth.body;

  if (!confirm_slug) {
    return NextResponse.json(
      {
        error: "invalid_payload",
        message: "confirm_slug is required (must match tenant.slug)",
      },
      { status: 400 },
    );
  }
  if (!reason || reason.trim().length < 3) {
    return NextResponse.json(
      {
        error: "invalid_payload",
        message: "reason is required (audit GDPR, >= 3 chars)",
      },
      { status: 400 },
    );
  }

  // Le Hub peut envoyer soit l'UUID local soit l'email owner (provision legacy).
  // Cf todo/2026-05-21-tenant-id-accept-email-or-uuid.md.
  const resolved = await resolveTenantByIdOrEmail(tenantIdParam);
  if (!resolved) {
    return NextResponse.json({ error: "tenant_not_found" }, { status: 404 });
  }
  const tenantId = resolved.id;

  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: {
      id: true,
      slug: true,
      deletedAt: true,
      purgeEligibleAt: true,
      purgedAt: true,
    },
  });
  if (!tenant) {
    return NextResponse.json({ error: "tenant_not_found" }, { status: 404 });
  }

  // Garde-fou 1 — déjà purgé
  if (tenant.purgedAt) {
    return NextResponse.json(
      { error: "transition_illegal", message: "tenant already purged" },
      { status: 409 },
    );
  }

  // Garde-fou 2 — slug ne matche pas
  if (confirm_slug !== tenant.slug) {
    return NextResponse.json(
      {
        error: "invalid_payload",
        message: "confirm_slug does not match tenant slug",
      },
      { status: 400 },
    );
  }

  // Garde-fou 3 — pas soft_deleted
  if (!tenant.deletedAt) {
    return NextResponse.json(
      {
        error: "tenant_not_purge_eligible",
        message: "tenant must be soft_deleted first",
      },
      { status: 409 },
    );
  }

  // Garde-fou 4 — purge_eligible_at dans le futur
  const now = new Date();
  if (!tenant.purgeEligibleAt || tenant.purgeEligibleAt > now) {
    return NextResponse.json(
      {
        error: "tenant_not_purge_eligible",
        message: "purge_eligible_at is in the future",
        details: {
          purge_eligible_at: tenant.purgeEligibleAt?.toISOString() ?? null,
        },
      },
      { status: 409 },
    );
  }

  const rowsDeleted = await prisma.$transaction((tx) => effacerEspace(tx, tenantId, reason, now));

  console.log(
    `[purge] tenant=${tenantId} slug=${tenant.slug} rows=${JSON.stringify(rowsDeleted)} reason="${reason}"`,
  );

  return NextResponse.json({
    tenant_id: tenantId,
    purged_at: now.toISOString(),
    rows_deleted: rowsDeleted,
  });
}
