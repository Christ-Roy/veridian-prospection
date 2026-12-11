/**
 * Un seul bouton, « Se connecter » (OIDC-FOURNISSEUR, Robert 29/11) : ni mot de passe, ni Google, ni Microsoft, ni code local,
 * et aucun fournisseur Auth.js local. Lu dans les sources servies.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";

/** Le code seul : un commentaire qui dit « ni Google » n'est pas un bouton Google. */
const lire = (f: string) =>
  readFileSync(path.resolve(__dirname, "../../..", f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("l'écran de connexion n'a qu'un bouton, Se connecter", () => {
  const s = lire("src/app/login/login-form.tsx");
  expect(s.match(/<button\b[^>]*\bonClick=\{seConnecter\}/g)).toHaveLength(1);
  expect(s).toMatch(/>\s*Se connecter\s*</);
  for (const interdit of [/type="password"/i, /Google/, /Microsoft/, /signIn\(/, /credentials/i]) expect(s).not.toMatch(interdit);
});

test("aucun fournisseur local dans Auth.js", () => {
  for (const f of ["src/lib/auth-config.ts", "src/lib/auth.config.ts"]) {
    expect(lire(f)).not.toMatch(/providers\/(credentials|google|microsoft|email|nodemailer)/i);
  }
});

test("la déconnexion passe par l'OIDC (fin de session du Hub), plus par signOut d'Auth.js", () => {
  const s = lire("src/components/atlas/menu-compte.tsx");
  expect(s).toContain('"/api/oidc/logout"');
  expect(s).not.toMatch(/signOut\(/);
});
