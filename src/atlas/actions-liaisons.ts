/** Les gestes de l'écran vers le CRM et Mail (`/api/liaisons/<geste>`), avec l'outil de l'IA qui fait la même chose. */
import { z } from "zod";

import * as li from "./liaisons";
import * as lr from "./liste-reliee";

const ID = z.string().uuid();
const SIREN = z.string().regex(/^\d{9}$/);
const LISTE = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const CURSEUR = z.string().max(200).nullish();

/** `outil` : celui par lequel une IA fait le même geste. Obligatoire : un geste d'écran sans outil ne compile pas (Robert, 01/01/2027). */
export const ACTIONS: Record<string, { schema: z.ZodType; outil: string; run: (a: li.Appel, e: never) => Promise<unknown> }> = {
  "crm-fiche": { outil: "envoyer_au_crm", schema: z.object({ geste: ID, siren: SIREN }).strict(), run: li.ficheVersCrm },
  "crm-segment": { outil: "envoyer_au_crm", schema: z.object({ geste: ID, segmentId: ID, curseur: CURSEUR }).strict(), run: li.segmentVersCrm },
  "mail-listes": { outil: "lister_listes_mail", schema: z.object({}).strict(), run: li.listesMail },
  "mail-creer-liste": { outil: "creer_liste_mail", schema: z.object({ geste: ID, nom: z.string().trim().min(1).max(100) }).strict(), run: li.creerListeMail },
  "mail-fiche": { outil: "envoyer_vers_mail", schema: z.object({ geste: ID, siren: SIREN, listeId: LISTE, simulation: z.boolean() }).strict(), run: li.ficheVersMail },
  "mail-segment": { outil: "envoyer_vers_mail", schema: z.object({ geste: ID, segmentId: ID, listeId: LISTE, curseur: CURSEUR, simulation: z.boolean() }).strict(), run: li.segmentVersMail },
  "mail-liste-etat": { outil: "lire_liste_reliee", schema: z.object({ segmentId: ID }).strict(), run: lr.etatListe },
  "mail-liste-relier": { outil: "relier_liste_mail", schema: z.object({ segmentId: ID, listeId: LISTE }).strict(), run: lr.relierListe },
  "mail-liste-delier": { outil: "delier_liste_mail", schema: z.object({ segmentId: ID }).strict(), run: lr.delierListe },
  "mail-liste-maj": { outil: "mettre_a_jour_liste_mail", schema: z.object({ geste: ID, page: z.number().int().min(0).max(80), segmentId: ID, vider: z.boolean().optional() }).strict(), run: lr.mettreAJourListe },
  "mail-liste-nettoyer": { outil: "mettre_a_jour_liste_mail", schema: z.object({ geste: ID, segmentId: ID }).strict(), run: lr.nettoyerListe },
};
