// POST /api/oidc/logout : déconnexion. Révoque la session de l'app et ses poignées, efface le cookie, puis envoie vers la
// fin de session du Hub, qui déconnecte partout (back-channel vers les autres apps) et revient sur /login.
// Hub muet : on reste sur /login, déjà déconnecté ici.
import { getToken } from "next-auth/jwt";
import { NextResponse, type NextRequest } from "next/server";

import { cookieDeconnexion } from "@/lib/auth/auto-bounce";
import { indiceDeconnexion, nomCookieSession, revoquerSession } from "@/lib/auth/session-hub";
import { oublierSession } from "@/lib/liaisons/poignee";
import { urlDeconnexionHub } from "@/lib/oidc/client";
import { oidcActif, urlApp } from "@/lib/oidc/config";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const app = urlApp();
  // Formulaire d'une autre origine : refus (la déconnexion forcée d'un tiers n'a rien à faire ici).
  const origine = request.headers.get("origin");
  if (origine && origine !== new URL(app).origin) return NextResponse.json({ error: "origine" }, { status: 403 });

  const nom = nomCookieSession();
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  const jeton = secret ? await getToken({ req: request, secret, salt: nom, cookieName: nom }).catch(() => null) : null;
  // L'id_token de la session, lu avant la révocation : le Hub conclut alors sans écran (id_token_hint).
  const indice = jeton?.sid ? await indiceDeconnexion(jeton.sid).catch(() => null) : null;
  if (jeton?.sid) {
    await revoquerSession(jeton.sid).catch(() => undefined);
    await oublierSession(jeton.sid).catch(() => undefined);
  }
  let destination = `${app}/login`;
  if (oidcActif()) {
    try {
      destination = await urlDeconnexionHub(indice);
    } catch (err) {
      console.error(`[oidc] fin de session du Hub indisponible : ${(err as Error).message}`);
    }
  }
  const r = NextResponse.redirect(destination, 303);
  for (const n of [nom, `${nom}.0`, `${nom}.1`]) r.cookies.set({ name: n, value: "", path: "/", maxAge: 0 });
  r.headers.append("Set-Cookie", cookieDeconnexion());
  r.headers.set("Cache-Control", "no-store");
  return r;
}
