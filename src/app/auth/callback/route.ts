// GET /auth/callback : retour du Hub (VER-275). Erreur silencieuse (`login_required`…) : page de connexion, sans boucle
// (un seul essai `prompt=none` par fenêtre, cookie anti-boucle du middleware). Succès : échange du code (state, PKCE, nonce,
// signature vérifiés par openid-client), compte retrouvé par `hub_user_id`, session ouverte, retour à la page demandée.
// L'origine vient d'APP_URL, jamais de l'en-tête Host.
import { NextResponse, type NextRequest } from "next/server";

import { urlHub } from "@/lib/adresses";
import { AUTO_BOUNCE_COOKIE } from "@/lib/auth/auto-bounce";
import { COOKIE_ESPACE, cookieEspace, entreeEspace, espacesDe, type EntreeEspace } from "@/lib/auth/espaces";
import { ouvrirSession, trouverCompte } from "@/lib/auth/session-hub";
import { poigneesOidc } from "@/lib/liaisons/hub";
import { attacherASession, lireDelegations } from "@/lib/liaisons/poignee";
import { echangerCode } from "@/lib/oidc/client";
import { CHEMIN_RETOUR, urlApp } from "@/lib/oidc/config";
import { cleTransaction, COOKIE_TRANSACTION, dechiffrerTransaction } from "@/lib/oidc/jetons";

export const dynamic = "force-dynamic";

const SILENCIEUSES = new Set(["login_required", "interaction_required", "consent_required"]);

export async function GET(request: NextRequest) {
  const app = urlApp();
  const tx = await dechiffrerTransaction(cleTransaction(), request.cookies.get(COOKIE_TRANSACTION)?.value);
  const sortie = (url: string) => {
    const r = NextResponse.redirect(new URL(url, app));
    r.cookies.delete(COOKIE_TRANSACTION);
    r.headers.set("Cache-Control", "no-store");
    return r;
  };
  const versLogin = (erreur: string | null, retour?: string) => {
    const q = new URLSearchParams();
    if (erreur) q.set("error", erreur);
    if (retour && retour !== "/") q.set("redirect", retour);
    return sortie(`/login${q.size ? `?${q}` : ""}`);
  };

  if (!tx) return versLogin("transaction");
  const erreur = request.nextUrl.searchParams.get("error");
  if (erreur) {
    if (tx.silencieux && SILENCIEUSES.has(erreur)) return versLogin(null, tx.retour);
    console.warn(`[oidc] retour en erreur : ${erreur.slice(0, 60)}`);
    return versLogin("connexion", tx.retour);
  }

  try {
    // URL publique du retour (celle inscrite au Hub), jamais l'adresse interne derrière Traefik.
    const claims = await echangerCode(new URL(`${CHEMIN_RETOUR}${request.nextUrl.search}`, app), tx);
    const compte = await trouverCompte(claims);
    if (!compte.ok) {
      console.warn(`[oidc] entrée refusée motif=${compte.motif}`);
      if (compte.motif === "inconnu" || compte.motif === "sans_espace") {
        const hub = urlHub();
        const r = sortie(`${hub}/dashboard?app=prospection&hint=signup`);
        // Son espace va s'ouvrir là-bas : au retour, la connexion silencieuse doit se retenter au lieu de montrer l'écran de connexion
        // (recette du 01/01/2027, compte neuf). Pas de boucle : le tableau de bord du Hub attend un clic.
        r.cookies.delete(AUTO_BOUNCE_COOKIE);
        return r;
      }
      return versLogin(compte.motif, tx.retour);
    }
    // Organisation où travailler (VER-252) : `veridian_orgs` croisé avec les espaces d'ici. Indisponible : on entre comme avant.
    let entree: EntreeEspace = { action: "garder" };
    try {
      entree = entreeEspace(await espacesDe(compte.userId), claims.orgs?.map((o) => o.id) ?? null, request.cookies.get(COOKIE_ESPACE)?.value);
    } catch {
      console.warn("[oidc] organisations non lues");
    }
    const r = sortie(entree.action === "choisir" ? `/espaces?retour=${encodeURIComponent(tx.retour)}` : tx.retour);
    if (entree.action === "poser") r.cookies.set(cookieEspace(entree.id));
    const sid = await ouvrirSession(r, compte.userId, claims.sid, claims.idToken || undefined);
    // Poignées des liaisons CRM et Mail (VER-246), demandées au Hub avec l'id_token frais. Indisponibles : on entre quand même.
    const d = claims.idToken ? lireDelegations(await poigneesOidc(claims.idToken)) : [];
    if (d.length) await attacherASession(d, sid, compte.userId).catch(() => console.warn("[oidc] délégations non attachées"));
    console.log(`[oidc] session ouverte user=${compte.userId} silencieux=${tx.silencieux} delegations=${d.length} orgs=${claims.orgs?.length ?? "absent"} espace=${entree.action}`);
    return r;
  } catch (err) {
    console.error(`[oidc] échec du retour : ${(err as Error).message}`);
    return versLogin("connexion", tx.retour);
  }
}
