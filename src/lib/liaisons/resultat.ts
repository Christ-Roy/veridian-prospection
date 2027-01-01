/**
 * Rend au Hub le sort d'une action (contrat §5.19.5 bis, 01/01/2027). Délivrer un jeton ne dit pas ce que l'app d'arrivée en a fait : Mail
 * refusait les jetons depuis le 11/12 sans que le Hub le voie. Trois champs (`jti`, `statut`, `code`), jamais un message ni une adresse.
 * En arrière-plan, 3 s, un rejeu au plus : ni attendu, ni capable de faire échouer l'action. Sans `jti`, ou route absente (404), rien à faire.
 */
import { appelerHub, type JetonAction, type Opts } from "./hub";

export type Sort = { statut: "reussi" | "lu" | "refuse" | "panne"; code: string };
const DELAI_MS = 3000;

/** Refus de la porte elle-même (portée, app source), à distinguer d'un refus dû à la personne, servi lui aussi en 403. */
const PORTE = new Set(["", "portee_insuffisante", "app_non_autorisee", "insufficient_scope", "jeton_refuse"]);
const propre = (code: string) => code.toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 40);

/** Une app qui s'installe ou se met en pause répond 503 avec son code : elle a répondu, ce n'est pas une panne. */
export function sortDuRefus(http: number, code: string): Sort {
  if (http === 401) return { statut: "panne", code: "porte_401" };
  if (http === 403 && PORTE.has(code)) return { statut: "panne", code: "porte_403" };
  if (http >= 500 && !/^app_install/.test(code)) return { statut: "panne", code: "http_5xx" };
  return { statut: "refuse", code: propre(code) || (http === 200 ? "reponse_illisible" : `http_${http}`) };
}

export function rendreResultat(a: JetonAction, s: Sort, o: Pick<Opts, "env" | "fetchImpl"> = {}): void {
  if (!a.jti) return;
  const corps = { jti: a.jti, statut: s.statut, code: s.code };
  const essayer = async (reste: number): Promise<void> => {
    const http = await appelerHub("/api/delegation/resultat", corps, o, DELAI_MS).then(({ res }) => res.status, () => 0);
    if ((http === 0 || http >= 500) && reste > 0) return essayer(reste - 1);
    // 404 : le Hub ne sert pas encore la route. 409 : déjà reçu, le premier envoi était arrivé.
    if (!(http >= 200 && http < 300) && http !== 404 && http !== 409) console.warn(`[liaisons] résultat non remonté au Hub http=${http} statut=${s.statut} code=${s.code}`);
  };
  void essayer(1).catch(() => undefined);
}
