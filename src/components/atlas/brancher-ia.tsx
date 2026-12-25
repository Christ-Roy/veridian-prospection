"use client";

import { useTranslations } from "next-intl";

/** Premier passage (aucun marché) : avec l'IA, recommandé (ouvre la fenêtre « Mon IA », seul point d'entrée IA, §5.24.1), ou à la main. */
export function Accueil({ onIA, onManuel, onFermer }: { onIA: (() => void) | null; onManuel: () => void; onFermer: () => void }) {
  const t = useTranslations("atlasApp.brancherIa");
  return (
    <div className="dlg" onMouseDown={(e) => e.target === e.currentTarget && onFermer()}>
      <div className="dlg-box accueil" role="dialog" aria-modal="false" aria-labelledby="atlas-accueil-titre">
        <h2 id="atlas-accueil-titre">{t("title")}</h2>
        <p>{t("intro")}</p>
        {onIA && (
        <button type="button" className="choix reco" onClick={onIA}>
          <span className="tag">{t("recommended")}</span>
          <b>{t("connectClaude")}</b>
          <span>{t("connectClaudeText")}</span>
        </button>
        )}
        <button type="button" className="choix" onClick={onManuel}>
          <b>{t("manual")}</b>
          <span>{t("manualText")}</span>
        </button>
        <div className="row">
          <button type="button" className="btn" onClick={onFermer}>
            {t("later")}
          </button>
        </div>
      </div>
    </div>
  );
}
