"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { appeler, ErreurAtlas, estAnnulation, texteErreur } from "./api";
import { enteteFiche, themesFiche } from "./fiche-logique";
import { diffFiltres, estAuteurIA, formaterHorodatage, nomAuteur } from "./flux";
import { EnvoisFiche, LiaisonsEteintes } from "./envois";
import { Chargement, Icone } from "./icones";
import { envoisPossibles, type EtatLiaisons } from "./liaisons-logique";
import { libellePoints, phraseCondition } from "./logique";
import type { ChampInfo, Epingle, Fiche, Filtre, Historique } from "./types";

// ---------------------------------------------------------------- cadre commun

/** Volet à droite avec voile : Échap ferme, le focus reste dans le volet et revient d'où il vient. */
export function Volet({ titre, sous, large, onFermer, children }: { titre: ReactNode; sous?: ReactNode; large?: boolean; onFermer: () => void; children: ReactNode }) {
  const t = useTranslations("atlasVues");
  const ref = useRef<HTMLElement>(null);
  const fermer = useRef<HTMLButtonElement>(null);
  const id = useId();
  const rappel = useRef(onFermer);
  useEffect(() => {
    rappel.current = onFermer;
  });
  useEffect(() => {
    const avant = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    fermer.current?.focus();
    const clavier = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        rappel.current();
        return;
      }
      if (e.key !== "Tab" || !ref.current) return;
      const f = [...ref.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])')];
      if (!f.length) return;
      const premier = f[0];
      const dernier = f[f.length - 1];
      if (e.shiftKey && document.activeElement === premier) {
        e.preventDefault();
        dernier.focus();
      } else if (!e.shiftKey && document.activeElement === dernier) {
        e.preventDefault();
        premier.focus();
      }
    };
    document.addEventListener("keydown", clavier);
    return () => {
      document.removeEventListener("keydown", clavier);
      avant?.focus();
    };
  }, []);
  return (
    <>
      <div className="scrim" onClick={onFermer} aria-hidden />
      <aside ref={ref} className={large ? "sheet wide" : "sheet"} role="dialog" aria-modal="true" aria-labelledby={id}>
        <div className="shead">
          <div>
            <h2 id={id}>{titre}</h2>
            {sous && <p>{sous}</p>}
          </div>
          <button ref={fermer} type="button" className="x" aria-label={t("volet.fermer")} onClick={onFermer}>
            <Icone nom="x" />
          </button>
        </div>
        <div className="sbody">{children}</div>
      </aside>
    </>
  );
}

// ---------------------------------------------------------------- fiche entreprise

export function VoletFiche({
  siren,
  nom,
  epingle,
  peutEcrire,
  liaisons,
  onEpingler,
  onRetirer,
  onFermer,
}: {
  siren: string;
  nom: string;
  epingle: boolean;
  peutEcrire: boolean;
  liaisons: EtatLiaisons;
  onEpingler: (siren: string, nom: string) => Promise<void>;
  onRetirer: (siren: string) => Promise<void>;
  onFermer: () => void;
}) {
  const t = useTranslations("atlasVues");
  const locale = useLocale();
  const [fiche, setFiche] = useState<Fiche | null>(null);
  const [reserve, setReserve] = useState<string | null>(null);
  const [client, setClient] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  useEffect(() => {
    const ctl = new AbortController();
    setFiche(null);
    setErreur(null);
    setReserve(null);
    setClient(false);
    appeler<{ fiche: Fiche; coordonnees_retirees?: string; client?: boolean }>("fiche_entreprise_atlas", { siren }, ctl.signal)
      .then((r) => {
        setFiche(r.fiche);
        setReserve(r.coordonnees_retirees ?? null);
        setClient(r.client === true);
      })
      .catch((e) => !estAnnulation(e) && setErreur(texteErreur(e)));
    return () => ctl.abort();
  }, [siren]);

  const possibles = fiche ? envoisPossibles(fiche, liaisons) : null;
  const tete = fiche ? enteteFiche(fiche, nom, locale) : { titre: nom, sous: "" };
  const basculer = async () => {
    setEnvoi(true);
    try {
      if (epingle) await onRetirer(siren);
      else await onEpingler(siren, tete.titre);
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <Volet titre={tete.titre} sous={<>{tete.sous || t("fiche.siren", { siren })}{client && <span className="badge-client">{t("badgeClient")}</span>}</>} onFermer={onFermer}>
      {peutEcrire && (
        <div className="sact">
          <button type="button" className={epingle ? "btn" : "btn pri"} onClick={basculer} disabled={envoi} aria-pressed={epingle}>
            <Icone nom="dossier" />
            {envoi ? "…" : epingle ? t("fiche.retirerDuDossier") : t("fiche.ajouterAuDossier")}
          </button>
          {possibles && (possibles.crm || possibles.notifuse) && <EnvoisFiche siren={siren} nom={tete.titre} etat={{ ...liaisons, ...possibles }} />}
          {fiche && envoisPossibles(fiche, { ...liaisons, crm: true, notifuse: true }).crm && <LiaisonsEteintes etat={liaisons} />}
        </div>
      )}
      {erreur && (
        <p className="err" role="alert">
          <Icone nom="alerte" />
          {erreur}
        </p>
      )}
      {reserve && (
        <p className="banner">
          {reserve}{" "}
          <a className="lnk" href={`${process.env.NEXT_PUBLIC_HUB_URL || "https://app.veridian.site"}/dashboard/billing`} target="_blank" rel="noopener noreferrer">
            {t("fiche.voirPlans")}
          </a>
        </p>
      )}
      {!fiche && !erreur && <Chargement texte={t("fiche.lecture")} />}
      {fiche &&
        themesFiche(fiche, locale).map((t) => (
          <div className="block" key={t.id}>
            <h3>{t.titre}</h3>
            <dl>
              {t.lignes.map((l) => (
                <div key={l.cle} style={{ display: "contents" }}>
                  <dt>{l.libelle}</dt>
                  <dd className={l.mono ? "mono" : undefined}>
                    {l.lien ? (
                      <a href={l.lien} target={l.cle === "site" ? "_blank" : undefined} rel={l.cle === "site" ? "noopener noreferrer" : undefined}>
                        {l.texte}
                      </a>
                    ) : (
                      l.texte
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      {fiche && <p className="hint">{t("fiche.donneesOdh")}</p>}
    </Volet>
  );
}

// ---------------------------------------------------------------- dossier de travail

type TourneeVue = { arrets: { siren: string; nom: string }[]; vol_oiseau_km: number; liens: { url: string; arrets: string[] }[]; sans_position: string[] };

/** Tournée Google Maps du dossier : des liens à ouvrir, rien n'est envoyé à Google avant le clic. */
function Tournee() {
  const t = useTranslations("atlasVues");
  const format = useFormatter();
  const nf = (n: number) => format.number(n);
  const [tr, setTr] = useState<TourneeVue | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const preparer = async () => {
    setBusy(true);
    setErreur(null);
    try {
      setTr(await appeler<TourneeVue>("tournee_maps"));
    } catch (e) {
      setErreur(texteErreur(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="sact" style={{ flexDirection: "column", alignItems: "flex-start" }}>
      <button type="button" className="btn" disabled={busy} onClick={() => void preparer()}>
        <Icone nom="itineraire" />
        {busy ? t("tournee.preparation") : t("tournee.preparer")}
      </button>
      {erreur && (
        <p className="err" role="alert">
          <Icone nom="alerte" />
          {erreur}
        </p>
      )}
      {tr && tr.liens.length === 0 && <p className="hint">{t("tournee.aucunePosition")}</p>}
      {tr && tr.liens.length > 0 && (
        <p className="callout" role="status">
          {t("tournee.resume", { n: tr.arrets.length, nf: nf(tr.arrets.length), km: nf(tr.vol_oiseau_km) })}{" "}
          {tr.liens.map((l, i) => (
            <a key={l.url} className="lnk" href={l.url} target="_blank" rel="noopener noreferrer" title={l.arrets.join(", ")}>
              {tr.liens.length > 1 ? t("tournee.partie", { i: i + 1, n: l.arrets.length }) : t("tournee.ouvrir")}
            </a>
          ))}
          {tr.sans_position.length > 0 && ` ${t("tournee.sansPosition", { n: tr.sans_position.length, nf: nf(tr.sans_position.length) })}`}
        </p>
      )}
    </div>
  );
}

export function VoletDossier({
  epingles,
  erreur,
  peutEcrire,
  onOuvrir,
  onRetirer,
  onFermer,
}: {
  epingles: Epingle[] | null;
  erreur: string | null;
  peutEcrire: boolean;
  onOuvrir: (siren: string, nom: string) => void;
  onRetirer: (siren: string) => Promise<void>;
  onFermer: () => void;
}) {
  const t = useTranslations("atlasVues");
  const locale = useLocale();
  const format = useFormatter();
  const nf = (n: number) => format.number(n);
  const n = epingles?.length ?? 0;
  return (
    <Volet titre={t("dossier.titre")} sous={t("dossier.sous", { n, nf: nf(n) })} onFermer={onFermer}>
      <div className="callout">{t("dossier.intro")}</div>
      {erreur && (
        <p className="err" role="alert">
          <Icone nom="alerte" />
          {erreur}
        </p>
      )}
      {!epingles && !erreur && <Chargement />}
      {n > 0 && <Tournee />}
      {epingles && epingles.length === 0 && <p className="empty">{t("dossier.vide")}</p>}
      {epingles && epingles.length > 0 && (
        <div>
          {epingles.map((e) => (
            <div className="dwrap" key={e.siren}>
              <button type="button" className="ditem" onClick={() => onOuvrir(e.siren, e.nom)}>
                <span className="ic" style={estAuteurIA(e.auteur) ? { background: "oklch(.96 .03 45)", color: "oklch(.45 .1 45)" } : undefined}>
                  <Icone nom="ent" />
                </span>
                <span>
                  <b>{e.nom}</b>
                  <small>
                    {t("dossier.ajoutePar", { auteur: estAuteurIA(e.auteur) ? nomAuteur(e.auteur, locale) : (e.auteur_nom ?? t("dossier.interface")), date: formaterHorodatage(e.date, locale) })}
                  </small>
                  {e.note && <small style={{ color: "var(--fg2)" }}>{e.note}</small>}
                </span>
              </button>
              {peutEcrire && (
                <button type="button" className="x" aria-label={t("dossier.retirer", { nom: e.nom })} onClick={() => void onRetirer(e.siren)}>
                  <Icone nom="x" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </Volet>
  );
}

// ---------------------------------------------------------------- historique

export function VoletHistorique({
  segmentId,
  nom,
  index,
  apercu,
  peutEcrire,
  versionComparee,
  rafraichir,
  onApercu,
  onRestaurer,
  onComparer,
  onEcritureRefusee,
  onFermer,
}: {
  segmentId: string;
  nom: string;
  index: ReadonlyMap<string, ChampInfo>;
  apercu: { version: number; filtre: Filtre } | null;
  peutEcrire: boolean;
  versionComparee: number | null;
  rafraichir: number;
  onApercu: (a: { version: number; filtre: Filtre } | null) => void;
  onRestaurer: (version: number, nouvelle: number) => void;
  onComparer: (v: number | null) => void;
  onEcritureRefusee: () => void;
  onFermer: () => void;
}) {
  const t = useTranslations("atlasVues");
  const locale = useLocale();
  const [h, setH] = useState<Historique | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  useEffect(() => {
    const ctl = new AbortController();
    setErreur(null);
    appeler<Historique>("historique_segment", { segment_id: segmentId }, ctl.signal)
      .then(setH)
      .catch((e) => !estAnnulation(e) && setErreur(texteErreur(e)));
    return () => ctl.abort();
  }, [segmentId, rafraichir]);

  const tete = h?.filtre[0]?.version ?? null;
  const montree = apercu?.version ?? tete;

  const restaurer = async () => {
    if (!apercu) return;
    setEnvoi(true);
    try {
      const r = await appeler<{ version: number }>("restaurer_version_segment", { segment_id: segmentId, version: apercu.version });
      onRestaurer(apercu.version, r.version);
    } catch (e) {
      setErreur(texteErreur(e));
      if (e instanceof ErreurAtlas && e.status === 404) onEcritureRefusee();
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <Volet titre={t("historique.titre")} sous={nom} onFermer={onFermer}>
      {apercu && (
        <div className="callout" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span>{t("historique.apercu", { version: apercu.version })}</span>
          <span style={{ display: "flex", gap: 6 }}>
            <button type="button" className="btn" onClick={() => onApercu(null)}>
              {t("historique.fermerApercu")}
            </button>
            {peutEcrire && (
              <button type="button" className="btn pri" onClick={restaurer} disabled={envoi}>
                {envoi ? "…" : t("historique.restaurer")}
              </button>
            )}
          </span>
        </div>
      )}
      {erreur && (
        <p className="err" role="alert">
          <Icone nom="alerte" />
          {erreur}
        </p>
      )}
      {!h && !erreur && <Chargement />}
      {h && (
        <div>
          <div className="block">
            <h3>{t("historique.filtres")}</h3>
          </div>
          {h.filtre.map((v, i) => {
            const precedente = h.filtre[i + 1];
            const ia = estAuteurIA(v.auteur);
            return (
              <button
                key={v.version}
                type="button"
                className={montree === v.version ? "v cur" : "v"}
                aria-current={montree === v.version ? "true" : undefined}
                onClick={() => onApercu(v.version === tete ? null : { version: v.version, filtre: v.filtre })}
              >
                <span className="b" />
                <span>
                  <b>v{v.version}</b> <span className={ia ? "tag claude" : "tag"}>{v.auteur_nom ?? nomAuteur(v.auteur, locale)}</span>
                  <small>
                    {v.via === "mcp" ? t("historique.connecteur") : t("historique.interface")} · {formaterHorodatage(v.date, locale)}
                  </small>
                  <ul>
                    {diffFiltres(precedente?.filtre ?? null, v.filtre, index, locale).map((l) => (
                      <li key={l}>{l}</li>
                    ))}
                    {v.note && <li style={{ fontFamily: "var(--f-sans)", color: "var(--muted)" }}>{v.note}</li>}
                  </ul>
                </span>
              </button>
            );
          })}
        </div>
      )}
      {h && h.scoring.length > 0 && (
        <div>
          <div className="block">
            <h3>{t("priorite.titre")}</h3>
          </div>
          {h.scoring.map((v, i) => {
            const compare = versionComparee === v.version || (versionComparee === null && i === 0);
            return (
              <button key={v.version} type="button" className={compare ? "v cur" : "v"} aria-pressed={compare} onClick={() => onComparer(i === 0 ? null : v.version)}>
                <span className="b" />
                <span>
                  <b>v{v.version}</b> <span className={estAuteurIA(v.auteur) ? "tag claude" : "tag"}>{v.auteur_nom ?? nomAuteur(v.auteur, locale)}</span>
                  <small>
                    {v.via === "mcp" ? t("historique.connecteur") : t("historique.interface")} · {formaterHorodatage(v.date, locale)}
                    {i > 0 ? ` · ${t("historique.cliquerClasser")}` : ` · ${t("historique.enVigueur")}`}
                  </small>
                  <ul>
                    {v.criteres.map((c, j) => (
                      <li key={j}>
                        {phraseCondition(c, index, locale)} · +{libellePoints(c.poids, locale)}
                      </li>
                    ))}
                  </ul>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </Volet>
  );
}
