/**
 * Entrée par l'OIDC du Hub (VER-275) : retrouver le compte local, ouvrir la session Auth.js, la révoquer.
 *
 * La session reste le JWT Auth.js (90 jours) que tout le code lit déjà (`auth()`, middleware, MCP exclu). L'OIDC n'en
 * change que l'entrée. Chaque session ouverte ainsi a une ligne `sessions_hub` : la déconnexion back-channel du Hub la
 * révoque, et `applyActiveUser` refuse alors le cookie, même encore valide.
 */
import { randomUUID } from "node:crypto";

import { encode } from "next-auth/jwt";
import type { NextResponse } from "next/server";

import { langueDe } from "@/i18n/locale";
import { prisma } from "@/lib/prisma";
import { AUTO_BOUNCE_COOKIE, LOGGED_OUT_COOKIE } from "@/lib/auth/auto-bounce";
import { chiffrer, dechiffrer } from "@/lib/liaisons/poignee";

export const SESSION_MAX_AGE_S = 60 * 60 * 24 * 90; // cf auth.config.ts
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const nomCookieSession = (prod = process.env.NODE_ENV === "production") =>
  prod ? "__Secure-authjs.session-token" : "authjs.session-token";

/**
 * Efface le cookie de session, morceaux compris, sous ses deux noms. Seule façon d'effacer ce cookie
 * (__tests__/contrat/effacement-cookie-session.test.ts) : un `Set-Cookie` sur un nom `__Secure-` sans l'attribut
 * Secure est ignoré par le navigateur, la session survit à « Se déconnecter » (27/12, cas 66-B du Hub rouge 2 fois
 * sur 7 : le cookie restait, et le cache de révocation de 3 s de l'autre copie le laissait passer).
 */
export function effacerCookiesSession(r: { cookies: { set: (c: { name: string; value: string; path: string; maxAge: number; httpOnly: boolean; sameSite: "lax"; secure: boolean }) => unknown } }) {
  for (const base of ["__Secure-authjs.session-token", "authjs.session-token"]) {
    for (const name of [base, ...[0, 1, 2, 3].map((i) => `${base}.${i}`)]) {
      r.cookies.set({ name, value: "", path: "/", maxAge: 0, httpOnly: true, sameSite: "lax", secure: name.startsWith("__Secure-") });
    }
  }
}

export type Compte =
  | { ok: true; userId: string }
  | { ok: false; motif: "sub_invalide" | "inconnu" | "conflit" | "sans_espace" };

/**
 * Le compte local d'une identité du Hub. Jamais créé ici : le Hub crée les comptes (provision). Par `hub_user_id` d'abord ;
 * l'adresse ne sert qu'à relier un compte encore sans lien, et seulement si le Hub l'atteste prouvée. Un compte relié à une
 * autre identité du Hub n'est jamais ouvert. Sans espace actif (propriétaire ou membre), on n'entre pas.
 */
export async function trouverCompte(c: { sub: string; email: string; emailVerifie: boolean; locale?: string }): Promise<Compte> {
  if (!UUID.test(c.sub)) return { ok: false, motif: "sub_invalide" };
  let user = await prisma.user.findFirst({ where: { hubUserId: c.sub, deletedAt: null }, select: { id: true, hubUserId: true } });
  if (!user && c.emailVerifie) {
    user = await prisma.user.findFirst({ where: { email: c.email, deletedAt: null }, select: { id: true, hubUserId: true } });
  }
  if (!user) return { ok: false, motif: "inconnu" };
  if (user.hubUserId && user.hubUserId.toLowerCase() !== c.sub.toLowerCase()) {
    console.warn(`[oidc] conflit d'identité user=${user.id}`);
    return { ok: false, motif: "conflit" };
  }
  const membres = await prisma.workspaceMember.findMany({
    where: { userId: user.id, deletedAt: null, workspace: { deletedAt: null } },
    select: { workspace: { select: { tenantId: true } } },
  });
  const tenant = await prisma.tenant.findFirst({
    where: {
      OR: [{ userId: user.id }, { id: { in: membres.map((m) => m.workspace.tenantId) } }],
      deletedAt: null,
      status: { not: "deleted" },
    },
    select: { id: true },
  });
  if (!tenant) return { ok: false, motif: "sans_espace" };
  // Rattachement au premier contact : la condition rend l'écriture atomique, un lien existant n'est jamais réécrit.
  if (!user.hubUserId) await prisma.user.updateMany({ where: { id: user.id, hubUserId: null }, data: { hubUserId: c.sub } });
  // Le Hub est la source de la langue : elle suit son claim à chaque entrée. Absente, on garde la dernière connue.
  if (c.locale) await prisma.user.updateMany({ where: { id: user.id, NOT: { locale: c.locale } }, data: { locale: c.locale } }).catch(() => undefined);
  return { ok: true, userId: user.id };
}

const contexteIdToken = (sid: string) => `idtoken:${sid}`;

/**
 * Enregistre la session et pose le cookie Auth.js sur `reponse`. Rend l'identifiant de session (`sid` du JWT).
 * `idToken` : gardé chiffré avec la session (jamais au navigateur), pour la fin de session sans écran au Hub.
 */
export async function ouvrirSession(reponse: NextResponse, userId: string, hubSid: string | undefined, idToken?: string): Promise<string> {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET absent");
  const user = await prisma.user.findFirst({ where: { id: userId, deletedAt: null }, select: { id: true, email: true, name: true, image: true, locale: true } });
  if (!user) throw new Error("compte supprimé");
  const sid = randomUUID();
  const authAt = Date.now();
  await prisma.sessionHub.create({
    data: {
      sid,
      hubSid: hubSid ?? null,
      userId,
      expireLe: new Date(authAt + SESSION_MAX_AGE_S * 1000),
      idToken: idToken ? chiffrer(idToken, contexteIdToken(sid)) : null,
    },
  });
  const nom = nomCookieSession();
  const jwt = await encode({
    token: { sub: user.id, uid: user.id, sid, oidc: true, authAt, email: user.email, name: user.name ?? undefined, picture: user.image ?? undefined, locale: langueDe(user.locale) ?? undefined },
    secret,
    salt: nom,
    maxAge: SESSION_MAX_AGE_S,
  });
  reponse.cookies.delete(AUTO_BOUNCE_COOKIE);
  reponse.cookies.delete(LOGGED_OUT_COOKIE);
  reponse.cookies.set({ name: nom, value: jwt, httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: SESSION_MAX_AGE_S });
  return sid;
}

/** L'id_token d'une session, pour `id_token_hint`. Absent, illisible ou recopié d'une autre session : null. */
export async function indiceDeconnexion(sid: unknown): Promise<string | null> {
  if (typeof sid !== "string" || !UUID.test(sid)) return null;
  const l = await prisma.sessionHub.findUnique({ where: { sid }, select: { idToken: true } });
  return l?.idToken ? dechiffrer(l.idToken, contexteIdToken(sid)) : null;
}

/** Révoque une session de l'app (déconnexion locale). */
export async function revoquerSession(sid: unknown): Promise<void> {
  if (typeof sid !== "string" || !UUID.test(sid)) return;
  await prisma.sessionHub.updateMany({ where: { sid, revoqueeLe: null }, data: { revoqueeLe: new Date() } });
  invaliderRevocation(sid);
}

/**
 * Déconnexion back-channel : le `sid` du Hub vise ses sessions ; sans `sid`, toutes celles du compte (`sub`), y compris
 * les sessions d'avant l'OIDC (par `sessions_valid_after`). Rend le nombre de sessions OIDC révoquées.
 */
export async function revoquerPourLogout(cible: { sid?: string; sub?: string }, maintenant = new Date()): Promise<{ sids: string[]; compte: boolean }> {
  if (cible.sid) {
    const lignes = await prisma.sessionHub.findMany({ where: { hubSid: cible.sid, revoqueeLe: null }, select: { sid: true } });
    await prisma.sessionHub.updateMany({ where: { hubSid: cible.sid, revoqueeLe: null }, data: { revoqueeLe: maintenant } });
    lignes.forEach((l) => invaliderRevocation(l.sid));
    return { sids: lignes.map((l) => l.sid), compte: false };
  }
  if (cible.sub && UUID.test(cible.sub)) {
    const user = await prisma.user.findFirst({ where: { hubUserId: cible.sub }, select: { id: true } });
    if (!user) return { sids: [], compte: false };
    const lignes = await prisma.sessionHub.findMany({ where: { userId: user.id, revoqueeLe: null }, select: { sid: true } });
    await prisma.sessionHub.updateMany({ where: { userId: user.id, revoqueeLe: null }, data: { revoqueeLe: maintenant } });
    await prisma.user.update({ where: { id: user.id }, data: { sessionsValidAfter: maintenant } });
    lignes.forEach((l) => invaliderRevocation(l.sid));
    const { invalidateActiveUser } = await import("@/lib/auth/active-user");
    invalidateActiveUser(user.id);
    return { sids: lignes.map((l) => l.sid), compte: true };
  }
  return { sids: [], compte: false };
}

/** 3 s, comme le compte actif : borne le retard d'une instance qui n'a pas reçu la déconnexion. */
const CACHE_MS = 3_000;
const cache = new Map<string, { vivante: boolean; jusqua: number }>();

export function invaliderRevocation(sid: string) {
  cache.delete(sid);
}

/** Une session OIDC vit si sa ligne existe, n'est pas révoquée ni expirée. Ligne absente = morte (fermé par défaut). */
export async function sessionVivante(sid: string): Promise<boolean> {
  const c = cache.get(sid);
  if (c && c.jusqua > Date.now()) return c.vivante;
  const l = UUID.test(sid) ? await prisma.sessionHub.findUnique({ where: { sid }, select: { revoqueeLe: true, expireLe: true } }) : null;
  const vivante = !!l && !l.revoqueeLe && l.expireLe.getTime() > Date.now();
  cache.set(sid, { vivante, jusqua: Date.now() + CACHE_MS });
  return vivante;
}
