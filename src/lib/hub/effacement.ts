/**
 * Effacement d'un espace ou d'une personne (CONTRAT-HUB §5.8.7, plateforme, 02/01/2027). Le Hub dit toujours lequel, jamais deviné :
 *  - `immediat` : la personne supprime son compte (`compte_efface`), ou un compte d'essai (`compte_epreuve`). Tout part dans l'appel ;
 *  - `differe` : tout le reste (`espace_supprime`). Récupérable au moins 30 jours, et gardé ensuite : l'effacement à l'échéance (`effacerEchus`) est
 *    ÉTEINT, il attend une décision de Robert (perte définitive de données de clients). `EFFACEMENT_ECHEANCE=1` l'allume.
 * Un espace retiré SANS ce signal (avant le contrat) n'est jamais effacé d'ici : décision à part, et sa route `/purge`.
 */
import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";

type Tx = Prisma.TransactionClient;
export const GRACE_MS = 30 * 86_400_000;

export type Signal = { effacement: "immediat" | "differe"; cause: string };
const COUPLES: Record<string, Signal["effacement"]> = { compte_efface: "immediat", compte_epreuve: "immediat", espace_supprime: "differe" };

/** Les deux champs du Hub : `null` s'ils sont absents (rien ne change), `"invalide"` si le couple n'est pas au contrat. */
export function lireSignal(b: { effacement?: unknown; cause?: unknown }): Signal | null | "invalide" {
  if (b.effacement === undefined && b.cause === undefined) return null;
  if (typeof b.cause !== "string" || !Object.hasOwn(COUPLES, b.cause) || COUPLES[b.cause] !== b.effacement) return "invalide";
  return { effacement: COUPLES[b.cause], cause: b.cause };
}

/** Les espaces que cet identifiant du Hub a désignés puis laissés à un espace neuf ouvert pendant les 30 jours (ouvrir-espace.ts). */
export const remplaces = (hubTenantId: string, db: Pick<Tx, "tenant"> = prisma) =>
  db.tenant.findMany({ where: { purgedAt: null, deletedAt: { not: null }, metadata: { path: ["ancien_hub_tenant_id"], equals: hubTenantId } }, select: { id: true } });

/**
 * Efface tout le contenu d'un espace. La ligne reste, anonyme : la preuve que l'effacement a eu lieu. L'ordre suit les dépendances ; une table à
 * `tenantId` oubliée fait échouer `purge-complete.test.ts`.
 */
export async function effacerEspace(tx: Tx, tenantId: string, raison: string, now: Date): Promise<Record<string, number>> {
  const rows: Record<string, number> = {};
  await tx.atlasExtraction.deleteMany({ where: { tenantId } });
  await tx.atlasVerseMail.deleteMany({ where: { tenantId } });
  await tx.iaFil.deleteMany({ where: { tenantId } }); // §5.24 : les fils « Mon IA » suivent l'espace
  await tx.atlasExport.deleteMany({ where: { tenantId } });
  rows.atlas_epingles = (await tx.atlasEpingle.deleteMany({ where: { tenantId } })).count;
  // Versions, priorités et listes de Mail reliées suivent par clé étrangère.
  rows.atlas_segments = (await tx.atlasSegment.deleteMany({ where: { tenantId } })).count;
  await tx.atlasVente.deleteMany({ where: { tenantId } });
  await tx.atlasClient.deleteMany({ where: { tenantId } });
  await tx.atlasRapport.deleteMany({ where: { tenantId } });
  await tx.atlasEnvoi.deleteMany({ where: { tenantId } });
  await tx.atlasCleApi.deleteMany({ where: { tenantId } });
  await tx.atlasCorbeille.deleteMany({ where: { tenantId } });
  await tx.clientError.deleteMany({ where: { tenantId } });
  rows.atlas_dossiers = (await tx.atlasDossier.deleteMany({ where: { tenantId } })).count;
  rows.plan_history = (await tx.planHistory.deleteMany({ where: { tenantId } })).count;
  rows.workspaces = (await tx.workspace.deleteMany({ where: { tenantId } })).count; // les appartenances suivent
  await tx.tenant.update({
    where: { id: tenantId },
    data: {
      status: "deleted",
      purgedAt: now,
      name: "[purged]",
      // Le slug portait le début de l'adresse ; l'identifiant du Hub se libère : un renvoi trouve « déjà absent ».
      slug: `efface-${tenantId}`,
      hubTenantId: null,
      twentySubdomain: null,
      twentyUserEmail: null,
      notifuseUserEmail: null,
      notifuseWorkspaceSlug: null,
      prospectionLoginToken: null,
      plan: null,
      planSource: null,
      metadata: { purgedAt: now.toISOString(), purgeReason: raison },
    },
  });
  return rows;
}

/**
 * La personne a supprimé son compte : part ce qui n'est qu'à elle. Les espaces des autres gardent leur contenu, signé « Compte supprimé ».
 * La ligne reste, sans nom ni adresse, avec son identifiant du Hub : un renvoi la retrouve et ne refait rien de plus.
 */
export async function effacerPersonne(tx: Tx, userId: string, now: Date): Promise<void> {
  const ou = { where: { userId } };
  await tx.iaFil.deleteMany(ou);
  await tx.atlasCleApi.deleteMany(ou);
  await tx.atlasPresenceIa.deleteMany(ou);
  await tx.clientError.deleteMany(ou);
  await tx.sessionHub.deleteMany(ou);
  await tx.sessionDelegation.deleteMany(ou);
  await tx.ssoLoginToken.deleteMany(ou);
  await tx.session.deleteMany(ou);
  await tx.account.deleteMany(ou);
  await tx.workspaceMember.deleteMany(ou);
  await tx.user.update({
    where: { id: userId },
    data: { name: "Compte supprimé", email: `efface.${userId}@adresse.invalid`, image: null, emailVerified: null, locale: null, atlasAdmin: false, deletedAt: now, sessionsValidAfter: now },
  });
}

/** Autres membres vivants de l'espace, administrateurs de la plateforme exclus. */
export async function autresMembres(tx: Pick<Tx, "workspaceMember" | "adminPlateforme" | "user">, tenantId: string, proprietaireId: string): Promise<number> {
  const admins = (await tx.adminPlateforme.findMany({ where: { tenantId }, select: { userId: true } })).map((a) => a.userId);
  const l = await tx.workspaceMember.findMany({ where: { deletedAt: null, userId: { notIn: [proprietaireId, ...admins] }, workspace: { tenantId, deletedAt: null } }, select: { userId: true }, distinct: ["userId"] });
  // Un compte supprimé n'est plus un membre à protéger.
  return l.length ? tx.user.count({ where: { id: { in: l.map((m) => m.userId) }, deletedAt: null } }) : 0;
}

/** Les espaces `differe` arrivés au bout de leurs 30 jours. Chacun dans sa transaction : un échec n'arrête pas les autres, et se rejoue au passage suivant. */
export async function effacerEchus(now = new Date()): Promise<{ effaces: number; echecs: number }> {
  const echu = { deletedAt: { not: null }, purgedAt: null, purgeEligibleAt: { lte: now }, metadata: { path: ["effacement"], equals: "differe" } } satisfies Prisma.TenantWhereInput;
  const l = await prisma.tenant.findMany({ where: echu, select: { id: true }, orderBy: { purgeEligibleAt: "asc" }, take: 50 });
  let effaces = 0, echecs = 0;
  for (const { id } of l) {
    try {
      const fait = await prisma.$transaction(
        async (tx) => {
          // Pris d'abord : rétabli entre-temps, ou déjà fait par l'autre exemplaire de l'app, rien ne part.
          if (!(await tx.tenant.updateMany({ where: { id, ...echu }, data: { updatedAt: now } })).count) return false;
          await effacerEspace(tx, id, "espace_supprime", now);
          return true;
        },
        { timeout: 60_000, maxWait: 10_000 },
      );
      if (fait) {
        effaces++;
        console.log(`[effacement] espace=${id} cause=espace_supprime echeance=atteinte`);
      }
    } catch (e) {
      echecs++;
      console.error(`[effacement] ÉCHEC espace=${id}, rejoué dans une heure :`, e instanceof Error ? e.message : e);
    }
  }
  return { effaces, echecs };
}

let lance = false;
/** Éteint par défaut. Allumé : toutes les heures, dans chaque exemplaire de l'app. */
export function planifierEffacements(): void {
  if (lance || process.env.EFFACEMENT_ECHEANCE !== "1") return;
  lance = true;
  const passer = () => void effacerEchus().catch((e) => console.error("[effacement] passage impossible :", e instanceof Error ? e.message : e));
  setTimeout(passer, 120_000).unref();
  setInterval(passer, 3_600_000).unref();
}
