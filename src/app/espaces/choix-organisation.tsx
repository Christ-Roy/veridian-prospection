"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";

import { safeReturnPath } from "@/lib/auth/auto-bounce";

/**
 * Écran de choix (VER-252, parente 12/12) : un membre de plusieurs organisations choisit où travailler. Le choix est
 * mémorisé (cookie revérifié à chaque requête, il ne donne aucun droit) et se change ensuite dans le menu « Organisation ».
 */
type Espace = { id: string; nom: string; role: string; membres: number };

const ROLES = ["owner", "admin", "member", "viewer"] as const;
const estRole = (r: string): r is (typeof ROLES)[number] => (ROLES as readonly string[]).includes(r);

function Choix() {
  const t = useTranslations("pages.espaces");
  const tc = useTranslations("pages");
  const params = useSearchParams();
  const [e, setE] = useState<{ courant: string; espaces: Espace[] } | null>(null);
  const [etat, setEtat] = useState<"chargement" | "pret" | "envoi" | "erreur">("chargement");

  const retour = () => safeReturnPath(params.get("retour"), window.location.origin) ?? "/";

  useEffect(() => {
    const ctl = new AbortController();
    fetch("/api/espaces", { credentials: "same-origin", signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j) => {
        if (ctl.signal.aborted) return;
        setE(j);
        setEtat("pret");
      })
      .catch(() => !ctl.signal.aborted && setEtat("erreur"));
    return () => ctl.abort();
  }, []);

  const choisir = async (id: string) => {
    setEtat("envoi");
    try {
      const r = await fetch("/api/espaces", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
      if (!r.ok) throw new Error();
      window.location.assign(retour());
    } catch {
      setEtat("erreur");
    }
  };

  return (
    <div className="max-w-sm w-full p-8 bg-white rounded-xl shadow-lg space-y-6">
      <div className="text-center">
        <div className="h-12 w-12 rounded-xl bg-indigo-600 flex items-center justify-center mx-auto mb-3">
          <span className="text-white font-bold text-xl">A</span>
        </div>
        <h1 className="text-xl font-bold">{t("titre")}</h1>
        <p className="text-sm text-muted-foreground">{t("intro")}</p>
      </div>

      {etat === "chargement" && <p className="text-sm text-center text-gray-500">{tc("chargement")}</p>}
      {etat === "erreur" && (
        <div role="alert" className="bg-red-50 text-red-700 text-sm p-3 rounded-lg">
          {t.rich("erreur", { lien: (c) => <a href={retour()} className="underline">{c}</a> })}
        </div>
      )}

      {e && (
        <ul className="space-y-2" data-veridian-organisations>
          {e.espaces.map((x) => (
            <li key={x.id}>
              <button
                type="button"
                data-veridian-organisation={x.id}
                disabled={etat === "envoi"}
                onClick={() => void choisir(x.id)}
                className="w-full text-left py-2.5 px-3 border rounded-lg hover:bg-indigo-50 hover:border-indigo-300 transition disabled:opacity-50"
              >
                <span className="block text-sm font-medium">{x.nom}</span>
                <span className="block text-xs text-gray-500">
                  {estRole(x.role) ? t(`roles.${x.role}`) : x.role} · {t("membres", { count: x.membres })}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ChoixOrganisation() {
  const tc = useTranslations("pages");
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <Suspense fallback={<div className="text-sm text-gray-500">{tc("chargement")}</div>}>
        <Choix />
      </Suspense>
    </div>
  );
}
