"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";

import { appeler, estAnnulation, texteErreur } from "./api";
import { Chargement, Icone } from "./icones";
import { Volet } from "./volets";

type Nature = "segment" | "dossier" | "epingle" | "clients" | "ventes" | "lien_mail" | "ventes_remplacees" | "note" | "reglages";
const MODIFS: readonly Nature[] = ["ventes_remplacees", "note", "reglages"];
export type Suppression = { corbeille_id: string; nature: Nature; nom: string; nombre: number; le: string; par_ia: string | null; par: string | null; annulable_jusqu_au: string; retabli_le: string | null; retabli_par: string | null };

/** Corbeille de l'espace : qui a supprimé quoi depuis 30 jours, personne ou IA, et « Annuler ». */
export function VoletCorbeille({ onAnnuler, onFermer }: { onAnnuler: (id: string) => Promise<void>; onFermer: () => void }) {
  const t = useTranslations("atlasApp.corbeille");
  const format = useFormatter();
  const [liste, setListe] = useState<Suppression[] | null>(null);
  const [peutEcrire, setPeutEcrire] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [pages, setPages] = useState(1);
  const [suite, setSuite] = useState(false);
  const [envoi, setEnvoi] = useState<string | null>(null);
  const lire = useCallback(
    (signal?: AbortSignal) =>
      Promise.all(Array.from({ length: pages }, (_, i) => appeler<{ suppressions: Suppression[]; peut_ecrire: boolean; page_suivante: number | null }>("lister_corbeille", { page: i + 1 }, signal))).then((r) => {
        setListe([...new Map(r.flatMap((x) => x.suppressions).map((s) => [s.corbeille_id, s])).values()].sort((a, b) => b.le.localeCompare(a.le)));
        setPeutEcrire(r[0].peut_ecrire);
        setSuite(r[r.length - 1].page_suivante !== null);
      }),
    [pages],
  );
  useEffect(() => {
    const ctl = new AbortController();
    lire(ctl.signal).catch((e) => !estAnnulation(e) && setErreur(texteErreur(e)));
    return () => ctl.abort();
  }, [lire]);
  const annuler = async (id: string) => {
    setEnvoi(id);
    setErreur(null);
    try {
      await onAnnuler(id);
      await lire();
    } catch (e) {
      setErreur(texteErreur(e));
    } finally {
      setEnvoi(null);
    }
  };
  const quand = (iso: string) => format.dateTime(new Date(iso), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <Volet titre={t("titre")} sous={t("sous")} onFermer={onFermer}>
      {erreur && (
        <p className="err" role="alert">
          <Icone nom="alerte" />
          <span>{erreur}</span>
        </p>
      )}
      {!liste && !erreur && <Chargement />}
      {liste?.length === 0 && <p className="hint">{t("vide")}</p>}
      {liste && liste.length > 0 && (
        <ul className="corbeille">
          {liste.map((s) => (
            <li key={s.corbeille_id}>
              <div>
                <b>{t(`nature.${s.nature}`, { nom: s.nom, n: s.nombre, cibles: s.nombre - 1 })}</b>
                <span>{t(MODIFS.includes(s.nature) ? "modifie" : "supprime", { qui: s.par_ia ? (s.par ? "iaDe" : "ia") : s.par ? "personne" : "inconnu", nom: s.par ?? "" })}, {quand(s.le)}</span>
                {s.retabli_le && <span>{t("retabli", { le: quand(s.retabli_le) })}</span>}
              </div>
              {!s.retabli_le && peutEcrire && (
                <button type="button" className="btn sm" disabled={envoi !== null} onClick={() => void annuler(s.corbeille_id)}>
                  {envoi === s.corbeille_id ? "…" : t("annuler")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {suite && (
        <button type="button" className="btn ghost" onClick={() => setPages((n) => n + 1)}>
          {t("plus")}
        </button>
      )}
    </Volet>
  );
}
