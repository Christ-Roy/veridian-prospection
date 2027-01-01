/**
 * apercu_espace (modale du tableau de bord du Hub, 25/12) : contrat commun aux apps. Lecture seule, sans argument, 4 indicateurs
 * et 5 éléments au plus, valeurs entières, aucune coordonnée, rien hors de l'espace, cache de 60 s, `vide` quand rien.
 */
import { beforeEach, describe, expect, test, vi } from "vitest";

const db = vi.hoisted(() => ({ segments: [] as { id: string; tenantId: string; nom: string; updatedAt: Date; deletedAt: Date | null }[], comptes: 0, plan: "pro" }));
const listes = vi.hoisted(() => ({ lire: (async () => []) as (t: string) => Promise<{ segmentId: string; segmentNom: string; nombre: number }[] | null>, tour: 0, cle: null as string | null }));
vi.mock("@/atlas/liste-reliee", async (vrai) => ({ ...(await vrai<object>()), listesAMettreAJour: (t: string) => listes.lire(t), empreinteListes: async () => listes.cle ?? String(listes.tour++) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    tenant: { findUnique: async () => ({ plan: db.plan }) },
    atlasSegment: {
      findMany: async ({ where }: { where: { tenantId: string; deletedAt: null } }) =>
        db.segments
          .filter((s) => s.tenantId === where.tenantId && !s.deletedAt)
          .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
          .map((s) => ({ id: s.id, nom: s.nom, updatedAt: s.updatedAt })),
    },
  },
}));
vi.mock("@/atlas/segments", () => ({ filtreEffectif: async (_t: string, id: string) => ({ conditions: [{ champ: "departement", op: "dans", valeur: [id] }] }) }));
vi.mock("@/atlas/source", () => ({
  sourceMarche: () => ({
    compter: async (f: { conditions: { valeur: string[] }[] }) => {
      db.comptes++;
      if (f.conditions[0].valeur[0] === "casse") throw new Error("source indisponible");
      return 1000 + Number(f.conditions[0].valeur[0].replace(/\D/g, "") || 0);
    },
  }),
}));

import { A_FAIRE_MS, APERCU_TTL_MS, apercuEspace, viderApercu } from "@/atlas/apercu";
import { cheminSegment, segmentDemande } from "@/atlas/lien-segment";
import { OUTILS_ATLAS } from "@/atlas/outils-mcp";

const T = "aaaaaaaa-0000-4000-8000-000000000001";
const AUTRE = "bbbbbbbb-0000-4000-8000-000000000002";
const ajoute = (tenantId: string, id: string, nom: string, minutes: number, deletedAt: Date | null = null) =>
  db.segments.push({ id, tenantId, nom, updatedAt: new Date(Date.UTC(2026, 11, 25, 12, minutes)), deletedAt });

beforeEach(() => {
  db.segments.length = 0;
  db.comptes = 0;
  db.plan = "pro";
  listes.lire = async () => [];
  listes.cle = null;
  viderApercu();
});

describe("apercu_espace", () => {
  test("outil de lecture, sans argument", () => {
    const o = OUTILS_ATLAS.find((x) => x.name === "apercu_espace");
    expect(o?.annotations?.readOnlyHint).toBe(true);
    expect(o?.input.safeParse({}).success).toBe(true);
  });

  test("espace vide : un indicateur à 0 et la phrase `vide`, aucune requête ODH", async () => {
    const r = await apercuEspace(T);
    expect(r).toEqual({ indicateurs: [{ libelle: "Segments", valeur: 0 }], elements: [], vide: "Aucun segment pour l'instant : créez votre première cible.", a_faire: [] });
    expect(db.comptes).toBe(0);
  });

  test("5 segments récents au plus, du plus récent au plus ancien ; les autres espaces et les supprimés n'entrent pas", async () => {
    for (let i = 1; i <= 7; i++) ajoute(T, `s${i}`, `Segment ${i}`, i);
    ajoute(T, "s99", "Supprimé", 59, new Date());
    ajoute(AUTRE, "x1", "Autre espace", 58);
    const r = await apercuEspace(T);
    expect(r.elements.map((e) => e.titre)).toEqual(["Segment 7", "Segment 6", "Segment 5", "Segment 4", "Segment 3"]);
    expect(r.elements[0].detail).toBe("1 007 entreprises contactables");
    expect(r.indicateurs).toHaveLength(2);
    expect(r.indicateurs[0]).toEqual({ libelle: "Segments", valeur: 7 });
    expect(r.indicateurs[1].valeur).toBe(1007 + 1006 + 1005 + 1004 + 1003);
    expect(r.indicateurs[1].libelle).toBe("Contactables (5 derniers)");
    expect(r.indicateurs[1].detail).toMatch(/5 segments les plus récents.*deux fois/);
    // Libellés d'une ligne sur la tuile du Hub (25/12 : 65 caractères passaient sur trois lignes).
    for (const i of r.indicateurs) expect(i.libelle.length).toBeLessThanOrEqual(30);
    for (const i of r.indicateurs) expect(Number.isInteger(i.valeur)).toBe(true);
    expect(r.indicateurs.length).toBeLessThanOrEqual(4);
    expect(JSON.stringify(r)).not.toMatch(/Autre espace|Supprimé|@/);
  });

  test("comptes ODH gardés 60 s par segment ; un segment créé ou modifié se voit aussitôt (25/12, vu en prod)", async () => {
    ajoute(T, "s1", "Plombiers", 1);
    const t0 = Date.now();
    await apercuEspace(T, t0);
    const n = db.comptes;
    // Même segment, même version : le compte vient du cache.
    await apercuEspace(T, t0 + 1000);
    expect(db.comptes).toBe(n);
    // Segment créé juste après : il apparaît tout de suite, et lui seul est compté.
    ajoute(T, "s2", "Électriciens", 2);
    const r = await apercuEspace(T, t0 + 2000);
    expect(r.indicateurs[0]).toEqual({ libelle: "Segments", valeur: 2 });
    expect(r.elements[0].titre).toBe("Électriciens");
    expect(db.comptes).toBe(n + 1);
    // Segment modifié (nouvelle date) : recompté tout de suite.
    db.segments[0].updatedAt = new Date(Date.UTC(2026, 11, 25, 13, 0));
    await apercuEspace(T, t0 + 3000);
    expect(db.comptes).toBe(n + 2);
    // Après 60 s : recompté.
    await apercuEspace(T, t0 + APERCU_TTL_MS + 5000);
    expect(db.comptes).toBe(n + 4);
  });

  test("un segment illisible ne casse pas l'aperçu : il sort sans compte", async () => {
    ajoute(T, "casse", "Filtre cassé", 2);
    ajoute(T, "s1", "Bon", 1);
    const r = await apercuEspace(T);
    expect(r.elements.find((e) => e.titre === "Filtre cassé")?.detail).toBe("compte indisponible pour l'instant");
    expect(r.indicateurs[1].valeur).toBe(1001);
  });
});

describe("a_faire : ce qui attend un geste de la personne (01/01/2027)", () => {
  const ID = "3f2a1b4c-0000-4000-8000-00000000000a";
  const ligne = (nombre: number, segmentNom = "Vétérinaires du Rhône") => ({ segmentId: ID, segmentNom, nombre });

  test("3 lignes au plus, dans la forme du contrat du Hub : libellé de 80 caractères sans le nombre, entier, chemin relatif", async () => {
    listes.lire = async () => [ligne(12, `Vétérinaires\n${"x".repeat(120)}`), ligne(4), ligne(3), ligne(2)];
    const l = (await apercuEspace(T, Date.now(), true)).a_faire!;
    expect(l.map((x) => x.nombre)).toEqual([12, 4, 3]);
    for (const x of l) {
      expect(Object.keys(x).sort()).toEqual(["chemin", "libelle", "nombre"]);
      expect(x.libelle.length).toBeLessThanOrEqual(80);
      expect(x.libelle).not.toMatch(/[\n\r]/);
      expect(x.chemin).toMatch(/^\/(?!\/)[^\s]{0,199}$/);
      expect(x.chemin).not.toContain("..");
    }
    expect(l[1].libelle).toBe("Liste Mail à mettre à jour : Vétérinaires du Rhône");
    // Un nom trop long se coupe entre deux mots.
    listes.lire = async () => [ligne(1, "Cabinets vétérinaires et cliniques animalières de la région Auvergne")];
    expect((await apercuEspace(T, Date.now(), true)).a_faire![0].libelle).toBe("Liste Mail à mettre à jour : Cabinets vétérinaires et cliniques animalières de…");
  });

  test("le lien produit est celui que l'écran ouvre ; toute autre valeur est ignorée", () => {
    expect(segmentDemande(new URL(cheminSegment(ID), "https://x.invalid").search)).toBe(ID);
    for (const q of ["", "?segment=", "?segment=1", "?segment=//evil.fr", `?segment=${ID}x`, "?siren=123456789"]) expect(segmentDemande(q), q).toBeNull();
  });

  test("lecture ratée, trop longue, ou trop de listes : champ absent, jamais une liste vide ; le reste de l'aperçu sort", async () => {
    ajoute(T, "s1", "Plombiers", 1);
    for (const lire of [async () => Promise.reject(new Error("ODH")), async () => null, () => new Promise<never>(() => {})]) {
      listes.lire = lire;
      const r = await apercuEspace(T, Date.now(), true);
      expect(r).not.toHaveProperty("a_faire");
      expect(r.elements).toHaveLength(1);
    }
  });

  test("ODH lent : absent au premier passage, présent au suivant sans rien relire ; un clic ou un filtre changé recalcule", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let lues = 0;
      let finir = () => {};
      listes.cle = "avant";
      listes.lire = () => (lues++, new Promise((ok) => (finir = () => ok([ligne(4)]))));
      const passage = async () => {
        const r = apercuEspace(T, Date.now(), true);
        await vi.advanceTimersByTimeAsync(A_FAIRE_MS + 10);
        return r;
      };
      expect(await passage()).not.toHaveProperty("a_faire");
      expect(await passage()).not.toHaveProperty("a_faire"); // toujours en cours : le même calcul, pas un second
      expect(lues).toBe(1);
      finir();
      await vi.advanceTimersByTimeAsync(1);
      expect((await passage()).a_faire).toMatchObject([{ nombre: 4 }]);
      expect(lues).toBe(1);
      listes.cle = "après";
      listes.lire = async () => (lues++, []);
      expect((await passage()).a_faire).toEqual([]);
      expect(lues).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  test("un calcul raté ne se garde pas : le passage suivant relit", async () => {
    listes.cle = "même";
    listes.lire = async () => Promise.reject(new Error("ODH"));
    expect(await apercuEspace(T, Date.now(), true)).not.toHaveProperty("a_faire");
    listes.lire = async () => [ligne(2)];
    expect((await apercuEspace(T, Date.now(), true)).a_faire).toMatchObject([{ nombre: 2 }]);
  });

  test("qui ne peut pas mettre à jour n'a rien à faire : lecteur (rien n'est même lu), plan sans envoi", async () => {
    let lues = 0;
    listes.lire = async () => (lues++, [ligne(4)]);
    expect((await apercuEspace(T)).a_faire).toEqual([]);
    expect(lues).toBe(0);
    db.plan = "freemium";
    expect((await apercuEspace(T, Date.now(), true)).a_faire).toEqual([]);
  });
});
