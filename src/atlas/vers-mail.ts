/**
 * `segment_vers_mail` : l'étape « envoi » de l'onboarding IA du freemium (Robert, 25/12 ; veridian-hub/docs/ONBOARDING-IA.md).
 * Deux temps, comme le bouton « Envoyer vers Mail » de l'écran (liaisons.ts) :
 *  - `simuler` fige la liste des entreprises ENVOYABLES du segment (`email_envoyable = 1 AND deliverable = 1`, même liste que
 *    l'extraction) et rend son identifiant, le nombre, ce qui partira aujourd'hui et 5 lignes sans coordonnée ;
 *  - `confirmer` verse les suivantes de cette liste figée, `nombre` au plus, dans une liste de Mail du même espace (créée au besoin).
 *
 * Plafonds : plan gratuit, 30 contacts par jour et par espace (compté en base, `consommer`, minuit de Paris). Plan payant : les
 * 5 000 de l'extraction, inchangés. La règle « export réservé au payant » ne bouge nulle part ailleurs : ni l'export, ni
 * extraire_segment, ni les boutons CRM et Mail de l'écran ne s'ouvrent au gratuit ; seul ce chemin passe, dans les 30 du jour.
 *
 * Pas de session ici : le Hub émet au lancement, par la personne ou par son IA (Robert, 01/01/2027), une poignée courte (`subject_grant`) que son serveur apporte ; un seul échange
 * (`jetonMailPourMcp`) en tire un jeton Mail de 120 s. La poignée n'est ni gardée ni journalisée. Drapeau `ATLAS_ONBOARDING_MAIL` : vide, « pas encore disponible » (404). Un geste = l'identifiant de la liste figée :
 * rejoué, le premier résultat ; deux appels simultanés, un seul travaille (atlas_envois).
 *
 * D'un jour à l'autre (Hub, 01/01/2027) : une entreprise déjà versée à Mail pour l'espace, écartée par Mail ou non, n'est jamais redonnée
 * (`atlas_verses_mail`, et les membres des listes reliées). Une seule liste de Mail par segment, la même chaque jour. `restant` et `epuise` le disent.
 */
import { createHash } from "node:crypto";

import { consommer, lireCompteur, minuitParis, rendre } from "@/lib/compteurs";
import { urlSite } from "@/lib/adresses";
import { appelerMail } from "@/lib/liaisons/action";
import { uneFois } from "@/lib/liaisons/envois";
import { RefusLiaison } from "@/lib/liaisons/erreurs";
import { jetonMailPourMcp } from "@/lib/liaisons/hub";
import { ErreurOutil, ErreurOutilStatut } from "@/lib/mcp/erreur";
import type { ContexteOutil } from "@/lib/mcp/outils";
import { prisma } from "@/lib/prisma";

import { peutExporter } from "./export";
import { extractionCourante, QUOTA_EXTRACTION_JOUR, RefusExtraction, reserverExport, resteAujourdhui } from "./extraction";
import { cheminSegment } from "./lien-segment";
import { contactMail, nomsAffiches, PAGE_MAIL } from "./liaisons";
import { NAF_LIBELLES } from "./naf";
import { sansCoordonnees } from "./proposer-segments";
import * as seg from "./segments";
import { sourceMarche, type LigneExtraite } from "./source";

export const GRATUIT_PAR_JOUR = 30;
const ECHANTILLON = 5;

/** Réseau des tests : le faux Hub et le faux Mail. En prod, `fetch`. */
export const reseau: { fetchImpl?: typeof fetch } = {};

export const onboardingMailOuvert = (env: NodeJS.ProcessEnv = process.env) => !!env.ATLAS_ONBOARDING_MAIL?.trim();
const cleGratuit = (tenantId: string) => `onboarding-mail:${tenantId}`;
const MESSAGE_AUTORISATION = "autorisation_absente : le lancement passe par le Hub, qui joint l'autorisation de la personne (subject_grant absent).";
const MESSAGE_JOUR = (plafond: number) => `Quota du jour atteint : ${plafond} contacts envoyés vers Mail aujourd'hui pour cet espace. Reprenez après minuit (heure de Paris).`;

/** Les refus des couches basses deviennent des erreurs d'outil lisibles, avec leur statut. */
function lisible(e: unknown): never {
  if (e instanceof RefusLiaison) throw new ErreurOutilStatut(e.code === "autorisation_absente" ? `autorisation_absente : ${e.message}` : e.message, e.statut, e.code);
  if (e instanceof RefusExtraction) throw new ErreurOutilStatut(e.message, /quota/i.test(e.message) ? 429 : 400);
  if (e instanceof seg.Introuvable || e instanceof seg.Refus) throw new ErreurOutil(e.message);
  throw e;
}

/** Dit qu'il a été supprimé plutôt que « introuvable » : une campagne du Hub sait alors quoi montrer, et reprend s'il est restauré. */
async function refuserSupprime(tenantId: string, segmentId: string) {
  const s = await prisma.atlasSegment.findFirst({ where: { id: segmentId, tenantId }, select: { deletedAt: true } });
  if (s?.deletedAt) throw new ErreurOutilStatut("segment_supprime : ce segment a été supprimé, plus rien n'est versé. Restaurez-le pour reprendre.", 409, "segment_supprime");
}

/**
 * Fermé : l'IA reçoit de quoi dépanner la personne, jamais une impasse (un client en plan max bloqué le 30/12/2026, alors que le bouton de
 * l'écran, lui, marche). Le plan gratuit n'a pas ce bouton : on ne l'y envoie pas.
 */
async function ferme(c: ContexteOutil, segmentId: string): Promise<never> {
  const t = await prisma.tenant.findUnique({ where: { id: c.ctx.tenantId }, select: { plan: true } });
  const suite = peutExporter(t?.plan)
    ? `${c.client ? " Utilisez envoyer_vers_mail avec ce segment_id et une liste de lister_listes_mail (ou creer_liste_mail). S'il refuse, la" : " La"} personne peut le faire elle-même maintenant : ouvrir ${urlSite()}${cheminSegment(segmentId)}, puis « Envoyer vers Mail ». Si le bouton manque, ouvrir d'abord Mail une fois depuis Veridian. Donnez-lui ce lien.`
    : " Le segment est gardé dans Atlas.";
  throw new ErreurOutilStatut(`segment_vers_mail n'est pas encore disponible.${suite}`, 404);
}

async function preparer(c: ContexteOutil, segmentId: string) {
  if (!onboardingMailOuvert()) await ferme(c, segmentId);
  const ecrit = !c.ctx.lectureSeule && (c.ctx.isAdmin || c.ctx.workspaces.some((w) => w.role !== "viewer"));
  if (!ecrit) throw new ErreurOutilStatut("Votre rôle est en lecture seule sur cet espace.", 403);
  const t = await prisma.tenant.findUnique({ where: { id: c.ctx.tenantId }, select: { plan: true, hubTenantId: true } });
  if (!t?.hubTenantId) throw new ErreurOutilStatut("Cet espace n'est relié à aucune organisation Veridian : ouvrez Atlas une fois depuis Veridian.", 409);
  return { hubTenantId: t.hubTenantId, payant: peutExporter(t.plan) };
}

async function resteDuJour(tenantId: string, payant: boolean): Promise<{ reste: number; plafond: number }> {
  if (payant) return { reste: await resteAujourdhui(tenantId), plafond: QUOTA_EXTRACTION_JOUR };
  const utilises = await lireCompteur(cleGratuit(tenantId), await minuitParis());
  return { reste: Math.max(0, GRATUIT_PAR_JOUR - utilises), plafond: GRATUIT_PAR_JOUR };
}

const appelant = (c: ContexteOutil) => ({ tenantId: c.ctx.tenantId, userId: c.ctx.userId, client: null, canal: "liaison" as const });

/**
 * Ce que la liste figée a encore à verser. `restant` compte tout le segment ; `epuise` : plus rien à prendre. Les deux ne se contredisent qu'au-delà
 * de 5 000 entreprises (plafond de la liste figée, les mieux classées) : il faut alors une cible plus serrée.
 */
async function aVerser(tenantId: string, e: { sirens: string[]; totalSegment: number }) {
  const siren = { in: e.sirens };
  const [verses, membres] = e.sirens.length
    ? await Promise.all([
        prisma.atlasVerseMail.findMany({ where: { tenantId, siren }, select: { siren: true } }),
        prisma.atlasListeMailMembre.findMany({ where: { reliee: { tenantId }, siren }, select: { siren: true } }),
      ])
    : [[], []];
  const deja = new Set([...verses, ...membres].map((x) => x.siren));
  const sirens = e.sirens.filter((s) => !deja.has(s));
  const restant = sirens.length + Math.max(0, e.totalSegment - e.sirens.length);
  return { sirens, restant, epuise: sirens.length === 0 };
}
const noterVerses = (tenantId: string, segmentId: string, sirens: string[]) => prisma.atlasVerseMail.createMany({ data: sirens.map((siren) => ({ tenantId, siren, segmentId })), skipDuplicates: true });

// ---------------------------------------------------------------- 1. simuler

export async function simuler(c: ContexteOutil, segmentId: string) {
  try {
    const { payant } = await preparer(c, segmentId);
    await refuserSupprime(c.ctx.tenantId, segmentId);
    const s = await seg.lireSegment(c.ctx.tenantId, segmentId);
    const e = await extractionCourante(appelant(c), segmentId);
    const { reste, plafond } = await resteDuJour(c.ctx.tenantId, payant);
    const { sirens, restant, epuise } = await aVerser(c.ctx.tenantId, e);
    const nombre = sirens.length;
    // Ni email ni téléphone : nom, commune, NAF, construits champ par champ (la source en lit d'autres).
    const lues = nombre ? await sourceMarche().extraire(sirens.slice(0, 3 * ECHANTILLON)) : [];
    const echantillon = lues.slice(0, ECHANTILLON).map((l) => ({ nom: l.raison_sociale, commune: l.commune, naf: l.naf ? { code: l.naf, libelle: NAF_LIBELLES[l.naf] ?? l.naf } : null }));
    return sansCoordonnees({
      liste_figee_id: e.id,
      segment: s.nom,
      nombre,
      restant,
      epuise,
      partiront_aujourd_hui: Math.min(nombre, reste),
      reste_aujourd_hui: reste,
      plafond_par_jour: plafond,
      echantillon,
      expire_le: e.expireLe.toISOString(),
      ...(nombre === 0 ? { avertissement: restant ? "Les 5 000 entreprises les mieux classées de ce segment ont déjà été versées dans Mail : proposez une cible plus serrée." : e.sirens.length ? "Toutes les entreprises de ce segment ont déjà été versées dans Mail : proposez une autre cible." : "Aucune entreprise envoyable dans ce segment : élargissez-le avant d'envoyer." } : {}),
      ...(reste === 0 ? { avertissement: MESSAGE_JOUR(plafond) } : {}),
      suite: nombre ? "Pour lancer : l'outil de lancement du Hub, ou segment_vers_mail avec segment_id et confirmer = liste_figee_id, appelé par le Hub. Rien n'est envoyé par cette simulation." : "Rien à envoyer.",
    });
  } catch (e) {
    return lisible(e);
  }
}

// ---------------------------------------------------------------- 2. confirmer

/** La même chaque jour : une séquence branchée dessus voit aussi les suivantes. */
const idListe = (tenantId: string, segmentId: string) => `atlas${createHash("sha256").update(`${tenantId}:${segmentId}`).digest("hex").slice(0, 20)}`;
const nombre = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : 0);

/** Un appel à Mail avec le jeton de la confirmation (obtenu une fois, jamais gardé au-delà de l'appel de l'outil). */
const mail = (jeton: { jeton: string; url: string }, action: string, corps: Record<string, unknown>, cle: string) => appelerMail(jeton, action, corps, cle, { fetchImpl: reseau.fetchImpl });

/** Un contact par adresse, sans trace de casse : la liste figée peut compter deux sociétés sur la même boîte. */
export function dedoublonner<T extends { email: string }>(lignes: readonly T[]): T[] {
  const vus = new Set<string>();
  return lignes.filter((l) => {
    const k = l.email.trim().toLowerCase();
    if (!k || vus.has(k)) return false;
    vus.add(k);
    return true;
  });
}

export async function confirmer(c: ContexteOutil, segmentId: string, figee: string, grant: string | undefined, auPlus?: number) {
  try {
    const { hubTenantId, payant } = await preparer(c, segmentId);
    if (!grant) throw new ErreurOutilStatut(MESSAGE_AUTORISATION, 403, "autorisation_absente");
    await refuserSupprime(c.ctx.tenantId, segmentId);
    const e = await prisma.atlasExtraction.findFirst({ where: { id: figee, tenantId: c.ctx.tenantId, segmentId } });
    if (!e || e.expireLe < new Date()) throw new ErreurOutil("Liste figée introuvable ou expirée : refaites d'abord la simulation (simuler = true).");
    const s = await seg.lireSegment(c.ctx.tenantId, segmentId);
    const tenantId = c.ctx.tenantId;
    const geste = { tenantId, userId: c.ctx.userId, geste: e.id, cible: "notifuse" as const };

    return await uneFois({ ...geste, etape: "onboarding", reference: segmentId }, async () => {
      const avant = await aVerser(tenantId, e);
      if (avant.epuise) return { liste: null, recus: 0, crees: 0, existants: 0, ecartes: {}, envoyes: 0, nombre_liste_figee: e.sirens.length, restant: avant.restant, epuise: true, reste_aujourd_hui: (await resteDuJour(tenantId, payant)).reste };
      // 1. Le quota d'abord, avant d'user l'autorisation du client auprès du Hub : un refus n'en consomme aucune.
      const jour = await minuitParis();
      const { reste, plafond } = await resteDuJour(tenantId, payant);
      if (reste <= 0) throw new ErreurOutilStatut(MESSAGE_JOUR(plafond), 429);
      // Le lot se fige à part : un rejeu après une panne reprend les mêmes, même si une partie est déjà notée versée.
      const lot = (await uneFois({ ...geste, etape: "onboarding:lot", reference: segmentId }, async () => ({ sirens: avant.sirens.slice(0, Math.min(reste, auPlus ?? reste)) }))).sirens;
      let export_: Awaited<ReturnType<typeof reserverExport>> | null = null;
      if (payant) {
        export_ = await reserverExport({ ...appelant(c), format: "onboarding-mail", segmentId, segmentVersion: s.version }, lot.length);
        if (export_.taille < lot.length) {
          await export_.annuler();
          throw new ErreurOutilStatut(MESSAGE_JOUR(plafond), 429);
        }
      } else if (lot.length && !(await consommer(cleGratuit(tenantId), jour, lot.length, GRATUIT_PAR_JOUR)).accepte) throw new ErreurOutilStatut(MESSAGE_JOUR(plafond), 429);
      try {
        // 2. Un échange par appel à Mail (Hub, 25/12 : le jeton de 120 s est à usage unique et lié à une seule action).
        // La poignée de 15 min du clic « Lancer » couvre tous les échanges. Le premier part avant toute lecture : refusé ou
        // autre espace, rien n'est lu ni importé. Un import rejoué prend un échange neuf, jamais le même jeton.
        const jetonNeuf = () => jetonMailPourMcp(grant, hubTenantId, { fetchImpl: reseau.fetchImpl });
        let jetonListe: Awaited<ReturnType<typeof jetonNeuf>> | null = await jetonNeuf();

        // 3. Les contacts : le lot, relu maintenant (une fiche qui n'est plus envoyable n'y est plus).
        const lues: LigneExtraite[] = [];
        for (let i = 0; i < lot.length; i += PAGE_MAIL) lues.push(...(await sourceMarche().extraire(lot.slice(i, i + PAGE_MAIL))));
        const contacts = dedoublonner(lues);
        if (!contacts.length) {
          if (export_) await export_.annuler();
          else if (lot.length) await rendre(cleGratuit(tenantId), jour, lot.length);
          return { liste: null, recus: 0, crees: 0, existants: 0, ecartes: {}, envoyes: 0, nombre_liste_figee: e.sirens.length, restant: avant.restant, epuise: false, reste_aujourd_hui: (await resteDuJour(tenantId, payant)).reste };
        }

        // 4. La liste de Mail (idempotente : même identifiant pour le même segment), puis l'import par pages de 1 000.
        const listeId = idListe(tenantId, segmentId);
        const nom = `Atlas · ${s.nom}`.slice(0, 120);
        await uneFois({ ...geste, etape: "onboarding:liste", reference: listeId }, async () => {
          const j = jetonListe ?? (await jetonNeuf());
          jetonListe = null;
          await mail(j, "listes.creer", { id: listeId, name: nom }, `${e.id}:liste`);
          return { id: listeId, nom };
        });
        const total = { recus: 0, crees: 0, existants: 0, ecartes: {} as Record<string, number> };
        for (let i = 0; i < contacts.length; i += PAGE_MAIL) {
          const page = contacts.slice(i, i + PAGE_MAIL);
          const noms = await nomsAffiches(page);
          // Ni `allow_triggers` ni `existing` : Mail les fixe, un envoi depuis Atlas ne démarre aucune séquence.
          const r = await uneFois({ ...geste, etape: `onboarding:${i}`, reference: listeId }, async () => {
            const x = await mail(await jetonNeuf(), "contacts.importer", { contacts: page.map((l) => contactMail(l, s.nom, noms)), list_ids: [listeId], dry_run: false }, `${e.id}:${i}`);
            if (x.dry_run !== false) throw new RefusLiaison("reponse_invalide", "Réponse inattendue de Mail : vérifiez la liste avant de recommencer.", 502);
            const ecartes = Object.fromEntries(Object.entries((x.skipped ?? {}) as Record<string, unknown>).map(([k, v]) => [k.slice(0, 60), nombre(v)]).filter(([, v]) => v));
            return { recus: nombre(x.received), crees: nombre(x.created), existants: nombre(x.existing) + nombre(x.updated), ecartes };
          });
          // Écartées comprises : on avance, on ne les repropose pas.
          await noterVerses(tenantId, segmentId, page.map((l) => l.siren));
          total.recus += r.recus;
          total.crees += r.crees;
          total.existants += r.existants;
          for (const [k, v] of Object.entries(r.ecartes as Record<string, number>)) total.ecartes[k] = (total.ecartes[k] ?? 0) + v;
        }

        // Une seconde société sur la même boîte : Mail a déjà cette adresse.
        if (lues.length > contacts.length) await noterVerses(tenantId, segmentId, lues.map((l) => l.siren));

        // 5. Le compte juste : le plafond n'est débité que de ce que Mail a RÉELLEMENT créé (il écarte deux contacts d'un même domaine dans un lot, les existants, les désinscrits).
        if (export_) await export_.ajuster(lues.length);
        else {
          if (lot.length > total.crees) await rendre(cleGratuit(tenantId), jour, lot.length - total.crees);
          if (total.crees) await prisma.atlasExport.create({ data: { tenantId, userId: c.ctx.userId, client: null, canal: "liaison", format: "onboarding-mail", segmentId, segmentVersion: s.version, lignes: total.crees } });
        }
        const { restant, epuise } = await aVerser(tenantId, e);
        return { liste: { id: listeId, nom }, ...total, envoyes: contacts.length, nombre_liste_figee: e.sirens.length, restant, epuise, reste_aujourd_hui: (await resteDuJour(tenantId, payant)).reste };
      } catch (err) {
        if (export_) await export_.annuler().catch(() => undefined);
        else if (lot.length) await rendre(cleGratuit(tenantId), jour, lot.length).catch(() => undefined);
        throw err;
      }
    });
  } catch (e) {
    return lisible(e);
  }
}
