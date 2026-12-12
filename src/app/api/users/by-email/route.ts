/**
 * GET /api/users/by-email?email=<email>
 *
 * Pattern Hub Discovery : le Hub interroge à la volée chaque app downstream
 * pour savoir si un user y a un workspace. Permet d'éviter la table
 * `hub_app.tenants` dénormalisée côté Hub (cf
 * `veridian-hub/todo/2026-05-20-hub-discovery-by-email-pattern.md`).
 *
 * Auth : HMAC Hub contrat §6.1. Pour GET le `rawBody` signé est la chaîne
 * vide. Le Hub doit donc signer `${timestamp}.` (timestamp + point + body vide).
 *
 * Idempotent, cacheable côté Hub avec TTL 5 min.
 *
 * Réponses :
 *   200 { found: true,  user_email, workspaces: [...] }
 *   200 { found: false }                          (user connu nulle part)
 *   400 { error: "missing_email" | "invalid_email" }
 *   401 { error: "Unauthorized" | "Invalid signature" | "Timestamp expired or invalid" }
 *   500 { error: "Server misconfigured" }
 */
import { NextRequest, NextResponse } from "next/server";
import { secretCourant, verifierAppelHub } from "@/lib/hub/secrets";
import { prisma } from "@/lib/prisma";

// Validation email RFC-light (suffisant pour empêcher l'injection,
// strict enough sans bloquer les TLDs longs).
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type WorkspaceCard = {
  workspace_id: string;
  // id local du tenant : cible de `update-plan` côté Hub (il diffère souvent du
  // tenant_id Hub).
  tenant_id: string;
  /** Tenant Hub relié au provisionnement (`tenants.hub_tenant_id`), `null` tant qu'il ne l'est pas. Jamais omis. */
  hub_tenant_id: string | null;
  workspace_name: string;
  role: string;
  plan?: string;
  /** Statut d'essai posé par le Hub (`metadata.hub_trial`), `null` tant qu'il n'en a envoyé aucun. Jamais omis. */
  trial_status: string | null;
  status: "active" | "suspended" | "deleted";
  magic_link_capable: boolean;
  fallback_url: string;
};

function hubTrialStatus(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const t = (metadata as { hub_trial?: { status?: unknown } }).hub_trial;
  return typeof t?.status === "string" ? t.status : null;
}

export async function GET(request: NextRequest) {
  // ─── Auth HMAC ────────────────────────────────────────────────────────────
  if (!secretCourant()) {
    return NextResponse.json({ error: "Server misconfigured" }, { status: 500 });
  }

  const sig = request.headers.get("x-veridian-hub-signature");

  if (!sig) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // Pour GET, rawBody = "" (pas de body envoyé). Le Hub doit signer
  // exactement `${ts}.` (la chaîne avec point final).
  const v = await verifierAppelHub(request, "");
  if (!v.ok) {
    const error =
      v.reason === "timestamp_drift" || v.reason === "invalid_timestamp"
        ? "Timestamp expired or invalid"
        : "Invalid signature";
    return NextResponse.json({ error }, { status: 401 });
  }

  // ─── Validation email ─────────────────────────────────────────────────────
  const email = request.nextUrl.searchParams.get("email")?.trim().toLowerCase();
  if (!email) {
    return NextResponse.json({ error: "missing_email" }, { status: 400 });
  }
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return NextResponse.json({ error: "invalid_email" }, { status: 400 });
  }

  // ─── Query ────────────────────────────────────────────────────────────────
  // User par email (soft-deleted exclu)
  const user = await prisma.user.findFirst({
    where: { email, deletedAt: null },
    select: { id: true, email: true },
  });

  if (!user) {
    return NextResponse.json({ found: false }, { status: 200 });
  }

  // Workspaces où l'user est membre (soft-deleted exclus côté workspace ET membership)
  const memberships = await prisma.workspaceMember.findMany({
    where: {
      userId: user.id,
      deletedAt: null,
      workspace: { deletedAt: null },
    },
    include: {
      workspace: {
        select: {
          id: true,
          name: true,
          tenantId: true,
        },
      },
    },
  });

  if (memberships.length === 0) {
    return NextResponse.json({ found: false }, { status: 200 });
  }

  // Tenant lookup batch pour récupérer le plan (1 query au lieu de N)
  const tenantIds = Array.from(new Set(memberships.map((m) => m.workspace.tenantId)));
  const tenants = await prisma.tenant.findMany({
    where: { id: { in: tenantIds }, deletedAt: null },
    select: { id: true, plan: true, status: true, metadata: true, hubTenantId: true, userId: true },
  });
  const tenantByID = new Map(tenants.map((t) => [t.id, t]));

  const workspaces: WorkspaceCard[] = memberships
    .map((m): WorkspaceCard | null => {
      const tenant = tenantByID.get(m.workspace.tenantId);
      // tenant absent = soft-deleted (filtré par la query deletedAt: null
      // ci-dessus) → on cache le workspace
      if (!tenant) return null;
      // Aussi cacher les tenants suspendus (Stripe past_due / canceled)
      if (tenant.status === "suspended" || tenant.status === "deleted") return null;
      return {
        workspace_id: m.workspace.id,
        tenant_id: m.workspace.tenantId,
        hub_tenant_id: tenant.hubTenantId ?? null,
        workspace_name: m.workspace.name,
        // Contrat Hub (by-email) : `owner` = propriétaire du tenant (`tenants.user_id`), et lui seul. Un `owner` resté dans
        // `workspace_members` chez quelqu'un d'autre redescend en `admin` : un simple membre ne paraît jamais propriétaire.
        role: tenant.userId === user.id ? "owner" : m.role === "owner" ? "admin" : m.role,
        // Aucun plan posé : le champ est absent, jamais « gratuit » par défaut.
        ...(tenant.plan ? { plan: tenant.plan } : {}),
        trial_status: hubTrialStatus(tenant.metadata),
        status: "active",
        // Plus de lien de connexion depuis l'OIDC (VER-275) : l'app s'ouvre à son adresse.
        magic_link_capable: false,
        fallback_url: "https://prospection.app.veridian.site/login",
      };
    })
    .filter((w): w is WorkspaceCard => w !== null);

  if (workspaces.length === 0) {
    return NextResponse.json({ found: false }, { status: 200 });
  }

  return NextResponse.json(
    {
      found: true,
      user_email: user.email,
      workspaces,
    },
    { status: 200 },
  );
}
