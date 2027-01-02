/**
 * Liste de Mail RELIÉE à un segment (VER-323 ; Robert, 01/01/2027 : « peaufiner dans prospection des segments »). Atlas retient les SIREN
 * qu'il a mis dans la liste ; l'écart avec le segment se calcule à la lecture (segment affiné ou données d'ODH changées), et un clic
 * l'applique. Ni tâche planifiée, ni mise à jour automatique : chaque clic sur un filtre enregistre une version du segment.
 *
 * SORTIES (réglage `ATLAS_LISTE_RETRAIT=1`, sinon elles se comptent seulement et l'écran le dit) :
 *  - « ne correspond plus aux filtres » attend le clic, comme les entrées ;
 *  - « ne se prospecte plus » (fermée, radiée, adresse morte) se retire seule à l'ouverture du segment (`nettoyerListe`), une fois.
 * Mail décide au moment du retrait et garde ce qui doit l'être (séquence en cours, désinscrit, mis ou remis par quelqu'un d'autre) : le motif est
 * retenu ici, pour ne pas le redemander sans fin. Une liste ne se vide jamais sans confirmation.
 * Aucun envoi ne part : même import que « Envoyer vers Mail », mêmes exclusions chez Mail, même quota de 5 000 lignes par jour.
 * Un segment n'a qu'une liste et une liste qu'un segment : à deux, chacun retirerait les contacts de l'autre.
 */
import { createHash } from "node:crypto";

import { Prisma } from "@prisma/client";

import { uneFois, EN_COURS_MAX_MS } from "@/lib/liaisons/envois";
import { RefusLiaison } from "@/lib/liaisons/erreurs";
import { prisma } from "@/lib/prisma";

import { jeter, listeGardee } from "./corbeille";
import { reserverExport } from "./extraction";
import { contactMail, importer, listesMail, nomsAffiches, PAGE_MAIL, preparer, retirer, type Appel, type Pret } from "./liaisons";
import * as seg from "./segments";
import { sourceMarche } from "./source";

/** Au-delà, l'écart ne se lit plus en entier : un segment coupé ferait passer des présents pour des sortis. */
export const LISTE_MAX = 20_000;
const LOT_LECTURE = 1000;
const ENTRE_PAGES_MS = 30_000;

export const listeRelieeOuverte = (env: NodeJS.ProcessEnv = process.env) => env.ATLAS_LISTE_RELIEE === "1";

export const retraitOuvert = (env: NodeJS.ProcessEnv = process.env) => env.ATLAS_LISTE_RETRAIT === "1";
/** Gardés le temps d'un envoi : redemandés au clic suivant. Tout autre motif est définitif. */
const PASSAGERS = new Set(["sequence_en_cours", "mail_en_file"]);

export type Bilan = { geste: string; entres: number; ecartes: Record<string, number>; sortis?: number; gardes?: Record<string, number> };
type Reliee = { id: string; segmentId: string; listeId: string; listeNom: string; majLe: Date | null; bilan: unknown; geste: string | null; gesteDepuis: Date | null };

function ouvrir() {
  if (!listeRelieeOuverte()) throw new RefusLiaison("eteinte", "La liste reliée n'est pas disponible sur votre espace.", 404);
}

const relieeDe = (tenantId: string, segmentId: string) => prisma.atlasListeMail.findFirst({ where: { tenantId, segmentId } });

const segmentTropGrand = () => new RefusLiaison("segment_trop_grand", `Ce segment compte plus de ${LISTE_MAX.toLocaleString("fr-FR")} entreprises contactables : resserrez-le pour le relier à une liste.`, 409);

/** Le segment tel qu'ODH le rend maintenant, comparé à ce qu'Atlas a mis dans la liste. */
async function ecart(tenantId: string, r: Reliee, geste?: string) {
  const [filtre, scoring, membres] = await Promise.all([
    seg.filtreEffectif(tenantId, r.segmentId),
    seg.scoringCourant(tenantId, r.segmentId),
    prisma.atlasListeMailMembre.findMany({ where: { relieeId: r.id }, select: { siren: true, garde: true, gardeGeste: true } }),
  ]);
  const actuel = await sourceMarche().sirensEnvoyables(filtre, scoring, LISTE_MAX);
  if (actuel.total > LISTE_MAX) throw segmentTropGrand();
  const dans = new Set(actuel.sirens);
  const mis = new Set(membres.map((m) => m.siren));
  const sortis = membres.filter((m) => !dans.has(m.siren));
  return {
    entrants: actuel.sirens.filter((s) => !mis.has(s)),
    // À demander : ni gardé pour de bon par Mail, ni déjà demandé par ce geste.
    sortants: sortis.filter((m) => !m.garde || (PASSAGERS.has(m.garde) && m.gardeGeste !== geste)).map((m) => m.siren),
    enEnvoi: sortis.filter((m) => m.garde && PASSAGERS.has(m.garde)).map((m) => m.siren),
    membres: mis.size,
  };
}

/** Parmi les sortants, ceux qu'ODH ne laisse plus prospecter (fermée, radiée, adresse morte) : les autres ont quitté le filtre. */
async function nonProspectables(sirens: readonly string[]): Promise<string[]> {
  const encore = new Set<string>();
  for (let i = 0; i < sirens.length; i += LOT_LECTURE) for (const s of await sourceMarche().encoreEnvoyables(sirens.slice(i, i + LOT_LECTURE))) encore.add(s);
  return sirens.filter((s) => !encore.has(s));
}

/** Demande un lot de retraits et en retient le sort : retiré, Atlas l'oublie (il reviendra s'il revient dans le segment) ; gardé, le motif reste. */
async function sortir(p: Pret, r: Reliee, sirens: readonly string[], geste: string, vider: boolean, motif: string) {
  const cle = `${geste}:sorties:${createHash("sha256").update(`${vider}:${sirens.join()}`).digest("hex").slice(0, 16)}`;
  const m = await retirer(p, r.listeId, sirens, vider, motif, cle);
  const gardes: Record<string, string[]> = {};
  for (const g of m.gardes) (gardes[g.motif] ??= []).push(g.siren);
  await prisma.$transaction([
    prisma.atlasListeMailMembre.deleteMany({ where: { relieeId: r.id, siren: { in: m.retires } } }),
    ...Object.entries(gardes).map(([garde, l]) => prisma.atlasListeMailMembre.updateMany({ where: { relieeId: r.id, siren: { in: l } }, data: { garde, gardeGeste: geste } })),
  ]);
  return { sortis: m.retires.length, gardes: Object.fromEntries(Object.entries(gardes).map(([k, l]) => [k, l.length])) };
}

const occupee = (r: Reliee) => !!r.geste && !!r.gesteDepuis && Date.now() - r.gesteDepuis.getTime() < EN_COURS_MAX_MS;

/** Ce que l'écran montre à l'ouverture du segment, et après chaque changement. Ne demande rien au Hub ni à Mail. */
export async function etatListe(a: Appel, e: { segmentId: string }) {
  ouvrir();
  const s = await seg.lireSegment(a.ctx.tenantId, e.segmentId);
  const r = await relieeDe(a.ctx.tenantId, s.id);
  if (!r) return { reliee: null };
  const x = await ecart(a.ctx.tenantId, r).catch((err) => {
    // La liste reste montrée (et déliable) même quand son segment a trop grandi.
    if (err instanceof RefusLiaison && err.code === "segment_trop_grand") return null;
    throw err;
  });
  const b = r.bilan as Bilan | null;
  return {
    reliee: {
      liste: { id: r.listeId, nom: r.listeNom },
      maj_le: r.majLe?.toISOString() ?? null,
      derniere: b ? { entres: b.entres, ecartes: b.ecartes, sortis: b.sortis ?? 0, gardes: b.gardes ?? {} } : null,
      en_cours: occupee(r),
      trop_grand: !x,
      membres: x?.membres ?? 0,
      a_ajouter: x?.entrants.length ?? 0,
      a_sortir: x?.sortants.length ?? 0,
      dont_non_prospectables: x?.sortants.length ? (await nonProspectables(x.sortants)).length : 0,
      en_envoi: x?.enEnvoi.length ?? 0,
      sorties_appliquees: retraitOuvert(),
    },
  };
}

/** Au-delà, l'aperçu se tait plutôt que de lire tout l'espace. */
const LISTES_APERCU_MAX = 8;
/**
 * Les listes qui attendent un clic, avec ce que ce clic changerait (`apercu_espace`, tableau de bord du Hub). Lecture seule : rien n'est
 * retiré, même ce qui partirait à l'ouverture du segment. Une mise à jour en cours ou un segment trop grand n'attendent aucun clic.
 * null : trop de listes pour le dire. Une lecture ratée lève : l'appelant dit « je ne sais pas », jamais « rien à faire ».
 */
export async function listesAMettreAJour(tenantId: string): Promise<{ segmentId: string; segmentNom: string; nombre: number }[] | null> {
  if (!listeRelieeOuverte()) return [];
  const listes = await prisma.atlasListeMail.findMany({ where: { tenantId, segment: { deletedAt: null } }, include: { segment: { select: { nom: true } } }, take: LISTES_APERCU_MAX + 1 });
  if (listes.length > LISTES_APERCU_MAX) return null;
  const lues = await Promise.all(
    listes
      .filter((r) => !occupee(r))
      .map(async (r) => {
        const x = await ecart(tenantId, r).catch((err) => {
          if (err instanceof RefusLiaison && err.code === "segment_trop_grand") return null;
          throw err;
        });
        return { segmentId: r.segmentId, segmentNom: r.segment.nom, nombre: x ? x.entrants.length + (retraitOuvert() ? x.sortants.length : 0) : 0 };
      }),
  );
  return lues.filter((l) => l.nombre > 0).sort((a, b) => b.nombre - a.nombre);
}

/** Change dès qu'une liste, sa mise à jour ou un filtre de l'espace change : ce qui a été calculé avant ne vaut plus. Une lecture rapide, sans ODH. */
export async function empreinteListes(tenantId: string): Promise<string> {
  const [listes, version] = await Promise.all([
    prisma.atlasListeMail.findMany({ where: { tenantId, segment: { deletedAt: null } }, select: { id: true, majLe: true, geste: true }, orderBy: { id: "asc" } }),
    prisma.atlasSegmentVersion.findFirst({ where: { segment: { tenantId } }, orderBy: { createdAt: "desc" }, select: { id: true } }),
  ]);
  return JSON.stringify([listes, version?.id ?? null]);
}

export async function relierListe(a: Appel, e: { segmentId: string; listeId: string }) {
  ouvrir();
  await preparer(a, "notifuse");
  const s = await seg.lireSegment(a.ctx.tenantId, e.segmentId);
  // La liste se vérifie chez Mail : elle existe, et n'y démarre aucune séquence.
  const l = (await listesMail(a)).listes.find((x) => x.id === e.listeId);
  if (!l) throw new RefusLiaison("liste_inconnue", "Cette liste n'existe plus dans Mail.", 409);
  if (l.sequence) throw new RefusLiaison("sequence", "Cette liste démarre une séquence d'envoi : choisissez une liste sans séquence. Rien n'a été écrit.", 409);
  const [filtre, scoring] = await Promise.all([seg.filtreEffectif(a.ctx.tenantId, s.id), seg.scoringCourant(a.ctx.tenantId, s.id)]);
  if ((await sourceMarche().sirensEnvoyables(filtre, scoring, 1)).total > LISTE_MAX) throw segmentTropGrand();
  try {
    await prisma.atlasListeMail.create({ data: { tenantId: a.ctx.tenantId, segmentId: s.id, listeId: l.id, listeNom: l.nom, userId: a.ctx.userId } });
  } catch (err) {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") throw err;
    const deja = await relieeDe(a.ctx.tenantId, s.id);
    // Deux clics, ou une réponse perdue : la même liaison n'est pas une erreur.
    if (deja?.listeId !== l.id) throw new RefusLiaison("deja_reliee", deja ? `Ce segment est déjà relié à la liste « ${deja.listeNom} ».` : "Cette liste est déjà reliée à un autre segment.", 409);
  }
  return etatListe(a, e);
}

/** Oublie le lien. Dans Mail, la liste et ses contacts ne bougent pas. */
export async function delierListe(a: Appel, e: { segmentId: string }) {
  ouvrir();
  const r = await relieeDe(a.ctx.tenantId, e.segmentId);
  if (r && occupee(r)) throw new RefusLiaison("en_cours", "Une mise à jour de cette liste est en cours.", 409, 5);
  if (!r) return { reliee: null };
  const { tenantId, userId } = a.ctx;
  // Le lien dit ce qu'Atlas a mis dans la liste : perdu, plus rien ne pourrait en sortir. La corbeille le garde 30 jours.
  const jete = await prisma.$transaction(
    async (tx) => {
      const l = await tx.atlasListeMail.findUnique({ where: { id: r.id }, include: { membres: { select: { siren: true, ajouteLe: true, garde: true } } } });
      if (!l || !(await tx.atlasListeMail.deleteMany({ where: { id: r.id, tenantId } })).count) return {};
      return jeter(tx, { tenantId, par: { id: a.client ? `ia:${a.client}` : userId, userId }, nature: "lien_mail", libelle: l.listeNom, nombre: l.membres.length, contenu: { liste: listeGardee(l) } });
    },
    { timeout: 30_000, maxWait: 10_000 },
  );
  return { reliee: null, ...jete };
}

/**
 * À l'ouverture du segment : retire seules les entreprises qui ne se prospectent plus (fermée, radiée, adresse morte). Une fois : retirées, Atlas
 * les oublie ; gardées par Mail, le motif est retenu et seul un clic les redemande. Un collègue est en train de mettre à jour : rien à faire ici.
 */
export async function nettoyerListe(a: Appel, e: { geste: string; segmentId: string }) {
  ouvrir();
  if (!retraitOuvert()) return { sortis: 0, gardes: {} };
  const p = await preparer(a, "notifuse");
  const { tenantId, userId } = a.ctx;
  const s = await seg.lireSegment(tenantId, e.segmentId);
  const r = await relieeDe(tenantId, s.id);
  if (!r) return { sortis: 0, gardes: {} };
  const pris = await prisma.atlasListeMail.updateMany({ where: { id: r.id, OR: [{ geste: null }, { gesteDepuis: { lt: new Date(Date.now() - EN_COURS_MAX_MS) } }] }, data: { geste: e.geste, gesteDepuis: new Date() } });
  if (!pris.count) return { sortis: 0, gardes: {} };
  try {
    return await uneFois({ tenantId, userId, geste: e.geste, etape: "liste-nettoyer", cible: "notifuse", reference: `${s.id}:${r.listeId}` }, async () => {
      const { sortants, enEnvoi } = await ecart(tenantId, r);
      const attend = new Set(enEnvoi);
      const morts = (await nonProspectables(sortants.filter((x) => !attend.has(x)))).slice(0, PAGE_MAIL);
      return morts.length ? sortir(p, r, morts, e.geste, false, "segment.retirer_non_prospectables") : { sortis: 0, gardes: {} };
    });
  } finally {
    await prisma.atlasListeMail.updateMany({ where: { id: r.id, geste: e.geste }, data: { geste: null, gesteDepuis: null } });
  }
}

/**
 * Une page (1 000 au plus) de la mise à jour : les entrées d'abord, puis les sorties. L'écran rappelle avec la page suivante, même geste, tant que `reste` n'est pas nul.
 * Le verrou porte sur la liste, pas sur la page : de deux personnes qui cliquent ensemble, une seule met à jour, jusqu'au bout.
 */
export async function mettreAJourListe(a: Appel, e: { geste: string; page: number; segmentId: string; vider?: boolean }) {
  ouvrir();
  const p = await preparer(a, "notifuse");
  const { tenantId, userId } = a.ctx;
  const s = await seg.lireSegment(tenantId, e.segmentId);
  const r = await relieeDe(tenantId, s.id);
  if (!r) throw new RefusLiaison("non_reliee", "Ce segment n'est plus relié à une liste de Mail.", 409);
  const pris = await prisma.atlasListeMail.updateMany({
    where: { id: r.id, OR: [{ geste: null }, { geste: e.geste }, { gesteDepuis: { lt: new Date(Date.now() - EN_COURS_MAX_MS) } }] },
    data: { geste: e.geste, gesteDepuis: new Date() },
  });
  if (!pris.count) throw new RefusLiaison("en_cours", "Une mise à jour de cette liste est déjà en cours.", 409, 5);
  const liberer = () => prisma.atlasListeMail.updateMany({ where: { id: r.id, geste: e.geste }, data: { geste: null, gesteDepuis: null } });

  const sortie = await uneFois({ tenantId, userId, geste: e.geste, etape: `liste-maj:${e.page}`, cible: "notifuse", reference: `${s.id}:${r.listeId}` }, async () => {
    try {
      const { entrants, sortants: tous } = await ecart(tenantId, r, e.geste);
      const sortants = retraitOuvert() ? tous : [];
      let ajoutes = 0;
      let demandes = 0;
      let ecartes: Record<string, number> = {};
      let sorties: { sortis: number; gardes: Record<string, number> } | null = null;
      let refuses = false;
      if (!entrants.length && sortants.length) {
        try {
          sorties = await sortir(p, r, sortants.slice(0, PAGE_MAIL), e.geste, !!e.vider, "segment.mettre_a_jour_liste");
        } catch (err) {
          // Le retrait a son propre lien au Hub, qu'un administrateur peut couper : les ajouts restent faits, et l'écran le dit.
          if (!(err instanceof RefusLiaison) || !["paire_eteinte", "paire_absente", "cible_absente"].includes(err.code)) throw err;
          refuses = true;
        }
      }
      if (entrants.length) {
        const quota = await reserverExport({ tenantId, userId, client: a.client ?? null, canal: "liaison", format: "notifuse-liste", segmentId: s.id, segmentVersion: s.version }, Math.min(PAGE_MAIL, entrants.length));
        try {
          const lot = entrants.slice(0, quota.taille);
          demandes = lot.length;
          const lues = await sourceMarche().extraire(lot);
          if (lues.length) {
            // La clé suit le contenu : une reprise du même lot est sans effet chez Mail, un lot différent n'est pas refusé.
            const cle = `${e.geste}:liste:${createHash("sha256").update(lues.map((l) => l.siren).join()).digest("hex").slice(0, 16)}`;
            const noms = await nomsAffiches(lues);
            const m = await importer(p, lues.map((l) => contactMail(l, s.nom, noms)), r.listeId, false, "segment.mettre_a_jour_liste", cle);
            ecartes = m.ecartes;
            ajoutes = Math.max(0, lues.length - Object.values(ecartes).reduce((x, n) => x + n, 0));
            // Écartés compris : ce que Mail a refusé (désinscrit, adresse morte) ne se repropose pas à chaque mise à jour.
            await prisma.atlasListeMailMembre.createMany({ data: lues.map((l) => ({ relieeId: r.id, siren: l.siren })), skipDuplicates: true });
          }
          await quota.ajuster(lues.length);
          // Rien de lisible dans tout un lot : s'arrêter plutôt que redemander le même sans fin.
          if (!lues.length) demandes = entrants.length;
        } catch (err) {
          await quota.annuler().catch(() => undefined);
          throw err;
        }
      }
      const avant = (await prisma.atlasListeMail.findUniqueOrThrow({ where: { id: r.id }, select: { bilan: true } })).bilan as Bilan | null;
      const bilan: Bilan = avant?.geste === e.geste ? { ...avant, ecartes: { ...avant.ecartes } } : { geste: e.geste, entres: 0, ecartes: {} };
      bilan.entres += ajoutes;
      for (const [k, v] of Object.entries(ecartes)) bilan.ecartes[k] = (bilan.ecartes[k] ?? 0) + v;
      bilan.sortis = (bilan.sortis ?? 0) + (sorties?.sortis ?? 0);
      bilan.gardes = { ...bilan.gardes };
      for (const [k, v] of Object.entries(sorties?.gardes ?? {})) bilan.gardes[k] = (bilan.gardes[k] ?? 0) + v;
      await prisma.atlasListeMail.update({ where: { id: r.id }, data: { majLe: new Date(), bilan } });
      const resteASortir = refuses ? 0 : sortants.length - (sorties ? Math.min(PAGE_MAIL, sortants.length) : 0);
      return { entres: bilan.entres, ecartes: bilan.ecartes, sortis: bilan.sortis, gardes: bilan.gardes, retrait_refuse: refuses, reste: entrants.length - demandes + resteASortir };
    } catch (err) {
      // Une panne rend la main : un collègue, ou le même clic, peut reprendre tout de suite.
      await liberer().catch(() => undefined);
      throw err;
    }
  });
  if (!sortie.reste) await liberer();
  // Entre deux pages : si l'écran a été fermé, la place se libère au bout de 30 s au lieu de bloquer tout le monde sept minutes.
  else await prisma.atlasListeMail.updateMany({ where: { id: r.id, geste: e.geste }, data: { gesteDepuis: new Date(Date.now() - EN_COURS_MAX_MS + ENTRE_PAGES_MS) } });
  return sortie;
}
