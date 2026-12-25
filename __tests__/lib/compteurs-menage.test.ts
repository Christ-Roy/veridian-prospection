/**
 * La table compteurs se vide de ses fenêtres closes depuis le chemin le plus appelé (consommer), pas seulement depuis
 * tropDeRequetes : le 25/12, 18 321 signatures du Hub vieilles de près d'un mois y dormaient encore.
 */
import { afterEach, describe, expect, test, vi } from "vitest";

const { deleteMany, queryRaw } = vi.hoisted(() => ({ deleteMany: vi.fn(async () => ({ count: 0 })), queryRaw: vi.fn(async () => [{ n: 1 }]) }));
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: queryRaw, compteur: { deleteMany, findUnique: vi.fn() } } }));

import { consommer } from "@/lib/compteurs";

afterEach(() => vi.restoreAllMocks());

describe("ménage des compteurs", () => {
  test("consommer déclenche parfois le ménage des fenêtres de plus de deux jours", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    await consommer("hub-sig:abc", new Date(), 1, 1);
    expect(deleteMany).toHaveBeenCalledTimes(1);
    const borne = (deleteMany.mock.calls[0] as unknown as [{ where: { fenetre: { lt: Date } } }])[0].where.fenetre.lt;
    expect(Date.now() - borne.getTime()).toBeGreaterThanOrEqual(2 * 24 * 3600 * 1000 - 1000);
  });
  test("le plus souvent, aucun ménage (coût nul sur le chemin chaud)", async () => {
    deleteMany.mockClear();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    await consommer("hub-sig:def", new Date(), 1, 1);
    expect(deleteMany).not.toHaveBeenCalled();
  });
});
