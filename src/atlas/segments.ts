/**
 * Dossiers, segments et scorings Atlas (pg-saas). Tout est borné au tenant : un id d'un autre
 * espace répond « introuvable ». Chaque changement de filtre ou de scoring crée une version, et
 * une version se restaure en en créant une nouvelle (l'historique ne se réécrit jamais).
 *
 * Un segment enfant hérite des conditions de toute sa chaîne de parents : le filtre effectif est
 * l'union de leurs conditions (toutes vraies à la fois).
 */
import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";

import { COLONNES_DEFAUT, CHAMP } from "./champs";
import { jeter, listeGardee, type Suppresseur } from "./corbeille";
import type { Reglages } from "./corbeille-retablir";
import { FiltreInvalide, FiltreSchema, ScoringSchema, compilerFiltre, type Filtre, type Scoring } from "./filtres";

export class Introuvable extends Error {}
/** Action refusée pour une raison que l'utilisateur ou l'IA peut corriger (message lisible). */
export class Refus extends Error {}

export type Auteur = { id: string; via: "interface" | "mcp"; userId?: string };
const PROFONDEUR_MAX = 8;
const DUREE = { timeout: 30_000, maxWait: 10_000 };

function valider(filtre: unknown): Filtre {
  compilerFiltre(filtre); // messages lisibles + même contrôle que la requête
  return FiltreSchema.parse(filtre ?? {});
}
function validerColonnes(colonnes: unknown): string[] {
  if (colonnes === undefined) return COLONNES_DEFAUT;
  if (!Array.isArray(colonnes) || colonnes.length > 25 || colonnes.some((c) => typeof c !== "string" || !CHAMP.has(c) || CHAMP.get(c)!.espace)) {
    throw new FiltreInvalide("colonnes : 25 ids du catalogue au plus (outil lister_champs)");
  }
  return colonnes as string[];
}

async function segmentDuTenant(tenantId: string, segmentId: string) {
  const s = await prisma.atlasSegment.findFirst({ where: { id: segmentId, tenantId, deletedAt: null } });
  if (!s) throw new Introuvable(`segment introuvable dans cet espace : ${segmentId}. lister_segments_atlas donne les siens, creer_segment en crée un.`);
  return s;
}

export async function listerArbre(tenantId: string) {
  const [dossiers, segments] = await Promise.all([
    prisma.atlasDossier.findMany({ where: { tenantId, deletedAt: null }, orderBy: { nom: "asc" } }),
    prisma.atlasSegment.findMany({
      where: { tenantId, deletedAt: null },
      orderBy: { nom: "asc" },
      include: { versions: { select: { numero: true }, orderBy: { numero: "desc" }, take: 1 }, scorings: { select: { numero: true }, orderBy: { numero: "desc" }, take: 1 } },
    }),
  ]);
  return {
    dossiers: dossiers.map((d) => ({ id: d.id, nom: d.nom, parent_id: d.parentId })),
    segments: segments.map((s) => ({
      id: s.id,
      nom: s.nom,
      dossier_id: s.dossierId,
      parent_id: s.parentId,
      version: s.versions[0]?.numero ?? 0,
      scoring: s.scorings[0]?.numero ?? null,
    })),
  };
}

export async function creerDossier(tenantId: string, nom: string, parentId?: string | null) {
  if (parentId && !(await prisma.atlasDossier.findFirst({ where: { id: parentId, tenantId, deletedAt: null } }))) {
    throw new Introuvable(`dossier parent introuvable : ${parentId}`);
  }
  const d = await prisma.atlasDossier.create({ data: { tenantId, nom: nom.trim().slice(0, 120), parentId: parentId ?? null } });
  return { id: d.id, nom: d.nom, parent_id: d.parentId };
}

async function dossierDuTenant(tenantId: string, dossierId: string) {
  const d = await prisma.atlasDossier.findFirst({ where: { id: dossierId, tenantId, deletedAt: null } });
  if (!d) throw new Introuvable(`dossier introuvable : ${dossierId}`);
  return d;
}

/** Une IA change un nom, des colonnes ou un rangement : l'ancien se retrouve dans la corbeille. Une personne, elle, voit ce qu'elle renomme. */
async function garderReglages(tx: Prisma.TransactionClient, tenantId: string, par: Auteur, e: Reglages & { libelle: string }) {
  const cles = (Object.keys(e.apres) as (keyof Reglages["apres"])[]).filter((k) => JSON.stringify(e.avant[k]) !== JSON.stringify(e.apres[k]));
  if (par.via !== "mcp" || !cles.length) return {};
  const garder = (x: Reglages["avant"]) => Object.fromEntries(cles.map((k) => [k, x[k] ?? null]));
  return jeter(tx, { tenantId, par, nature: "reglages", libelle: e.libelle, nombre: cles.length, contenu: { objet: e.objet, id: e.id, avant: garder(e.avant), apres: garder(e.apres) } });
}

export async function renommerDossier(tenantId: string, dossierId: string, brut: string, par: Auteur) {
  const d = await dossierDuTenant(tenantId, dossierId);
  const nom = brut.trim().slice(0, 120);
  return prisma.$transaction(async (tx) => {
    await tx.atlasDossier.update({ where: { id: d.id }, data: { nom } });
    return { id: d.id, nom, ...(await garderReglages(tx, tenantId, par, { objet: "dossier", id: d.id, libelle: d.nom, avant: { nom: d.nom }, apres: { nom } })) };
  });
}

/**
 * Supprime un dossier (marquage). Ses marchés et sous-dossiers ne disparaissent jamais avec lui : ils
 * remontent d'un niveau (dans le dossier parent, ou « sans dossier »).
 */
export async function supprimerDossier(tenantId: string, dossierId: string, par: Suppresseur) {
  const d = await dossierDuTenant(tenantId, dossierId);
  return prisma.$transaction(async (tx) => {
    const marches = await tx.atlasSegment.findMany({ where: { tenantId, dossierId: d.id, deletedAt: null }, select: { id: true } });
    for (const m of marches) await tx.atlasSegment.update({ where: { id: m.id }, data: { dossierId: d.parentId } });
    const sous = await tx.atlasDossier.findMany({ where: { tenantId, parentId: d.id, deletedAt: null }, select: { id: true } });
    for (const x of sous) await tx.atlasDossier.update({ where: { id: x.id }, data: { parentId: d.parentId } });
    await tx.atlasDossier.update({ where: { id: d.id }, data: { deletedAt: new Date() } });
    const jete = await jeter(tx, { tenantId, par, nature: "dossier", libelle: d.nom, nombre: 1, contenu: { dossier_id: d.id, parent_id: d.parentId, segments: marches.map((m) => m.id), sous: sous.map((x) => x.id) } });
    return { id: d.id, supprime: true, marches_remontes: marches.length, sous_dossiers_remontes: sous.length, ...jete };
  }, DUREE);
}

export async function creerSegment(
  tenantId: string,
  a: { nom: string; dossierId?: string | null; parentId?: string | null; filtre?: unknown; colonnes?: unknown; note?: string },
  auteur: Auteur,
) {
  const filtre = valider(a.filtre);
  const colonnes = validerColonnes(a.colonnes);
  if (a.dossierId && !(await prisma.atlasDossier.findFirst({ where: { id: a.dossierId, tenantId, deletedAt: null } }))) {
    throw new Introuvable(`dossier introuvable : ${a.dossierId}`);
  }
  if (a.parentId) await segmentDuTenant(tenantId, a.parentId);
  const s = await prisma.atlasSegment.create({
    data: {
      tenantId,
      nom: a.nom.trim().slice(0, 120),
      dossierId: a.dossierId ?? null,
      parentId: a.parentId ?? null,
      colonnes,
      versions: { create: { numero: 1, filtre, auteur: auteur.id, via: auteur.via, note: a.note ?? null } },
    },
  });
  return { id: s.id, nom: s.nom, version: 1 };
}

/** Nouvelle version du filtre (et/ou renommage, colonnes). Ne crée une version que si le filtre change. */
export async function modifierSegment(
  tenantId: string,
  segmentId: string,
  a: { nom?: string; filtre?: unknown; colonnes?: unknown; note?: string; dossierId?: string | null },
  auteur: Auteur,
) {
  const s = await segmentDuTenant(tenantId, segmentId);
  // Un filtre refusé ne laisse pas un segment déjà renommé.
  const filtre = a.filtre === undefined ? undefined : valider(a.filtre);
  const data: { nom?: string; colonnes?: string[]; dossierId?: string | null } = {};
  if (a.nom) data.nom = a.nom.trim().slice(0, 120);
  // Déplacer : seul un marché se range dans un dossier (une cible suit son marché) ; null = sans dossier.
  if (a.dossierId !== undefined) {
    if (s.parentId) throw new Refus("Une cible suit son marché : déplacez le marché.");
    if (a.dossierId && !(await prisma.atlasDossier.findFirst({ where: { id: a.dossierId, tenantId, deletedAt: null } }))) {
      throw new Introuvable(`dossier introuvable : ${a.dossierId}`);
    }
    data.dossierId = a.dossierId;
  }
  if (a.colonnes !== undefined) data.colonnes = validerColonnes(a.colonnes);
  const jete = await prisma.$transaction(async (tx) => {
    if (Object.keys(data).length) await tx.atlasSegment.update({ where: { id: s.id }, data });
    return garderReglages(tx, tenantId, auteur, { objet: "segment", id: s.id, libelle: s.nom, avant: s as Reglages["avant"], apres: data });
  });
  if (filtre === undefined) return { id: s.id, version: (await versionCourante(s.id)).numero, ...jete };
  return prisma.$transaction(async (tx) => {
    const der = await tx.atlasSegmentVersion.findFirst({ where: { segmentId: s.id }, orderBy: { numero: "desc" } });
    const numero = (der?.numero ?? 0) + 1;
    await tx.atlasSegmentVersion.create({ data: { segmentId: s.id, numero, filtre, auteur: auteur.id, via: auteur.via, note: a.note ?? null } });
    return { id: s.id, version: numero, ...jete };
  });
}

async function versionCourante(segmentId: string) {
  const v = await prisma.atlasSegmentVersion.findFirst({ where: { segmentId }, orderBy: { numero: "desc" } });
  if (!v) throw new Introuvable("segment sans version");
  return v;
}

/** Filtre effectif : conditions du segment et de toute sa chaîne de parents. */
export async function filtreEffectif(tenantId: string, segmentId: string, version?: number): Promise<Filtre> {
  const conditions: Filtre["conditions"] = [];
  let inclureBloques = false;
  let courant: string | null = segmentId;
  for (let profondeur = 0; courant; profondeur++) {
    if (profondeur > PROFONDEUR_MAX) throw new FiltreInvalide("chaîne de segments parents trop profonde ou en boucle");
    const s = await segmentDuTenant(tenantId, courant);
    const v =
      profondeur === 0 && version !== undefined
        ? await prisma.atlasSegmentVersion.findUnique({ where: { segmentId_numero: { segmentId: s.id, numero: version } } })
        : await versionCourante(s.id);
    if (!v) throw new Introuvable(`version ${version} introuvable`);
    const f = FiltreSchema.parse(v.filtre);
    conditions.push(...f.conditions);
    if (profondeur === 0) inclureBloques = f.inclure_bloques;
    courant = s.parentId;
  }
  if (conditions.length > 40) throw new FiltreInvalide("plus de 40 conditions avec les segments parents");
  return { conditions, inclure_bloques: inclureBloques };
}

export async function lireSegment(tenantId: string, segmentId: string) {
  const s = await segmentDuTenant(tenantId, segmentId);
  const [v, sc] = await Promise.all([
    versionCourante(s.id),
    prisma.atlasScoringVersion.findFirst({ where: { segmentId: s.id }, orderBy: { numero: "desc" } }),
  ]);
  return {
    id: s.id,
    nom: s.nom,
    dossier_id: s.dossierId,
    parent_id: s.parentId,
    colonnes: s.colonnes as string[],
    version: v.numero,
    filtre: v.filtre as Filtre,
    scoring: sc ? { version: sc.numero, criteres: (sc.criteres as Scoring).criteres } : null,
  };
}

export async function historique(tenantId: string, segmentId: string) {
  const s = await segmentDuTenant(tenantId, segmentId);
  const [versions, scorings] = await Promise.all([
    prisma.atlasSegmentVersion.findMany({ where: { segmentId: s.id }, orderBy: { numero: "desc" }, take: 50 }),
    prisma.atlasScoringVersion.findMany({ where: { segmentId: s.id }, orderBy: { numero: "desc" }, take: 50 }),
  ]);
  const noms = await nomsAuteurs([...versions, ...scorings].map((v) => v.auteur));
  const ligne = (v: { numero: number; auteur: string; via: string; note: string | null; createdAt: Date }) => ({
    version: v.numero,
    auteur: v.auteur,
    auteur_nom: noms.get(v.auteur) ?? null,
    via: v.via,
    note: v.note,
    date: v.createdAt.toISOString(),
  });
  return { filtre: versions.map((v) => ({ ...ligne(v), filtre: v.filtre })), scoring: scorings.map((v) => ({ ...ligne(v), criteres: v.criteres })) };
}

/** Restaure une version du filtre en créant une nouvelle version identique. */
export async function restaurerVersion(tenantId: string, segmentId: string, numero: number, auteur: Auteur) {
  const s = await segmentDuTenant(tenantId, segmentId);
  const v = await prisma.atlasSegmentVersion.findUnique({ where: { segmentId_numero: { segmentId: s.id, numero } } });
  if (!v) throw new Introuvable(`version ${numero} introuvable`);
  return modifierSegment(tenantId, s.id, { filtre: v.filtre, note: `restauration de la v${numero}` }, auteur);
}

export async function definirScoring(tenantId: string, segmentId: string, scoring: unknown, note: string | undefined, auteur: Auteur) {
  const s = await segmentDuTenant(tenantId, segmentId);
  compilerFiltre({}, scoring); // messages lisibles
  const criteres = ScoringSchema.parse(scoring);
  return prisma.$transaction(async (tx) => {
    const der = await tx.atlasScoringVersion.findFirst({ where: { segmentId: s.id }, orderBy: { numero: "desc" } });
    const numero = (der?.numero ?? 0) + 1;
    await tx.atlasScoringVersion.create({ data: { segmentId: s.id, numero, criteres, auteur: auteur.id, via: auteur.via, note: note ?? null } });
    return { id: s.id, scoring: numero };
  });
}

export async function scoringCourant(tenantId: string, segmentId: string, version?: number): Promise<Scoring | null> {
  const s = await segmentDuTenant(tenantId, segmentId);
  const v = version
    ? await prisma.atlasScoringVersion.findUnique({ where: { segmentId_numero: { segmentId: s.id, numero: version } } })
    : await prisma.atlasScoringVersion.findFirst({ where: { segmentId: s.id }, orderBy: { numero: "desc" } });
  if (version && !v) throw new Introuvable(`scoring v${version} introuvable`);
  return v ? ScoringSchema.parse(v.criteres) : null;
}

/**
 * Supprime un segment (marquage `deleted_at`, ses versions restent en base). Un marché qui a des cibles
 * n'est supprimé avec elles que sur demande explicite : jamais de cibles orphelines en silence.
 */
export async function supprimerSegment(tenantId: string, segmentId: string, avecCibles: boolean, par: Suppresseur) {
  const s = await segmentDuTenant(tenantId, segmentId);
  const descendants: string[] = [];
  let niveau = [s.id];
  for (let i = 0; i < PROFONDEUR_MAX && niveau.length; i++) {
    const enfants = await prisma.atlasSegment.findMany({ where: { tenantId, parentId: { in: niveau }, deletedAt: null }, select: { id: true } });
    niveau = enfants.map((e) => e.id);
    descendants.push(...niveau);
  }
  if (descendants.length && !avecCibles) {
    throw new Refus(`« ${s.nom} » a ${descendants.length} cible${descendants.length > 1 ? "s" : ""} : confirmez la suppression avec ses cibles (avec_cibles).`);
  }
  const quand = new Date();
  const ids = [s.id, ...descendants];
  return prisma.$transaction(async (tx) => {
    // Le lien vers Mail part avec le segment : sa liste redevient libre. Chez Mail, rien ne bouge. La corbeille le garde, avec ce qu'Atlas y a mis.
    const ou = { tenantId, segmentId: { in: ids } };
    const listes = await tx.atlasListeMail.findMany({ where: ou, include: { membres: { select: { siren: true, ajouteLe: true, garde: true } } } });
    await tx.atlasListeMail.deleteMany({ where: ou });
    for (const id of ids) await tx.atlasSegment.update({ where: { id }, data: { deletedAt: quand } });
    const gardees = listes.map(listeGardee);
    const jete = await jeter(tx, { tenantId, par, nature: "segment", libelle: s.nom, nombre: ids.length, contenu: { segments: ids, listes: gardees } });
    return { id: s.id, supprime: true, cibles_supprimees: descendants.length, ...jete };
  }, DUREE);
}

// ---- Dossier de travail : entreprises épinglées (par espace) ----

export async function listerEpingles(tenantId: string) {
  const l = await prisma.atlasEpingle.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: 500 });
  const noms = await nomsAuteurs(l.map((e) => e.auteur));
  return l.map((e) => ({ siren: e.siren, nom: e.nom, note: e.note, auteur: e.auteur, auteur_nom: noms.get(e.auteur) ?? null, via: e.via, date: e.createdAt.toISOString() }));
}

export async function epingler(tenantId: string, a: { siren: string; nom: string; note?: string }, auteur: Auteur) {
  if (!/^\d{9}$/.test(a.siren)) throw new FiltreInvalide("SIREN à 9 chiffres");
  return prisma.$transaction(async (tx) => {
    const avant = await tx.atlasEpingle.findUnique({ where: { tenantId_siren: { tenantId, siren: a.siren } } });
    const e = await tx.atlasEpingle.upsert({
      where: { tenantId_siren: { tenantId, siren: a.siren } },
      update: { note: a.note ?? undefined },
      create: { tenantId, siren: a.siren, nom: a.nom.slice(0, 200), note: a.note ?? null, auteur: auteur.id, via: auteur.via },
    });
    // Une note remplacée se retrouve, comme une note supprimée.
    const jete = avant?.note && a.note !== undefined && a.note !== avant.note ? await jeter(tx, { tenantId, par: auteur, nature: "note", libelle: avant.nom, nombre: 1, contenu: { siren: a.siren, avant: avant.note, apres: a.note } }) : {};
    return { siren: e.siren, epingle: true, ...jete };
  }, DUREE);
}

export async function retirerEpingle(tenantId: string, siren: string, par: Suppresseur) {
  return prisma.$transaction(async (tx) => {
    const e = await tx.atlasEpingle.findFirst({ where: { tenantId, siren } });
    if (!e || !(await tx.atlasEpingle.deleteMany({ where: { tenantId, siren } })).count) throw new Introuvable(`aucune épingle pour ${siren}`);
    return { siren, epingle: false, ...(await jeter(tx, { tenantId, par, nature: "epingle", libelle: e.nom, nombre: 1, contenu: { siren, nom: e.nom, note: e.note, auteur: e.auteur, via: e.via, le: e.createdAt.toISOString() } })) };
  }, DUREE);
}

const UUID_AUTEUR = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Qui a fait quoi (VER-252) : nom d'un auteur humain, sinon le début de son adresse. Les IA gardent leur propre libellé. */
export async function nomsAuteurs(auteurs: readonly string[]): Promise<Map<string, string>> {
  const ids = [...new Set(auteurs)].filter((a) => UUID_AUTEUR.test(a));
  if (!ids.length) return new Map();
  const l = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } });
  return new Map(l.map((u) => [u.id, u.name?.trim() || u.email.split("@")[0]]));
}
