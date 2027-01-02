"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";

import { appeler, estAnnulation, texteErreur } from "./api";
import { lireFichierClients, pourcent } from "./clients-logique";
import { Chargement, Icone } from "./icones";
import { Volet } from "./volets";

type Resume = { clients: number; maximum: number; ventes: number; montant_total: number; du: string | null; au: string | null; peut_ecrire: boolean; marches: { segment_id: string; nom: string; clients: number; entreprises: number; taux_pct: number | null; conditions_ignorees: number }[] };
type ImportVentes = { ajoutees: number; changees: number; inchangees: number; refusees: number; clients_ajoutes: number; ventes: number; montant_total: number };
type Import = { recus: number; ajoutes: number; deja: number; invalides: number; exemples_invalides: string[]; total: number };

const LOT = 5000;

/** Mes clients : importer un fichier de SIREN ou SIRET, voir sa part de chaque marché. */
export function VoletClients({ onChoisir, onChange, onFermer }: { onChoisir: (segmentId: string) => void; onChange: (clients: number) => void; onFermer: () => void }) {
  const t = useTranslations("atlasVues");
  const format = useFormatter();
  const nf = (n: number) => format.number(n);
  const locale = useLocale();
  const [resume, setResume] = useState<Resume | null>(null);
  const [texte, setTexte] = useState("");
  const [fichier, setFichier] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [fait, setFait] = useState<string | null>(null);
  const lire = useCallback(
    (signal?: AbortSignal) =>
      appeler<Resume>("clients_resume", {}, signal).then((r) => {
        setResume(r);
        onChange(r.clients);
      }),
    [onChange],
  );
  useEffect(() => {
    const ctl = new AbortController();
    lire(ctl.signal).catch((e) => !estAnnulation(e) && setErreur(texteErreur(e)));
    return () => ctl.abort();
  }, [lire]);

  const { numeros, colonne, ecartes, ventes, colonneMontant, ventesEcartees } = useMemo(() => lireFichierClients(texte), [texte]);
  const euros = (n: number) => format.number(n, { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
  const dateCourte = (iso: string) => new Date(iso).toLocaleDateString(locale);
  const charger = async (f: File | undefined) => {
    if (!f) return;
    setErreur(null);
    setFait(null);
    if (f.size > 10_000_000) return setErreur(t("clients.fichierLourd"));
    if (/\.xlsx?$/i.test(f.name)) return setErreur(t("clients.enregistrerCsv"));
    const octets = await f.arrayBuffer();
    let contenu = new TextDecoder("utf-8").decode(octets);
    if (contenu.includes("\uFFFD")) contenu = new TextDecoder("windows-1252").decode(octets);
    setTexte(contenu);
    setFichier(f.name);
  };
  const importer = async () => {
    setBusy(true);
    setErreur(null);
    try {
      if (ventes) {
        const v = { ajoutees: 0, changees: 0, inchangees: 0, clients_ajoutes: 0, total: 0, montant: 0 };
        for (let i = 0; i < ventes.length; i += LOT) {
          const r = await appeler<ImportVentes>("importer_ventes", { ventes: ventes.slice(i, i + LOT) });
          v.ajoutees += r.ajoutees;
          v.changees += r.changees;
          v.inchangees += r.inchangees;
          v.clients_ajoutes += r.clients_ajoutes;
          v.total = r.ventes;
          v.montant = r.montant_total;
        }
        setFait(`${t("clients.ventesAjoutees", { n: v.ajoutees, nf: nf(v.ajoutees) })}${v.changees ? `, ${t("clients.ventesCorrigees", { n: v.changees, nf: nf(v.changees) })}` : ""}${v.inchangees ? `, ${t("clients.dejaLa", { nf: nf(v.inchangees) })}` : ""}, ${t("clients.nouveauxClients", { n: v.clients_ajoutes, nf: nf(v.clients_ajoutes) })}. ${t("clients.ventesTotal", { nf: nf(v.total), montant: euros(v.montant) })}`);
        setTexte("");
        setFichier(null);
        await lire();
        return;
      }
      const somme: Import = { recus: 0, ajoutes: 0, deja: 0, invalides: 0, exemples_invalides: [], total: 0 };
      for (let i = 0; i < numeros.length; i += LOT) {
        const r = await appeler<Import>("importer_clients", { numeros: numeros.slice(i, i + LOT) });
        somme.recus += r.recus;
        somme.ajoutes += r.ajoutes;
        somme.deja += r.deja;
        somme.total = r.total;
      }
      setFait(`${t("clients.ajoutes", { n: somme.ajoutes, nf: nf(somme.ajoutes) })}${somme.deja ? `, ${t("clients.dejaLa", { nf: nf(somme.deja) })}` : ""}. ${t("clients.totalClients", { nf: nf(somme.total) })}`);
      setTexte("");
      setFichier(null);
      await lire();
    } catch (e) {
      setErreur(texteErreur(e));
    } finally {
      setBusy(false);
    }
  };
  const vider = async () => {
    if (!window.confirm(t("clients.confirmerRetrait", { nf: nf(resume?.clients ?? 0) }))) return;
    try {
      const r = await appeler<{ corbeille_id?: string }>("retirer_clients", { tous: true });
      setFait(r.corbeille_id ? t("clients.retiresAnnulable") : null);
      await lire();
    } catch (e) {
      setErreur(texteErreur(e));
    }
  };
  const max = Math.max(0.0001, ...(resume?.marches ?? []).map((m) => m.taux_pct ?? 0));

  return (
    <Volet titre={t("clients.titre")} sous={resume ? t("clients.sous", { n: resume.clients, nf: nf(resume.clients) }) : undefined} large onFermer={onFermer}>
      <p className="hint">
        {t("clients.intro")}
      </p>
      {erreur && (
        <p className="err" role="alert">
          <Icone nom="alerte" />
          <span>{erreur}</span>
        </p>
      )}
      {!resume && !erreur && <Chargement />}
      {resume?.peut_ecrire && (
        <>
          <label className="btn" style={{ alignSelf: "flex-start", cursor: "pointer" }}>
            <Icone nom="tableau" />
            {fichier ?? t("clients.choisirFichier")}
            <input type="file" accept=".csv,.txt,text/csv,text/plain" className="sr-only" onChange={(e) => (void charger(e.target.files?.[0]), (e.target.value = ""))} />
          </label>
          {!fichier && <textarea className="saisie-liste" rows={4} aria-label={t("clients.ariaColler")} value={texte} onChange={(e) => (setTexte(e.target.value), setFait(null))} placeholder={t("clients.placeholderColler")} />}
          {texte && (
            <p className="callout">
              {ventes
                ? `${t("clients.lectureVentes", { n: ventes.length, nf: nf(ventes.length), montant: euros(ventes.reduce((a, v) => a + v.montant, 0)), colonne: colonneMontant ?? "", e: numeros.length, enf: nf(numeros.length) })}${ventesEcartees ? ` · ${t("clients.lignesEcartees", { n: ventesEcartees, nf: nf(ventesEcartees) })}` : ""}`
                : numeros.length
                ? `${t("clients.reconnues", { n: numeros.length, nf: nf(numeros.length) })}${colonne ? ` ${t("clients.dansColonne", { colonne })}` : ""}${ecartes ? ` · ${t("clients.valeursEcartees", { n: ecartes, nf: nf(ecartes) })}` : ""}`
                : t("clients.aucunValide")}
            </p>
          )}
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <button type="button" className="btn pri" disabled={busy || !numeros.length} onClick={() => void importer()}>
              {busy ? t("clients.import") : ventes ? t("clients.importerVentes", { n: ventes.length, nf: nf(ventes.length) }) : t("clients.importerClients", { n: numeros.length, nf: numeros.length ? nf(numeros.length) : "" })}
            </button>
            {texte && !busy && (
              <button type="button" className="btn ghost" onClick={() => (setTexte(""), setFichier(null))}>
                {t("clients.annuler")}
              </button>
            )}
            {!texte && resume.clients > 0 && (
              <button type="button" className="btn ghost" onClick={() => void vider()}>
                {t("clients.toutRetirer")}
              </button>
            )}
          </div>
        </>
      )}
      {fait && (
        <p className="callout" role="status">
          {fait}
        </p>
      )}
      {resume && resume.clients > 0 && (
        <div className="block">
          {resume.ventes > 0 && (
            <p className="hint">
              {t("clients.resumeVentes", { nf: nf(resume.ventes), montant: euros(resume.montant_total) })}
              {resume.du ? `, ${t("clients.periode", { du: dateCourte(resume.du), au: dateCourte(resume.au!) })}` : ""}.
            </p>
          )}
          <h3>{t("clients.partMarches")}</h3>
          {resume.marches.length === 0 && <p className="empty">{t("clients.creerMarche")}</p>}
          <div className="hbars">
            {resume.marches.map((m) => (
              <button type="button" className="hb lien" key={m.segment_id} title={`${t("clients.titreMarche", { clients: nf(m.clients), entreprises: nf(m.entreprises) })}${m.conditions_ignorees ? `, ${t("clients.filtresIgnores", { n: m.conditions_ignorees })}` : ""}`} onClick={() => onChoisir(m.segment_id)}>
                <span>{m.nom}</span>
                <span className="t">
                  <i style={{ width: `${((m.taux_pct ?? 0) * 100) / max}%`, background: "var(--blue)" }} />
                </span>
                <span className="v num">
                  {pourcent(m.taux_pct, locale)} <small>({nf(m.clients)})</small>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </Volet>
  );
}
