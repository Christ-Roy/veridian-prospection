"use client";

import { urlHub } from "@/lib/adresses";
import { useSession } from "next-auth/react";
import { useLocale, useTranslations } from "next-intl";

import { ciblesDe, marcheDe, sectionsRail } from "./flux";
import { Icone } from "./icones";
import type { Arbre, SegmentArbre } from "./types";
import { ChoixEspace } from "./choix-espace";
import { seDeconnecter } from "./menu-compte";

export const HUB = urlHub();
/** Page du Hub où l'on branche Claude, ChatGPT, Cursor… (une seule connexion pour toutes les apps). */

export type { IAVue } from "./flux";

type Props = {
  arbre: Arbre | null;
  erreur: string | null;
  selection: string | null;
  ouvert: boolean;
  peutEcrire: boolean;
  /** Vérifier une liste de SIREN (tout le monde). */
  onVerifier: () => void;
  /** Mes clients : import et taux de pénétration. */
  onClients: () => void;
  /** Corbeille : ce qui s'annule depuis 30 jours. */
  onCorbeille: () => void;
  /** API et accès avancé : seulement pour un espace à accès avancé ou un administrateur Atlas. */
  onAcces?: () => void;
  clignote: string | null;
  onSelection: (id: string | null) => void;
  onCreer: (type: "dossier" | "marche" | "cible", marche?: SegmentArbre) => void;
};

/**
 * Rail de la maquette : 56 px d'icônes, 268 px au survol ou au focus, libellés en fondu. Les marchés
 * sont rangés par dossier ; le marché actif déploie ses cibles. Sous 720 px, c'est un menu.
 */
export function Rail({ arbre, erreur, selection, ouvert, peutEcrire, onVerifier, onCorbeille, onClients, onAcces, clignote, onSelection, onCreer }: Props) {
  const t = useTranslations("atlasApp.rail");
  const locale = useLocale();
  const { data: session } = useSession();
  const email = session?.user?.email ?? null;
  const marcheActif = arbre && selection ? marcheDe(arbre, selection) : null;
  const item = (s: SegmentArbre, sub: number) => {
    const on = s.id === selection;
    return (
      <button
        key={s.id}
        type="button"
        className={`ritem${sub ? " sub" : ""}${on ? " on" : ""}${clignote === s.id ? " flash" : ""}`}
        style={sub > 1 ? { paddingLeft: 36 + (sub - 1) * 12 } : undefined}
        aria-current={on ? "page" : undefined}
        title={s.nom}
        onClick={() => onSelection(s.id)}
      >
        <Icone nom={sub ? "cible" : "carte"} />
        <span className="lbl">{s.nom}</span>
        <span className="n lbl">v{s.version}</span>
      </button>
    );
  };

  return (
    <nav className={ouvert ? "rail open" : "rail"} id="atlas-rail" aria-label={t("navLabel")}>
      <div className="logo">
        <i />
        <span className="lbl">Atlas</span>
      </div>
      <div className="scroll">
        <div className="rsec">
          <button type="button" className={selection === null ? "ritem on" : "ritem"} aria-current={selection === null ? "page" : undefined} title={t("exploreAll")} onClick={() => onSelection(null)}>
            <Icone nom="vue" />
            <span className="lbl">{t("exploreAll")}</span>
          </button>
        </div>

        {!arbre && !erreur && (
          <div className="rsec">
            <div className="rhead lbl">{t("loadingMarkets")}</div>
          </div>
        )}
        {erreur && (
          <div className="rsec">
            <div className="rhead lbl" role="alert">
              {erreur}
            </div>
          </div>
        )}
        {arbre &&
          sectionsRail(arbre, locale).map((sec) => (
            <div className="rsec" key={sec.id || "libres"}>
              <div className="rhead lbl">{sec.nom}</div>
              {sec.marches.map((m) => (
                <div key={m.id} style={{ display: "contents" }}>
                  {item(m, 0)}
                  {marcheActif?.id === m.id && ciblesDe(arbre, m.id).map((c) => item(c.segment, c.profondeur))}
                  {marcheActif?.id === m.id && peutEcrire && (
                    <button type="button" className="ritem sub add" title={t("newTarget")} onClick={() => onCreer("cible", m)}>
                      <Icone nom="plus" />
                      <span className="lbl">{t("newTarget")}</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          ))}
        {arbre && arbre.segments.length === 0 && (
          <div className="rsec">
            <div className="rhead lbl">{t("noMarket")}</div>
          </div>
        )}
        {peutEcrire && arbre && (
          <div className="rsec">
            <button type="button" className="ritem add" title={t("newMarket")} onClick={() => onCreer("marche")}>
              <Icone nom="plus" />
              <span className="lbl">{t("newMarket")}</span>
            </button>
            <button type="button" className="ritem add" title={t("newFolder")} onClick={() => onCreer("dossier")}>
              <Icone nom="dossier" />
              <span className="lbl">{t("newFolder")}</span>
            </button>
          </div>
        )}

        <ChoixEspace />
        <div className="rsec">
          <div className="rhead lbl">{t("tools")}</div>
          <button type="button" className="ritem" title={t("myClientsHint")} onClick={onClients}>
            <Icone nom="clients" />
            <span className="lbl">{t("myClients")}</span>
          </button>
          <button type="button" className="ritem" title={t("verifyListHint")} onClick={onVerifier}>
            <Icone nom="verifier" />
            <span className="lbl">{t("verifyList")}</span>
          </button>
          <button type="button" className="ritem" title={t("trashHint")} onClick={onCorbeille}>
            <Icone nom="corbeille" />
            <span className="lbl">{t("trash")}</span>
          </button>
          {onAcces && (
            <button type="button" className="ritem" title={t("advancedAccessHint")} onClick={onAcces}>
              <Icone nom="cle" />
              <span className="lbl">{t("advancedAccess")}</span>
            </button>
          )}
        </div>

        <div className="fill" />
      </div>

      <div className="rsec" style={{ marginBottom: 0 }}>
        <button type="button" className="conn" style={{ width: "100%", textAlign: "left" }} title={email ? t("signOutTitle", { email }) : t("signOut")} onClick={seDeconnecter}>
          <Icone nom="sortie" />
          <span className="lbl">{email ? t("signOutLabel", { email }) : t("signOut")}</span>
        </button>
      </div>
    </nav>
  );
}
