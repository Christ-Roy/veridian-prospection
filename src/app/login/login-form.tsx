"use client";

import { Suspense } from "react";
import { useSession } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";

import { safeReturnPath } from "@/lib/auth/auto-bounce";

/**
 * Un seul bouton, « Se connecter » (OIDC-FOURNISSEUR, Robert 29/11) : il ouvre l'OIDC du Hub, qui choisit la porte d'après
 * l'adresse (fournisseur de l'organisation, sinon connexion Veridian). Ni mot de passe, ni Google, ni code local ici.
 */
const MESSAGES: Record<string, string> = {
  connexion: "La connexion n'a pas abouti. Réessayez.",
  transaction: "La connexion a expiré. Réessayez.",
  hub_indisponible: "Le service de connexion Veridian ne répond pas. Réessayez dans un instant.",
  conflit: "Cette adresse est déjà reliée à un autre compte Veridian. Contactez-nous.",
  sub_invalide: "Ce compte Veridian ne peut pas ouvrir Atlas. Contactez-nous.",
  token_used: "Ce lien de connexion a déjà servi.",
  token_expired: "Ce lien de connexion a expiré.",
  invalid_token: "Ce lien de connexion n'est pas valable.",
};

function LoginForm({ oidc }: { oidc: boolean }) {
  const hubUrl = process.env.NEXT_PUBLIC_HUB_URL || "https://app.veridian.site";
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session, status } = useSession();
  const erreur = searchParams.get("error");

  function seConnecter() {
    const path = safeReturnPath(searchParams.get("redirect"), window.location.origin) ?? "/";
    window.location.href = oidc
      ? `/api/oidc/login?retour=${encodeURIComponent(path)}`
      : `${hubUrl}/api/auth/bounce/prepare?next=${encodeURIComponent(`${window.location.origin}${path}`)}`;
  }

  return (
    <div className="max-w-sm w-full p-8 bg-white rounded-xl shadow-lg space-y-6">
      <div className="text-center">
        <div className="h-12 w-12 rounded-xl bg-indigo-600 flex items-center justify-center mx-auto mb-3">
          <span className="text-white font-bold text-xl">A</span>
        </div>
        <h1 className="text-xl font-bold">Atlas</h1>
        <p className="text-sm text-muted-foreground">Connectez-vous avec votre compte Veridian</p>
      </div>

      {status === "authenticated" && session?.user?.email && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
          <p className="text-sm text-amber-900">
            Déjà connecté en tant que <span className="font-medium">{session.user.email}</span>
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => router.push(safeReturnPath(searchParams.get("redirect"), window.location.origin) ?? "/")}
              className="flex-1 py-2 text-xs font-medium text-amber-900 bg-white border border-amber-300 rounded-md hover:bg-amber-100 transition"
            >
              Continuer
            </button>
            <form method="post" action="/api/oidc/logout" className="flex-1">
              <button type="submit" className="w-full py-2 text-xs font-medium text-white bg-amber-700 rounded-md hover:bg-amber-800 transition">
                Changer de compte
              </button>
            </form>
          </div>
        </div>
      )}

      {erreur && <div className="bg-red-50 text-red-700 text-sm p-3 rounded-lg">{MESSAGES[erreur] ?? MESSAGES.connexion}</div>}

      <button
        type="button"
        onClick={seConnecter}
        data-veridian-connexion
        className="w-full py-2.5 px-3 bg-indigo-600 text-white rounded-lg text-sm font-medium hover:bg-indigo-700 transition"
      >
        Se connecter
      </button>

      <div className="text-center text-xs text-muted-foreground space-y-2">
        <p>
          <a href="/marches" className="text-indigo-600 hover:underline">Voir les marchés français</a>, sans compte
        </p>
        <p>
          Pas encore de compte ?{" "}
          <a href={hubUrl + "/signup"} className="text-indigo-600 hover:underline">Créer un compte Veridian</a>
        </p>
      </div>
    </div>
  );
}

export function LoginScreen({ oidc }: { oidc: boolean }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <Suspense fallback={<div className="text-sm text-gray-500">Chargement...</div>}>
        <LoginForm oidc={oidc} />
      </Suspense>
    </div>
  );
}
