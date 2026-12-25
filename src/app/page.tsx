import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AtlasApp } from "@/components/atlas/atlas-app";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pages.meta");
  return { title: "Atlas", description: t("description") };
}

/** L'app s'ouvre sur Atlas (docs/PLAN-ATLAS.md, phase 5) ; sans session, le middleware renvoie vers /login. */
export default function AccueilAtlas() {
  return <AtlasApp />;
}
