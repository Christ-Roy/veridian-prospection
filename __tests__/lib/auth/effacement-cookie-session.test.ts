/**
 * Effacer le cookie de session : avec l'attribut Secure pour un nom `__Secure-`, sinon le navigateur ignore l'effacement
 * et la session survit à « Se déconnecter » (27/12, cas 66-B du Hub rouge 2 fois sur 7).
 * 1. Le geste lui-même (effacerCookiesSession) pose ses attributs.
 * 2. Contrat : aucun autre fichier de src/ n'efface ce cookie à la main.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { NextResponse } from "next/server";
import { effacerCookiesSession } from "@/lib/auth/session-hub";

describe("effacerCookiesSession", () => {
  test("chaque nom __Secure- part avec Secure, HttpOnly, SameSite=Lax, Path=/ et Max-Age=0, morceaux compris", () => {
    const r = NextResponse.redirect("https://prospection.app.veridian.site/login", 303);
    effacerCookiesSession(r);
    const lignes = r.headers.getSetCookie();
    const securises = lignes.filter((l) => l.startsWith("__Secure-authjs.session-token"));
    expect(securises.map((l) => l.split("=")[0])).toEqual([
      "__Secure-authjs.session-token",
      "__Secure-authjs.session-token.0",
      "__Secure-authjs.session-token.1",
      "__Secure-authjs.session-token.2",
      "__Secure-authjs.session-token.3",
    ]);
    for (const l of securises) {
      expect(l).toMatch(/; Secure/i);
      expect(l).toMatch(/; HttpOnly/i);
      expect(l).toMatch(/; SameSite=lax/i);
      expect(l).toMatch(/; Path=\//);
      expect(l).toMatch(/; Max-Age=0/);
    }
    expect(lignes.filter((l) => l.startsWith("authjs.session-token")).length).toBe(5);
  });
});

describe("contrat : aucun effacement de cookie qui laisserait survivre la session", () => {
  const racine = join(__dirname, "..", "..", "..", "src");
  const fichiers = (d: string): string[] =>
    readdirSync(d).flatMap((n) => {
      const p = join(d, n);
      return statSync(p).isDirectory() ? fichiers(p) : /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
    });
  const sources = fichiers(racine).map((p) => ({ f: relative(racine, p), s: readFileSync(p, "utf8") }));

  test("tout cookies.set({ … maxAge: 0 … }) porte l'attribut secure", () => {
    const fautifs = sources.flatMap(({ f, s }) =>
      [...s.matchAll(/cookies\.set\(\{[^}]*maxAge:\s*0\b[^}]*\}\)/g)].filter((m) => !/\bsecure\b/.test(m[0])).map((m) => `${f} : ${m[0].slice(0, 90)}`),
    );
    expect(fautifs).toEqual([]);
  });

  test("cookies.delete() ne vise jamais le cookie de session (sans Secure, le navigateur l'ignore)", () => {
    const fautifs = sources.flatMap(({ f, s }) =>
      [...s.matchAll(/cookies\.delete\(([^)]*)\)/g)].filter((m) => /session-token|SESSION|COOKIE_NAME|\bnom\b|nomCookieSession/.test(m[1])).map((m) => `${f} : ${m[0]}`),
    );
    expect(fautifs).toEqual([]);
  });
});
