"use client";

import { urlHub } from "@/lib/adresses";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { messageExport } from "./api";
import { LiaisonsEteintes } from "./envois";
import { Icone } from "./icones";
import type { EtatLiaisons } from "./liaisons-logique";

const HUB = urlHub();

/** Exporter le segment : Excel, CSV, et les applications reliées. Téléchargement par fetch pour lire un refus. */
export function MenuExport({
  segmentId,
  liaisons,
  onEnvoi,
  notifier,
}: {
  segmentId: string;
  liaisons: EtatLiaisons;
  onEnvoi: (cible: "crm" | "notifuse" | "reliee") => void;
  notifier: (texte: string, ko?: boolean) => void;
}) {
  const t = useTranslations("atlasApp.menuExport");
  const locale = useLocale();
  const [ouvert, setOuvert] = useState(false);
  const [envoi, setEnvoi] = useState<string | null>(null);
  const [payant, setPayant] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ouvert) return;
    const dehors = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOuvert(false);
    const echap = (e: KeyboardEvent) => e.key === "Escape" && setOuvert(false);
    document.addEventListener("mousedown", dehors);
    document.addEventListener("keydown", echap);
    return () => {
      document.removeEventListener("mousedown", dehors);
      document.removeEventListener("keydown", echap);
    };
  }, [ouvert]);

  const exporter = async (format: "xlsx" | "csv") => {
    setEnvoi(format);
    try {
      const r = await fetch(`/api/atlas/export?segment_id=${encodeURIComponent(segmentId)}&format=${format}`);
      if (!r.ok) {
        const corps = await r.json().catch(() => null);
        if (r.status === 402 && corps?.error === "export_reserve_plan_payant") setPayant(false);
        notifier(messageExport(r.status, corps, locale), true);
        return;
      }
      const nom = /filename="([^"]+)"/.exec(r.headers.get("content-disposition") ?? "")?.[1] ?? `atlas.${format}`;
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = nom;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      const coupe = r.headers.get("x-atlas-coupe-quota") === "1" ? t("quotaCut") : "";
      notifier(`${t("exported", { lignes: r.headers.get("x-atlas-lignes") ?? "" })}${coupe}`.trim());
      setOuvert(false);
    } catch {
      notifier(t("networkError"), true);
    } finally {
      setEnvoi(null);
    }
  };

  return (
    <div className="mexport" ref={ref}>
      <button type="button" className="btn ghost" aria-haspopup="menu" aria-expanded={ouvert} onClick={() => setOuvert((o) => !o)}>
        <Icone nom="tableau" />
        {t("export")}
      </button>
      {ouvert && (
        <div className="menu" role="menu">
          <button type="button" role="menuitem" disabled={!!envoi} onClick={() => void exporter("xlsx")}>
            {envoi === "xlsx" ? t("preparing") : t("excel")}
          </button>
          <button type="button" role="menuitem" disabled={!!envoi} onClick={() => void exporter("csv")}>
            {envoi === "csv" ? t("preparing") : t("csv")}
          </button>
          <a role="menuitem" href={`/api/atlas/rapport?segment_id=${encodeURIComponent(segmentId)}`} target="_blank" rel="noopener noreferrer" onClick={() => setOuvert(false)}>
            {t("pdf")}
          </a>
          {liaisons.crm && (
            <button type="button" role="menuitem" onClick={() => (setOuvert(false), onEnvoi("crm"))}>
              {t("sendCrm")}
            </button>
          )}
          {liaisons.notifuse && (
            <button type="button" role="menuitem" onClick={() => (setOuvert(false), onEnvoi("notifuse"))}>
              {t("sendMail")}
            </button>
          )}
          {liaisons.notifuse && liaisons.listeReliee && (
            <button type="button" role="menuitem" onClick={() => (setOuvert(false), onEnvoi("reliee"))}>
              {t("linkList")}
            </button>
          )}
          <LiaisonsEteintes etat={liaisons} />
          <p className="hint">{payant ? t("hintPaid") : t("hintFree")}</p>
          {!payant && (
            <a className="lnk" href={`${HUB}/dashboard/billing`} target="_blank" rel="noopener noreferrer">
              {t("seePlans")}
            </a>
          )}
        </div>
      )}
    </div>
  );
}
