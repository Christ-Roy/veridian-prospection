"use client";

import { Suspense } from "react";
import { useSession } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";

import { safeReturnPath } from "@/lib/auth/auto-bounce";

/**
 * Un seul bouton, « Se connecter » (OIDC-FOURNISSEUR, Robert 29/11) : il ouvre l'OIDC du Hub, qui choisit la porte d'après
 * l'adresse (fournisseur de l'organisation, sinon connexion Veridian). Ni mot de passe, ni Google, ni code local ici.
 */
const ERREURS = {
  connexion: "connexion",
  transaction: "transaction",
  hub_indisponible: "hubIndisponible",
  conflit: "conflit",
  sub_invalide: "subInvalide",
  rebond_coupe: "rebondCoupe",
  oidc_inactif: "oidcInactif",
} as const;
const cleErreur = (code: string | null) => (code && Object.hasOwn(ERREURS, code) ? ERREURS[code as keyof typeof ERREURS] : ERREURS.connexion);

function LoginForm() {
  const t = useTranslations("pages.login");
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session, status } = useSession();
  const erreur = searchParams.get("error");

  function seConnecter() {
    const path = safeReturnPath(searchParams.get("redirect"), window.location.origin) ?? "/";
    window.location.href = `/api/oidc/login?retour=${encodeURIComponent(path)}`;
  }

  return (
    <div className="max-w-sm w-full p-8 bg-white rounded-xl shadow-lg space-y-6">
      <div className="text-center">
        <div className="h-12 w-12 rounded-xl bg-indigo-600 flex items-center justify-center mx-auto mb-3">
          <span className="text-white font-bold text-xl">A</span>
        </div>
        <h1 className="text-xl font-bold">Atlas</h1>
        <p className="text-sm text-muted-foreground">{t("sousTitre")}</p>
      </div>

      {status === "authenticated" && session?.user?.email && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
          <p className="text-sm text-amber-900">
            {t.rich("dejaConnecte", { email: session.user.email, fort: (c) => <span className="font-medium">{c}</span> })}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => router.push(safeReturnPath(searchParams.get("redirect"), window.location.origin) ?? "/")}
              className="flex-1 py-2 text-xs font-medium text-amber-900 bg-white border border-amber-300 rounded-md hover:bg-amber-100 transition"
            >
              {t("continuer")}
            </button>
            <form method="post" action="/api/oidc/logout" className="flex-1">
              <button type="submit" className="w-full py-2 text-xs font-medium text-white bg-amber-700 rounded-md hover:bg-amber-800 transition">
                {t("changerDeCompte")}
              </button>
            </form>
          </div>
        </div>
      )}

      {erreur && <div className="bg-red-50 text-red-700 text-sm p-3 rounded-lg">{t(`erreurs.${cleErreur(erreur)}`)}</div>}

      <button
        type="button"
        onClick={seConnecter}
        data-veridian-connexion
        className="w-full py-2.5 px-3 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700 transition"
      >
        {t("seConnecter")}
      </button>

      <div className="text-center text-xs text-muted-foreground">
        <p>
          {t.rich("voirMarches", { lien: (c) => <a href="/marches" className="text-indigo-600 hover:underline">{c}</a> })}
        </p>
      </div>
    </div>
  );
}

export function LoginScreen() {
  const tc = useTranslations("pages");
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <Suspense fallback={<div className="text-sm text-gray-500">{tc("chargement")}</div>}>
        <LoginForm />
      </Suspense>
    </div>
  );
}
