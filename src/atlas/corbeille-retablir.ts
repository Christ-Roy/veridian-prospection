/** Lire la corbeille de l'espace et défaire une suppression (corbeille.ts). Rétablir deux fois ne fait rien de plus ; rien ne se rétablit à moitié. */
import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";

import { CLIENTS_MAX, oublierClients } from "./clients";
import { annulableJusquau, limiteCorbeille, type Nature, type Suppresseur } from "./corbeille";
import { Introuvable, nomsAuteurs, Refus } from "./segments";
import { VENTES_MAX } from "./ventes";

type Tx = Prisma.TransactionClient;
export type ListeGardee = { segmentId: string; listeId: string; listeNom: string; userId: string; creeLe: string; majLe: string | null; bilan: Prisma.JsonValue; membres: { siren: string; ajouteLe: string; garde: string | null }[] };
const LISTE_MAX = 100;

export async function listerCorbeille(tenantId: string) {
  const l = await prisma.atlasCorbeille.findMany({
    where: { tenantId, creeLe: { gte: limiteCorbeille() } },
    orderBy: { creeLe: "desc" },
    take: LISTE_MAX,
    select: { id: true, nature: true, libelle: true, nombre: true, auteur: true, userId: true, creeLe: true, retabliLe: true, retabliPar: true },
  });
  const noms = await nomsAuteurs(l.flatMap((x) => [x.auteur, x.userId ?? "", x.retabliPar ?? ""]));
  const ia = (a: string) => (a.startsWith("ia:") ? a.slice(3) : null);
  return {
    suppressions: l.map((x) => ({
      corbeille_id: x.id,
      nature: x.nature as Nature,
      nom: x.libelle,
      nombre: x.nombre,
      le: x.creeLe.toISOString(),
      par_ia: ia(x.auteur),
      par: noms.get(x.userId ?? x.auteur) ?? null,
      annulable_jusqu_au: annulableJusquau(x.creeLe),
      retabli_le: x.retabliLe?.toISOString() ?? null,
      retabli_par: x.retabliPar ? (ia(x.retabliPar) ?? noms.get(x.retabliPar) ?? null) : null,
    })),
  };
}

export async function annulerSuppression(tenantId: string, id: string, par: Suppresseur) {
  const r = await prisma.$transaction(
    async (tx) => {
      // Prise d'abord : deux clics en même temps, un seul rétablit. Un échec plus bas rend la ligne.
      const prise = await tx.atlasCorbeille.updateMany({ where: { id, tenantId, retabliLe: null, creeLe: { gte: limiteCorbeille() } }, data: { retabliLe: new Date(), retabliPar: par.id } });
      if (!prise.count) {
        const x = await tx.atlasCorbeille.findFirst({ where: { id, tenantId, creeLe: { gte: limiteCorbeille() } }, select: { nature: true } });
        if (!x) throw new Introuvable("suppression introuvable dans cet espace, ou vieille de plus de 30 jours. lister_corbeille donne celles qui s'annulent.");
        return { corbeille_id: id, nature: x.nature as Nature, retabli: true, deja: true };
      }
      const l = await tx.atlasCorbeille.findUniqueOrThrow({ where: { id }, select: { nature: true, libelle: true } });
      const nature = l.nature as Nature;
      const suite = nature === "clients" || nature === "ventes" ? await retablirLignes(tx, tenantId, id) : await AUTRES[nature](tx, tenantId, (await tx.atlasCorbeille.findUniqueOrThrow({ where: { id }, select: { contenu: true } })).contenu as never);
      // Rétabli : l'historique reste, pas le contenu.
      await tx.atlasCorbeille.update({ where: { id }, data: { contenu: {} } });
      return { corbeille_id: id, nature, nom: l.libelle, retabli: true, ...suite };
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
  oublierClients(tenantId);
  return r;
}

async function retablirLignes(tx: Tx, tenantId: string, id: string) {
  // Une vente ramène son client, s'il est parti depuis. Ce qui a été réimporté entre-temps garde sa valeur d'aujourd'hui.
  const clients = await tx.$executeRaw`
    INSERT INTO atlas_clients (tenant_id, siren, ajoute_par, cree_le)
    SELECT DISTINCT ON (x.siren) ${tenantId}::uuid, x.siren, x.ajoute_par, x.cree_le
    FROM atlas_corbeille k, jsonb_to_recordset((k.contenu->'clients') || (k.contenu->'ventes')) AS x(siren text, ajoute_par text, cree_le timestamptz)
    WHERE k.id = ${id}::uuid ORDER BY x.siren, x.cree_le ON CONFLICT DO NOTHING`;
  const ventes = await tx.$executeRaw`
    INSERT INTO atlas_ventes (tenant_id, reference, siren, montant, date, ajoute_par, cree_le)
    SELECT ${tenantId}::uuid, x.reference, x.siren, x.montant, x.date, x.ajoute_par, x.cree_le
    FROM atlas_corbeille k, jsonb_to_recordset(k.contenu->'ventes') AS x(reference text, siren text, montant numeric, date date, ajoute_par text, cree_le timestamptz)
    WHERE k.id = ${id}::uuid ON CONFLICT DO NOTHING`;
  const [nc, nv] = [await tx.atlasClient.count({ where: { tenantId } }), await tx.atlasVente.count({ where: { tenantId } })];
  if (nc > CLIENTS_MAX || nv > VENTES_MAX) throw new Refus(`Rétablir dépasserait le maximum de l'espace (${CLIENTS_MAX} clients, ${VENTES_MAX} ventes) : retirez-en d'abord.`);
  return { clients_retablis: clients, ventes_retablies: ventes };
}

const AUTRES: Record<"segment" | "dossier" | "epingle", (tx: Tx, tenantId: string, c: never) => Promise<object>> = {
  async segment(tx, tenantId, c: { segments: string[]; listes: ListeGardee[] }) {
    const racine = c.segments[0];
    const s = await tx.atlasSegment.findFirst({ where: { id: racine, tenantId } });
    if (!s) throw new Introuvable("ce segment n'existe plus");
    // Une cible vit dans son marché : sans lui, elle perdrait ses conditions.
    if (s.parentId && !(await tx.atlasSegment.findFirst({ where: { id: s.parentId, tenantId, deletedAt: null } }))) throw new Refus("Son marché a été supprimé depuis : rétablissez d'abord le marché.");
    const dossier = s.dossierId ? await tx.atlasDossier.findFirst({ where: { id: s.dossierId, tenantId, deletedAt: null } }) : null;
    for (const id of c.segments) await tx.atlasSegment.update({ where: { id }, data: { deletedAt: null, ...(id === racine && s.dossierId && !dossier ? { dossierId: null } : {}) } });
    let listes = 0;
    for (const l of c.listes) {
      // La liste de Mail a pu être reliée à un autre segment depuis : le nouveau lien gagne.
      if (await tx.atlasListeMail.findFirst({ where: { tenantId, listeId: l.listeId } })) continue;
      const n = await tx.atlasListeMail.create({ data: { tenantId, segmentId: l.segmentId, listeId: l.listeId, listeNom: l.listeNom, userId: l.userId, creeLe: new Date(l.creeLe), majLe: l.majLe ? new Date(l.majLe) : null, bilan: (l.bilan ?? undefined) as Prisma.InputJsonValue | undefined }, select: { id: true } });
      if (l.membres.length) await tx.atlasListeMailMembre.createMany({ data: l.membres.map((m) => ({ relieeId: n.id, siren: m.siren, ajouteLe: new Date(m.ajouteLe), garde: m.garde })) });
      listes++;
    }
    return { segment_id: racine, segments_retablis: c.segments.length, listes_mail_reliees: listes, ...(listes < c.listes.length ? { avertissement: "Une liste de Mail a été reliée à un autre segment depuis : ce lien-là n'est pas revenu." } : {}) };
  },
  async dossier(tx, tenantId, c: { dossier_id: string; parent_id: string | null; segments: string[]; sous: string[] }) {
    const parent = c.parent_id ? await tx.atlasDossier.findFirst({ where: { id: c.parent_id, tenantId, deletedAt: null } }) : null;
    await tx.atlasDossier.update({ where: { id: c.dossier_id }, data: { deletedAt: null, parentId: parent ? c.parent_id : null } });
    // Seulement ceux restés là où la suppression les avait mis : un marché rangé ailleurs depuis y reste.
    const seg = await tx.atlasSegment.updateMany({ where: { id: { in: c.segments }, tenantId, dossierId: c.parent_id }, data: { dossierId: c.dossier_id } });
    const sous = await tx.atlasDossier.updateMany({ where: { id: { in: c.sous }, tenantId, parentId: c.parent_id }, data: { parentId: c.dossier_id } });
    return { dossier_id: c.dossier_id, marches_ranges: seg.count, sous_dossiers_ranges: sous.count };
  },
  async epingle(tx, tenantId, c: { siren: string; nom: string; note: string | null; auteur: string; via: string; le: string }) {
    if (!(await tx.atlasEpingle.findFirst({ where: { tenantId, siren: c.siren } }))) await tx.atlasEpingle.create({ data: { tenantId, siren: c.siren, nom: c.nom, note: c.note, auteur: c.auteur, via: c.via, createdAt: new Date(c.le) } });
    return { siren: c.siren };
  },
};
