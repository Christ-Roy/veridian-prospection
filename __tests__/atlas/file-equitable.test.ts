/**
 * File ODH équitable par compte (25/12, ouverture du gratuit) : un compte qui inonde la file ne prend jamais toutes les
 * places du conteneur, et un compte arrivé après lui passe au premier tour libre, pas après ses 50 requêtes.
 * Retirer la part par compte, ou revenir à l'ordre d'arrivée, fait échouer ce fichier.
 */
import { describe, expect, test } from "vitest";

import { avecCompte, FileAttente } from "@/atlas/source";

/** Requête factice qui ne rend la main que quand on la relâche. */
function bloquee() {
  let relacher!: () => void;
  const p = new Promise<void>((r) => (relacher = r));
  return { p, relacher };
}
const tic = () => new Promise((r) => setTimeout(r, 0));

describe("file ODH équitable", () => {
  test("un compte seul ne dépasse pas sa part, même avec des places libres", async () => {
    const file = new FileAttente(3, 2);
    const portes = Array.from({ length: 5 }, bloquee);
    const enCours = portes.map((b) => avecCompte("gros", () => file.executer(() => b.p)));
    await tic();
    expect(file.actives).toBe(2);
    portes.forEach((b) => b.relacher());
    await Promise.all(enCours);
    expect(file.actives).toBe(0);
  });

  test("un compte arrivé après une rafale passe avant la suite de la rafale", async () => {
    const file = new FileAttente(2, 2);
    const ordre: string[] = [];
    const portes = new Map<string, ReturnType<typeof bloquee>>();
    const lancer = (cle: string, id: string) => {
      const b = bloquee();
      portes.set(id, b);
      return avecCompte(cle, () =>
        file.executer(async () => {
          ordre.push(id);
          await b.p;
        }),
      );
    };
    const tout = [...Array.from({ length: 6 }, (_, i) => lancer("gros", `gros${i}`))];
    await tic();
    tout.push(lancer("petit", "petit0"));
    await tic();
    expect(ordre).toEqual(["gros0", "gros1"]);
    portes.get("gros0")!.relacher();
    await tic();
    await tic();
    // La place libérée revient au compte qui attend son tour, pas au 3e de la rafale.
    expect(ordre[2]).toBe("petit0");
    for (const b of portes.values()) b.relacher();
    // Les portes créées après coup se relâchent aussi.
    for (let i = 0; i < 10; i++) {
      await tic();
      for (const b of portes.values()) b.relacher();
    }
    await Promise.all(tout);
    expect(ordre).toHaveLength(7);
  });

  test("le compte vient de avecCompte, sans paramètre", async () => {
    const file = new FileAttente(3, 1);
    const a = bloquee();
    const b = bloquee();
    const pa = avecCompte("a", () => file.executer(() => a.p));
    const pb = avecCompte("b", () => file.executer(() => b.p));
    await tic();
    expect(file.actives).toBe(2);
    a.relacher();
    b.relacher();
    await Promise.all([pa, pb]);
  });

  test("une requête qui échoue rend sa place", async () => {
    const file = new FileAttente(1, 1);
    await expect(avecCompte("x", () => file.executer(() => Promise.reject(new Error("boum"))))).rejects.toThrow("boum");
    expect(file.actives).toBe(0);
    await expect(avecCompte("x", () => file.executer(async () => 1))).resolves.toBe(1);
  });
});

describe("file ODH sans compte", () => {
  test("une tâche interne (sans compte) garde toutes les places du conteneur", async () => {
    const file = new FileAttente(3, 1);
    const portes = Array.from({ length: 4 }, bloquee);
    const enCours = portes.map((b) => file.executer(() => b.p));
    await tic();
    expect(file.actives).toBe(3);
    portes.forEach((b) => b.relacher());
    await Promise.all(enCours);
  });
});

describe("file ODH : plafond d'attente et abandon (25/12)", () => {
  test("au-delà de attenteMax requêtes en attente, l'espace reçoit TropDeRecherches (429)", async () => {
    const { TropDeRecherches } = await import("@/lib/mcp/erreur");
    const file = new FileAttente(1, 1, 3, 60_000);
    const porte = bloquee();
    const enCours = [avecCompte("x", () => file.executer(() => porte.p))];
    for (let i = 0; i < 3; i++) enCours.push(avecCompte("x", () => file.executer(async () => undefined)));
    await tic();
    const refus = avecCompte("x", () => file.executer(async () => undefined));
    await expect(refus).rejects.toBeInstanceOf(TropDeRecherches);
    await expect(refus).rejects.toMatchObject({ status: 429 });
    // Un autre espace n'est pas concerné.
    const autre = avecCompte("y", () => file.executer(async () => "ok"));
    porte.relacher();
    await Promise.all(enCours);
    await expect(autre).resolves.toBe("ok");
  });

  test("une requête qui attend plus de delaiMs sort de la file et ne prend jamais de place", async () => {
    const { TropDeRecherches } = await import("@/lib/mcp/erreur");
    const file = new FileAttente(1, 1, 50, 30);
    const porte = bloquee();
    const premiere = avecCompte("x", () => file.executer(() => porte.p));
    let lancee = false;
    const abandonnee = avecCompte("y", () => file.executer(async () => (lancee = true)));
    await expect(abandonnee).rejects.toBeInstanceOf(TropDeRecherches);
    porte.relacher();
    await premiere;
    await tic();
    expect(lancee).toBe(false);
    expect(file.actives).toBe(0);
    await expect(avecCompte("y", () => file.executer(async () => 2))).resolves.toBe(2);
  });
});

describe("identifiant de requête ODH", () => {
  test("query_id porte l'id d'espace, unique à chaque envoi et à chaque nouvel essai", async () => {
    const { SourceClickHouse } = await import("@/atlas/source");
    const ids: string[] = [];
    let n = 0;
    const fetchImpl = (async (u: URL) => {
      ids.push(new URL(u).searchParams.get("query_id") ?? "");
      if (n++ === 0) return new Response("Code: 202. Too many simultaneous queries", { status: 500 });
      return new Response(JSON.stringify({ data: [{ n: "1" }] }));
    }) as unknown as typeof fetch;
    const s = new SourceClickHouse({ url: "http://ch.test/", user: "u", password: "p" }, fetchImpl, new FileAttente(3), 1);
    await avecCompte("19d3c4c6-ccb3-4850-940a-71e3e90c6624", () => s.compter({}));
    expect(ids).toHaveLength(2);
    for (const id of ids) {
      expect(id).toMatch(/^prospection\.19d3c4c6-ccb3-4850-940a-71e3e90c6624\.[0-9a-f-]{36}$/);
      // Le découpage par le point rend l'espace entier, même quand son id contient des tirets.
      expect(id.split(".")[1]).toBe("19d3c4c6-ccb3-4850-940a-71e3e90c6624");
    }
    expect(new Set(ids).size).toBe(2);
  });
});

describe("réglage de prod de la file", () => {
  test("la source garde 4 requêtes en vol par conteneur et 2 par espace (accord ODH du 25/12)", async () => {
    const { SourceClickHouse } = await import("@/atlas/source");
    let enVol = 0;
    let pic = 0;
    const portes: (() => void)[] = [];
    const fetchImpl = (async () => {
      enVol++;
      pic = Math.max(pic, enVol);
      await new Promise<void>((r) => portes.push(r));
      enVol--;
      return new Response(JSON.stringify({ data: [{ n: "1" }] }));
    }) as unknown as typeof fetch;
    const s = new SourceClickHouse({ url: "http://ch.test/", user: "u", password: "p" }, fetchImpl);
    const tout = ["a", "a", "a", "b", "b", "b", "c"].map((cle) => avecCompte(cle, () => s.compter({})));
    for (let i = 0; i < 5; i++) await tic();
    expect(pic).toBe(4);
    for (let i = 0; i < 20 && portes.length; i++) {
      portes.splice(0).forEach((r) => r());
      await tic();
      await tic();
    }
    await Promise.all(tout);
    expect(pic).toBe(4);
  });
});
