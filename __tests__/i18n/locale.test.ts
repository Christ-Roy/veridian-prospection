/** Résolution de la langue : choix du Hub > Accept-Language (fr ou en) > fr. */
import { describe, expect, test } from "vitest";

import { langueDe, langueDeNavigateur, resoudreLocale } from "@/i18n/locale";

describe("résolution de la langue", () => {
  test("absent ou inconnu : fr", () => {
    expect(resoudreLocale(undefined)).toBe("fr");
    expect(resoudreLocale(null)).toBe("fr");
    expect(resoudreLocale("")).toBe("fr");
    expect(resoudreLocale(42)).toBe("fr");
    expect(resoudreLocale("de")).toBe("fr");
  });
  test("forme régionale : on garde la langue", () => {
    expect(resoudreLocale("en-GB")).toBe("en");
    expect(resoudreLocale("fr-FR")).toBe("fr");
    expect(resoudreLocale("EN_us")).toBe("en");
    expect(langueDe("pt-BR")).toBeNull();
  });
  test("sans locale du Hub, Accept-Language décide (fr ou en seulement)", () => {
    expect(resoudreLocale(undefined, "en-US,en;q=0.9")).toBe("en");
    expect(resoudreLocale(null, "de-DE,de;q=0.9,en;q=0.5")).toBe("en");
    expect(resoudreLocale(undefined, "de-DE,es;q=0.9")).toBe("fr");
    expect(resoudreLocale(undefined, "fr-CH, en;q=0.8")).toBe("fr");
    expect(langueDeNavigateur("en;q=0.2, fr;q=0.9")).toBe("fr");
    expect(langueDeNavigateur("en;q=0")).toBeNull();
  });
  test("le Hub passe avant le navigateur : aucun choix local ne le contredit", () => {
    expect(resoudreLocale("fr", "en-US,en;q=0.9")).toBe("fr");
    expect(resoudreLocale("en", "fr-FR")).toBe("en");
    expect(resoudreLocale("de", "en-US")).toBe("en"); // langue du Hub non servie : on retombe sur le navigateur
  });
});
