/**
 * « Envoyer au CRM » et « Envoyer vers Mail » (VER-246, F1 et F2 d'INTEGRATIONS-NATIVES). Un humain clique, Atlas demande
 * un jeton au Hub et appelle l'app cible directement. Aucun mail ne part d'ici : Mail reçoit des contacts dans une liste.
 *
 * Mêmes plafonds que l'extraction (extraction.ts) : plan payant, 5 000 lignes par jour et par espace, tracées. Les
 * coordonnées passent à la cible, jamais à l'écran : seuls des comptes reviennent.
 */
import { createHash, randomUUID } from "node:crypto";

import { urlSite } from "@/lib/adresses";
import type { UserContext } from "@/lib/auth/user-context";
import { appelerCrm, appelerMail } from "@/lib/liaisons/action";
import { liaisonOuverte } from "@/lib/liaisons/drapeau";
import { uneFois } from "@/lib/liaisons/envois";
import { NOM_CIBLE, RefusLiaison, type Cible } from "@/lib/liaisons/erreurs";
import { demanderJeton, etatDesPaires, PORTEE_RETRAIT } from "@/lib/liaisons/hub";
import { oublierPoignee, poigneeDe } from "@/lib/liaisons/poignee";
import { prisma } from "@/lib/prisma";
import { formesEntreprise } from "@veridian/shared/texte/nom-entreprise";

import { peutExporter } from "./export";
import { decoderCurseur, extraireSegment, reserverFiche } from "./extraction";
import { nomAffiche } from "./nom-affiche";
import * as seg from "./segments";
import { sourceMarche, type ComptesEmails, type LigneCrm, type LigneExtraite } from "./source";

export const PAGE_MAIL = 1000;
/** Lot accepté par le CRM (plugin liaisons 0.4) : un jeton et un appel par lot, et au plus 100 sociétés par geste. */
export const PAGE_CRM = 20;
export const MAX_CRM_PAR_GESTE = 100;
/** Le CRM rend le reste « non_traite » au-delà de 90 s, et sa fonction s'arrête à 120 s. */
export const DELAI_LOT_MS = 120_000;

/**
 * `poigneeIa` : l'autorisation de la personne que la porte MCP du Hub joint à l'appel de son IA, à la place de celle de la session ; jamais gardée.
 * `client` : l'IA qui agit, pour l'historique.
 */
export type Appel = { ctx: UserContext; sessionId: string | null; hubTenantId: string | null; payant: boolean; poigneeIa?: string | null; client?: string | null };

const CIBLES: readonly Cible[] = ["crm", "notifuse"];
const peutEcrire = (ctx: UserContext) => ctx.isAdmin || ctx.workspaces.some((w) => w.role !== "viewer");

export async function appelDe(ctx: UserContext, sessionId: string | null): Promise<Appel> {
  const t = await prisma.tenant.findUnique({ where: { id: ctx.tenantId }, select: { plan: true, hubTenantId: true } });
  return { ctx, sessionId, hubTenantId: t?.hubTenantId ?? null, payant: peutExporter(t?.plan) };
}

/** Ce que l'écran peut montrer. Un bouton n'apparaît que si la liaison est ouverte ici et que l'utilisateur peut écrire. */
export async function etatLiaisons(a: Appel) {
  const permis = peutEcrire(a.ctx);
  const ouvertes = CIBLES.filter((c) => permis && liaisonOuverte(c, a.hubTenantId));
  const rien = { crm: false, notifuse: false, eteintes: [] as Cible[], payant: a.payant, connexion: false };
  if (!ouvertes.length) return rien;
  const poignee = await poigneeDe(a.sessionId, a.ctx.userId, a.hubTenantId!);
  const etats = poignee ? await etatDesPaires(poignee, a.hubTenantId!) : null;
  if (poignee && !etats) await oublierPoignee(a.sessionId!, a.hubTenantId!).catch(() => undefined);
  const etat = (c: Cible) => etats?.[c] ?? "inconnu";
  return {
    crm: ouvertes.includes("crm") && ["allumee", "inconnu"].includes(etat("crm")),
    notifuse: ouvertes.includes("notifuse") && ["allumee", "inconnu"].includes(etat("notifuse")),
    // Éteintes dans cette organisation : une phrase à la place du bouton.
    eteintes: ouvertes.filter((c) => etat(c) === "eteinte"),
    payant: a.payant,
    connexion: !!etats,
    ...(process.env.ATLAS_LISTE_RELIEE === "1" ? { listeReliee: true, listeRetrait: process.env.ATLAS_LISTE_RETRAIT === "1" } : {}),
  };
}

export type Pret = { hubTenantId: string; poignee: string; sessionId: string | null };
export async function preparer(a: Appel, cible: Cible): Promise<Pret> {
  if (!liaisonOuverte(cible, a.hubTenantId)) throw new RefusLiaison("eteinte", "Cet envoi n'est pas disponible sur votre espace.", 404);
  if (!peutEcrire(a.ctx)) throw new RefusLiaison("lecture_seule", "Votre rôle est en lecture seule sur cet espace.", 403);
  if (!a.payant) throw new RefusLiaison("plan", "L'envoi vers une autre application est réservé aux plans payants Veridian, comme l'export.", 402);
  if (a.client && !a.poigneeIa) throw new RefusLiaison("autorisation_absente", `Une IA ne peut pas encore envoyer vers ${NOM_CIBLE[cible]} à la place de la personne. Elle peut le faire elle-même maintenant : ouvrir ${urlSite()}, puis le segment ou la fiche, et le bouton d'envoi vers ${NOM_CIBLE[cible]}. Si le bouton manque, ouvrir d'abord l'application une fois depuis Veridian.`, 403);
  const poignee = a.poigneeIa ?? (await poigneeDe(a.sessionId, a.ctx.userId, a.hubTenantId!));
  if (!poignee) throw new RefusLiaison("rebond", "Votre connexion Veridian doit être renouvelée avant cet envoi.", 401);
  return { hubTenantId: a.hubTenantId!, poignee, sessionId: a.sessionId };
}

async function jeton(p: Pret, cible: Cible, motif: string, portee?: string) {
  try {
    return await demanderJeton({ poignee: p.poignee, hubTenantId: p.hubTenantId, cible, motif, portee });
  } catch (e) {
    if (e instanceof RefusLiaison && e.code === "rebond" && p.sessionId) await oublierPoignee(p.sessionId, p.hubTenantId).catch(() => undefined);
    throw e;
  }
}

// ---------------------------------------------------------------- mise en forme

const PAS_UNE_PERSONNE = /\b(holding|associes|groupe|group|invest|finance|participations?|sarl|sas|sasu|sci|eurl|gmbh|ltd|societe|cie)\b/i;

/** « CAROLE GABARROCA » → prénom et nom. Tout autre cas (société présidente, trois mots) reste en un seul nom : on ne devine pas. */
export function personne(dirigeant: string | null): { prenom?: string; nom?: string } {
  const n = dirigeant?.replace(/\s*\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
  if (!n || PAS_UNE_PERSONNE.test(n)) return {};
  const [prenom, nom, ...reste] = n.split(" ");
  return nom && !reste.length ? { prenom, nom } : { nom: n };
}

/** Indicatifs d'outre-mer, dont le numéro national commence par les mêmes chiffres. */
const OUTRE_MER: [RegExp, string][] = [[/^0(262|263|269|639|692|693)/, "262"], [/^0(590|690|691)/, "590"], [/^0(594|694)/, "594"], [/^0(596|696|697)/, "596"]];

/** Téléphone au format international, ou null s'il ne s'y ramène pas : le CRM refuse une fiche au numéro sans indicatif. */
export function telephoneInternational(t: string | null): string | null {
  const n = (t ?? "").replace(/[\s.()-]/g, "").replace(/^00/, "+");
  if (/^\+[1-9]\d{7,14}$/.test(n)) return n;
  if (!/^0[1-9]\d{8}$/.test(n)) return null;
  return `+${OUTRE_MER.find(([r]) => r.test(n))?.[1] ?? "33"}${n.slice(1)}`;
}

const sansVides = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== ""));

export function envoiCrm(l: LigneCrm | LigneExtraite): Record<string, unknown> {
  const p = personne(l.dirigeant);
  const contact = sansVides({ ...p, email: l.email, telephone: telephoneInternational(l.telephone), poste: p.nom ? l.role_dirigeant : null });
  const note = [
    l.activite && `Activité : ${l.activite}${l.naf ? ` (${l.naf})` : ""}`,
    l.telephone && `Téléphone : ${l.telephone}`,
    l.dirigeant && `Dirigeant : ${l.dirigeant}${l.role_dirigeant ? `, ${l.role_dirigeant}` : ""}`,
    "Envoyé depuis Veridian Atlas.",
  ].filter(Boolean);
  return {
    siren: l.siren,
    societe: sansVides({ nom: l.raison_sociale || `SIREN ${l.siren}`, domaine: l.domaine, codePostal: l.code_postal, ville: l.commune }),
    ...(contact.email || contact.nom ? { contact } : {}),
    tache: { note: note.join("\n") },
  };
}

/** Le nom à écrire dans un mail, par SIREN. Base maître muette : aucun nom, l'envoi passe quand même. */
export async function nomsAffiches(lignes: readonly LigneExtraite[]): Promise<Map<string, string | null>> {
  const e = await sourceMarche().enseignes(lignes.map((l) => l.siren)).catch(() => {
    console.warn("[liaisons] enseignes non lues");
    return null;
  });
  return new Map(lignes.map((l) => [l.siren, nomAffiche({ raison: l.raison_sociale, ...e?.get(l.siren) })]));
}

/** `nom_affiche`, et ses formes dans une phrase : « le Garage du Centre », « du Garage du Centre » (règle commune avec le Hub). Sans nom, aucun des trois. */
function nomsPhrase(nom: string | null | undefined) {
  if (!nom) return {};
  const { entreprise, de_entreprise } = formesEntreprise(nom);
  return { nom_affiche: nom, entreprise, de_entreprise };
}

export function contactMail(l: LigneExtraite, origine: string, noms?: Map<string, string | null>): Record<string, unknown> {
  const p = personne(l.dirigeant);
  return sansVides({
    email: l.email, first_name: p.prenom, last_name: p.nom, phone: telephoneInternational(l.telephone) ?? l.telephone, job_title: p.nom ? l.role_dirigeant : null,
    siren: l.siren, domaine: l.domaine, raison_sociale: l.raison_sociale, ...nomsPhrase(noms?.get(l.siren)), activite: l.activite, naf: l.naf,
    code_postal: l.code_postal, ville: l.commune, departement: l.departement, source: "Veridian Atlas", segment_atlas: origine,
  });
}

// ---------------------------------------------------------------- vers le CRM

/** Un appel au CRM, repris par un jeton neuf si la liaison s'y installe (premier appel d'un espace). */
async function crm(p: Pret, motif: string, args: Record<string, unknown>, cle: string): Promise<Record<string, unknown>> {
  for (let essai = 1; ; essai++) {
    try {
      return await appelerCrm(await jeton(p, "crm", motif), "app_envoyer_au_crm", args, cle, { delaiMs: DELAI_LOT_MS });
    } catch (e) {
      if (!(e instanceof RefusLiaison) || e.code !== "cible_installe" || essai >= REPRISES) throw e;
      await new Promise((r) => setTimeout(r, attenteReprise.ms));
    }
  }
}
const REPRISES = 3;
/** Réglable par les tests. */
export const attenteReprise = { ms: 8000 };

type SortCrm = { siren: string; sort: "cree" | "complete" | "deja" | "refuse"; message?: string; url?: string; sansTelephone?: boolean };

/** Un refus de droits, de jeton ou de rôle vaut pour tout l'envoi ; les autres sont propres à une société (corbeille, donnée). */
const REFUS_GENERAUX = ["droits", "act_requis", "membre_requis", "lot_invalide"];
/** Échecs propres à une société, que reprendre ne changerait pas : les autres passent, celle-ci est dite. */
const RAISONS_DEFINITIVES: Record<string, string> = {
  coordonnee_refusee: "Le CRM a refusé une coordonnée de cette société.",
  valeur_refusee: "Le CRM a refusé une valeur de cette société.",
};
const aReprendre = (r: Record<string, unknown> | undefined) => !r || r.erreur === "non_traite" || (r.erreur === "echec" && !(String(r.raison) in RAISONS_DEFINITIVES));
const message = (r: Record<string, unknown>) => RAISONS_DEFINITIVES[String(r.raison)] ?? (typeof r.message === "string" ? r.message.slice(0, 300) : "Refusé par le CRM.");

function sortCrm(siren: string, r: Record<string, unknown>): SortCrm {
  if (r.ok !== true) {
    if (REFUS_GENERAUX.includes(String(r.erreur))) throw new RefusLiaison("cible_droits", message(r), 403);
    return { siren, sort: "refuse", message: message(r) };
  }
  const societe = (r.societe ?? {}) as { etat?: string; url?: unknown };
  const url = typeof societe.url === "string" && /^https:\/\/[a-z0-9.-]+\.veridian\.site\//.test(societe.url) ? societe.url : undefined;
  return { siren, sort: r.rejoue === true ? "deja" : societe.etat === "creee" ? "cree" : "complete", ...(url ? { url } : {}), ...(Array.isArray(r.avertissements) && r.avertissements.includes("telephone_refuse") ? { sansTelephone: true } : {}) };
}

async function lotPourCrm(p: Pret, lignes: readonly LigneExtraite[], cle: string): Promise<SortCrm[]> {
  if (!lignes.length) return [];
  const r = await crm(p, "segment.envoyer_au_crm", { envois: lignes.map(envoiCrm) }, cle);
  if (!Array.isArray(r.resultats)) {
    sortCrm("", r); // refus de tout le lot : lève s'il est général
    throw new RefusLiaison("reponse_invalide", `Le CRM n'a pas traité ce lot : ${message(r)}`, 502);
  }
  const erreurs = (r.resultats as Record<string, unknown>[]).filter((x) => x?.ok !== true).map((x) => `${String(x?.erreur ?? "?")}${x?.raison ? `:${String(x.raison)}` : ""}`.slice(0, 50));
  if (erreurs.length) console.warn(`[liaisons] lot CRM : ${erreurs.length} non aboutis (${[...new Set(erreurs)].join(", ")})`);
  // Par SIREN, jamais par position seule : une réponse incomplète ou mélangée ne se lit pas comme un succès.
  const par = new Map((r.resultats as Record<string, unknown>[]).map((x) => [String(x?.siren ?? ""), x]));
  const reste = lignes.filter((l) => aReprendre(par.get(l.siren)));
  // La page entière échoue et se reprend : ce qui est déjà créé sera rendu « déjà dans le CRM ».
  if (reste.length) throw new RefusLiaison("a_reprendre", `Le CRM n'a pas eu le temps de tout traiter (${reste.length} restante${reste.length > 1 ? "s" : ""}). Reprenez, rien ne sera créé deux fois.`, 503, 5);
  return lignes.map((l) => sortCrm(l.siren, par.get(l.siren)!));
}

export async function ficheVersCrm(a: Appel, e: { geste: string; siren: string }) {
  const p = await preparer(a, "crm");
  const l = await sourceMarche().pourCrm(e.siren);
  if (!l) throw new RefusLiaison("non_prospectable", "Cette entreprise ne se prospecte pas (fermée, en diffusion limitée ou bloquée).", 409);
  return uneFois({ tenantId: a.ctx.tenantId, userId: a.ctx.userId, geste: e.geste, etape: "fiche", cible: "crm", reference: e.siren }, async (id) => {
    await reserverFiche({ tenantId: a.ctx.tenantId, userId: a.ctx.userId, client: a.client ?? null, canal: "liaison" }, "crm", id);
    return sortCrm(l.siren, await crm(p, "bouton.envoyer_au_crm", envoiCrm(l), `${e.geste}:${e.siren}`));
  });
}

export async function segmentVersCrm(a: Appel, e: { geste: string; segmentId: string; curseur?: string | null }) {
  const p = await preparer(a, "crm");
  const debut = (e.curseur && decoderCurseur(e.curseur)?.debut) || 0;
  const faites = await prisma.atlasEnvoi.count({ where: { tenantId: a.ctx.tenantId, geste: e.geste, NOT: { etape: `crm:${debut}` } } });
  if (faites * PAGE_CRM >= MAX_CRM_PAR_GESTE) throw new RefusLiaison("lot_plein", `${MAX_CRM_PAR_GESTE} sociétés au plus par envoi : relancez pour la suite.`, 409);
  return uneFois({ tenantId: a.ctx.tenantId, userId: a.ctx.userId, geste: e.geste, etape: `crm:${debut}`, cible: "crm", reference: e.segmentId }, async () => {
    const page = await extraireSegment({ tenantId: a.ctx.tenantId, userId: a.ctx.userId, client: a.client ?? null, canal: "liaison" }, { segmentId: e.segmentId, curseur: e.curseur, limite: PAGE_CRM });
    const sorts = await lotPourCrm(p, page.lignes, `${e.geste}:crm:${debut}`);
    const n = (s: SortCrm["sort"]) => sorts.filter((x) => x.sort === s).length;
    return {
      traitees: page.lignes.length, creees: n("cree"), completees: n("complete"), deja: n("deja"), retirees: page.retires.length,
      refusees: sorts.filter((x) => x.sort === "refuse").map((x) => ({ siren: x.siren, message: x.message ?? "" })),
      total: page.total, curseur_suivant: page.curseur_suivant, quota_restant_aujourdhui: page.quota_restant_aujourdhui,
    };
  });
}

// ---------------------------------------------------------------- vers Mail

export type ListeMail = { id: string; nom: string; sequence: boolean };

export async function listesMail(a: Appel): Promise<{ listes: ListeMail[] }> {
  const p = await preparer(a, "notifuse");
  const r = await appelerMail(await jeton(p, "notifuse", "bouton.envoyer_vers_mail"), "listes.lister", {}, `listes:${randomUUID()}`);
  // Une réponse sans liste lisible n'est pas « aucune liste ».
  if (!Array.isArray(r.lists)) throw new RefusLiaison("reponse_invalide", "Mail n'a pas rendu vos listes. Réessayez.", 502);
  const brutes = r.lists as Record<string, unknown>[];
  return {
    listes: brutes
      .filter((l) => typeof l?.id === "string")
      .map((l) => ({ id: String(l.id), nom: String(l.name ?? l.id).slice(0, 120), sequence: l.starts_sequence !== false })),
  };
}

export async function creerListeMail(a: Appel, e: { geste: string; nom: string }) {
  const p = await preparer(a, "notifuse");
  const id = `atlas${createHash("sha256").update(`${a.ctx.tenantId}:${e.geste}`).digest("hex").slice(0, 20)}`;
  return uneFois({ tenantId: a.ctx.tenantId, userId: a.ctx.userId, geste: e.geste, etape: "liste", cible: "notifuse", reference: id }, async () => {
    await appelerMail(await jeton(p, "notifuse", "bouton.creer_liste"), "listes.creer", { id, name: e.nom }, `${e.geste}:liste`);
    return { id, nom: e.nom, sequence: false };
  });
}

const nombre = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : 0);

export async function importer(p: Pret, contacts: Record<string, unknown>[], listeId: string, simulation: boolean, motif: string, cle: string) {
  // Ni `allow_triggers` ni `existing` : Mail les fixe lui-même, un envoi depuis Atlas ne démarre aucune séquence.
  const r = await appelerMail(await jeton(p, "notifuse", motif), "contacts.importer", { contacts, list_ids: [listeId], dry_run: simulation }, cle);
  // Une simulation qui aurait écrit, ou l'inverse, ne se présente pas comme réussie.
  if (r.dry_run !== simulation) throw new RefusLiaison("reponse_invalide", "Réponse inattendue de Mail : vérifiez la liste avant de recommencer.", 502);
  const ecartes = Object.fromEntries(Object.entries((r.skipped ?? {}) as Record<string, unknown>).map(([k, v]) => [k.slice(0, 60), nombre(v)]).filter(([, v]) => v));
  return { recus: nombre(r.received), crees: nombre(r.created), existants: nombre(r.existing) + nombre(r.updated), inscrits: nombre(r.subscribed), ecartes, declenche: Array.isArray(r.triggers) && r.triggers.length > 0 };
}

/** Retire d'une liste ce qu'Atlas y avait mis. Mail décide pour chacun : retiré, ou gardé avec un motif. */
export async function retirer(p: Pret, listeId: string, sirens: readonly string[], vider: boolean, motif: string, cle: string) {
  const r = await appelerMail(await jeton(p, "notifuse", motif, PORTEE_RETRAIT), "listes.retirer", { list_id: listeId, sirens, vider_autorise: vider, dry_run: false }, cle);
  const demandes = new Set(sirens);
  const retires = Array.isArray(r.retires) ? r.retires.filter((s): s is string => typeof s === "string" && demandes.has(s)) : [];
  const gardes = (Array.isArray(r.details) ? (r.details as Record<string, unknown>[]) : [])
    .filter((d) => typeof d?.siren === "string" && demandes.has(d.siren) && typeof d.motif === "string")
    .map((d) => ({ siren: String(d.siren), motif: String(d.motif).slice(0, 60) }));
  // Chaque SIREN demandé a un sort, et un seul : sinon Atlas oublierait un contact resté dans la liste.
  if (r.dry_run !== false || new Set([...retires, ...gardes.map((g) => g.siren)]).size !== demandes.size || retires.length + gardes.length !== demandes.size)
    throw new RefusLiaison("reponse_invalide", "Réponse inattendue de Mail : vérifiez la liste avant de recommencer.", 502);
  return { retires, gardes };
}

export async function ficheVersMail(a: Appel, e: { geste: string; siren: string; listeId: string; simulation: boolean }) {
  const p = await preparer(a, "notifuse");
  const etape = e.simulation ? "fiche-sim" : "fiche";
  return uneFois({ tenantId: a.ctx.tenantId, userId: a.ctx.userId, geste: e.geste, etape, cible: "notifuse", reference: `${e.siren}:${e.listeId}` }, async (id) => {
    const [l] = await sourceMarche().extraire([e.siren]);
    if (!l) throw new RefusLiaison("sans_email", "Cette entreprise n'a pas d'adresse email utilisable.", 409);
    // La simulation d'une fiche ne sort rien de plus que son import : comptée à l'import seulement.
    if (!e.simulation) await reserverFiche({ tenantId: a.ctx.tenantId, userId: a.ctx.userId, client: a.client ?? null, canal: "liaison" }, "notifuse", id);
    const r = await importer(p, [contactMail(l, "fiche", await nomsAffiches([l]))], e.listeId, e.simulation, "bouton.envoyer_vers_mail", `${e.geste}:${etape}`);
    return { ...r, total: 1, retirees: 0, curseur_suivant: null as string | null };
  });
}

/** Combien d'entreprises du segment n'ont pas de mail, pour expliquer l'écart. ODH lent ou muet : rien n'est dit, l'envoi continue. */
async function comptesEmails(tenantId: string, segmentId: string): Promise<ComptesEmails | null> {
  try {
    return await sourceMarche().compterEmails(await seg.filtreEffectif(tenantId, segmentId));
  } catch {
    console.warn("[liaisons] comptes d'adresses non lus");
    return null;
  }
}

/**
 * Une phrase prête à dire (Hub, 02/01/2027) : « 6 contacts versés » pour 20 entreprises passait pour une panne. Le mot est celui de l'écran,
 * « contactables » : par mail ou par téléphone. Le marché entier (74 au même endroit) n'est pas cité, il n'est pas ce qu'on verse. Chaque entreprise
 * manquante a sa raison, et les nombres s'additionnent ; une raison à zéro ne se dit pas.
 */
export function expliquerEnvoi(r: { crees: number; existants: number; ecartes: Record<string, number> }, c: ComptesEmails, simulation: boolean, resteDesPages: boolean): string {
  const f = (n: number) => n.toLocaleString("fr-FR");
  const accord = (n: number, un: string, plusieurs: string) => `${f(n)} ${n > 1 ? plusieurs : un}`;
  const verses = r.crees + r.existants;
  const refuses = Object.values(r.ecartes).reduce((s, n) => s + n, 0);
  const tete = `${simulation ? accord(verses, "contact à verser", "contacts à verser") : accord(verses, "contact versé", "contacts versés")}${resteDesPages ? " pour cette page" : ""}, sur ${accord(c.contactables, "entreprise contactable", "entreprises contactables")}`;
  const sansRien = c.sans_email - c.telephone_seul;
  const raisons = [
    c.telephone_seul && accord(c.telephone_seul, "n'a qu'un téléphone, pas d'adresse mail connue", "n'ont qu'un téléphone, pas d'adresse mail connue"),
    sansRien > 0 && accord(sansRien, "n'a pas d'adresse mail connue", "n'ont pas d'adresse mail connue"),
    c.email_inutilisable && accord(c.email_inutilisable, "a une adresse qui ne fonctionne plus ou ne s'utilise pas", "ont une adresse qui ne fonctionne plus ou ne s'utilise pas"),
    refuses && `${f(refuses)} ${refuses > 1 ? "refusées" : "refusée"} par Mail (détail dans ecartes)`,
  ].filter(Boolean);
  return `${tete}${raisons.length ? ` : ${raisons.join(", ")}` : ""}.${r.existants ? ` ${accord(r.existants, "contact était déjà", "contacts étaient déjà")} dans Mail.` : ""}${resteDesPages ? " Il reste des pages à verser." : ""}`;
}

export async function segmentVersMail(a: Appel, e: { geste: string; segmentId: string; listeId: string; curseur?: string | null; simulation: boolean }) {
  const p = await preparer(a, "notifuse");
  const s = await seg.lireSegment(a.ctx.tenantId, e.segmentId);
  const debut = (e.curseur && decoderCurseur(e.curseur)?.debut) || 0;
  const etape = `${e.simulation ? "sim" : "imp"}:${debut}`;
  if (!e.simulation) {
    // Simulation puis confirmation : on n'importe que la page simulée, de la même liste figée, par le même geste.
    const sim = e.curseur && (await prisma.atlasEnvoi.findUnique({ where: { tenantId_geste_etape: { tenantId: a.ctx.tenantId, geste: e.geste, etape: `sim:${debut}` } } }));
    const vue = sim && sim.etat === "fait" && sim.userId === a.ctx.userId && sim.reference === `${e.segmentId}:${e.listeId}` ? (sim.resultat as { curseur_page?: string }) : null;
    if (!vue || vue.curseur_page !== e.curseur) throw new RefusLiaison("simuler", "Simulez d'abord l'envoi vers cette liste.", 409);
  }
  return uneFois({ tenantId: a.ctx.tenantId, userId: a.ctx.userId, geste: e.geste, etape, cible: "notifuse", reference: `${e.segmentId}:${e.listeId}` }, async () => {
    const page = await extraireSegment({ tenantId: a.ctx.tenantId, userId: a.ctx.userId, client: a.client ?? null, canal: "liaison" }, { segmentId: e.segmentId, curseur: e.curseur, limite: PAGE_MAIL });
    const noms = await nomsAffiches(page.lignes);
    const r = page.lignes.length
      ? await importer(p, page.lignes.map((l) => contactMail(l, s.nom, noms)), e.listeId, e.simulation, "segment.envoyer_vers_mail", `${e.geste}:${etape}`)
      : { recus: 0, crees: 0, existants: 0, inscrits: 0, ecartes: {}, declenche: false };
    const c = await comptesEmails(a.ctx.tenantId, e.segmentId);
    const comptes = c ? { entreprises_contactables: c.contactables, sans_email: c.sans_email, telephone_seul: c.telephone_seul, email_inutilisable: c.email_inutilisable, explication: expliquerEnvoi(r, c, e.simulation, !!page.curseur_suivant) } : {};
    return { ...r, total: page.total, retirees: page.retires.length, ...comptes, curseur_page: page.curseur_page, curseur_suivant: page.curseur_suivant, quota_restant_aujourdhui: page.quota_restant_aujourdhui };
  });
}
