/**
 * POST /api/tenants/{id}/soft-delete — contrat §5.8.1
 *
 * Auth : HMAC Hub (pattern A §6.1).
 *
 * Comportement :
 *  - Marque deletedAt = NOW() et purgeEligibleAt = body.purge_eligible_at
 *    (calculé Hub via SOFT_DELETE_GRACE_DAYS, ~90j default).
 *  - NE SUPPRIME PAS la data. Mode paywall obfusqué activé (§5.9).
 *  - Idempotent : si déjà soft_deleted, retourne 200 no-op avec les
 *    valeurs courantes.
 *  - N’émet plus d’écho vers le Hub (27/11) : il note l’issue de son propre appel.
 *  - Transition légale §5.7 : `active` ou `suspended` → `soft_deleted`.
 *    Toute autre transition retourne 409 transition_illegal.
 */
import type { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { invalidateAllUserContexts } from "@/lib/auth/cache-contexte";
import { requireHubHmac } from "@/lib/hub/auth";
import { prisma } from "@/lib/prisma";
import { adresseReprise } from "@/lib/hub/identity";
import { autresMembres, effacerEspace, GRACE_MS, lireSignal, remplaces, type Signal } from "@/lib/hub/effacement";
import { resolveTenantByIdOrEmail } from "@/lib/hub/tenant-lookup";

type SoftDeleteBody = {
  tenant_id?: string;
  reason?:
    | "admin_action"
    | "stripe_canceled"
    | "trial_expired"
    | "abuse"
    | "user_request";
  purge_eligible_at?: string;
  /** §5.8.7 ; absents : comportement d'avant. */
  effacement?: unknown;
  cause?: unknown;
};

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireHubHmac<SoftDeleteBody>(request);
  if (!auth.ok) return auth.response;

  const { id: tenantIdParam } = await params;
  if (!tenantIdParam) {
    return NextResponse.json(
      { error: "invalid_payload", message: "tenant id is required" },
      { status: 400 },
    );
  }

  const { reason = "admin_action", purge_eligible_at } = auth.body;

  const signal = lireSignal(auth.body);
  if (signal === "invalide") {
    return NextResponse.json({ error: "invalid_payload", message: "effacement et cause : couple hors contrat (§5.8.7)" }, { status: 400 });
  }

  if (!purge_eligible_at) {
    return NextResponse.json(
      {
        error: "invalid_payload",
        message: "purge_eligible_at is required (ISO8601, calculé Hub)",
      },
      { status: 400 },
    );
  }
  const purgeEligibleDate = new Date(purge_eligible_at);
  if (Number.isNaN(purgeEligibleDate.getTime())) {
    return NextResponse.json(
      { error: "invalid_payload", message: "purge_eligible_at malformé" },
      { status: 400 },
    );
  }

  // Un effacement rejoué après une réinscription viserait le nouvel espace : l'adresse ne suffit plus, il faut l'identifiant.
  if (tenantIdParam.includes("@") && (await adresseReprise(tenantIdParam))) {
    return NextResponse.json({ error: "email_reused", message: "adresse reprise par un nouveau compte : désignez l'espace par hub_tenant_id" }, { status: 409 });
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
      status: true,
      deletedAt: true,
      purgeEligibleAt: true,
      purgedAt: true,
      metadata: true,
    },
  });
  if (!tenant) {
    return NextResponse.json({ error: "tenant_not_found" }, { status: 404 });
  }

  if (signal) return parSignal(tenantId, tenantIdParam, signal, purgeEligibleDate);

  // §5.7 — transition légale uniquement depuis active/suspended.
  // Une fois purged, plus aucun retour possible.
  if (tenant.purgedAt) {
    return NextResponse.json(
      {
        error: "transition_illegal",
        message: "tenant already purged",
      },
      { status: 409 },
    );
  }

  // Idempotent : déjà soft_deleted → no-op, retour valeurs existantes.
  if (tenant.deletedAt) {
    return NextResponse.json({
      tenant_id: tenantId,
      soft_deleted_at: tenant.deletedAt.toISOString(),
      purge_eligible_at: tenant.purgeEligibleAt?.toISOString() ?? purge_eligible_at,
      previous_status: tenant.status === "suspended" ? "suspended" : "active",
    });
  }

  const previousStatus: "active" | "suspended" =
    tenant.status === "suspended" ? "suspended" : "active";
  const meta = (tenant.metadata as Record<string, unknown> | null) ?? {};
  const now = new Date();

  // Plus d'écho vers le Hub (27/11) : il note lui-même l'issue de cet appel à sa réponse synchrone.
  await prisma.$transaction(async (tx) => {
    await tx.tenant.update({
      where: { id: tenantId },
      data: {
        deletedAt: now,
        purgeEligibleAt: purgeEligibleDate,
        // status reste tel quel (active/suspended) — la machine d'état lit
        // deletedAt pour déterminer "soft_deleted" dans /health (§5.5).
        metadata: {
          ...meta,
          softDeleteReason: reason,
        },
      },
    });
  });

  console.log(
    `[soft-delete] tenant=${tenantId} reason=${reason} purge_eligible_at=${purgeEligibleDate.toISOString()}`,
  );

  return NextResponse.json({
    tenant_id: tenantId,
    soft_deleted_at: now.toISOString(),
    purge_eligible_at: purgeEligibleDate.toISOString(),
    previous_status: previousStatus,
  });
}

/** Retrait avec le signal du Hub (§5.8.7). Rejouable : la même demande rend la même réponse, et `differe` peut devenir `immediat`. */
async function parSignal(tenantId: string, demande: string, signal: Signal, echeanceHub: Date) {
  const now = new Date();
  const r = await prisma.$transaction(
    async (tx) => {
      // La ligne d'abord : deux appels, ou l'échéance au même moment, passent l'un après l'autre.
      await tx.$executeRaw`SELECT 1 FROM tenants WHERE id = ${tenantId}::uuid FOR UPDATE`;
      const t = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { userId: true, status: true, deletedAt: true, purgeEligibleAt: true, purgedAt: true, metadata: true } });
      if (t.purgedAt) return { efface_le: t.purgedAt, purged: true };
      if (signal.effacement === "immediat") {
        // Le Hub refuse déjà ce cas : si nos listes de membres divergent, on n'efface pas le travail des autres.
        if (signal.cause === "compte_efface" && (await autresMembres(tx, tenantId, t.userId)) > 0) return null;
        for (const x of await remplaces(demande, tx)) await effacerEspace(tx, x.id, signal.cause, now);
        await effacerEspace(tx, tenantId, signal.cause, now);
        // `effacerEspace` garde la date de retrait déjà posée ; un espace encore ouvert la reçoit ici.
        if (!t.deletedAt) await tx.tenant.update({ where: { id: tenantId }, data: { deletedAt: now } });
        return { efface_le: now, purged: true };
      }
      const meta = (t.metadata as Record<string, Prisma.JsonValue> | null) ?? {};
      if (t.deletedAt && meta.effacement === "differe" && t.purgeEligibleAt) return { echeance: t.purgeEligibleAt, purged: false };
      // 30 jours au moins, quoi que dise la date reçue.
      const echeance = new Date(Math.max(echeanceHub.getTime(), (t.deletedAt ?? now).getTime() + GRACE_MS));
      await tx.tenant.update({
        where: { id: tenantId },
        data: { deletedAt: t.deletedAt ?? now, purgeEligibleAt: echeance, metadata: { ...meta, softDeleteReason: signal.cause, effacement: "differe", statut_avant: t.status } },
      });
      return { echeance, purged: false };
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
  if (!r) {
    console.error(`[soft-delete] REFUS tenant=${tenantId} cause=${signal.cause} : d'autres membres vivants, rien n'est effacé`);
    return NextResponse.json({ error: "espace_partage", message: "d'autres membres utilisent cet espace" }, { status: 409 });
  }
  invalidateAllUserContexts();
  const dates = "echeance" in r ? { purge_eligible_at: r.echeance!.toISOString() } : { efface_le: r.efface_le.toISOString() };
  console.log(`[soft-delete] tenant=${tenantId} cause=${signal.cause} effacement=${signal.effacement} ${JSON.stringify(dates)}`);
  return NextResponse.json({ tenant_id: tenantId, deleted: true, ...dates, purged: r.purged });
}
