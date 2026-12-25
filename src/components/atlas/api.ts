import type { Locale } from "@/i18n/locale";
import { fmt, langueActive, TL } from "@/i18n/logique";

import type { CommuneGeo, EpciGeo, Filtre } from "./types";

/**
 * Erreur d'appel à l'API Atlas ; `status` 0 = réseau. `corps` garde la réponse du serveur : le texte montré se
 * compose à l'affichage (`texteErreur(e, locale)`), dans la langue de l'écran ; `message` est la version française.
 */
export class ErreurAtlas extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly corps?: unknown,
  ) {
    super(message);
  }
}

/** Message lisible d'un échec d'appel. Les textes que le serveur écrit lui-même (espace fermé, base injoignable) restent ceux du serveur. */
export function messageErreur(status: number, corps: unknown, locale: Locale = "fr"): string {
  const t = TL(locale).api;
  const texte = corps && typeof corps === "object" && "error" in corps ? String((corps as { error: unknown }).error) : "";
  if (status === 0) return t.reseau;
  if (status === 401) return t.session;
  if (status === 403 && texte === "no_workspace") return String((corps as { message?: unknown }).message ?? t.aucunEspace);
  if (status === 404) return t.nonPermise;
  if (status === 429) return t.tropDeRequetes;
  // 503 : la base du marché est momentanément injoignable ; le serveur le dit en clair.
  if (status === 503 && texte) return texte;
  if (status >= 500) return t.serveur;
  return texte || fmt(t.erreurN, { status });
}

/** Appelle un outil Atlas (même API que l'IA). Lève ErreurAtlas avec un message lisible. */
export async function appeler<T>(outil: string, corps: object = {}, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/atlas/${outil}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corps),
      signal,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ErreurAtlas(messageErreur(0, null), 0);
  }
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new ErreurAtlas(messageErreur(res.status, json), res.status, json);
  return json as T;
}

/** Contours des communes et intercommunalités d'un département (route GET, en cache navigateur 24 h). */
export async function contoursCommunes(dep: string, signal?: AbortSignal): Promise<{ communes: CommuneGeo[]; epcis: EpciGeo[] }> {
  let res: Response;
  try {
    res = await fetch(`/api/atlas/communes/${encodeURIComponent(dep)}`, { credentials: "same-origin", signal });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ErreurAtlas(messageErreur(0, null), 0);
  }
  const json = (await res.json().catch(() => null)) as { communes?: CommuneGeo[]; epcis?: EpciGeo[] } | null;
  if (!res.ok) throw new ErreurAtlas(messageErreur(res.status, json), res.status, json);
  return { communes: json?.communes ?? [], epcis: json?.epcis ?? [] };
}

export const estAnnulation = (e: unknown) => e instanceof DOMException && e.name === "AbortError";
/** Texte d'une erreur pour l'écran, dans la langue demandée (une erreur d'appel Atlas se recompose depuis sa réponse ; sans langue donnée, celle de la page). */
export const texteErreur = (e: unknown, locale: Locale = langueActive()): string =>
  e instanceof ErreurAtlas && (e.corps !== undefined || e.status === 0) ? messageErreur(e.status, e.corps, locale) : e instanceof Error ? e.message : TL(locale).api.inconnue;

export type CorpsFiltre = { filtre: Filtre };

/** Message lisible d'un refus d'export (402 : plan gratuit, 429 : trop d'exports). */
export function messageExport(status: number, corps: { message?: string; error?: string } | null, locale: Locale = "fr"): string {
  const t = TL(locale).api;
  // Hors français, le texte du serveur (écrit en français) laisse la place au message de l'écran.
  const serveur = (x: string | undefined) => (locale === "fr" ? x : undefined);
  if (status === 402) return serveur(corps?.message) ?? t.exportGratuit;
  if (status === 429) return serveur(corps?.error) ?? t.exportTrop;
  return serveur(corps?.message) ?? serveur(corps?.error) ?? fmt(t.exportImpossible, { status });
}
