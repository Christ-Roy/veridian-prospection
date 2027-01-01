import { urlSite } from "@/lib/adresses";
import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";

import { cheminMarche, lireNaf, marchePublic } from "@/atlas/marches-publics";
import { LIBELLES_NAF } from "@/atlas/naf";

import { CadrePublic, Invitation } from "../cadre";

export const dynamic = "force-dynamic";
const SITE = urlSite();
/** L'indexation par les moteurs est une décision de Robert : fermée tant que la variable n'est pas posée. */
const INDEXER = process.env.ATLAS_PUBLIC_INDEX === "1";

type Props = { params: Promise<{ naf: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const naf = lireNaf((await params).naf);
  const t = await getTranslations("pages.marche");
  if (!naf) return { title: t("introuvable"), robots: { index: false } };
  // Comptes illisibles ou marché vide : la page répond, mais Google ne doit pas garder une page sans contenu.
  const m = await marchePublic(naf).catch(() => null);
  const indexer = INDEXER && !!m && m.total.entreprises > 0;
  return {
    title: t("titreMeta", { libelle: LIBELLES_NAF[naf] }),
    description: t("descriptionMeta", { libelle: LIBELLES_NAF[naf], naf }),
    alternates: { canonical: `${SITE}${cheminMarche(naf)}` },
    robots: { index: indexer, follow: INDEXER },
  };
}

function Barres({ titre, lignes, n }: { titre: string; lignes: { libelle: string; n: number }[]; n: (x: number) => string }) {
  const max = Math.max(1, ...lignes.map((l) => l.n));
  if (!lignes.length) return null;
  return (
    <section className="mt-9">
      <h2 className="text-lg font-semibold">{titre}</h2>
      <ul className="mt-3 space-y-2">
        {lignes.map((l) => (
          <li key={l.libelle} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_5rem] items-center gap-3 text-sm sm:grid-cols-[12rem_minmax(0,1fr)_6rem]">
            <span className="truncate">{l.libelle}</span>
            <span className="h-3 rounded bg-neutral-100">
              <span className="block h-3 rounded bg-blue-600" style={{ width: `${Math.max(1, (l.n * 100) / max)}%` }} />
            </span>
            <span className="text-right tabular-nums text-neutral-600">{n(l.n)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default async function PageMarche({ params }: Props) {
  const { naf: param } = await params;
  const naf = lireNaf(param);
  if (!naf) notFound();
  if (`/marche/${param}` !== cheminMarche(naf)) permanentRedirect(cheminMarche(naf));
  const t = await getTranslations("pages.marche");
  const f = await getFormatter();
  const n = (x: number) => f.number(x);
  const pc = (a: number, b: number) => (b ? t("pourcent", { valeur: Math.round((a * 100) / b) }) : "–");
  const m = await marchePublic(naf).catch((e) => {
    console.error("[marche-public]", naf, e instanceof Error ? e.message : e);
    return null;
  });
  if (!m)
    return (
      <CadrePublic>
        <h1 className="text-2xl font-semibold">{LIBELLES_NAF[naf]}</h1>
        <p className="mt-3 text-neutral-600">{t("indisponible")}</p>
      </CadrePublic>
    );
  const kpis: [string, string][] = [
    [n(m.total.entreprises), t("kpiEntreprises")],
    [n(m.total.prospectables), t("kpiContactables", { pct: pc(m.total.prospectables, m.total.entreprises) })],
    [n(m.total.email_envoyable), t("kpiEmail")],
    [n(m.total.telephone_envoyable), t("kpiTelephone")],
  ];
  const max = Math.max(1, ...m.creations.map((c) => c.n));
  return (
    <CadrePublic>
      <p className="text-sm text-neutral-500">
        <a href="/marches" className="hover:underline">
          {t("tousLesMarches")}
        </a>{" "}
        · {t("naf", { naf })}
      </p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight">{m.libelle}</h1>
      <p className="mt-2 text-neutral-600">{t("intro")}</p>
      <dl className="mt-7 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
        {kpis.map(([v, l]) => (
          <div key={l}>
            <dt className="sr-only">{l}</dt>
            <dd>
              <b className="block text-2xl font-semibold tabular-nums tracking-tight">{v}</b>
              <span className="text-sm text-neutral-500">{l}</span>
            </dd>
          </div>
        ))}
      </dl>
      <Barres titre={t("departements")} lignes={m.departements} n={n} />
      <section className="mt-9">
        <h2 className="text-lg font-semibold">{t("creations")}</h2>
        <div className="mt-3 flex h-36 items-end gap-1.5" role="img" aria-label={t("creationsAria", { debut: m.creations[0].annee, fin: m.creations[m.creations.length - 1].annee })}>
          {m.creations.map((c) => (
            <div key={c.annee} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={t("creationsTitre", { annee: c.annee, n: n(c.n) })}>
              <div className="rounded-t bg-blue-600" style={{ height: `${(c.n * 100) / max}%` }} />
              <span className="mt-1 text-center text-[10px] text-neutral-500">{String(c.annee).slice(2)}</span>
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-neutral-500">{t("creationsNote")}</p>
      </section>
      <Barres titre={t("tailles")} lignes={m.tailles} n={n} />
      <Invitation quoi="ce" />
    </CadrePublic>
  );
}
