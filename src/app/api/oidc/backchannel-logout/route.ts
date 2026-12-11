// POST /api/oidc/backchannel-logout : le Hub envoie un logout_token signé (form, OIDC Back-Channel Logout 1.0). Vérifié
// (émetteur, audience = notre client, ES256, événement, sans nonce), puis les sessions visées sont révoquées. Un jeton faux
// reçoit 400 et ne révoque rien.
import { createRemoteJWKSet } from "jose";
import { NextResponse } from "next/server";

import { revoquerPourLogout } from "@/lib/auth/session-hub";
import { oublierSession } from "@/lib/liaisons/poignee";
import { parametresLogout } from "@/lib/oidc/client";
import { verifierLogoutToken } from "@/lib/oidc/jetons";

export const dynamic = "force-dynamic";

let jwks: { uri: string; cle: ReturnType<typeof createRemoteJWKSet> } | undefined;

export async function POST(request: Request) {
  const corps = new URLSearchParams(await request.text());
  const jeton = corps.get("logout_token");
  const entetes = { "Cache-Control": "no-store" };
  const refus = (raison: string) => NextResponse.json({ error: raison }, { status: 400, headers: entetes });
  if (!jeton) return refus("logout_token_absent");
  try {
    const p = await parametresLogout();
    if (!jwks || jwks.uri !== p.jwksUri) jwks = { uri: p.jwksUri, cle: createRemoteJWKSet(new URL(p.jwksUri)) };
    const cible = await verifierLogoutToken(jeton, { issuer: p.issuer, audience: p.clientId, cle: jwks.cle });
    const { sids, compte } = await revoquerPourLogout(cible);
    for (const s of sids) await oublierSession(s).catch(() => undefined);
    console.log(`[oidc] back-channel sessions=${sids.length} compte=${compte}`);
    return new NextResponse(null, { status: 200, headers: entetes });
  } catch (err) {
    console.warn(`[oidc] logout_token refusé : ${(err as Error).message}`);
    return refus("logout_token_invalide");
  }
}
