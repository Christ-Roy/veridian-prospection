/**
 * Sonde de vie (k3s) : /api/vivant échoue SEULEMENT quand le pool Prisma est figé, jamais quand la base est absente.
 * src/lib/pool-vivant.ts, src/app/api/vivant/route.ts.
 */
import { afterEach, describe, expect, test } from "vitest";
import { etatPool, oublierRequetes, SEUIL_FIGE_MS, suivreRequete } from "@/lib/pool-vivant";
import { GET } from "@/app/api/vivant/route";

afterEach(() => oublierRequetes());

const jamais = () => new Promise<never>(() => {}); // connexion muette : la requête n'aboutit pas

describe("pool figé ou pas", () => {
  test("aucune requête : vivant", async () => {
    expect(etatPool()).toEqual({ fige: false, en_cours: 0, plus_vieille_ms: 0 });
    const res = await GET();
    expect(res.status).toBe(200);
    expect((await res.json()).vivant).toBe(true);
  });

  test("une requête suspendue au-delà du seuil : figé, 503", async () => {
    const debut = Date.now() - SEUIL_FIGE_MS - 1_000;
    void suivreRequete(jamais, () => debut);
    expect(etatPool().fige).toBe(true);
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ vivant: false, en_cours: 1 });
  });

  test("une requête lente sous le seuil (statement_timeout 60 s) : vivant", async () => {
    void suivreRequete(jamais, () => Date.now() - 60_000);
    expect(etatPool()).toMatchObject({ fige: false, en_cours: 1 });
    expect((await GET()).status).toBe(200);
  });

  test("base absente : chaque requête échoue vite, rien ne reste en cours, vivant", async () => {
    for (let i = 0; i < 20; i++) {
      await expect(suivreRequete(() => Promise.reject(new Error("P1001 Can't reach database server")))).rejects.toThrow("P1001");
    }
    expect(etatPool()).toMatchObject({ fige: false, en_cours: 0 });
    expect((await GET()).status).toBe(200);
  });

  test("une requête finie sort du suivi, qu'elle réussisse ou non", async () => {
    await expect(suivreRequete(async () => 42)).resolves.toBe(42);
    expect(etatPool().en_cours).toBe(0);
  });

  test("la sonde n'importe ni Prisma ni ClickHouse (elle ne doit jamais attendre la base)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/app/api/vivant/route.ts", "utf8") + readFileSync("src/lib/pool-vivant.ts", "utf8");
    expect(src).not.toMatch(/from "@\/lib\/prisma"|@prisma\/client|atlas\/source/);
  });
});
