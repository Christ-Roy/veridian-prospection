/**
 * POST /api/sso/issue-magic-link : ancien rebond du Hub (CONTRAT-HUB §6bis.8), COUPÉ (VER-275, 11/12/2026).
 *
 * Prospection entre par l'OIDC du Hub (docs/OIDC.md) : le Hub ouvre l'app à son adresse, qui lance `prompt=none`.
 * Plus aucun lien de connexion n'est émis ici, signé ou non : 410, pour que le Hub voie la coupure au lieu d'un 401.
 */
import { NextResponse, type NextRequest } from "next/server";

export const REBOND_COUPE = { error: "rebond_coupe", hint: "Prospection entre par l'OIDC du Hub (VER-275)." } as const;

export async function POST(_request?: NextRequest) {
  console.warn("[sso/issue-magic-link] rebond coupé : appel refusé");
  return NextResponse.json(REBOND_COUPE, { status: 410 });
}
