/**
 * Limites du plan gratuit tenues CÔTÉ SERVEUR (audit du 25/12) : ce fichier tient les quatre points qui ne passent par aucune
 * route à part entière.
 *  1. Le réglage `fiches:20` est bien dans les valeurs de déploiement (le retirer éteint la limite en silence).
 *  2. Un plan gratuit, inconnu ou illisible n'exporte jamais, même s'il porte le nom d'une propriété d'objet.
 *  3. Un membre gelé ou un espace suspendu n'a AUCUN outil d'écriture, même avec l'accès avancé et le rôle d'administrateur.
 *  4. Les 20 fiches du jour sont un plafond réel, même sous requêtes simultanées sur une même fiche.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.hoisted(() => {
  process.env.ATLAS_SIMULE = "1";
});
const store = vi.hoisted(() => new Map<string, number>());
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
// Compteurs en mémoire, chaque appel passe par la boucle d'événements : deux requêtes simultanées s'entrelacent comme en base.
vi.mock("@/lib/compteurs", () => {
  const tick = () => new Promise<void>((r) => setImmediate(r));
  return {
    minuitParis: async () => new Date("2026-12-24T23:00:00Z"),
    consommer: async (cle: string, _f: Date, n: number, plafond: number) => {
      await tick();
      const t = store.get(cle) ?? 0;
      if (t + n > plafond) return { accepte: false, total: t };
      store.set(cle, t + n);
      return { accepte: true, total: t + n };
    },
    rendre: async (cle: string, _f: Date, n: number) => {
      await tick();
      store.set(cle, Math.max(0, (store.get(cle) ?? 0) - n));
    },
    lireCompteur: async (cle: string) => {
      await tick();
      return store.get(cle) ?? 0;
    },
  };
});

import { peutExporter } from "@/atlas/export";
import { reglageGratuit, selonPlan } from "@/atlas/gratuit";
import { OUTILS_ATLAS } from "@/atlas/outils-mcp";
import { outilsVisibles, type ContexteOutil, type Outil } from "@/lib/mcp/outils";

describe("réglage de déploiement", () => {
  test("deploy/k8s/valeurs.yaml porte ATLAS_GRATUIT_COORDONNEES: fiches:20, et le code le lit", () => {
    const yaml = readFileSync(join(__dirname, "../../deploy/k8s/valeurs.yaml"), "utf8");
    const v = /^\s*ATLAS_GRATUIT_COORDONNEES:\s*"([^"]*)"/m.exec(yaml)?.[1];
    expect(v, "réglage absent de valeurs.yaml : la limite gratuite serait éteinte en prod").toBe("fiches:20");
    expect(reglageGratuit(v)).toEqual({ fiches: 20 });
    // Un réglage qui reviendrait en prod avec une autre valeur ne doit pas annuler celui-ci.
    const prod = readFileSync(join(__dirname, "../../deploy/k8s/valeurs-prod.yaml"), "utf8");
    expect(prod).not.toMatch(/ATLAS_GRATUIT_COORDONNEES/);
  });
});

describe("export : seuls les plans payants", () => {
  test("gratuit, inconnu, illisible : refusé ; jamais d'exception ; un nom de propriété d'objet n'est pas un plan", () => {
    for (const p of ["freemium", null, undefined, "", "plan_inconnu", "constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"]) {
      expect(() => peutExporter(p), String(p)).not.toThrow();
      expect(peutExporter(p), String(p)).toBe(false);
    }
    for (const p of ["pro", "business", "enterprise", "internal", "lifetime_partner", "lifetime_site_vitrine"]) expect(peutExporter(p), p).toBe(true);
  });
});

describe("membre gelé ou espace suspendu : lecture seule", () => {
  const tous = (lectureSeule?: string): ContexteOutil =>
    ({
      ctx: { userId: "u", email: "a@b.fr", tenantId: "t", tenantOwnerId: "u", isAdmin: true, activeWorkspaceId: "w", workspaces: [{ id: "w", name: "W", slug: "w", role: "admin", visibilityScope: "all" }], ...(lectureSeule ? { lectureSeule } : {}) },
      workspaceId: "w",
      droits: { accesAvance: true, adminAtlas: true, plan: "pro", payant: true },
    }) as unknown as ContexteOutil;

  test("aucun outil qui écrit (ni extraire_segment) n'est offert, clés API et accès avancé compris", () => {
    // Témoin : dégelé, les mêmes droits offrent bien ces outils (sinon le test ne verrait rien).
    const libres = outilsVisibles(tous()).map((o) => o.name);
    for (const n of ["creer_cle_api", "revoquer_cle_api", "accorder_acces_avance", "extraire_segment", "creer_segment"]) expect(libres, n).toContain(n);
    for (const lectureSeule of ["member_frozen", "workspace_suspended"]) {
      const ecrivent = outilsVisibles(tous(lectureSeule)).filter((o) => !o.annotations.readOnlyHint).map((o) => o.name);
      expect(ecrivent, lectureSeule).toEqual([]);
    }
  });
});

describe("fiches:20 par jour et par espace", () => {
  const fiche = {
    name: "fiche_entreprise_atlas",
    annotations: { readOnlyHint: true },
    run: async (a: Record<string, unknown>) => ({ fiche: { contact: { email: `x${a.siren}@exemple.fr`, telephone: "04 00 00 00 00" } } }),
  } as unknown as Outil;
  const gratuit = { ctx: { userId: "u", tenantId: "t-1", workspaces: [] }, workspaceId: null, droits: { accesAvance: false, adminAtlas: false, plan: "freemium", payant: false } } as unknown as ContexteOutil;
  const voit = async (n: number) => JSON.stringify(await selonPlan(fiche, { siren: String(900000000 + n) }, gratuit)).includes("@exemple.fr");

  beforeEach(() => {
    store.clear();
    vi.stubEnv("ATLAS_GRATUIT_COORDONNEES", "fiches:20");
    vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  test("à la file : 20 fiches distinctes s'ouvrent, la 21e non ; rouvrir une fiche vue ne recompte pas", async () => {
    const vues: boolean[] = [];
    for (let i = 0; i < 25; i++) vues.push(await voit(i));
    expect(vues.filter(Boolean)).toHaveLength(20);
    expect(vues.slice(0, 20).every(Boolean)).toBe(true);
    expect(await voit(3)).toBe(true);
    expect(await voit(24)).toBe(false);
  });

  test("plafond atteint : deux ouvertures simultanées d'une fiche NEUVE n'en laissent passer aucune", async () => {
    for (let i = 0; i < 20; i++) await voit(i);
    let fuites = 0;
    for (let i = 100; i < 130; i++) fuites += (await Promise.all([voit(i), voit(i)])).filter(Boolean).length;
    expect(fuites).toBe(0);
  });

  test("200 requêtes simultanées sur 50 fiches : au plus 20 fiches distinctes montrent leurs coordonnées", async () => {
    const reponses = await Promise.all(Array.from({ length: 200 }, (_, i) => voit(i % 50).then((v) => [i % 50, v] as const)));
    expect(new Set(reponses.filter(([, v]) => v).map(([n]) => n)).size).toBeLessThanOrEqual(20);
    // Les fiches accordées le restent : on les rouvre à la file, plafond atteint ou non.
    const accordees = [...new Set(reponses.filter(([, v]) => v).map(([n]) => n))];
    for (const n of accordees) expect(await voit(n), String(n)).toBe(true);
  });

  test("une seule place restante, dix fiches différentes en même temps : une seule passe", async () => {
    for (let i = 0; i < 19; i++) await voit(i);
    const r = await Promise.all(Array.from({ length: 10 }, (_, i) => voit(500 + i)));
    expect(r.filter(Boolean)).toHaveLength(1);
  });

  test("OUTILS_ATLAS : fiche_entreprise_atlas est bien l'outil que le plafond reconnaît", () => {
    expect(OUTILS_ATLAS.map((o) => o.name)).toContain("fiche_entreprise_atlas");
  });
});
