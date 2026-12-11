// GET /api/oidc/login?retour=<chemin>[&silencieux=1] : lance la connexion par l'OIDC du Hub (VER-275, docs/OIDC.md).
// `silencieux` = `prompt=none` (aucun écran ; le retour gère `login_required`). La transaction (state, nonce, PKCE, retour)
// part dans un cookie chiffré de 10 minutes.
import { NextResponse, type NextRequest } from "next/server";

import { safeReturnPath } from "@/lib/auth/auto-bounce";
import { nouvelleTransaction, urlAutorisation } from "@/lib/oidc/client";
import { oidcActif, urlApp } from "@/lib/oidc/config";
import { chiffrerTransaction, cleTransaction, COOKIE_TRANSACTION, DUREE_TRANSACTION_S } from "@/lib/oidc/jetons";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const app = urlApp();
  if (!oidcActif()) return NextResponse.redirect(new URL("/login?error=oidc_inactif", app));
  const silencieux = request.nextUrl.searchParams.get("silencieux") === "1";
  const retour = safeReturnPath(request.nextUrl.searchParams.get("retour"), app) ?? "/";
  try {
    const tx = await nouvelleTransaction();
    const jeton = await chiffrerTransaction(cleTransaction(), { state: tx.state, nonce: tx.nonce, verifier: tx.verifier, retour, silencieux });
    const r = NextResponse.redirect(await urlAutorisation({ state: tx.state, nonce: tx.nonce, challenge: tx.challenge, silencieux }));
    r.cookies.set({ name: COOKIE_TRANSACTION, value: jeton, httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: DUREE_TRANSACTION_S });
    r.headers.set("Cache-Control", "no-store");
    return r;
  } catch (err) {
    console.error(`[oidc] démarrage impossible : ${(err as Error).message}`);
    return NextResponse.redirect(new URL("/login?error=hub_indisponible", app));
  }
}
