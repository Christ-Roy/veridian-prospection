/** Aucune clé ne manque dans l'une des deux langues, aucun texte vide, mêmes variables ICU. */
import { describe, expect, test } from "vitest";

import { MESSAGES } from "@/i18n/messages";

function aplatir(o: unknown, prefixe = ""): Record<string, string> {
  if (typeof o === "string") return { [prefixe]: o };
  if (o && typeof o === "object") return Object.assign({}, ...Object.entries(o).map(([k, v]) => aplatir(v, prefixe ? `${prefixe}.${k}` : k)));
  throw new Error(`valeur non texte à ${prefixe}`);
}
const variables = (s: string) => [...new Set([...s.matchAll(/\{(\w+)\s*[,}]/g)].map((m) => m[1]))].sort();

describe("messages fr / en", () => {
  const fr = aplatir(MESSAGES.fr);
  const en = aplatir(MESSAGES.en);

  test("il y a des messages", () => expect(Object.keys(fr).length).toBeGreaterThan(100));
  test("aucune clé ne manque en anglais", () => expect(Object.keys(fr).filter((k) => !(k in en))).toEqual([]));
  test("aucune clé ne manque en français", () => expect(Object.keys(en).filter((k) => !(k in fr))).toEqual([]));
  test("aucun texte vide", () => {
    expect(Object.entries(fr).filter(([, v]) => !v.trim()).map(([k]) => k)).toEqual([]);
    expect(Object.entries(en).filter(([, v]) => !v.trim()).map(([k]) => k)).toEqual([]);
  });
  test("mêmes variables dans les deux langues", () => {
    const ecarts = Object.keys(fr).filter((k) => k in en && variables(fr[k]).join() !== variables(en[k]).join());
    expect(ecarts).toEqual([]);
  });
  test("aucune clé avec un point (next-intl les refuse)", () => {
    const rec = (o: unknown): string[] => (o && typeof o === "object" ? Object.entries(o).flatMap(([k, v]) => (k.includes(".") ? [k] : rec(v))) : []);
    expect(rec(MESSAGES.fr)).toEqual([]);
    expect(rec(MESSAGES.en)).toEqual([]);
  });
});
