/**
 * POST /api/tenants/{id}/restore — contrat §5.8.2
 *
 * Auth : HMAC Hub (pattern A §6.1).
 *
 * Comportement (§5.7 transition légale) :
 *  - Annule soft_delete : deletedAt = NULL, purgeEligibleAt = NULL.
 *  - **Passe en `suspended`** (PAS `active`) — l'admin doit ensuite resume
 *    manuellement (cf §5.7 règle #3).
 *  - Idempotent : si pas soft_deleted, retourne 409 tenant_not_soft_deleted.
 *  - Refuse 409 si tenant purged (irréversible).
 */
import type { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { invalidateAllUserContexts } from "@/lib/auth/cache-contexte";
import { requireHubHmac } from "@/lib/hub/auth";
import { prisma } from "@/lib/prisma";
import { remplaces } from "@/lib/hub/effacement";
import { resolveTenantByIdOrEmail } from "@/lib/hub/tenant-lookup";

type RestoreBody = {
  tenant_id?: string;
  reason?: string;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireHubHmac<RestoreBody>(request);
  if (!auth.ok) return auth.response;

  const { id: tenantIdParam } = await params;
  if (!tenantIdParam) {
    return NextResponse.json(
      { error: "invalid_payload", message: "tenant id is required" },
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
      deletedAt: true,
      purgedAt: true,
      metadata: true,
    },
  });
  if (!tenant) {
    return NextResponse.json({ error: "tenant_not_found" }, { status: 404 });
  }

  // Déjà effacé : plus rien à rétablir, même réponse qu'un espace inconnu (§5.8.7).
  if (tenant.purgedAt) return NextResponse.json({ error: "tenant_not_found" }, { status: 404 });

  // Un espace neuf a pris la place pendant les 30 jours : l'ancien ne revient pas par-dessus (§5.8.7).
  if (!tenant.deletedAt && UUID_RE.test(tenantIdParam) && (await remplaces(tenantIdParam)).length) {
    return NextResponse.json({ error: "espace_remplace" }, { status: 409 });
  }

  if (!tenant.deletedAt) {
    return NextResponse.json(
      { error: "tenant_not_soft_deleted" },
      { status: 409 },
    );
  }

  const now = new Date();
  const { reason } = auth.body;
  const { effacement, statut_avant, ...meta } = (tenant.metadata as Record<string, Prisma.JsonValue> | null) ?? {};
  if (effacement === "differe") {
    const ancien = meta.ancien_hub_tenant_id;
    if (typeof ancien === "string" && (await prisma.tenant.findFirst({ where: { hubTenantId: ancien }, select: { id: true } }))) return NextResponse.json({ error: "espace_remplace" }, { status: 409 });
  }
  // §5.8.7 : l'état d'avant la suppression. Sans le signal du Hub, §5.7 règle 3 : suspendu.
  const statut = effacement === "differe" && statut_avant === "active" ? ("active" as const) : ("suspended" as const);

  // Effacé entre la lecture et l'écriture : rien à rétablir.
  const fait = await prisma.tenant.updateMany({
    where: { id: tenantId, purgedAt: null },
    data: {
      deletedAt: null,
      purgeEligibleAt: null,
      status: statut,
      metadata: {
        ...meta,
        restoredAt: now.toISOString(),
        restoreReason: reason ?? null,
      },
    },
  });

  if (!fait.count) return NextResponse.json({ error: "tenant_not_found" }, { status: 404 });
  invalidateAllUserContexts();
  console.log(`[restore] tenant=${tenantId} → ${statut}`);

  return NextResponse.json({
    tenant_id: tenantId,
    restored_at: now.toISOString(),
    new_status: statut,
  });
}
