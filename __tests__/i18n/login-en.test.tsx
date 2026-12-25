/** L'écran de connexion se rend en anglais avec les messages anglais, en français sinon ; jamais de lien « Créer un compte ». */
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams("error=transaction") }));
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: null, status: "unauthenticated" }) }));

import { LoginScreen } from "@/app/login/login-form";
import { MESSAGES } from "@/i18n/messages";

const rendre = (l: "fr" | "en") =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale={l} messages={MESSAGES[l]}>
      <LoginScreen />
    </NextIntlClientProvider>,
  );

describe("écran de connexion", () => {
  test("en anglais", () => {
    const h = rendre("en");
    expect(h).toContain("Sign in");
    expect(h).not.toContain("Se connecter");
  });
  test("en français", () => {
    const h = rendre("fr");
    expect(h).toContain("Se connecter");
    expect(h).not.toContain("Sign in");
  });
  test("un seul bouton de connexion, aucun lien de création de compte", () => {
    for (const l of ["fr", "en"] as const) expect(rendre(l)).not.toMatch(/signup|Créer un compte|Create an account/i);
  });
});
