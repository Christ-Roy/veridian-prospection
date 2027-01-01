/**
 * POST /api/mcp — MCP de Prospection, appelé par la porte MCP du Hub (veridian-hub/docs/CONTRAT-MCP.md).
 *
 * Streamable HTTP sans état : réponses JSON, pas de session. Le Hub signe l'identité (JWT ES256,
 * `aud` = cette URL, `sub` = hub_user_id) ; l'utilisateur et son espace sont retrouvés ici, jamais
 * créés. Un utilisateur inconnu ou sans espace reçoit une erreur claire.
 */
import { NextRequest, NextResponse } from "next/server";

import { prisma } from "@/lib/prisma";
import { buildUserContext, espaceHub, resolveInsertWorkspaceId } from "@/lib/auth/user-context";
import { isRateLimited } from "@/lib/rate-limit";
import { appAudience, audienceAnnoncee, JetonRefuse, verifierJetonApp, verifierJetonHub, type IdentiteApp, type IdentiteHub, type IdentiteService } from "@/lib/mcp/jeton-hub";
import { traiter, type Message, type Reponse } from "@/lib/mcp/protocole";
import { droits } from "@/atlas/acces";
import { noterPresence } from "@/atlas/presence-ia";

export const dynamic = "force-dynamic";

const CORPS_MAX = 256 * 1024;
const DEBIT_MAX = 120; // requêtes MCP par minute et par utilisateur

function refus(status: number, message: string, id: Message["id"] = null) {
  return NextResponse.json({ jsonrpc: "2.0", id, error: { code: status === 429 ? -32000 : -32001, message } }, { status, ...(status === 429 ? { headers: { "Retry-After": "5" } } : {}) });
}

export async function POST(request: NextRequest) {
  const authz = request.headers.get("authorization") ?? "";
  const jeton = /^Bearer\s+(.+)$/i.exec(authz)?.[1]?.trim();
  if (!jeton) return refus(401, "jeton du Hub absent : passez par https://app.veridian.site/api/mcp");

  // Deux jetons du Hub ouvrent cette porte : celui de la porte MCP (`aud` = cette URL, CONTRAT-MCP) et le JWT d'app d'une
  // personne (`aud` = « prospection », `veridian jeton prospection`, contrat CLI §8). L'audience annoncée choisit le
  // vérificateur ; chacun revérifie tout, et aucun n'accepte l'audience de l'autre.
  const jetonApp = audienceAnnoncee(jeton).includes(appAudience());
  let identite: IdentiteHub | IdentiteApp | IdentiteService;
  try {
    identite = jetonApp ? await verifierJetonApp(jeton) : await verifierJetonHub(jeton);
  } catch (e) {
    if (e instanceof JetonRefuse) return refus(e.status, `jeton du Hub refusé : ${e.message}`);
    throw e;
  }
  // JWT d'app : l'organisation se choisit par l'en-tête X-Veridian-Org (id de l'organisation au Hub) ; l'appartenance est
  // revérifiée ici comme pour la porte (espaceHub). Sans en-tête : l'espace par défaut de la personne.
  const org = jetonApp ? (request.headers.get("x-veridian-org")?.trim().toLowerCase() ?? "") : "";
  if (org && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(org)) return refus(400, "X-Veridian-Org : identifiant d'organisation invalide");
  const porteeLecture = "ecriture" in identite && !identite.ecriture;

  let user: { id: string; email: string } | null;
  let espaceDemande: string | null = null;
  let client: string | null;
  let clientId: string | null;
  let journalSujet: string;
  let cleDebit: string;

  if ("compte" in identite) {
    // Compte de service d'ORGANISATION (contrat CLI §6.5) : son seul espace, avec les droits de l'organisation (ceux de son
    // propriétaire), et ses actes signés « compte de service », jamais au nom d'une personne.
    const svc = identite;
    if (org && org !== svc.org) return refus(403, "tenant_forbidden : un compte de service n'agit que sur son organisation");
    const t = await prisma.tenant.findFirst({ where: { hubTenantId: svc.org, deletedAt: null }, select: { id: true, userId: true, status: true } });
    if (!t) return refus(403, "tenant_not_linked : cette organisation n'est reliée à aucun espace Prospection");
    if (t.status === "suspended") return refus(403, "tenant_suspended : cet espace Prospection est suspendu");
    user = await prisma.user.findFirst({ where: { id: t.userId, deletedAt: null }, select: { id: true, email: true } });
    if (!user) return refus(403, "aucun espace Prospection pour cette organisation");
    espaceDemande = t.id;
    clientId = svc.clientId;
    client = `compte de service ${svc.compte.slice(0, 8)}`;
    journalSujet = `service=${svc.compte} jti=${svc.jti ?? "?"}`;
    cleDebit = `mcp:service:${svc.compte}`;
  } else {
    const personne = jetonApp ? { ...identite, tenantId: org || null } : identite;
    user = await prisma.user.findFirst({
      where: { hubUserId: personne.hubUserId, deletedAt: null },
      select: { id: true, email: true },
    });
    // `hub_user_unknown` : le Hub crée alors le compte par son chemin habituel et réessaie (CONTRAT-MCP §2).
    if (!user) return refus(401, "hub_user_unknown : compte inconnu de Prospection, ouvrez Prospection une fois depuis le Hub");

    // Espace : sans claim, celui par défaut ; avec claim, ce tenant Hub relié et dont il est membre,
    // jamais de repli silencieux (CONTRAT-MCP §2).
    if (personne.tenantId) {
      const e = await espaceHub(user.id, personne.tenantId);
      if (e === "tenant_not_linked") return refus(403, "tenant_not_linked : cet espace Hub n'est relié à aucun espace Prospection");
      if (e === "tenant_forbidden") return refus(403, "tenant_forbidden : ce compte n'est pas membre de cet espace Prospection");
      if (e === "tenant_suspended") return refus(403, "tenant_suspended : cet espace Prospection est suspendu");
      espaceDemande = e.id;
    }
    clientId = personne.clientId;
    client = personne.clientNom ?? personne.clientId ?? null;
    journalSujet = `user=${user.id}`;
    cleDebit = `mcp:${user.id}`;
  }
  const ctx = await buildUserContext(user, null, espaceDemande);
  if (!ctx) return refus(403, "aucun espace Prospection pour ce compte");
  if (espaceDemande && ctx.tenantId !== espaceDemande) {
    return refus(403, "tenant_forbidden : ce compte n'est pas membre de cet espace Prospection");
  }

  if (isRateLimited(cleDebit, DEBIT_MAX, 60_000)) return refus(429, "trop de requêtes MCP : réessayez dans une minute");

  const brut = await request.text();
  if (brut.length > CORPS_MAX) return refus(413, "requête trop volumineuse");
  let corps: unknown;
  try {
    corps = JSON.parse(brut);
  } catch {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON illisible" } }, { status: 400 });
  }

  // Atlas affiche les IA branchées : une panne de cette écriture ne doit jamais bloquer l'appel.
  if (!("compte" in identite)) {
    noterPresence(user.id, identite.clientId, identite.clientNom).catch((e) => console.error("[mcp] présence IA non notée", e));
  }

  // L'autorisation de la personne vers le CRM ou Mail : jointe par la porte du Hub, donc avec son jeton seulement (ni JWT d'app, ni compte de service).
  const entete = request.headers.get("x-veridian-subject-grant")?.trim() ?? "";
  const poigneeIa = !jetonApp && /^[A-Za-z0-9_-]{20,4096}$/.test(entete) ? entete : null;
  const contexte = { ctx, poigneeIa, workspaceId: await resolveInsertWorkspaceId(ctx), client, droits: await droits(ctx.userId, ctx.tenantId), porteeLecture };
  const journal = (e: { outil: string; issue: string; ms: number }) =>
    console.info(`[mcp] outil=${e.outil} issue=${e.issue} ms=${e.ms} ${journalSujet} client=${clientId ?? "?"} jeton=${jetonApp ? `app${porteeLecture ? "-lecture" : ""}` : "porte"}`);

  const messages = (Array.isArray(corps) ? corps : [corps]) as Message[];
  if (messages.length === 0 || messages.length > 20) return refus(400, "lot JSON-RPC vide ou trop long");
  // Appel d'un programme du Hub (CONTRAT-MCP, « Côté app ») : réponse entière, 1 Mo au plus ; un lot n'y a pas droit. Aucun
  // droit en plus, des coordonnées en moins (src/lib/mcp/coordonnees.ts), et un lot n'y échappe pas.
  const restreint = request.headers.get("x-veridian-mcp-appel") === "programme";
  const programme = restreint && !Array.isArray(corps);
  const reponses = (await Promise.all(messages.map((m) => traiter(m, contexte, journal, programme, restreint)))).filter(
    (r): r is Reponse => r !== null,
  );

  // Que des notifications : accusé de réception sans corps.
  if (reponses.length === 0) return new NextResponse(null, { status: 202 });
  return NextResponse.json(Array.isArray(corps) ? reponses : reponses[0], {
    headers: { "Cache-Control": "no-store" },
  });
}

// Pas de flux serveur ni de session à fermer : seul POST est servi.
function nonServi() {
  return new NextResponse(null, { status: 405, headers: { Allow: "POST" } });
}
export const GET = nonServi;
export const DELETE = nonServi;
