// GET /api/auth/token : consommait les liens de connexion à usage unique de l'ancien rebond du Hub. COUPÉ (VER-275,
// 11/12/2026) : aucun jeton n'ouvre plus de session, même valide ; l'entrée est l'OIDC du Hub (docs/OIDC.md).
// On renvoie vers /login, qui lance la connexion OIDC.
import { NextResponse, type NextRequest } from "next/server";

import { urlApp } from "@/lib/oidc/config";

export async function GET(request: NextRequest) {
  if (request.nextUrl.searchParams.has("t")) console.warn("[auth/token] rebond coupé : lien refusé");
  return NextResponse.redirect(new URL("/login?error=rebond_coupe", urlApp()));
}
