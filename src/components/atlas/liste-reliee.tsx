"use client";

/**
 * Liste de Mail reliée au segment (VER-323) : la fenêtre pour relier, et la ligne qui dit l'écart et le met à jour d'un clic.
 * Aucun mail ne part d'ici. Les entreprises qui ne se prospectent plus se retirent seules à l'ouverture, et la ligne dit combien ; les autres
 * sorties attendent le clic. Tant que le retrait n'est pas ouvert, elles se comptent seulement.
 */
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";

import { Cadre, MessageErreur, useErreur } from "./envois";
import { appelerLiaison, ErreurLiaison, type ListeMail } from "./liaisons-logique";

export type ListeReliee = {
  liste: { id: string; nom: string };
  maj_le: string | null;
  derniere: { entres: number; ecartes: Record<string, number>; sortis: number; gardes: Record<string, number> } | null;
  en_cours: boolean;
  trop_grand: boolean;
  membres: number;
  a_ajouter: number;
  a_sortir: number;
  dont_non_prospectables: number;
  en_envoi: number;
  sorties_appliquees: boolean;
};
type Etat = { reliee: ListeReliee | null };
type PageMaj = { entres: number; sortis: number; retrait_refuse: boolean; reste: number };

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
  const [avancement, setAvancement] = useState<{ entres: number; sortis: number } | null>(null);
  const [retirees, setRetirees] = useState(0);
  const [refuse, setRefuse] = useState(false);
  /** Segment déjà nettoyé depuis son ouverture : une panne ne relance pas l'appel à chaque lecture. */
  const nettoye = useRef<string | null>(null);
  const id = useRef(geste());
  const page = useRef(0);
  const vivant = useRef(true);
  const premier = useRef(segmentId);

  const lire = useCallback(async () => {
    let r = await appelerLiaison<Etat>("mail-liste-etat", { segmentId }, locale);
    const l = r.reliee;
    if (l?.sorties_appliquees && l.dont_non_prospectables > 0 && !l.en_cours && nettoye.current !== segmentId) {
      nettoye.current = segmentId;
      // Sans bruit en cas de refus : l'écart reste affiché et le bouton l'applique.
      const n = await appelerLiaison<{ sortis: number }>("mail-liste-nettoyer", { geste: geste(), segmentId }, locale).catch(() => null);
      if (n?.sortis) {
        if (vivant.current) setRetirees(n.sortis);
        r = await appelerLiaison<Etat>("mail-liste-etat", { segmentId }, locale);
      }
    }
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

  const mettreAJour = async (vider = false): Promise<void> => {
    setErreur(null);
    setRefuse(false);
    setRetirees(0);
    setAvancement({ entres: 0, sortis: 0 });
    let confirmer = false;
    try {
      let reste: number;
      do {
        const p: PageMaj = await appelerLiaison<PageMaj>("mail-liste-maj", { geste: id.current, page: page.current, segmentId, ...(vider ? { vider } : {}) }, locale);
        page.current += 1;
        reste = p.reste;
        if (vivant.current) {
          setAvancement({ entres: p.entres, sortis: p.sortis });
          setRefuse(p.retrait_refuse);
        }
        // Jusqu'au bout même si l'on ouvre un autre segment : s'arrêter là laisserait la liste à moitié à jour.
      } while (reste > 0);
    } catch (e) {
      // Un collègue met déjà à jour : son résultat arrive, il n'y a rien à refaire.
      if (e instanceof ErreurLiaison && e.code === "viderait") confirmer = true;
      else if (e instanceof ErreurLiaison && e.code === "en_cours") setErreur(e);
      else traiter(e);
    } finally {
      id.current = geste();
      page.current = 0;
      if (vivant.current) setAvancement(null);
      await lire().catch(traiter);
    }
    if (confirmer && window.confirm(t("confirmerVider", { nom: r.liste.nom }))) await mettreAJour(true);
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
  const gardes = Object.values(r.derniere?.gardes ?? {}).reduce((a, n) => a + n, 0);
  const sortir = r.sorties_appliquees ? r.a_sortir : 0;
  /** Un clic changerait quelque chose : seule raison d'accentuer la ligne et de montrer le bouton. */
  const aFaire = occupe || (!r.trop_grand && r.a_ajouter + sortir > 0);
  return (
    <section className={aFaire || r.trop_grand ? "banner reliee" : "banner reliee calme"} aria-label={t("titre")}>
      <div>
        <p>
          {t.rich("liste", { nom: r.liste.nom, b: (c) => <b>{c}</b> })} {date ? t("majLe", { date }) : t("jamais")}
          {r.derniere && ` ${t("derniere", { entres: r.derniere.entres, ecartes })}`}
          {r.derniere && r.derniere.sortis > 0 && ` ${t("sorties", { n: r.derniere.sortis })}`}
          {r.derniere && gardes > 0 && ` ${t("gardees", { n: gardes })}`}
        </p>
        <p role="status">
          {occupe ? t("avancement", { n: avancement.entres, sortis: avancement.sortis }) : r.trop_grand ? t("tropGrand") : r.a_ajouter ? t("aAjouter", { n: r.a_ajouter }) : r.a_sortir ? "" : t("aJour")}
          {!occupe && r.a_sortir > 0 && ` ${t(r.sorties_appliquees ? "aRetirer" : "aSortir", { n: r.a_sortir })}`}
          {!occupe && r.dont_non_prospectables > 0 && ` ${t("nonProspectables", { n: r.dont_non_prospectables })}`}
          {!occupe && r.en_envoi > 0 && ` ${t("enEnvoi", { n: r.en_envoi })}`}
          {!occupe && retirees > 0 && ` ${t("retirees", { n: retirees })}`}
          {!occupe && refuse && ` ${t("retraitRefuse")}`}
        </p>
        <MessageErreur erreur={erreur} />
      </div>
      <div className="row">
        <button type="button" className="btn ghost" disabled={occupe} onClick={() => void delier()}>
          {t("delier")}
        </button>
        {aFaire && (
          <button type="button" className="btn pri" disabled={occupe} onClick={() => void mettreAJour()}>
            {occupe ? t("miseAJour") : t("mettreAJour")}
          </button>
        )}
      </div>
    </section>
  );
}

export function DialogueRelier({ segmentId, nom, payant, retrait, onReliee, onFermer }: { segmentId: string; nom: string; payant: boolean; retrait: boolean; onReliee: () => void; onFermer: () => void }) {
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
      <p>{t.rich(retrait ? "relierIntro" : "relierIntroEntrees", { nom, b: (c) => <b>{c}</b> })}</p>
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
