/**
 * Compte actif derrière une session (CONTRAT-HUB §3.8).
 *
 * Les sessions sont des JWT de 90 jours : sans ce contrôle, supprimer un compte au
 * Hub ne couperait aucune session déjà émise, et un email changé resterait figé
 * dans le jeton. Cache court pour le hot path, invalidé par `/api/hub/users/sync`.
 */
import { langueDe } from "@/i18n/locale";
import { prisma } from "@/lib/prisma";
import { sessionVivante } from "@/lib/auth/session-hub";

/** 3 s : invalidé seulement sur l'instance qui reçoit /api/hub/users/sync ; la durée borne le retard des autres (canari). */
export const CACHE_TTL_MS = 3_000;

type ActiveUser = { email: string; name: string | null; locale: string | null; sessionsValidAfter: Date | null };

const cache = new Map<string, { user: ActiveUser | null; expiresAt: number }>();

export async function getActiveUser(userId: string): Promise<ActiveUser | null> {
  const cached = cache.get(userId);
  if (cached && cached.expiresAt > Date.now()) return cached.user;

  const row = await prisma.user.findFirst({
    where: { id: userId, deletedAt: null },
    select: { email: true, name: true, locale: true, sessionsValidAfter: true },
  });
  cache.set(userId, { user: row, expiresAt: Date.now() + CACHE_TTL_MS });
  return row;
}

export function invalidateActiveUser(userId: string) {
  cache.delete(userId);
}

/**
 * Applique le compte actif à une session Auth.js. Sans `user`, `requireAuth` et
 * `getUserContext` répondent 401. Base injoignable : on laisse passer (§1.4), les
 * routes échoueront d'elles-mêmes sur la même base.
 *
 * `authAt` est posé à la connexion et ne bouge plus. On ne compare pas `iat` :
 * Auth.js réécrit le jeton à chaque lecture, ce qui rajeunirait une session coupée.
 * Un jeton sans `authAt` est antérieur à ce mécanisme, donc coupé par toute révocation.
 * `oidcSid` (jeton ouvert par l'OIDC du Hub) : la session doit être vivante dans `sessions_hub`.
 */
export async function applyActiveUser<
  S extends { user?: { id?: string; email?: string | null; name?: string | null; locale?: string } },
>(session: S, uid: string, authAt?: number, oidcSid?: string): Promise<S> {
  let user: ActiveUser | null;
  try {
    user = await getActiveUser(uid);
    // Session ouverte par l'OIDC du Hub (VER-275) : la déconnexion back-channel la révoque en base.
    if (oidcSid !== undefined && !(await sessionVivante(oidcSid))) user = null;
  } catch (err) {
    console.warn(`[auth/active-user] lookup failed: ${(err as Error).message}`);
    if (session.user) session.user.id = uid;
    return session;
  }
  if (!user || (user.sessionsValidAfter && (authAt ?? 0) < user.sessionsValidAfter.getTime())) {
    delete session.user;
    return session;
  }
  if (session.user) {
    session.user.id = uid;
    session.user.email = user.email;
    session.user.name = user.name;
    // Valeur du Hub, relue en base (à jour dès que le Hub pousse un changement), pas celle figée dans le jeton.
    const l = langueDe(user.locale);
    if (l) session.user.locale = l;
  }
  return session;
}
