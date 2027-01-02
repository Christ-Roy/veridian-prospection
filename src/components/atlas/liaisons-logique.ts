import type { Locale } from "@/i18n/locale";
import { fmt, plur, TL } from "@/i18n/logique";

import { formaterNombre } from "./logique";

export type EtatLiaisons = { crm: boolean; notifuse: boolean; eteintes: ("crm" | "notifuse")[]; payant: boolean; connexion: boolean; /** Relier une liste de Mail au segment (VER-323) : ouvert par le serveur. */ listeReliee?: boolean; /** Les entreprises sorties du segment se retirent aussi de la liste. */ listeRetrait?: boolean };
export const LIAISONS_ETEINTES: EtatLiaisons = { crm: false, notifuse: false, eteintes: [], payant: false, connexion: false };

/** Mail à ouvrir avant d'envoyer un segment. Plan gratuit : non, l'ouvrir n'y donnerait pas l'envoi. */
export const mailAOuvrir = (e: EtatLiaisons) => e.payant && !e.notifuse && e.eteintes.includes("notifuse");

/** Une phrase à la place d'un bouton qui refuserait. */
export function phraseEteintes(e: EtatLiaisons, locale: Locale = "fr"): string | null {
  if (!e.eteintes.length) return null;
  const t = TL(locale);
  const noms = e.eteintes.map((c) => (c === "crm" ? t.liaisons.crm : t.liaisons.mail));
  // Le Hub les allume par défaut dès que les deux apps sont ouvertes (25/11) : éteinte veut dire app pas ouverte, ou coupée.
  return noms.length > 1 ? fmt(t.liaisons.eteintes.plusieurs, { noms: noms.join(t.phrase.et) }) : fmt(t.liaisons.eteintes.une, { noms: noms[0] });
}

/** Boutons qui aboutiront pour CETTE fiche : fermée, bloquée ou hors prospection, aucun ; sans email utilisable, pas de Mail. */
export function envoisPossibles(fiche: Record<string, unknown>, etat: EtatLiaisons): { crm: boolean; notifuse: boolean } {
  const contact = (fiche.contact ?? {}) as Record<string, unknown>;
  const blocages = (fiche.qualite as Record<string, unknown> | undefined)?.blocages;
  const bloquee = (Array.isArray(blocages) ? blocages.length > 0 : !!blocages) || "prospectable" in contact;
  return { crm: etat.crm && !bloquee, notifuse: etat.notifuse && !bloquee && (contact.email_envoyable === 1 || contact.email_envoyable === true) };
}

export type PageCrm = { traitees: number; creees: number; completees: number; deja: number; retirees: number; refusees: { siren: string; message: string }[]; total: number; curseur_suivant: string | null };
export type PageMail = { recus: number; crees: number; existants: number; inscrits: number; ecartes: Record<string, number>; declenche: boolean; total: number; retirees: number; sans_email?: number; email_inutilisable?: number; curseur_page?: string; curseur_suivant: string | null; quota_restant_aujourdhui?: number };
export type ListeMail = { id: string; nom: string; sequence: boolean };
export type ResultatFicheCrm = { sort: "cree" | "complete" | "deja" | "refuse"; message?: string; url?: string; sansTelephone?: boolean };

export class ErreurLiaison extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly attendre?: number,
  ) {
    super(message);
  }
}

/** Réglable par les tests. */
export const repriseReseau = { ms: 1500 };

/** Réponse illisible ou réseau coupé : jamais présentée comme un succès. */
export async function appelerLiaison<T>(action: string, corps: object, locale: Locale = "fr"): Promise<T> {
  const t = TL(locale).liaisons;
  let res: Response;
  const demander = () => fetch(`/api/liaisons/${action}`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps) });
  try {
    // Réponse perdue en route (vu en prod le 25/11 alors que le serveur avait abouti) : le même geste, une fois. Il n'écrit rien deux fois.
    res = await demander().catch(async () => {
      await new Promise((r) => setTimeout(r, repriseReseau.ms));
      return demander();
    });
  } catch {
    throw new ErreurLiaison(t.reseau, "reseau");
  }
  const j = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !j) {
    throw new ErreurLiaison(typeof j?.error === "string" && j.code ? j.error : res.status === 401 ? t.session : fmt(t.envoiImpossible, { status: res.status }), typeof j?.code === "string" ? j.code : `http_${res.status}`, typeof j?.attendre === "number" ? j.attendre : undefined);
  }
  return j as T;
}

export async function lireEtat(signal?: AbortSignal): Promise<EtatLiaisons> {
  try {
    const r = await fetch("/api/liaisons/etat", { credentials: "same-origin", signal });
    return r.ok ? ((await r.json()) as EtatLiaisons) : LIAISONS_ETEINTES;
  } catch {
    return LIAISONS_ETEINTES;
  }
}

export function phraseFicheCrm(r: ResultatFicheCrm, locale: Locale = "fr"): string {
  const t = TL(locale).liaisons;
  if (r.sort === "refuse") return r.message || t.refuseCrm;
  if (r.sort === "deja") return t.dejaCrm;
  const suite = r.sansTelephone ? t.sansTelephone : "";
  return (r.sort === "cree" ? t.creeeCrm : t.completeeCrm) + suite;
}

export type BilanCrm = { traitees: number; creees: number; completees: number; deja: number; retirees: number; refusees: { siren: string; message: string }[] };
export const BILAN_CRM_VIDE: BilanCrm = { traitees: 0, creees: 0, completees: 0, deja: 0, retirees: 0, refusees: [] };
export function cumulerCrm(b: BilanCrm, p: PageCrm): BilanCrm {
  return { traitees: b.traitees + p.traitees, creees: b.creees + p.creees, completees: b.completees + p.completees, deja: b.deja + p.deja, retirees: b.retirees + p.retirees, refusees: [...b.refusees, ...p.refusees] };
}
/** Un décompte dans une phrase : le gabarit singulier ou pluriel de la langue, avec `{n}` formaté. */
const n = (v: number, p: { un: string; autre: string }, locale: Locale) => fmt(plur(locale, v, p), { n: formaterNombre(v, locale) });
export function phrasesCrm(b: BilanCrm, locale: Locale = "fr"): string[] {
  const t = TL(locale).liaisons;
  return [
    b.creees && n(b.creees, t.crmCreees, locale),
    b.completees && n(b.completees, t.crmCompletees, locale),
    b.deja && n(b.deja, t.crmDeja, locale),
    b.retirees && n(b.retirees, t.crmRetirees, locale),
    b.refusees.length && n(b.refusees.length, t.crmRefusees, locale),
  ].filter((x): x is string => !!x);
}

/** Motifs de Mail (`internal/veridian/reservoir/plan.go`), tels qu'il les rend. Un code inconnu s'affiche tel quel. */
export const MOTIFS: Record<string, string> = TL("fr").liaisons.motifs;
export const motif = (code: string, locale: Locale = "fr"): string => {
  const m: Record<string, string> = TL(locale).liaisons.motifs;
  return Object.hasOwn(m, code) ? m[code] : code.replace(/_/g, " ");
};

export type BilanMail = { recus: number; crees: number; existants: number; inscrits: number; retirees: number; ecartes: Record<string, number>; declenche: boolean; total: number; /** Comptes du segment entier, pas de la page. */ sans_email?: number; email_inutilisable?: number };
export const BILAN_MAIL_VIDE: BilanMail = { recus: 0, crees: 0, existants: 0, inscrits: 0, retirees: 0, ecartes: {}, declenche: false, total: 0 };
export function cumulerMail(b: BilanMail, p: PageMail): BilanMail {
  const ecartes = { ...b.ecartes };
  for (const [k, v] of Object.entries(p.ecartes)) ecartes[k] = (ecartes[k] ?? 0) + v;
  return { recus: b.recus + p.recus, crees: b.crees + p.crees, existants: b.existants + p.existants, inscrits: b.inscrits + p.inscrits, retirees: b.retirees + p.retirees, ecartes, declenche: b.declenche || p.declenche, total: p.total, sans_email: p.sans_email ?? b.sans_email, email_inutilisable: p.email_inutilisable ?? b.email_inutilisable };
}
export function phrasesMail(b: BilanMail, simulation: boolean, locale: Locale = "fr"): string[] {
  const t = TL(locale).liaisons;
  const ecartes = Object.entries(b.ecartes).sort((x, y) => y[1] - x[1]);
  const total = ecartes.reduce((t, [, v]) => t + v, 0);
  return [
    n(b.crees, simulation ? (b.recus > PAGE_MAIL ? t.mailACreerAuPlus : t.mailACreer) : t.mailCrees, locale),
    b.existants && n(b.existants, t.mailExistants, locale),
    total && n(total, t.mailEcartes, locale),
    ...ecartes.map(([k, v]) => fmt(t.mailMotif, { motif: motif(k, locale), n: formaterNombre(v, locale) })),
    b.retirees && n(b.retirees, t.mailRetirees, locale),
    b.sans_email && n(b.sans_email, t.mailSansAdresse, locale),
    b.email_inutilisable && n(b.email_inutilisable, t.mailInutilisable, locale),
    // Chaque page simulée ignore les domaines des autres : seul l'ajout les voit.
    simulation && b.recus > PAGE_MAIL && t.mailExact,
  ].filter((x): x is string => !!x);
}

/** Taille d'une page d'import, celle de Mail (src/atlas/liaisons.ts). */
export const PAGE_MAIL = 1000;

// ---------------------------------------------------------------- rebond silencieux par le Hub

export type Reprise = { type: "fiche"; siren: string; nom: string } | { type: "segment"; segmentId: string; /** « ouvrir » : rouvrir le segment seulement (ligne de la liste reliée). */ cible: "crm" | "notifuse" | "reliee" | "ouvrir" };
const CLE = "atlas-liaison-reprise";
const ESSAI = "atlas-liaison-rebond";
const DUREE_MS = 10 * 60_000;

type Memoire = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const memoire = (): Memoire | null => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

/** Vrai si le rebond peut partir : un seul par fenêtre de 5 minutes, sinon la boucle tournerait sans fin. */
export function preparerRebond(r: Reprise, m: Memoire | null = memoire(), maintenant = Date.now()): boolean {
  try {
    if (!m || maintenant - Number(m.getItem(ESSAI) ?? 0) < 5 * 60_000) return false;
    m.setItem(ESSAI, String(maintenant));
    m.setItem(CLE, JSON.stringify({ ...r, t: maintenant }));
    return true;
  } catch {
    return false;
  }
}

/** Ce que l'utilisateur faisait avant le rebond : rouvert, jamais envoyé à sa place. */
export function lireReprise(m: Memoire | null = memoire(), maintenant = Date.now()): Reprise | null {
  try {
    const brut = m?.getItem(CLE);
    if (!m || !brut) return null;
    m.removeItem(CLE);
    const r = JSON.parse(brut) as Reprise & { t: number };
    return maintenant - r.t < DUREE_MS ? r : null;
  } catch {
    return null;
  }
}

export const adresseRebond = (hub: string, retour: string) => `${hub}/api/auth/bounce/prepare?next=${encodeURIComponent(retour)}&auto=1`;
