"use client";

import { useSession } from "next-auth/react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

const HUB = process.env.NEXT_PUBLIC_HUB_URL || "https://app.veridian.site";

/**
 * Déconnexion partout (VER-275) : POST /api/oidc/logout révoque la session ici, puis la fin de session du Hub prévient les
 * autres apps. Formulaire et non fetch : la navigation doit suivre la redirection jusqu'au Hub.
 */
export const seDeconnecter = () => {
  const f = document.createElement("form");
  f.method = "post";
  f.action = "/api/oidc/logout";
  document.body.appendChild(f);
  f.submit();
};

/** Compte connecté, toujours visible en haut à droite, téléphone compris. */
export function MenuCompte() {
  const t = useTranslations("atlasApp.menuCompte");
  const { data } = useSession();
  const [ouvert, setOuvert] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ouvert) return;
    const dehors = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOuvert(false);
    const echap = (e: KeyboardEvent) => e.key === "Escape" && setOuvert(false);
    document.addEventListener("mousedown", dehors);
    document.addEventListener("keydown", echap);
    return () => {
      document.removeEventListener("mousedown", dehors);
      document.removeEventListener("keydown", echap);
    };
  }, [ouvert]);
  const email = data?.user?.email ?? null;
  const nom = data?.user?.name?.trim() || email;
  return (
    <div className="mexport mcompte" ref={ref}>
      <button type="button" className="compte" aria-label={t("account")} title={email ?? t("account")} aria-haspopup="menu" aria-expanded={ouvert} onClick={() => setOuvert((o) => !o)}>
        {(nom ?? "?").charAt(0).toUpperCase()}
      </button>
      {ouvert && (
        <div className="menu" role="menu">
          {email && (
            <p className="qui">
              {nom !== email && <b>{nom}</b>}
              <span>{email}</span>
            </p>
          )}
          <a role="menuitem" href={`${HUB}/dashboard`}>
            {t("myApps")}
          </a>
          <button type="button" role="menuitem" onClick={seDeconnecter}>
            {t("signOut")}
          </button>
        </div>
      )}
    </div>
  );
}
