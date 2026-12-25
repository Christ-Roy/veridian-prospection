/**
 * Coordonnées d'un compte gratuit, hors programme (VER-249) : à l'écran, par une IA, par lot. ÉTEINT tant que Robert n'a pas
 * choisi : `ATLAS_GRATUIT_COORDONNEES` vide ou illisible laisse l'état d'avant.
 *  - `masque` : emails et téléphones retirés de toute sortie, et on ne filtre pas sur leur texte ;
 *  - `fiches:N` : pareil dans les listes, mais N fiches distinctes par jour et par espace montrent les leurs.
 * Un plan payant ou l'accès avancé n'est jamais concerné. Un plan illisible compte pour gratuit.
 *
 * Mesure (allumé ou non) : chaque sortie d'un compte gratuit ou payant (réglage=payant, jamais borné ici) qui porte des coordonnées écrit une ligne
 * `[atlas][coordonnees]` (outil, espace, réglage, fiches demandées, fiches montrées), des nombres seulement.
 * C'est l'usage réel d'où se tire le plafond : `obs search '\[atlas\]\[coordonnees\]' --since 720h`.
 */
import { consommer, lireCompteur, minuitParis, rendre } from "@/lib/compteurs";
import { compterCoordonnees, retirerCoordonnees } from "@/lib/mcp/coordonnees";
import type { ContexteOutil, Outil } from "@/lib/mcp/outils";

import type { Droits } from "./acces";
import { enRestreint } from "./restreint";

export const ORIENTATION_GRATUIT = "Emails et téléphones sont réservés aux plans payants Veridian.";
/** Ce que le client lit au-dessus d'une liste ou dans une fiche : juste selon le réglage (20 fiches par jour ne sont pas « aucune »). */
export function orientationGratuit(r: { fiches: number } | null = reglageGratuit()): string {
  return r && r.fiches > 0
    ? `Plan gratuit : emails et téléphones s'ouvrent dans la fiche d'une entreprise, ${r.fiches} fiches par jour. Les listes et l'export sont réservés aux plans payants Veridian.`
    : ORIENTATION_GRATUIT;
}
const FICHE = "fiche_entreprise_atlas";

export function reglageGratuit(brut: string | undefined = process.env.ATLAS_GRATUIT_COORDONNEES): { fiches: number } | null {
  const v = (brut ?? "").trim().toLowerCase();
  if (v === "masque") return { fiches: 0 };
  const n = /^fiches:(\d{1,4})$/.exec(v);
  return n ? { fiches: Number(n[1]) } : null;
}

/**
 * Une fiche déjà accordée aujourd'hui ne recompte pas. L'emplacement du plafond se prend AVANT de marquer la fiche : marquer
 * d'abord laissait une requête simultanée sur la même fiche passer « déjà vue » pendant que la première était refusée.
 */
async function ficheOfferte(tenantId: string, siren: string, plafond: number): Promise<boolean> {
  if (plafond < 1) return false;
  const jour = await minuitParis();
  const vue = `fiche-gratuite:${tenantId}:${siren}`;
  const places = `fiches-gratuites:${tenantId}`;
  if ((await lireCompteur(vue, jour)) >= 1) return true;
  if (!(await consommer(places, jour, 1, plafond)).accepte) return false;
  if ((await consommer(vue, jour, 1, 1)).accepte) return true;
  await rendre(places, jour, 1); // une requête simultanée l'a accordée avant nous, et a payé la place
  return true;
}

/** Compte gratuit (ni payant ni accès avancé) : filtres sur le texte des coordonnées refusés, réglage allumé. Pour les routes qui lisent un segment. */
export function enGratuit<T>(d: Droits | undefined, f: () => Promise<T>): Promise<T> {
  const r = reglageGratuit();
  return !r || d?.accesAvance || d?.payant ? f() : enRestreint(f, orientationGratuit(r));
}

/** Jour de Paris dans la ligne : obs n'affiche que l'heure, le relevé sur 7 jours se fait par jour. */
const JOUR = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" });
const tracer = (outil: Outil, c: ContexteOutil, reglage: string, demandees: number, montrees: number) => {
  if (demandees) console.info(`[atlas][coordonnees] jour=${JOUR.format(new Date())} outil=${outil.name} tenant=${c.ctx.tenantId} plan=${c.droits?.plan ?? "aucun"} reglage=${reglage} demandees=${demandees} montrees=${montrees}`);
};

export async function selonPlan(outil: Outil, a: Record<string, unknown>, c: ContexteOutil): Promise<unknown> {
  // Profil de SA propre entreprise : le contrôle est le domaine de l'adresse prouvée (societes.ts), pas le plan.
  if (outil.name === "profil_societe" || c.droits?.accesAvance) return outil.run(a, c);
  if (c.droits?.payant) {
    // Aucune borne (parente, 27/11) : la trace relève 7 jours d'usage réel avant de poser un plafond payant à l'écran.
    const v = await outil.run(a, c);
    const n = compterCoordonnees(v);
    tracer(outil, c, "payant", n, n);
    return v;
  }
  const r = reglageGratuit();
  const libre = !r || (outil.name === FICHE && (await ficheOfferte(c.ctx.tenantId, String(a.siren), r.fiches)));
  const brut = libre ? await outil.run(a, c) : await enRestreint(() => outil.run(a, c), orientationGratuit(r));
  const demandees = compterCoordonnees(brut);
  tracer(outil, c, r ? (r.fiches ? `fiches:${r.fiches}` : "masque") : "aucun", demandees, libre ? demandees : 0);
  return libre ? brut : retirerCoordonnees(brut, orientationGratuit(r));
}
