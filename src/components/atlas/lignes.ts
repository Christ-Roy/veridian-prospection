/** Lignes de l'éditeur de conditions (filtres et critères de scoring) : brouillons validés avant envoi. */
import type { Locale } from "@/i18n/locale";
import { fmt, TL } from "@/i18n/logique";

import { construireCondition, lirePoids, nomChamp, operateurParDefaut, saisieDepuis, saisieVide, type Saisie, POIDS_MAX, POIDS_MIN } from "./logique";
import type { ChampInfo, Condition, Critere } from "./types";

export type LigneEditeur = { cle: string; champ: string; op: string; saisie: Saisie; poids: string };

let compteur = 0;
const nouvelleCle = () => `l${++compteur}`;

export function nouvelleLigne(champ: ChampInfo, poids = "10"): LigneEditeur {
  return { cle: nouvelleCle(), champ: champ.id, op: operateurParDefaut(champ), saisie: saisieVide(), poids };
}

export function lignesDepuis(conditions: readonly (Condition & { poids?: number })[]): LigneEditeur[] {
  return conditions.map((c) => ({ cle: nouvelleCle(), champ: c.champ, op: c.op, saisie: saisieDepuis(c), poids: c.poids === undefined ? "10" : String(c.poids) }));
}

/**
 * Règles de priorité proposées en un clic : des faits neutres (le contact existe, il est utilisable),
 * jamais un jugement. L'utilisateur garde, retire ou change les points ; l'IA peut en proposer d'autres.
 */
export const REGLES_SUGGEREES: { id: string; libelle: string; condition: Condition; points: number }[] = reglesSuggerees("fr");

export function reglesSuggerees(locale: Locale = "fr"): { id: string; libelle: string; condition: Condition; points: number }[] {
  const t = TL(locale).lignes.regles;
  return [
    { id: "email_envoyable", libelle: t.email_envoyable, condition: { champ: "email_envoyable", op: "est", valeur: true }, points: 3 },
    { id: "telephone_envoyable", libelle: t.telephone_envoyable, condition: { champ: "telephone_envoyable", op: "est", valeur: true }, points: 2 },
    { id: "dirigeant", libelle: t.dirigeant, condition: { champ: "dirigeant", op: "renseigne", valeur: true }, points: 1 },
    { id: "site", libelle: t.site, condition: { champ: "site", op: "renseigne", valeur: true }, points: 1 },
    { id: "signal_90j", libelle: t.signal_90j, condition: { champ: "signal_90j", op: "renseigne", valeur: true }, points: 2 },
    { id: "chiffre_affaires", libelle: t.chiffre_affaires, condition: { champ: "chiffre_affaires", op: "renseigne", valeur: true }, points: 1 },
  ];
}

/** Suggestions encore utiles : champ présent au catalogue, pas déjà utilisé par une règle. */
export function suggestionsRestantes(lignes: readonly LigneEditeur[], champs: ReadonlyMap<string, ChampInfo>, locale: Locale = "fr") {
  const pris = new Set(lignes.map((l) => l.champ));
  return reglesSuggerees(locale).filter((r) => champs.has(r.condition.champ) && !pris.has(r.condition.champ));
}

/** Demande à copier pour laisser l'IA écrire les règles (recommandé). */
export const DEMANDE_PRIORITE = TL("fr").lignes.demande;
/** La même demande dans la langue de l'écran (elle part dans le presse-papiers, vers l'IA de la personne). */
export const demandePriorite = (locale: Locale = "fr"): string => TL(locale).lignes.demande;

export type Validation<T> = { ok: true; valeur: T[] } | { ok: false; erreurs: string[] };

function valider<T>(lignes: readonly LigneEditeur[], champs: ReadonlyMap<string, ChampInfo>, fabrique: (c: Condition, l: LigneEditeur) => T | string, locale: Locale): Validation<T> {
  const t = TL(locale).saisie;
  const erreurs: string[] = [];
  const valeur: T[] = [];
  for (const l of lignes) {
    const champ = champs.get(l.champ);
    if (!champ) {
      erreurs.push(fmt(t.champInconnu, { champ: l.champ }));
      continue;
    }
    const r = construireCondition(champ, l.op, l.saisie, locale);
    if (!r.ok) {
      erreurs.push(r.erreur);
      continue;
    }
    const f = fabrique(r.condition, l);
    if (typeof f === "string") erreurs.push(fmt(t.erreurChamp, { champ: nomChamp(champ, locale), m: f }));
    else valeur.push(f);
  }
  return erreurs.length ? { ok: false, erreurs } : { ok: true, valeur };
}

export function validerConditions(lignes: readonly LigneEditeur[], champs: ReadonlyMap<string, ChampInfo>, locale: Locale = "fr"): Validation<Condition> {
  return valider<Condition>(lignes, champs, (c) => c, locale);
}

export function validerCriteres(lignes: readonly LigneEditeur[], champs: ReadonlyMap<string, ChampInfo>, locale: Locale = "fr"): Validation<Critere> {
  const r = valider<Critere>(lignes, champs, (c, l) => {
    const poids = lirePoids(l.poids);
    return poids === null ? fmt(TL(locale).saisie.poids, { min: POIDS_MIN, max: POIDS_MAX }) : { ...c, poids };
  }, locale);
  if (r.ok && r.valeur.length === 0) return { ok: false, erreurs: [TL(locale).saisie.ajouterCritere] };
  return r;
}
