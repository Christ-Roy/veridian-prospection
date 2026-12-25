/**
 * Compte (espace) au nom duquel part une requête ODH : posé une fois par appel d'outil (avecClients), lu par la file
 * d'attente et l'identifiant de requête de src/atlas/source.ts. Module à part, comme clients-portee.ts : un test qui
 * remplace la source par une maquette garde la portée réelle.
 */
import { AsyncLocalStorage } from "node:async_hooks";

const compte = new AsyncLocalStorage<string>();
export const avecCompte = <T>(cle: string, f: () => Promise<T>): Promise<T> => compte.run(cle, f);
export const compteCourant = (): string => compte.getStore() ?? "";
