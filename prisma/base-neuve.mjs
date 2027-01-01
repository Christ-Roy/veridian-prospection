/**
 * Migrations d'une PRÉPRODUCTION, dont la base peut être neuve (01/01/2027). L'historique ne se rejoue pas depuis zéro : 0002 ajoute des
 * colonnes que 0001 crée déjà, et la production est née autrement. Base VIDE : la structure RÉELLE de la production
 * (`base-neuve.sql`, scripts/ops/structure-prod.py ; schema.prisma en diffère) est posée, ses migrations marquées faites, les suivantes jouées. Base non vide : `migrate deploy`, comme en production. Un départ interrompu laisse une base non vide
 * sans historique : `migrate deploy` refuse alors, rien n'est réparé en silence (recréer la base de préproduction).
 *
 * La production ne passe jamais ici : son image lance `migrate deploy` directement (Dockerfile), et ce script refuse sa base.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

const SCHEMA = "prisma/schema.prisma";
const STRUCTURE = "prisma/base-neuve.sql";
const url = process.env.DATABASE_URL ?? "";
const prisma = (...args) => spawnSync(process.execPath, ["node_modules/prisma/build/index.js", ...args], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
const sans = (t) => t.replace(/postgres(ql)?:\/\/[^\s"]+/g, "postgresql://***").trim();
function exiger(r, quoi) {
  if (r.status === 0) return;
  console.error(`[base-neuve] ${quoi} : échec (${r.status})\n${sans(`${r.stdout}\n${r.stderr}`)}`);
  process.exit(1);
}

if (!url || /pg-saas|prospection-pg/.test(url) || process.env.DEPLOY_ENV !== "staging") {
  console.error("[base-neuve] refusé : réservé à la préproduction (DEPLOY_ENV=staging), jamais sur la base de production");
  process.exit(1);
}
// 0 : aucune différence avec une base vide ; 2 : elle contient quelque chose ; autre : mesure non aboutie.
const diff = prisma("migrate", "diff", "--from-empty", "--to-url", url, "--exit-code");
if (diff.status !== 0 && diff.status !== 2) exiger(diff, "lecture de la base");
if (diff.status === 0) {
  const derniere = /^-- jusqu'a : (\S+)$/m.exec(readFileSync(STRUCTURE, "utf8"))?.[1];
  const toutes = readdirSync("prisma/migrations", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const migrations = toutes.slice(0, toutes.indexOf(derniere) + 1);
  if (!migrations.length) {
    console.error(`[base-neuve] ${STRUCTURE} : dernière migration illisible, rien n'est écrit`);
    process.exit(1);
  }
  exiger(prisma("db", "execute", "--file", STRUCTURE, "--url", url), "structure");
  for (const m of migrations) exiger(prisma("migrate", "resolve", "--applied", m, "--schema", SCHEMA), m);
  console.log(`[base-neuve] base vide : structure de production posée, ${migrations.length} migrations marquées faites`);
}
const d = prisma("migrate", "deploy", "--schema", SCHEMA);
exiger(d, "migrate deploy");
console.log(sans(d.stdout).split("\n").slice(-2).join("\n"));
