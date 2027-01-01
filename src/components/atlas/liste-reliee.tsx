"use client";

/**
 * Liste de Mail reliée au segment (VER-323) : la fenêtre pour relier, et la ligne qui dit l'écart et le met à jour d'un clic.
 * Aucun mail ne part d'ici. Les sorties se comptent mais ne s'appliquent pas encore : la ligne le dit.
 */
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";

import { Cadre, MessageErreur, useErreur } from "./envois";
import { appelerLiaison, ErreurLiaison, type ListeMail } from "./liaisons-logique";

export type ListeReliee = {
  liste: { id: string; nom: string };
  maj_le: string | null;
  derniere: { entres: number; ecartes: Record<string, number> } | null;
  en_cours: boolean;
  trop_grand: boolean;
  membres: number;
  a_ajouter: number;
  a_sortir: number;
  dont_non_prospectables: number;
  sorties_appliquees: boolean;
};
type Etat = { reliee: ListeReliee | null };
type PageMaj = { entres: number; ecartes: Record<string, number>; reste: number };

const NOUVELLE = "__nouvelle";
const geste = () => crypto.randomUUID();
/** Un filtre se règle en plusieurs clics : l'écart se recalcule quand ils s'arrêtent. */
const PAUSE_MS = 1200;

/** `signal` change à chaque version du segment, et après une liaison : l'écart se relit. */
export function BandeListeReliee({ segmentId, signal }: { segmentId: string; signal: string }) {
  const t = useTranslations("atlasEnvois.reliee");
  const locale = useLocale();
  const { erreur, setErreur, traiter } = useErreur({ type: "segment", segmentId, cible: "ouvrir" });
  const [etat, setEtat] = useState<{ segmentId: string; reliee: ListeReliee | null } | null>(null);
  const [avancement, setAvancement] = useState<number | null>(null);
  const id = useRef(geste());
  const page = useRef(0);
  const vivant = useRef(true);
  const premier = useRef(segmentId);

  const lire = useCallback(async () => {
    const r = await appelerLiaison<Etat>("mail-liste-etat", { segmentId }, locale);
    if (vivant.current) setEtat({ segmentId, reliee: r.reliee });
  }, [segmentId, locale]);

  useEffect(() => {
    vivant.current = true;
    // Un segment qu'on ouvre se lit tout de suite ; un segment qu'on affine, quand les clics s'arrêtent.
    const attente = premier.current === segmentId && etat === null ? 0 : PAUSE_MS;
    premier.current = segmentId;
    const m = setTimeout(() => void lire().catch(traiter), attente);
    return () => {
      vivant.current = false;
      clearTimeout(m);
    };
    // `etat` ne fait que choisir l'attente : le relire ne relance pas la lecture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lire, traiter, signal]);

  const r = etat?.segmentId === segmentId ? etat.reliee : null;
  if (!r) return erreur ? <MessageErreur erreur={erreur} /> : null;

  const mettreAJour = async () => {
    setErreur(null);
    setAvancement(0);
    try {
      let reste: number;
      do {
        const p: PageMaj = await appelerLiaison<PageMaj>("mail-liste-maj", { geste: id.current, page: page.current, segmentId }, locale);
        page.current += 1;
        reste = p.reste;
        if (vivant.current) setAvancement(p.entres);
        // Jusqu'au bout même si l'on ouvre un autre segment : s'arrêter là laisserait la liste à moitié à jour.
      } while (reste > 0);
    } catch (e) {
      // Un collègue met déjà à jour : son résultat arrive, il n'y a rien à refaire.
      if (e instanceof ErreurLiaison && e.code === "en_cours") setErreur(e);
      else traiter(e);
    } finally {
      id.current = geste();
      page.current = 0;
      if (vivant.current) setAvancement(null);
      await lire().catch(traiter);
    }
  };
  const delier = async () => {
    if (!window.confirm(t("confirmerDelier", { nom: r.liste.nom }))) return;
    setErreur(null);
    try {
      await appelerLiaison<Etat>("mail-liste-delier", { segmentId }, locale);
      setEtat({ segmentId, reliee: null });
    } catch (e) {
      traiter(e);
    }
  };

  const ecartes = Object.values(r.derniere?.ecartes ?? {}).reduce((a, n) => a + n, 0);
  const date = r.maj_le && new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(r.maj_le));
  const occupe = avancement !== null;
  return (
    <section className="banner reliee" aria-label={t("titre")}>
      <div>
        <p>
          {t.rich("liste", { nom: r.liste.nom, b: (c) => <b>{c}</b> })} {date ? t("majLe", { date }) : t("jamais")}
          {r.derniere && ` ${t("derniere", { entres: r.derniere.entres, ecartes })}`}
        </p>
        <p role="status">
          {occupe ? t("avancement", { n: avancement }) : r.trop_grand ? t("tropGrand") : r.a_ajouter ? t("aAjouter", { n: r.a_ajouter }) : t("rienAAjouter")}
          {!occupe && r.a_sortir > 0 && ` ${t("aSortir", { n: r.a_sortir })}`}
          {!occupe && r.dont_non_prospectables > 0 && ` ${t("nonProspectables", { n: r.dont_non_prospectables })}`}
        </p>
        <MessageErreur erreur={erreur} />
      </div>
      <div className="row">
        <button type="button" className="btn ghost" disabled={occupe} onClick={() => void delier()}>
          {t("delier")}
        </button>
        <button type="button" className="btn pri" disabled={occupe || r.trop_grand || !r.a_ajouter} onClick={() => void mettreAJour()}>
          {occupe ? t("miseAJour") : t("mettreAJour")}
        </button>
      </div>
    </section>
  );
}

export function DialogueRelier({ segmentId, nom, payant, onReliee, onFermer }: { segmentId: string; nom: string; payant: boolean; onReliee: () => void; onFermer: () => void }) {
  const t = useTranslations("atlasEnvois.reliee");
  const tm = useTranslations("atlasEnvois.mail");
  const locale = useLocale();
  const { erreur, setErreur, traiter, plan } = useErreur({ type: "segment", segmentId, cible: "reliee" });
  const [listes, setListes] = useState<ListeMail[] | null>(null);
  const [liste, setListe] = useState("");
  const [nouvelle, setNouvelle] = useState(nom.slice(0, 100));
  const [occupe, setOccupe] = useState(false);
  const id = useRef(geste());
  useEffect(() => {
    let vivant = true;
    if (!payant) setErreur(plan);
    else
      appelerLiaison<{ listes: ListeMail[] }>("mail-listes", {}, locale)
        .then((r) => vivant && (setListes(r.listes), setListe(NOUVELLE)))
        .catch((e) => vivant && traiter(e));
    return () => {
      vivant = false;
    };
  }, [payant, plan, setErreur, traiter, locale]);

  const relier = async () => {
    setErreur(null);
    setOccupe(true);
    try {
      const listeId = liste === NOUVELLE ? (await appelerLiaison<ListeMail>("mail-creer-liste", { geste: id.current, nom: nouvelle.trim() }, locale)).id : liste;
      await appelerLiaison<Etat>("mail-liste-relier", { segmentId, listeId }, locale);
      onReliee();
      onFermer();
    } catch (e) {
      // Un autre nom après un refus est une autre liste, pas la reprise de la première.
      if (e instanceof ErreurLiaison && e.code !== "reseau") id.current = geste();
      traiter(e);
      setOccupe(false);
    }
  };
  return (
    <Cadre titre={t("relierTitre")} occupe={occupe} onFermer={onFermer}>
      <p>{t.rich("relierIntro", { nom, b: (c) => <b>{c}</b> })}</p>
      {payant && !listes && !erreur && <p role="status">{tm("lecture")}</p>}
      {listes && (
        <>
          <label>
            {tm("liste")}
            <select value={liste} disabled={occupe} onChange={(e) => setListe(e.target.value)}>
              <option value={NOUVELLE}>{tm("nouvelleListe")}</option>
              {listes.map((l) => (
                <option key={l.id} value={l.id} disabled={l.sequence}>
                  {l.sequence ? tm("demarreSequence", { nom: l.nom }) : l.nom}
                </option>
              ))}
            </select>
          </label>
          {liste === NOUVELLE && (
            <label>
              {tm("nomListe")}
              <input type="text" value={nouvelle} maxLength={100} disabled={occupe} onChange={(e) => setNouvelle(e.target.value)} />
            </label>
          )}
        </>
      )}
      <MessageErreur erreur={erreur} />
      <div className="row">
        <button type="button" className="btn" disabled={occupe} onClick={onFermer}>
          {tm("annuler")}
        </button>
        {listes && (
          <button type="button" className="btn pri" disabled={occupe || (liste === NOUVELLE && !nouvelle.trim())} onClick={() => void relier()}>
            {occupe ? t("liaison") : t("relier")}
          </button>
        )}
      </div>
    </Cadre>
  );
}
