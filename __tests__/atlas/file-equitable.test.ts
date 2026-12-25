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
