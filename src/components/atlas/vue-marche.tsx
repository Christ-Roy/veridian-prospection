"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { titreValeur } from "@/atlas/libelles";

import { appeler, estAnnulation, texteErreur } from "./api";
import { Chargement } from "./icones";
import { phraseCondition } from "./logique";
import { axesMarche, CHAMP_DE_AXE, colonnesMarche, statutsMarche, codesPreselectionnes, etiquetteLigne, evolution, parClasseEffectif, part, serieCreations, type StatutMarche } from "./marche";
import type { AnalyseMarche, AxeMarche, ChampInfo, Filtre } from "./types";
import { Erreur, Vide } from "./vues";

/** Ajoute le filtre « champ parmi valeur » (branché par l'écran parent). */
export type SurFiltrer = (champ: string, valeur: string) => void;

/** Une ligne qui se clique comme un bouton, sans changer la mise en page de la barre. */
const LIGNE_CLIQUABLE = { background: "none", border: 0, padding: 0, font: "inherit", color: "inherit", textAlign: "left", cursor: "pointer", width: "100%" } as const;

/** Lignes du tableau montrées d'abord : au-delà, le dossier disparaît sous 100 départements. */
const LIGNES_VISIBLES = 20;

type CodeActivite = { naf: string; libelle: string; signaux: string[]; par_nom: number; entreprises_actives: number; contactables: number; email_envoyable: number };

/** Trouver les codes d'un métier : libellés officiels et codes réellement portés par les entreprises du métier. */
function RechercheMetier({ onCodes }: { onCodes: (codes: string[]) => void }) {
  const t = useTranslations("atlasVues");
  const format = useFormatter();
  const nf = (n: number) => format.number(n);
  const [mots, setMots] = useState("");
  const [codes, setCodes] = useState<CodeActivite[] | null>(null);
  const [choisis, setChoisis] = useState<Set<string>>(new Set());
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const resultats = useRef<HTMLDivElement>(null);
  const court = mots.trim().length > 0 && mots.trim().length < 3;
  // La recherche est en haut de la vue (décision du 27/11) : ses résultats s'affichent juste dessous.
  useEffect(() => {
    if (codes) resultats.current?.scrollIntoView?.({ behavior: "smooth", block: "end" });
  }, [codes]);
  const chercher = async () => {
    setEnvoi(true);
    setErreur(null);
    try {
      const r = await appeler<{ codes: CodeActivite[] }>("chercher_activites", { mots });
      setCodes(r.codes);
      setChoisis(new Set(codesPreselectionnes(r.codes)));
    } catch (e) {
      setErreur(texteErreur(e));
    } finally {
      setEnvoi(false);
    }
  };
  return (
    <div className="metier">
      <form
        className="tools"
        onSubmit={(e) => {
          e.preventDefault();
          if (mots.trim().length >= 3) void chercher();
        }}
      >
        <label htmlFor="atlas-metier">{t("metier.label")}</label>
        <input id="atlas-metier" className="sel" type="search" placeholder={t("metier.placeholder")} aria-describedby="atlas-metier-aide" value={mots} onChange={(e) => setMots(e.target.value)} />
        <button type="submit" className="btn" disabled={envoi || mots.trim().length < 3}>
          {envoi ? t("metier.recherche") : t("metier.trouver")}
        </button>
      </form>
      <p id="atlas-metier-aide" className="hint">
        {court ? t("metier.tropCourt") : t("metier.aide")}
      </p>
      {erreur && <Erreur texte={erreur} onReessayer={() => void chercher()} />}
      {codes && codes.length === 0 && <p className="hint">{t("metier.aucunCode")}</p>}
      {codes && codes.length > 0 && (
        <>
          <p className="hint">{t("metier.explication")}</p>
          <div className="codes">
            {codes.map((c) => (
              <label key={c.naf} className="ck">
                <input
                  type="checkbox"
                  checked={choisis.has(c.naf)}
                  onChange={(e) => setChoisis((s) => { const n = new Set(s); if (e.target.checked) n.add(c.naf); else n.delete(c.naf); return n; })}
                />
                <span>
                  <b>{c.naf}</b> {c.libelle}
                  {!c.signaux.includes("libelle") && <em className="d-nom"> {t("metier.dApresNom")}</em>}
                  <i>
                    {t("metier.stats", { entreprises: nf(c.entreprises_actives), contactables: nf(c.contactables) })}
                    {c.par_nom ? ` · ${t("metier.parNom", { n: nf(c.par_nom) })}` : ""}
                  </i>
                </span>
              </label>
            ))}
          </div>
          <button type="button" className="btn pri" disabled={choisis.size === 0} onClick={() => {
              onCodes([...choisis]);
              setCodes(null); // la liste se replie : le dossier du marché filtré reprend la place
            }}>
            {t("metier.filtrer", { n: choisis.size })}
          </button>
        </>
      )}
      <div ref={resultats} aria-hidden />
    </div>
  );
}

/**
 * Dossier du marché, sur toutes les entreprises (cube d'ODH) : la dynamique (créations sur quinze ans), la
 * structure (taille, forme) ; la partie financière s'ajoutera avec le cube v4.
 */
function Dossier({ filtre, onFiltrer }: { filtre: Filtre; onFiltrer?: SurFiltrer }) {
  const t = useTranslations("atlasVues");
  const locale = useLocale();
  const format = useFormatter();
  const nf = (n: number) => format.number(n);
  const [d, setD] = useState<{ creations: AnalyseMarche; effectif: AnalyseMarche; forme: AnalyseMarche } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [essai, setEssai] = useState(0);
  const cle = JSON.stringify(filtre);
  useEffect(() => {
    const ctl = new AbortController();
    const f = JSON.parse(cle) as Filtre;
    setD(null);
    setErreur(null);
    Promise.all([
      appeler<AnalyseMarche>("analyser_marche", { filtre: f, axe: "annee_creation", statut: "tous", limite: 200 }, ctl.signal),
      appeler<AnalyseMarche>("analyser_marche", { filtre: f, axe: "effectif", limite: 30 }, ctl.signal),
      appeler<AnalyseMarche>("analyser_marche", { filtre: f, axe: "forme_juridique", limite: 10 }, ctl.signal),
    ])
      .then(([creations, effectif, forme]) => setD({ creations, effectif, forme }))
      .catch((e) => !estAnnulation(e) && setErreur(texteErreur(e)));
    return () => ctl.abort();
  }, [cle, essai]);
  if (erreur) return <Erreur texte={t("dossierMarche.indisponible", { erreur })} onReessayer={() => setEssai((n) => n + 1)} />;
  if (!d) return <Chargement />;
  const fin = new Date().getFullYear();
  const serie = serieCreations(d.creations.lignes, fin);
  const maxC = Math.max(1, ...serie.map((s) => s.n));
  const evo = evolution(serie, fin, locale);
  const classes = parClasseEffectif(d.effectif.lignes, locale);
  const maxE = Math.max(1, ...classes.map((c) => c.n));
  const formes = d.forme.lignes.filter((l) => l.entreprises > 0);
  const maxF = Math.max(1, ...formes.map((l) => l.entreprises));
  return (
    <div className="dossier-marche">
      <section aria-labelledby="dossier-creations">
        <h4 id="dossier-creations">
          {t("dossierMarche.creations")}{evo ? <span className="evo"> · {evo}</span> : null}
        </h4>
        <div className="colonnes" role="img" aria-label={t("dossierMarche.creationsAria", { debut: serie[0].annee, fin })}>
          {serie.map((s) => (
            <div key={s.annee} className={s.annee === fin ? "col encours" : "col"} title={`${t("dossierMarche.creationsAnnee", { annee: s.annee, nf: nf(s.n) })}${s.annee === fin ? ` (${t("dossierMarche.anneeEnCours")})` : ""}`}>
              <i style={{ height: `${Math.max(2, (s.n / maxC) * 100)}%` }} />
              <span>{String(s.annee).slice(2)}</span>
            </div>
          ))}
        </div>
        <p className="hint">{t("dossierMarche.creationsAide")}</p>
      </section>
      <section aria-labelledby="dossier-taille">
        <h4 id="dossier-taille">{t("dossierMarche.effectif")}</h4>
        {classes.map((c) => (
          <div key={c.libelle} className="hb">
            <span>{c.libelle}</span>
            <span className="t" aria-hidden>
              <i style={{ width: `${(c.n / maxE) * 100}%`, background: "var(--blue)" }} />
            </span>
            <span className="v num">{nf(c.n)}</span>
          </div>
        ))}
      </section>
      <section aria-labelledby="dossier-forme">
        <h4 id="dossier-forme">{t("dossierMarche.forme")}</h4>
        {formes.map((l) => {
          const etiquette = etiquetteLigne(l.cle, l.libelle, "forme_juridique", locale);
          const contenu = (
            <>
              <span>{etiquette}</span>
              <span className="t" aria-hidden>
                <i style={{ width: `${(l.entreprises / maxF) * 100}%`, background: "var(--blue)" }} />
              </span>
              <span className="v num">{nf(l.entreprises)}</span>
            </>
          );
          return onFiltrer && l.cle !== "" ? (
            <button key={l.cle} type="button" className="hb" style={LIGNE_CLIQUABLE} title={t("dossierMarche.filtrerForme", { titre: titreValeur("forme_juridique", l.cle, locale) })} onClick={() => onFiltrer("forme_juridique", l.cle)}>
              {contenu}
            </button>
          ) : (
            <div key={l.cle} className="hb" title={titreValeur("forme_juridique", l.cle, locale)}>
              {contenu}
            </div>
          );
        })}
      </section>
    </div>
  );
}

/**
 * Taille du marché entier (cube d'ODH) pour le filtre courant : l'étape « analyse du marché ».
 * Les autres vues ne montrent que les fiches prospectables ; celle-ci compte toutes les entreprises.
 */
export function VueMarche({
  filtre,
  index,
  onCodes,
  onFiltrer,
  onEffacerFiltres,
}: {
  filtre: Filtre;
  index: ReadonlyMap<string, ChampInfo>;
  onCodes: (codes: string[]) => void;
  /** Clic sur une ligne (NAF, département, forme juridique, tranche d'effectif) : ajoute ce filtre. */
  onFiltrer?: SurFiltrer;
  /** Propose « Effacer les filtres » quand rien ne correspond. */
  onEffacerFiltres?: () => void;
}) {
  const t = useTranslations("atlasVues");
  const format = useFormatter();
  const nf = (n: number) => format.number(n);
  const locale = useLocale();
  const axes = axesMarche(locale);
  const colonnesTableau = colonnesMarche(locale);
  const [axe, setAxe] = useState<AxeMarche>(() => (filtre.conditions.some((c) => c.champ === "naf" && c.op === "dans") ? "naf" : "departement"));
  const [statut, setStatut] = useState<StatutMarche>("actif");
  const [donnees, setDonnees] = useState<AnalyseMarche | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [essai, setEssai] = useState(0);
  const [toutVoir, setToutVoir] = useState(false);
  const cle = JSON.stringify(filtre);

  useEffect(() => {
    const ctl = new AbortController();
    setErreur(null);
    setDonnees(null);
    appeler<AnalyseMarche>("analyser_marche", { filtre: JSON.parse(cle) as Filtre, axe, statut, limite: 200 }, ctl.signal)
      .then(setDonnees)
      .catch((e) => !estAnnulation(e) && setErreur(texteErreur(e)));
    return () => ctl.abort();
  }, [cle, axe, statut, essai]);

  const tot = donnees?.total;
  const max = Math.max(1, ...(donnees?.lignes ?? []).map((l) => l.entreprises));
  return (
    <div className="marche">
      <RechercheMetier onCodes={onCodes} />
      <Dossier filtre={filtre} onFiltrer={onFiltrer} />
      <div className="tools">
        <label htmlFor="atlas-axe-marche">{t("marche.repartirPar")}</label>
        <select id="atlas-axe-marche" className="sel" value={axe} onChange={(e) => setAxe(e.target.value as AxeMarche)}>
          {axes.map((a) => (
            <option key={a.id} value={a.id}>
              {a.libelle}
            </option>
          ))}
        </select>
        <span className="seg3" role="radiogroup" aria-label={t("marche.statut")}>
          {statutsMarche(locale).map((s) => (
            <button key={s.id} type="button" role="radio" aria-checked={statut === s.id} className={statut === s.id ? "on" : undefined} onClick={() => setStatut(s.id)}>
              {s.libelle}
            </button>
          ))}
        </span>
      </div>

      {erreur && <Erreur texte={erreur} onReessayer={() => setEssai((n) => n + 1)} />}
      {!donnees && !erreur && <Chargement />}

      {donnees && tot && (
        <>
          <div className="kpis marche-kpis" aria-live="polite">
            <div className="kpi">
              <b className="num">{nf(tot.entreprises)}</b>
              <span>{t("marche.kpiEntreprises")}</span>
            </div>
            <div className="kpi">
              <b className="num">{nf(tot.email_connu)}</b>
              <span>{t("marche.kpiEmailConnu", { part: part(tot.email_connu, tot.entreprises, locale) })}</span>
            </div>
            <div className="kpi">
              <b className="num">{nf(tot.email_envoyable)}</b>
              <span>{t("marche.kpiEmailEnvoyable", { part: part(tot.email_envoyable, tot.entreprises, locale) })}</span>
            </div>
            <div className="kpi">
              <b className="num">{nf(tot.un_canal_connu)}</b>
              <span>{t("marche.kpiCanal")}</span>
            </div>
            <div className="kpi">
              <b className="num">{nf(tot.prospectables)}</b>
              <span>{t("marche.kpiContactables")}</span>
            </div>
          </div>

          {donnees.conditions_ignorees.length > 0 && (
            <p className="hint">
              {t("marche.ignorees")}{" "}
              {donnees.conditions_ignorees.map((c) => phraseCondition(c, index, locale)).join(" ; ")}.
            </p>
          )}

          {donnees.lignes.length === 0 ? (
            <Vide texte={t("marche.aucune")} onEffacer={filtre.conditions.length ? onEffacerFiltres : undefined} />
          ) : (
            <div className="tbl">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{axes.find((a) => a.id === donnees.axe)?.libelle ?? t("marche.valeur")}</th>
                    {colonnesTableau.map((c) => (
                      <th key={c.id} scope="col" className="num" title={c.aide}>
                        {c.libelle}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(toutVoir ? donnees.lignes : donnees.lignes.slice(0, LIGNES_VISIBLES)).map((l) => {
                    const etiquette = etiquetteLigne(l.cle, l.libelle, donnees.axe ?? undefined, locale);
                    const champ = donnees.axe ? CHAMP_DE_AXE[donnees.axe] : undefined;
                    const filtrer = onFiltrer && champ && l.cle !== "" ? () => onFiltrer(champ, l.cle) : null;
                    return (
                      <tr
                        key={l.cle}
                        className={filtrer ? undefined : "statique"}
                        tabIndex={filtrer ? 0 : undefined}
                        onClick={filtrer ?? undefined}
                        onKeyDown={filtrer ? (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), filtrer()) : undefined}
                        aria-label={filtrer ? t("marche.filtrerSur", { etiquette }) : undefined}
                      >
                        <td title={champ ? (filtrer ? t("marche.titreFiltrable", { titre: titreValeur(champ, l.cle, locale) }) : titreValeur(champ, l.cle, locale)) : etiquette}>
                          <span className="barre" aria-hidden style={{ width: `${Math.max(2, (l.entreprises / max) * 100)}%` }} />
                          <span className="barre-p" aria-hidden style={{ width: `${(l.prospectables / max) * 100}%` }} />
                          {etiquette}
                        </td>
                        {colonnesTableau.map((c) => (
                          <td key={c.id} className="num">
                            {nf(l[c.id] ?? 0)}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {donnees.lignes.length > LIGNES_VISIBLES && (
            <button type="button" className="lnk" onClick={() => setToutVoir((v) => !v)}>
              {toutVoir ? t("marche.reduire") : t("marche.voirLignes", { n: donnees.lignes.length })}
            </button>
          )}

          {onFiltrer && CHAMP_DE_AXE[donnees.axe ?? axe] && <p className="hint">{t("marche.cliquezLigne")}</p>}
          <p className="hint">
            {t("marche.source")}
            {donnees.provenance ? `, ${t("marche.calculeLe", { date: new Date(`${donnees.provenance.calcule_le.slice(0, 10)}T00:00:00Z`).toLocaleDateString(locale, { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }) })}` : ""}. {t("marche.glossaire")}
          </p>
        </>
      )}
    </div>
  );
}
