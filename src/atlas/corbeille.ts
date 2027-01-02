/**
 * Corbeille (Robert, 01/01/2027 : une IA a les droits de la personne, sans confirmation ; tout ce qu'elle supprime se rétablit). Segment, dossier,
 * épingle, clients, ventes : chaque suppression, à l'écran ou par une IA, laisse une ligne qui dit qui, quand, combien, et de quoi la défaire
 * pendant 30 jours. Passé ce délai, la ligne est effacée à la suppression suivante, d'où qu'elle vienne. Rétablir : corbeille-retablir.ts.
 *
 * Clients et ventes peuvent se compter par centaines de milliers : ils passent d'une table à l'autre dans la base, jamais par l'application.
 */
import { Prisma } from "@prisma/client";

export const JOURS_CORBEILLE = 30;
export const limiteCorbeille = (maintenant = Date.now()) => new Date(maintenant - JOURS_CORBEILLE * 86_400_000);
export const annulableJusquau = (le: Date) => new Date(le.getTime() + JOURS_CORBEILLE * 86_400_000).toISOString();

/** Les quatre dernières ne suppriment rien en apparence, mais perdaient l'ancien : lien vers Mail oublié, vente ou note remplacée, nom, colonnes ou rangement changés par une IA. */
export const MODIFICATIONS = ["ventes_remplacees", "note", "reglages"] as const;
export type Nature = "segment" | "dossier" | "epingle" | "clients" | "ventes" | "lien_mail" | (typeof MODIFICATIONS)[number];
/** `id` : la personne, ou « ia:<client> » ; `userId` : la personne dont c'est l'IA. */
export type Suppresseur = { id: string; userId?: string };
export type Jete = { corbeille_id: string; annulable_jusqu_au: string };
type Tx = Prisma.TransactionClient;

const effacerPerimes = (tx: Tx) => tx.atlasCorbeille.deleteMany({ where: { creeLe: { lt: limiteCorbeille() } } });

export async function jeter(tx: Tx, e: { tenantId: string; par: Suppresseur; nature: Nature; libelle: string; nombre: number; contenu: Prisma.InputJsonObject }): Promise<Jete> {
  await effacerPerimes(tx);
  const creeLe = new Date();
  const r = await tx.atlasCorbeille.create({
    data: { tenantId: e.tenantId, userId: e.par.userId ?? null, auteur: e.par.id, nature: e.nature, libelle: e.libelle.slice(0, 200), nombre: e.nombre, contenu: e.contenu, creeLe },
    select: { id: true },
  });
  return { corbeille_id: r.id, annulable_jusqu_au: annulableJusquau(creeLe) };
}

/** Retire des clients et leurs ventes (une vente sans client n'a plus de sens), ou des ventes seules. `null` : rien à retirer, rien dans la corbeille. */
export async function jeterLignes(tx: Tx, e: { tenantId: string; par: Suppresseur; quoi: { clients: readonly string[] | "tous" } | { ventes: readonly string[] | "tous" } }): Promise<(Jete & { clients: number; ventes: number }) | null> {
  await effacerPerimes(tx);
  const deClients = "clients" in e.quoi;
  const liste = "clients" in e.quoi ? e.quoi.clients : e.quoi.ventes;
  const cle = deClients ? Prisma.sql`siren` : Prisma.sql`reference`;
  const choix = liste === "tous" ? Prisma.empty : Prisma.sql`AND ${cle} = ANY(${[...liste]}::text[])`;
  const clients = deClients ? Prisma.sql`DELETE FROM atlas_clients WHERE tenant_id = ${e.tenantId}::uuid ${choix} RETURNING siren, ajoute_par, cree_le` : Prisma.sql`SELECT siren, ajoute_par, cree_le FROM atlas_clients WHERE false`;
  const [r] = await tx.$queryRaw<{ id: string; cree_le: Date; clients: number; ventes: number }[]>`
    WITH v AS (DELETE FROM atlas_ventes WHERE tenant_id = ${e.tenantId}::uuid ${choix} RETURNING reference, siren, montant, date, ajoute_par, cree_le),
         c AS (${clients}),
         n AS (SELECT (SELECT count(*) FROM c)::int AS clients, (SELECT count(*) FROM v)::int AS ventes)
    INSERT INTO atlas_corbeille (tenant_id, user_id, auteur, nature, nombre, contenu)
    SELECT ${e.tenantId}::uuid, ${e.par.userId ?? null}::uuid, ${e.par.id}, ${deClients ? "clients" : "ventes"}, ${deClients ? Prisma.sql`n.clients` : Prisma.sql`n.ventes`},
           jsonb_build_object('clients', (SELECT coalesce(jsonb_agg(to_jsonb(c)), '[]') FROM c), 'ventes', (SELECT coalesce(jsonb_agg(to_jsonb(v)), '[]') FROM v))
    FROM n WHERE n.clients + n.ventes > 0
    RETURNING id, cree_le, jsonb_array_length(contenu->'clients') AS clients, jsonb_array_length(contenu->'ventes') AS ventes`;
  return r ? { corbeille_id: r.id, annulable_jusqu_au: annulableJusquau(r.cree_le), clients: r.clients, ventes: r.ventes } : null;
}

type ListeLue = Prisma.AtlasListeMailGetPayload<{ include: { membres: { select: { siren: true; ajouteLe: true; garde: true } } } }>;
/** Une liste reliée et ce qu'Atlas y a mis (le SIREN seul), pour la corbeille. */
export const listeGardee = (l: ListeLue) => ({
  segmentId: l.segmentId, listeId: l.listeId, listeNom: l.listeNom, userId: l.userId, creeLe: l.creeLe.toISOString(), majLe: l.majLe?.toISOString() ?? null, bilan: l.bilan as Prisma.InputJsonValue | null,
  membres: l.membres.map((m) => ({ siren: m.siren, ajouteLe: m.ajouteLe.toISOString(), garde: m.garde })),
});
