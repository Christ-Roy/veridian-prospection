"use client";

import { urlHub } from "@/lib/adresses";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { Icone } from "./icones";
import {
  adresseRebond, appelerLiaison, BILAN_CRM_VIDE, BILAN_MAIL_VIDE, cumulerCrm, cumulerMail, ErreurLiaison, phraseFicheCrm, phrasesCrm, phrasesMail, phraseEteintes, preparerRebond,
  type BilanCrm, type BilanMail, type EtatLiaisons, type ListeMail, type PageCrm, type PageMail, type Reprise, type ResultatFicheCrm,
} from "./liaisons-logique";

const HUB = urlHub();
/** Page du Hub où un propriétaire allume ou coupe une liaison, sans IA. */
const HUB_LIAISONS = `${HUB}/dashboard/liaisons`;
/** Ouvrir une application (CRM, Mail) dans son organisation. */
export const HUB_APPS = `${HUB}/dashboard`;
const geste = () => crypto.randomUUID();

/** Erreur lisible ; `rebond` repasse une fois par le Hub, puis l'écran rouvre ce qu'on faisait. */
export function useErreur(reprise: Reprise) {
  const t = useTranslations("atlasEnvois.erreur");
  const plan = useMemo(() => new ErreurLiaison(t("plan"), "plan"), [t]);
  const [erreur, setErreur] = useState<ErreurLiaison | null>(null);
  const r = useRef(reprise);
  useEffect(() => {
    r.current = reprise;
  });
  const traiter = useCallback((e: unknown) => {
    const x = e instanceof ErreurLiaison ? e : new ErreurLiaison(t("inattendue"), "erreur");
    if (x.code === "rebond") {
      if (preparerRebond(r.current)) {
        window.location.assign(adresseRebond(HUB, window.location.href));
        return;
      }
      setErreur(new ErreurLiaison(t("rebondEchoue"), "rebond_echoue"));
      return;
    }
    setErreur(x);
  }, [t]);
  return { erreur, setErreur, traiter, plan };
}

export function MessageErreur({ erreur }: { erreur: ErreurLiaison | null }) {
  const t = useTranslations("atlasEnvois.erreur");
  if (!erreur) return null;
  const lien = erreur.code === "plan" ? { href: `${HUB}/dashboard/billing`, texte: t("voirPlans") } : erreur.code === "paire_eteinte" ? { href: HUB_LIAISONS, texte: t("ouvrirLiaisons") } : ["cible_non_reliee", "cible_non_membre", "rebond_echoue", "autre_espace"].includes(erreur.code) ? { href: `${HUB}/dashboard`, texte: t("ouvrirVeridian") } : null;
  return (
    <div className="err" role="alert">
      <Icone nom="alerte" />
      <span>
        {erreur.message}
        {lien && (
          <>
            {" "}
            <a className="lnk" href={lien.href} target="_blank" rel="noopener noreferrer">
              {lien.texte}
            </a>
          </>
        )}
      </span>
    </div>
  );
}

export function LiaisonsEteintes({ etat }: { etat: EtatLiaisons }) {
  const t = useTranslations("atlasEnvois.eteintes");
  const locale = useLocale();
  const phrase = phraseEteintes(etat, locale);
  if (!phrase) return null;
  return (
    <p className="hint">
      {phrase}{" "}
      <a className="lnk" href={HUB_LIAISONS} target="_blank" rel="noopener noreferrer">
        {t("ouvrirLiaisons")}
      </a>{" "}
      <a className="lnk" href={HUB_APPS} target="_blank" rel="noopener noreferrer">
        {t("mesApplications")}
      </a>
    </p>
  );
}

// ---------------------------------------------------------------- fiche

export function EnvoisFiche({ siren, nom, etat }: { siren: string; nom: string; etat: EtatLiaisons }) {
  const t = useTranslations("atlasEnvois.fiche");
  const locale = useLocale();
  const { erreur, setErreur, traiter, plan } = useErreur({ type: "fiche", siren, nom });
  const [envoi, setEnvoi] = useState(false);
  const [fait, setFait] = useState<ResultatFicheCrm | null>(null);
  const [mail, setMail] = useState(false);
  // Le même identifiant tant que l'envoi n'a pas abouti : un nouvel essai n'est pas un nouveau geste.
  const id = useRef(geste());
  useEffect(() => {
    id.current = geste();
    setFait(null);
    setErreur(null);
  }, [siren, setErreur]);

  const versCrm = async () => {
    if (!etat.payant) return setErreur(plan);
    setEnvoi(true);
    setErreur(null);
    setFait(null);
    try {
      const r = await appelerLiaison<ResultatFicheCrm>("crm-fiche", { geste: id.current, siren }, locale);
      setFait(r);
      id.current = geste();
    } catch (e) {
      traiter(e);
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <>
      {etat.crm && (
        <button type="button" className="btn" onClick={() => void versCrm()} disabled={envoi}>
          <Icone nom="ent" />
          {envoi ? t("envoi") : t("envoyerCrm")}
        </button>
      )}
      {etat.notifuse && (
        <button type="button" className="btn" onClick={() => (etat.payant ? setMail(true) : setErreur(plan))}>
          <Icone nom="envoi" />
          {t("envoyerMail")}
        </button>
      )}
      {fait && (
        <p className="hint" role="status">
          {phraseFicheCrm(fait, locale)}{" "}
          {fait.url && (
            <a className="lnk" href={fait.url} target="_blank" rel="noopener noreferrer">
              {t("ouvrirCrm")}
            </a>
          )}
        </p>
      )}
      <MessageErreur erreur={erreur} />
      {mail && <DialogueMail objet={{ type: "fiche", siren, nom }} onFermer={() => setMail(false)} />}
    </>
  );
}

// ---------------------------------------------------------------- cadre de dialogue

export function Cadre({ titre, occupe, onFermer, children }: { titre: string; occupe: boolean; onFermer: () => void; children: ReactNode }) {
  const boite = useRef<HTMLDivElement>(null);
  const fermer = useRef(onFermer);
  const enCours = useRef(occupe);
  useEffect(() => {
    fermer.current = onFermer;
    enCours.current = occupe;
  });
  useEffect(() => {
    const avant = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    boite.current?.focus();
    // En capture : le volet dessous ferme aussi sur Échap.
    const echap = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (!enCours.current) fermer.current();
    };
    document.addEventListener("keydown", echap, true);
    return () => {
      document.removeEventListener("keydown", echap, true);
      avant?.focus();
    };
  }, []);
  return (
    <div className="dlg" onMouseDown={(e) => e.target === e.currentTarget && !occupe && onFermer()}>
      <div className="dlg-box" role="dialog" aria-modal="true" aria-label={titre} tabIndex={-1} ref={boite}>
        <h2>{titre}</h2>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- segment vers le CRM

const MAX_CRM = 100;

export function DialogueCrm({ segmentId, nom, payant, onFermer }: { segmentId: string; nom: string; payant: boolean; onFermer: () => void }) {
  const t = useTranslations("atlasEnvois.crm");
  const locale = useLocale();
  const { erreur, setErreur, traiter, plan } = useErreur({ type: "segment", segmentId, cible: "crm" });
  const [envoi, setEnvoi] = useState(false);
  const [bilan, setBilan] = useState<BilanCrm>(BILAN_CRM_VIDE);
  const [suite, setSuite] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const arret = useRef(false);
  const id = useRef(geste());
  const duGeste = useRef(0);
  useEffect(
    () => () => {
      arret.current = true;
    },
    [],
  );
  const fini = total !== null && suite === null && !erreur;

  const envoyer = async () => {
    if (!payant) return setErreur(plan);
    setEnvoi(true);
    setErreur(null);
    arret.current = false;
    try {
      let curseur = suite;
      do {
        const p: PageCrm = await appelerLiaison<PageCrm>("crm-segment", { geste: id.current, segmentId, curseur }, locale);
        curseur = p.curseur_suivant;
        duGeste.current += p.traitees + p.retirees;
        setBilan((b) => cumulerCrm(b, p));
        setTotal(p.total);
        setSuite(curseur);
      } while (curseur && duGeste.current < MAX_CRM && !arret.current);
      id.current = geste();
      duGeste.current = 0;
    } catch (e) {
      traiter(e);
    } finally {
      setEnvoi(false);
    }
  };

  const phrases = phrasesCrm(bilan, locale);
  return (
    <Cadre titre={t("titre")} occupe={envoi} onFermer={onFermer}>
      <p>
        {t("intro", { max: String(MAX_CRM), nom })}
      </p>
      {phrases.length > 0 && (
        <ul className="bilan" role="status">
          {phrases.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
      {bilan.refusees.slice(0, 3).map((r) => (
        <p key={r.siren}>
          {t("refusee", { siren: r.siren, message: r.message })}
        </p>
      ))}
      {envoi && (
        <p role="status">{t("traitees", { n: bilan.traitees })}</p>
      )}
      <MessageErreur erreur={erreur} />
      <div className="row">
        {envoi ? (
          <button type="button" className="btn" onClick={() => (arret.current = true)}>
            {t("arreter")}
          </button>
        ) : (
          <button type="button" className="btn" onClick={onFermer}>
            {t("fermer")}
          </button>
        )}
        {!fini && (
          <button type="button" className="btn pri" disabled={envoi} onClick={() => void envoyer()}>
            {envoi ? t("envoi") : erreur && total !== null ? t("reprendre") : suite ? t("envoyerSuite") : t("envoyer")}
          </button>
        )}
      </div>
    </Cadre>
  );
}

// ---------------------------------------------------------------- vers Mail

type ObjetMail = { type: "fiche"; siren: string; nom: string } | { type: "segment"; segmentId: string; nom: string; payant: boolean };
const NOUVELLE = "__nouvelle";

export function DialogueMail({ objet, onFermer }: { objet: ObjetMail; onFermer: () => void }) {
  const t = useTranslations("atlasEnvois.mail");
  const locale = useLocale();
  const { erreur, setErreur, traiter, plan } = useErreur(objet.type === "fiche" ? { type: "fiche", siren: objet.siren, nom: objet.nom } : { type: "segment", segmentId: objet.segmentId, cible: "notifuse" });
  const payant = objet.type === "fiche" || objet.payant;
  const [listes, setListes] = useState<ListeMail[] | null>(null);
  const [liste, setListe] = useState("");
  const [nouvelle, setNouvelle] = useState("");
  const [etape, setEtape] = useState<"choix" | "simulation" | "simule" | "import" | "fait">("choix");
  // Le bilan simulé reste affiché tant qu'aucune page n'est importée : une panne au premier essai n'efface rien.
  const [simule, setSimule] = useState<BilanMail>(BILAN_MAIL_VIDE);
  const [importe, setImporte] = useState<BilanMail | null>(null);
  const bilan = importe ?? simule;
  const id = useRef(geste());
  const pages = useRef<(string | null)[]>([]);
  const faites = useRef(0);
  const vivant = useRef(true);
  useEffect(() => {
    vivant.current = true;
    if (!payant) setErreur(plan);
    else
      appelerLiaison<{ listes: ListeMail[] }>("mail-listes", {}, locale)
        .then((r) => vivant.current && (setListes(r.listes), setListe((x) => x || (r.listes.length ? "" : NOUVELLE))))
        .catch((e) => vivant.current && traiter(e));
    return () => {
      vivant.current = false;
    };
  }, [payant, setErreur, traiter, plan, locale]);

  const occupe = etape === "simulation" || etape === "import";
  const page = (curseur: string | null, listeId: string, simulation: boolean) =>
    objet.type === "fiche"
      ? appelerLiaison<PageMail>("mail-fiche", { geste: id.current, siren: objet.siren, listeId, simulation }, locale)
      : appelerLiaison<PageMail>("mail-segment", { geste: id.current, segmentId: objet.segmentId, listeId, curseur, simulation }, locale);

  const simuler = async () => {
    setErreur(null);
    setEtape("simulation");
    setSimule(BILAN_MAIL_VIDE);
    setImporte(null);
    pages.current = [];
    faites.current = 0;
    try {
      let cible = liste;
      if (cible === NOUVELLE) {
        const l = await appelerLiaison<ListeMail>("mail-creer-liste", { geste: id.current, nom: nouvelle.trim() }, locale);
        cible = l.id;
        setListes((x) => [...(x ?? []).filter((y) => y.id !== l.id), l]);
        setListe(l.id);
      }
      let curseur: string | null = null;
      do {
        const p: PageMail = await page(curseur, cible, true);
        pages.current.push(p.curseur_page ?? null);
        setSimule((b) => cumulerMail(b, p));
        curseur = p.curseur_suivant;
      } while (curseur && vivant.current);
      if (vivant.current) setEtape("simule");
    } catch (e) {
      traiter(e);
      setEtape("choix");
    }
  };

  const importer = async () => {
    setErreur(null);
    setEtape("import");
    try {
      // Reprend à la première page non aboutie : une page déjà importée n'est ni renvoyée ni recomptée.
      while (faites.current < pages.current.length) {
        const p = await page(pages.current[faites.current], liste, false);
        faites.current += 1;
        setImporte((b) => cumulerMail(b ?? BILAN_MAIL_VIDE, p));
      }
      setEtape("fait");
    } catch (e) {
      traiter(e);
      setEtape("simule");
    }
  };

  const changer = () => {
    id.current = geste();
    setEtape("choix");
    setSimule(BILAN_MAIL_VIDE);
  };
  const pret = liste === NOUVELLE ? nouvelle.trim().length > 0 : !!liste;
  return (
    <Cadre titre={t("titre")} occupe={occupe} onFermer={onFermer}>
      <p>
        {t.rich("intro", { nom: objet.nom, b: (c) => <b>{c}</b> })}
      </p>
      {payant && !listes && !erreur && <p role="status">{t("lecture")}</p>}
      {listes && (
        <>
          <label>
            {t("liste")}
            <select value={liste} disabled={etape !== "choix"} onChange={(e) => setListe(e.target.value)}>
              <option value="" disabled>
                {t("choisirListe")}
              </option>
              {listes.map((l) => (
                <option key={l.id} value={l.id} disabled={l.sequence}>
                  {l.sequence ? t("demarreSequence", { nom: l.nom }) : l.nom}
                </option>
              ))}
              <option value={NOUVELLE}>{t("nouvelleListe")}</option>
            </select>
          </label>
          {liste === NOUVELLE && (
            <label>
              {t("nomListe")}
              <input type="text" value={nouvelle} maxLength={100} disabled={etape !== "choix"} onChange={(e) => setNouvelle(e.target.value)} />
            </label>
          )}
        </>
      )}
      {(etape !== "choix" || bilan.recus > 0) && (
        <ul className="bilan" role="status">
          {phrasesMail(bilan, !importe, locale).map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
      {etape === "simule" && bilan.declenche && <p role="alert">{t("sequenceAlerte")}</p>}
      {etape === "fait" && <p role="status">{t("fait")}</p>}
      <MessageErreur erreur={erreur} />
      <div className="row">
        <button type="button" className="btn" disabled={occupe} onClick={onFermer}>
          {etape === "fait" ? t("fermer") : t("annuler")}
        </button>
        {etape === "simule" && !importe && (
          <button type="button" className="btn" onClick={changer}>
            {t("changer")}
          </button>
        )}
        {(etape === "choix" || etape === "simulation") && listes && (
          <button type="button" className="btn pri" disabled={!pret || occupe} onClick={() => void simuler()}>
            {etape === "simulation" ? t("simulation") : t("simuler")}
          </button>
        )}
        {(etape === "simule" || etape === "import") && !bilan.declenche && (
          <button type="button" className="btn pri" disabled={occupe || simule.recus === 0} onClick={() => void importer()}>
            {etape === "import" ? t("ajout") : importe ? t("reprendre") : t("confirmer")}
          </button>
        )}
      </div>
    </Cadre>
  );
}
