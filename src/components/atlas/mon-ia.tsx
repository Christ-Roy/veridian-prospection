"use client";
/**
 * Fenêtre « Mon IA » (CONTRAT-HUB §5.24.1). L'affichage vient du serveur (`connexions_ia.mon_ia`, état lu au Hub) :
 * `cadre` = moteur branché, le cadre du Hub qui répond ; `carte` = sans moteur, la carte « Relier mon IA » et JAMAIS le
 * cadre (une fenêtre qui refuserait chaque question ne s'affiche pas) ; null = rien (éteinte, Hub muet).
 * Jamais de champ de clé ; le mot n'apparaît que dans le lien replié vers la page du Hub (règle de Robert du 25/11, §5.24.2).
 */
import { useTranslations } from "next-intl";
import { useState } from "react";

import type { AffichageMonIA } from "@/lib/hub/ia-etat";

import type { LiensIA } from "./ia";
import { Icone } from "./icones";

type Props = { affichage: AffichageMonIA; hub: string; organisationHub: string | null; liens: LiensIA | null; retour: string; onFermer: () => void };

function Copier({ texte, libelle }: { texte: string; libelle: string }) {
  const t = useTranslations("atlasEnvois.monIa");
  const [fait, setFait] = useState(false);
  return (
    <button
      type="button"
      className="btn"
      onClick={() => {
        void navigator.clipboard?.writeText(texte).then(() => {
          setFait(true);
          setTimeout(() => setFait(false), 1500);
        });
      }}
    >
      {fait ? t("copie") : libelle}
    </button>
  );
}

/** Parcours « Connecter Claude » du Hub (CONTRAT-HUB §5.24.2) : le Hub déduit l'organisation de la session, `retour` ramène ici. */
export function lienConnecterClaude(hub: string, retour: string, cle = false): string {
  const q = new URLSearchParams(cle ? { cle: "1", app: "prospection", retour } : { connecter: "claude", app: "prospection", retour });
  return `${hub}/dashboard/ia?${q.toString()}`;
}

/**
 * La carte sans moteur (§5.24.2, Robert 29/11 : « quand y'a des features ia il faut dire connecter claude ») : UN bouton,
 * « Connecter Claude », vers le parcours du Hub (l'atelier se crée au clic sur la page du Hub, jamais ici). Le reste est replié :
 * le lien vers la clé d'API (page du Hub, seul endroit où le mot apparaît), les autres assistants, l'adresse MCP.
 * Aucune action IA ne part de l'app sans geste de l'utilisateur.
 */
export function CarteRelierMonIA({ hub, liens, retour }: { hub: string; liens: LiensIA | null; retour: string }) {
  const t = useTranslations("atlasEnvois.monIa");
  const autres = (liens?.assistants ?? []).filter((a) => a.cle !== "claude");
  return (
    <div className="mon-ia-carte" data-carte="relier-mon-ia">
      <b>{t("connecterClaude")}</b>
      <p>{t("intro")}</p>
      <a className="btn pri" data-veridian-ia="connecter-claude" href={lienConnecterClaude(hub, retour)} target="_blank" rel="noopener noreferrer">
        {t("connecterClaude")}
      </a>
      <details className="ia-options">
        <summary>{t("autresOptions")}</summary>
        <a className="btn" href={lienConnecterClaude(hub, retour, true)} target="_blank" rel="noopener noreferrer">
          {t("cleApi")}
        </a>
        {autres.length > 0 && (
          <div className="ia-boutons">
            {autres.map((a) => (
              <div key={a.cle} className="ia-assistant" data-assistant={a.cle}>
                <a className="btn" href={a.installation} target="_blank" rel="noopener noreferrer">
                  {a.libelle}
                </a>
                {a.etape && <p className="hint">{a.etape}</p>}
              </div>
            ))}
          </div>
        )}
        {liens && (
          <div className="ia-copie">
            <span className="lbl">{t("adresseMcp")}</span>
            <code>{liens.url}</code>
            <Copier texte={liens.url} libelle={t("copierAdresse")} />
            {liens.claudeCode && (
              <>
                <span className="lbl">{t("claudeCode")}</span>
                <code>{liens.claudeCode}</code>
                <Copier texte={liens.claudeCode} libelle={t("copierCommande")} />
              </>
            )}
          </div>
        )}
      </details>
    </div>
  );
}

/**
 * Le bouton de la barre, avec la marque commune `data-mon-ia` (§5.24.1, cas 56 du Hub) : « Mon IA » quand un moteur répond,
 * « Connecter Claude » sans moteur (§5.24.2) ; rien sinon. Le cadre n'est jamais inséré avant le clic.
 */
export function BoutonMonIA({ affichage, ouvert, onBasculer }: { affichage: AffichageMonIA; ouvert: boolean; onBasculer: () => void }) {
  const t = useTranslations("atlasEnvois.monIa");
  if (!affichage) return null;
  const pret = affichage === "cadre";
  // La marque est le conteneur, le bouton est dedans : le cas 56 du Hub clique `[data-mon-ia] button` (b3ff834, 27/11).
  return (
    <span className="mon-ia-marque" data-mon-ia={pret ? "prete" : "sans_moteur"}>
      <button
        type="button"
        className={ouvert ? "btn ghost on" : "btn ghost"}
        title={pret ? t("titrePret") : t("titreSansMoteur")}
        aria-expanded={ouvert}
        aria-controls="atlas-mon-ia"
        onClick={onBasculer}
      >
        {pret ? t("monIa") : t("connecterClaude")}
      </button>
    </span>
  );
}

export function FenetreMonIA({ affichage, hub, organisationHub, liens, retour, onFermer }: Props) {
  const t = useTranslations("atlasEnvois.monIa");
  if (!affichage || !organisationHub) return null;
  return (
    <aside id="atlas-mon-ia" className="mon-ia" role="dialog" aria-label={t("monIa")} data-affichage={affichage}>
      <div className="mon-ia-tete">
        <b>{t("monIa")}</b>
        <button type="button" className="x" aria-label={t("fermer")} onClick={onFermer}>
          <Icone nom="x" />
        </button>
      </div>
      {affichage === "cadre" ? (
        <iframe title={t("monIa")} src={`${hub}/ia/chat?app=prospection&tenant=${encodeURIComponent(organisationHub)}`} allow="clipboard-write" />
      ) : (
        <CarteRelierMonIA hub={hub} liens={liens} retour={retour} />
      )}
    </aside>
  );
}
