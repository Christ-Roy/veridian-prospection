/**
 * Un seul bouton, « Se connecter » (OIDC-FOURNISSEUR, Robert 29/11) : ni mot de passe, ni Google, ni Microsoft, ni code local,
 * et aucun fournisseur Auth.js local. Lu dans les sources servies.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";

import { MESSAGES } from "@/i18n/messages";

/** Le code seul : un commentaire qui dit « ni Google » n'est pas un bouton Google. */
const lire = (f: string) =>
  readFileSync(path.resolve(__dirname, "../../..", f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("l'écran de connexion n'a qu'un bouton, Se connecter", () => {
  const s = lire("src/app/login/login-form.tsx");
  expect(s.match(/<button\b[^>]*\bonClick=\{seConnecter\}/g)).toHaveLength(1);
  // Le libellé vient du catalogue : le bouton lit la clé, et les deux langues la portent.
  expect(s).toMatch(/<button\b[^>]*\bonClick=\{seConnecter\}[^>]*>\s*\{t\("seConnecter"\)\}\s*<\/button>/);
  expect(s).toContain('useTranslations("pages.login")');
  expect(s).not.toMatch(/>\s*Se connecter\s*</);
  expect(MESSAGES.fr.pages.login.seConnecter).toBe("Se connecter");
  expect(MESSAGES.en.pages.login.seConnecter).toBe("Sign in");
  for (const interdit of [/type="password"/i, /Google/, /Microsoft/, /signIn\(/, /credentials/i]) expect(s).not.toMatch(interdit);
  for (const l of ["fr", "en"] as const) expect(JSON.stringify(MESSAGES[l].pages.login)).not.toMatch(/Google|Microsoft|mot de passe|password/i);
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
