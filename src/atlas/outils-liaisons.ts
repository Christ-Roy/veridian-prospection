/**
 * Les gestes de l'écran vers le CRM et Mail, pour l'IA de la personne (Robert, 01/01/2027 : « l'ia doit avoir le droit de l'utilisateur pour en
 * faire le plus possible »). Mêmes fonctions, mêmes droits, mêmes quotas que l'écran (liaisons.ts, liste-reliee.ts). L'autorisation de la personne
 * est jointe par la porte MCP du Hub (`autorisation`) : l'IA ne la voit jamais. La liaison s'allume ou se coupe dans Veridian, page Liaisons.
 */
import { randomUUID } from "node:crypto";

import { z } from "zod";

import { RefusLiaison } from "@/lib/liaisons/erreurs";
import { ErreurOutil, ErreurOutilStatut } from "@/lib/mcp/erreur";
import type { ContexteOutil, Outil } from "@/lib/mcp/outils";

import { RefusExtraction } from "./extraction";
import { FiltreInvalide } from "./filtres";
import * as li from "./liaisons";
import * as lr from "./liste-reliee";
import { Introuvable } from "./segments";

const UUID = z.string().uuid();
const SIREN = z.string().regex(/^\d{9}$/, "SIREN à 9 chiffres");
const LISTE = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).describe("Identifiant rendu par lister_listes_mail ou creer_liste_mail");
const SEGMENT = UUID.describe("Identifiant rendu par lister_segments_atlas ou creer_segment");
const GESTE = UUID.optional().describe("Pour reprendre un envoi interrompu sans rien doubler : le `geste` rendu par l'appel précédent");
const CURSEUR = z.string().max(200).optional().describe("curseur_suivant de l'appel précédent, avec le même geste");
/** Une réponse à l'IA ne dépasse pas ce temps : au-delà, `reste` et `geste` permettent de continuer. */
const DUREE_MAX_MS = 25_000;

const LECTURE = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const ECRITURE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const peutEcrire = (c: ContexteOutil) => !c.ctx.lectureSeule && (c.ctx.isAdmin || c.ctx.workspaces.some((w) => w.role !== "viewer"));
const ouvert = (c: ContexteOutil) => peutEcrire(c) && !!process.env.ATLAS_LIAISONS?.trim();
const ouvertListe = (c: ContexteOutil) => ouvert(c) && lr.listeRelieeOuverte();

function geste<T>(f: (a: li.Appel, e: T) => Promise<unknown>) {
  return async (e: Record<string, unknown>, c: ContexteOutil) => {
    try {
      const appel = await li.appelDe(c.ctx, null);
      return await f({ ...appel, client: c.client ?? "ia", poigneeIa: c.poigneeIa ?? null }, e as T);
    } catch (err) {
      if (err instanceof RefusLiaison) throw new ErreurOutilStatut(`${err.code} : ${err.message}${err.attendre ? ` Réessayez dans ${err.attendre} s.` : ""}`, err.statut, err.code);
      if (err instanceof Introuvable || err instanceof RefusExtraction || err instanceof FiltreInvalide) throw new ErreurOutil(err.message);
      throw err;
    }
  };
}
const cible = z.object({ siren: SIREN.optional(), segment_id: SEGMENT.optional(), curseur: CURSEUR, geste: GESTE });
const unSeul = (a: { siren?: unknown; segment_id?: unknown }) => (a.siren === undefined) !== (a.segment_id === undefined);
const UN_SEUL = { error: "un seul des deux : siren (une entreprise) ou segment_id (tout un segment)" };

export const OUTILS_LIAISONS: Outil[] = [
  {
    name: "envoyer_au_crm",
    title: "Envoyer au CRM",
    description:
      "Crée ou complète dans le CRM une entreprise (siren) ou celles d'un segment (segment_id). Plans payants ; une société déjà présente n'est jamais doublée.\n" +
      "Un segment part par 20 sociétés, 100 au plus par geste : rappelez avec curseur_suivant et le même geste. Mêmes quotas que l'extraction.",
    input: cible.refine(unSeul, UN_SEUL),
    annotations: ECRITURE,
    autorisation: "crm",
    visible: ouvert,
    run: geste<{ siren?: string; segment_id?: string; curseur?: string; geste?: string }>(async (a, e) => {
      const g = e.geste ?? randomUUID();
      const r = e.siren ? await li.ficheVersCrm(a, { geste: g, siren: e.siren }) : await li.segmentVersCrm(a, { geste: g, segmentId: e.segment_id!, curseur: e.curseur });
      return { geste: g, ...r };
    }),
  },
  {
    name: "lister_listes_mail",
    title: "Listes de Mail",
    description: "Listes de contacts de Mail où verser des entreprises. sequence = true : la liste démarre une séquence d'envoi.",
    input: z.object({}),
    annotations: LECTURE,
    autorisation: "mail",
    visible: ouvert,
    run: geste((a) => li.listesMail(a)),
  },
  {
    name: "creer_liste_mail",
    title: "Créer une liste dans Mail",
    description: "Crée une liste de contacts vide dans Mail et rend son id. Aucun mail ne part.",
    input: z.object({ nom: z.string().trim().min(1).max(100), geste: GESTE }),
    annotations: ECRITURE,
    autorisation: "mail",
    visible: ouvert,
    run: geste<{ nom: string; geste?: string }>((a, e) => li.creerListeMail(a, { geste: e.geste ?? randomUUID(), nom: e.nom })),
  },
  {
    name: "envoyer_vers_mail",
    title: "Envoyer vers une liste de Mail",
    description:
      "Verse dans une liste de Mail une entreprise (siren) ou celles d'un segment (segment_id) qui ont un email envoyable. Plans payants. Aucun mail ne part, aucune séquence ne démarre.\n" +
      "simuler = true : compte sans rien écrire. Un segment part par 1 000 : rappelez avec curseur_suivant et le même geste. explication : la phrase à redire à la personne (pourquoi moins de contacts que d'entreprises) ; ecartes : qui Mail a refusé. Mêmes quotas que l'extraction.",
    input: cible.extend({ liste_id: LISTE, simuler: z.boolean().default(false) }).refine(unSeul, UN_SEUL),
    annotations: ECRITURE,
    autorisation: "mail",
    visible: ouvert,
    run: geste<{ siren?: string; segment_id?: string; liste_id: string; simuler: boolean; curseur?: string; geste?: string }>(async (a, e) => {
      const g = e.geste ?? randomUUID();
      if (e.siren) return { geste: g, ...(await li.ficheVersMail(a, { geste: g, siren: e.siren, listeId: e.liste_id, simulation: e.simuler })) };
      const commun = { geste: g, segmentId: e.segment_id!, listeId: e.liste_id };
      // L'écran montre la simulation puis demande ; ici elle fige la même page, et l'envoi suit sans second appel.
      const sim = (await li.segmentVersMail(a, { ...commun, curseur: e.curseur, simulation: true })) as { curseur_page?: string };
      return { geste: g, ...(e.simuler ? sim : await li.segmentVersMail(a, { ...commun, curseur: sim.curseur_page, simulation: false })) };
    }),
  },
  {
    name: "lire_liste_reliee",
    title: "Liste de Mail reliée à un segment",
    description: "Dit à quelle liste de Mail un segment est relié, et l'écart : a_ajouter, a_sortir, en_envoi. Ne change rien.",
    input: z.object({ segment_id: SEGMENT }),
    annotations: LECTURE,
    visible: ouvertListe,
    run: geste<{ segment_id: string }>((a, e) => lr.etatListe(a, { segmentId: e.segment_id })),
  },
  {
    name: "relier_liste_mail",
    title: "Relier un segment à une liste de Mail",
    description: "Relie un segment à une liste de Mail sans séquence, pour la mettre à jour quand le segment change. Ne verse rien : appelez ensuite mettre_a_jour_liste_mail. Un segment n'a qu'une liste, une liste qu'un segment.",
    input: z.object({ segment_id: SEGMENT, liste_id: LISTE }),
    annotations: ECRITURE,
    autorisation: "mail",
    visible: ouvertListe,
    run: geste<{ segment_id: string; liste_id: string }>((a, e) => lr.relierListe(a, { segmentId: e.segment_id, listeId: e.liste_id })),
  },
  {
    name: "delier_liste_mail",
    title: "Délier un segment de sa liste de Mail",
    description: "Oublie le lien entre un segment et sa liste. Dans Mail, la liste et ses contacts ne bougent pas. S'annule pendant 30 jours : annuler_suppression avec le corbeille_id rendu.",
    input: z.object({ segment_id: SEGMENT }),
    annotations: ECRITURE,
    visible: ouvertListe,
    run: geste<{ segment_id: string }>((a, e) => lr.delierListe(a, { segmentId: e.segment_id })),
  },
  {
    name: "mettre_a_jour_liste_mail",
    title: "Mettre à jour la liste de Mail d'un segment",
    description:
      "Ajoute à la liste reliée les entreprises entrées dans le segment, et retire celles qui n'y sont plus ou ne se prospectent plus. Aucun mail ne part.\n" +
      "Mail garde les désinscrits, les contacts ajoutés à la main et ceux d'une séquence en cours (gardes). retrait_refuse : les retraits ne sont pas ouverts dans l'organisation. reste > 0 : rappelez avec le même geste et page_suivante. vider = true : permet de vider toute la liste.",
    input: z.object({ segment_id: SEGMENT, geste: GESTE, page: z.number().int().min(0).max(80).default(0), vider: z.boolean().default(false) }),
    annotations: ECRITURE,
    autorisation: "mail",
    visible: ouvertListe,
    run: geste<{ segment_id: string; geste?: string; page: number; vider: boolean }>(async (a, e) => {
      const g = e.geste ?? randomUUID();
      const fin = Date.now() + DUREE_MAX_MS;
      for (let page = e.page; ; page++) {
        const r = (await lr.mettreAJourListe(a, { geste: g, page, segmentId: e.segment_id, vider: e.vider })) as { reste: number };
        if (!r.reste || page >= 80 || Date.now() > fin) return { geste: g, ...r, ...(r.reste ? { page_suivante: page + 1 } : {}) };
      }
    }),
  },
];
