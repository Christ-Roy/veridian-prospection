import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { cheminMarche, marchesPublics } from "@/atlas/marches-publics";

import { CadrePublic, Invitation } from "../marche/cadre";
import { ListeMarches } from "./liste";

export const dynamic = "force-dynamic";
const INDEXER = process.env.ATLAS_PUBLIC_INDEX === "1";
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pages.marches");
  return { title: t("titre"), description: t("description"), robots: { index: INDEXER, follow: INDEXER } };
}

export default async function PageMarches() {
  const t = await getTranslations("pages.marches");
  const l = await marchesPublics().catch((e) => {
    console.error("[marche-public] index", e instanceof Error ? e.message : e);
    return null;
  });
  return (
    <CadrePublic>
      <h1 className="text-3xl font-semibold tracking-tight">{t("titre")}</h1>
      <p className="mt-2 text-neutral-600">{t("intro")}</p>
      {l ? <ListeMarches marches={l.map((m) => ({ ...m, chemin: cheminMarche(m.naf) }))} /> : <p className="mt-6 text-neutral-600">{t("indisponible")}</p>}
      <Invitation quoi="votre" />
    </CadrePublic>
  );
}
