/**
 * `segment_vers_mail` : l'étape « envoi » de l'onboarding IA du freemium (Robert, 25/12 ; veridian-hub/docs/ONBOARDING-IA.md).
 * Deux temps, comme le bouton « Envoyer vers Mail » de l'écran (liaisons.ts) :
 *  - `simuler` fige la liste des entreprises ENVOYABLES du segment (`email_envoyable = 1 AND deliverable = 1`, même liste que
 *    l'extraction) et rend son identifiant, le nombre, ce qui partira aujourd'hui et 5 lignes sans coordonnée ;
 *  - `confirmer` importe exactement cette liste figée dans une liste de Mail du même espace (créée au besoin).
 *
 * Plafonds : plan gratuit, 30 contacts par jour et par espace (compté en base, `consommer`, minuit de Paris). Plan payant : les
 * 5 000 de l'extraction, inchangés. La règle « export réservé au payant » ne bouge nulle part ailleurs : ni l'export, ni
 * extraire_segment, ni les boutons CRM et Mail de l'écran ne s'ouvrent au gratuit ; seul ce chemin passe, dans les 30 du jour.
 *
 * Pas de session ici : le Hub émet au clic « Lancer » une poignée courte (`subject_grant`) que l'appel apporte ; un seul échange
 * (`jetonMailPourMcp`) en tire un jeton Mail de 120 s. La poignée n'est ni gardée ni journalisée. Drapeau `ATLAS_ONBOARDING_MAIL` : vide, « pas encore disponible » (404). Un geste = l'identifiant de la liste figée :
 * rejoué, le premier résultat ; deux appels simultanés, un seul travaille (atlas_envois).
 */
import { createHash } from "node:crypto";

import { consommer, lireCompteur, minuitParis, rendre } from "@/lib/compteurs";
import { appelerMail } from "@/lib/liaisons/action";
import { uneFois } from "@/lib/liaisons/envois";
import { RefusLiaison } from "@/lib/liaisons/erreurs";
import { jetonMailPourMcp } from "@/lib/liaisons/hub";
import { ErreurOutil, ErreurOutilStatut } from "@/lib/mcp/erreur";
import type { ContexteOutil } from "@/lib/mcp/outils";
import { prisma } from "@/lib/prisma";

import { peutExporter } from "./export";
import { encoderCurseur, extraireSegment, extractionCourante, QUOTA_EXTRACTION_JOUR, RefusExtraction, resteAujourdhui } from "./extraction";
import { contactMail, PAGE_MAIL } from "./liaisons";
import { NAF_LIBELLES } from "./naf";
import { sansCoordonnees } from "./proposer-segments";
import * as seg from "./segments";
import { sourceMarche, type LigneExtraite } from "./source";

export const GRATUIT_PAR_JOUR = 30;
/** Pages de 1 000 d'un plan payant lues par une confirmation (5 000 : le quota du jour). */
const PAGES_MAX = 5;
const ECHANTILLON = 5;

/** Réseau des tests : le faux Hub et le faux Mail. En prod, `fetch`. */
export const reseau: { fetchImpl?: typeof fetch } = {};

export const onboardingMailOuvert = (env: NodeJS.ProcessEnv = process.env) => !!env.ATLAS_ONBOARDING_MAIL?.trim();
const cleGratuit = (tenantId: string) => `onboarding-mail:${tenantId}`;
const MESSAGE_AUTORISATION = "autorisation_absente : Lancement non validé par le client (subject_grant absent).";
const MESSAGE_JOUR = (plafond: number) => `Quota du jour atteint : ${plafond} contacts envoyés vers Mail aujourd'hui pour cet espace. Reprenez après minuit (heure de Paris).`;

/** Les refus des couches basses deviennent des erreurs d'outil lisibles, avec leur statut. */
function lisible(e: unknown): never {
  if (e instanceof RefusLiaison) throw new ErreurOutilStatut(e.code === "autorisation_absente" ? `autorisation_absente : ${e.message}` : e.message, e.statut, e.code);
  if (e instanceof RefusExtraction) throw new ErreurOutilStatut(e.message, /quota/i.test(e.message) ? 429 : 400);
  if (e instanceof seg.Introuvable || e instanceof seg.Refus) throw new ErreurOutil(e.message);
  throw e;
}

async function preparer(c: ContexteOutil) {
  if (!onboardingMailOuvert()) throw new ErreurOutilStatut("segment_vers_mail n'est pas encore disponible.", 404);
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

// ---------------------------------------------------------------- 1. simuler

export async function simuler(c: ContexteOutil, segmentId: string) {
  try {
    const { payant } = await preparer(c);
    const s = await seg.lireSegment(c.ctx.tenantId, segmentId);
    const e = await extractionCourante(appelant(c), segmentId);
    const { reste, plafond } = await resteDuJour(c.ctx.tenantId, payant);
    const nombre = e.sirens.length;
    // Ni email ni téléphone : nom, commune, NAF, construits champ par champ (la source en lit d'autres).
    const lues = nombre ? await sourceMarche().extraire(e.sirens.slice(0, 3 * ECHANTILLON)) : [];
    const echantillon = lues.slice(0, ECHANTILLON).map((l) => ({ nom: l.raison_sociale, commune: l.commune, naf: l.naf ? { code: l.naf, libelle: NAF_LIBELLES[l.naf] ?? l.naf } : null }));
    return sansCoordonnees({
      liste_figee_id: e.id,
      segment: s.nom,
      nombre,
      partiront_aujourd_hui: Math.min(nombre, reste),
      reste_aujourd_hui: reste,
      plafond_par_jour: plafond,
      echantillon,
      expire_le: e.expireLe.toISOString(),
      ...(nombre === 0 ? { avertissement: "Aucune entreprise envoyable dans ce segment : élargissez-le avant d'envoyer." } : {}),
      ...(reste === 0 ? { avertissement: MESSAGE_JOUR(plafond) } : {}),
      suite: nombre ? "Après validation du lancement par le client : segment_vers_mail avec segment_id et confirmer = liste_figee_id. Rien n'est envoyé par cette simulation." : "Rien à envoyer.",
    });
  } catch (e) {
    return lisible(e);
  }
}

// ---------------------------------------------------------------- 2. confirmer

const idListe = (tenantId: string, figee: string) => `atlas${createHash("sha256").update(`${tenantId}:${figee}`).digest("hex").slice(0, 20)}`;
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

export async function confirmer(c: ContexteOutil, segmentId: string, figee: string, grant: string | undefined) {
  try {
    const { hubTenantId, payant } = await preparer(c);
    if (!grant) throw new ErreurOutilStatut(MESSAGE_AUTORISATION, 403, "autorisation_absente");
    const e = await prisma.atlasExtraction.findFirst({ where: { id: figee, tenantId: c.ctx.tenantId, segmentId } });
    if (!e || e.expireLe < new Date()) throw new ErreurOutil("Liste figée introuvable ou expirée : refaites d'abord la simulation (simuler = true).");
    const s = await seg.lireSegment(c.ctx.tenantId, segmentId);
    const tenantId = c.ctx.tenantId;
    const geste = { tenantId, userId: c.ctx.userId, geste: e.id, cible: "notifuse" as const };

    return await uneFois({ ...geste, etape: "onboarding", reference: segmentId }, async () => {
      // 1. Le quota d'abord, avant d'user l'autorisation du client auprès du Hub : un refus n'en consomme aucune.
      const jour = await minuitParis();
      let reserve = 0;
      if (!payant) {
        const { reste } = await resteDuJour(tenantId, false);
        if (reste <= 0) throw new ErreurOutilStatut(MESSAGE_JOUR(GRATUIT_PAR_JOUR), 429);
        reserve = Math.min(e.sirens.length, reste);
        if (reserve > 0 && !(await consommer(cleGratuit(tenantId), jour, reserve, GRATUIT_PAR_JOUR)).accepte) throw new ErreurOutilStatut(MESSAGE_JOUR(GRATUIT_PAR_JOUR), 429);
      }
      try {
        // 2. Un échange par appel à Mail (Hub, 25/12 : le jeton de 120 s est à usage unique et lié à une seule action).
        // La poignée de 15 min du clic « Lancer » couvre tous les échanges. Le premier part avant toute lecture : refusé ou
        // autre espace, rien n'est lu ni importé. Un import rejoué prend un échange neuf, jamais le même jeton.
        const jetonNeuf = () => jetonMailPourMcp(grant, hubTenantId, { fetchImpl: reseau.fetchImpl });
        let jetonListe: Awaited<ReturnType<typeof jetonNeuf>> | null = await jetonNeuf();

        // 3. Les contacts : la liste figée, relue maintenant (une fiche qui n'est plus envoyable n'y est plus).
        let lues: LigneExtraite[] = [];
        let reste_a_envoyer = 0;
        if (payant) {
          let curseur: string | null = encoderCurseur(e.id, 0);
          for (let i = 0; i < PAGES_MAX && curseur; i++) {
            const p = await extraireSegment(appelant(c), { segmentId, curseur, limite: PAGE_MAIL });
            lues.push(...p.lignes);
            curseur = p.curseur_suivant;
          }
          reste_a_envoyer = curseur ? e.sirens.length - lues.length : 0;
        } else {
          lues = await sourceMarche().extraire(e.sirens.slice(0, reserve));
        }
        const contacts = dedoublonner(lues);
        if (!contacts.length) return { liste: null, recus: 0, crees: 0, existants: 0, ecartes: {}, envoyes: 0, nombre_liste_figee: e.sirens.length, reste_aujourd_hui: (await resteDuJour(tenantId, payant)).reste };

        // 4. La liste de Mail (idempotente : même identifiant pour la même liste figée), puis l'import par pages de 1 000.
        const listeId = idListe(tenantId, e.id);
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
          // Ni `allow_triggers` ni `existing` : Mail les fixe, un envoi depuis Atlas ne démarre aucune séquence.
          const r = await uneFois({ ...geste, etape: `onboarding:${i}`, reference: listeId }, async () => {
            const x = await mail(await jetonNeuf(), "contacts.importer", { contacts: page.map((l) => contactMail(l, s.nom)), list_ids: [listeId], dry_run: false }, `${e.id}:${i}`);
            if (x.dry_run !== false) throw new RefusLiaison("reponse_invalide", "Réponse inattendue de Mail : vérifiez la liste avant de recommencer.", 502);
            const ecartes = Object.fromEntries(Object.entries((x.skipped ?? {}) as Record<string, unknown>).map(([k, v]) => [k.slice(0, 60), nombre(v)]).filter(([, v]) => v));
            return { recus: nombre(x.received), crees: nombre(x.created), existants: nombre(x.existing) + nombre(x.updated), ecartes };
          });
          total.recus += r.recus;
          total.crees += r.crees;
          total.existants += r.existants;
          for (const [k, v] of Object.entries(r.ecartes as Record<string, number>)) total.ecartes[k] = (total.ecartes[k] ?? 0) + v;
        }

        // 5. Le compte juste : le plafond n'est débité que de ce que Mail a RÉELLEMENT créé (il écarte deux contacts d'un même domaine dans un lot, les existants, les désinscrits).
        if (!payant) {
          if (reserve > total.crees) await rendre(cleGratuit(tenantId), jour, reserve - total.crees);
          if (total.crees) await prisma.atlasExport.create({ data: { tenantId, userId: c.ctx.userId, client: null, canal: "liaison", format: "onboarding-mail", segmentId, segmentVersion: s.version, lignes: total.crees } });
        }
        return { liste: { id: listeId, nom }, ...total, envoyes: contacts.length, nombre_liste_figee: e.sirens.length, ...(reste_a_envoyer ? { reste_a_envoyer } : {}), reste_aujourd_hui: (await resteDuJour(tenantId, payant)).reste };
      } catch (err) {
        if (!payant && reserve) await rendre(cleGratuit(tenantId), jour, reserve).catch(() => undefined);
        throw err;
      }
    });
  } catch (e) {
    return lisible(e);
  }
}
