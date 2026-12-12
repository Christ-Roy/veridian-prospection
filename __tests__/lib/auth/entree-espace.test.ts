/** Organisation où entrer après une connexion OIDC (VER-252) : claim `veridian_orgs` croisé avec les espaces d'ici. */
import { describe, expect, test } from "vitest";

import { entreeEspace, type Espace } from "@/lib/auth/espaces";

const esp = (id: string, hubTenantId: string | null): Espace => ({ id, nom: id, role: "member", membres: 2, hubTenantId });
const A = esp("a", "11111111-1111-4111-8111-111111111111");
const B = esp("b", "22222222-2222-4222-8222-222222222222");
const LIBRE = esp("libre", null);

describe("entreeEspace", () => {
  test("une seule organisation : on y entre directement", () => {
    expect(entreeEspace([A], [A.hubTenantId!], null)).toEqual({ action: "poser", id: "a" });
  });

  test("plusieurs organisations sans choix mémorisé : écran de choix", () => {
    expect(entreeEspace([A, B], [A.hubTenantId!, B.hubTenantId!], null)).toEqual({ action: "choisir" });
  });

  test("plusieurs organisations, choix mémorisé encore valable : on le garde", () => {
    expect(entreeEspace([A, B], [A.hubTenantId!, B.hubTenantId!], "b")).toEqual({ action: "garder" });
  });

  test("choix mémorisé d'un espace qui n'est plus le sien : on redemande", () => {
    expect(entreeEspace([A, B], [A.hubTenantId!, B.hubTenantId!], "zzz")).toEqual({ action: "choisir" });
  });

  test("le Hub ne liste plus une organisation (fermée, retiré) : elle sort du choix", () => {
    expect(entreeEspace([A, B], [B.hubTenantId!.toUpperCase()], null)).toEqual({ action: "poser", id: "b" });
    expect(entreeEspace([A, B], [B.hubTenantId!], "a")).toEqual({ action: "poser", id: "b" });
  });

  test("un espace sans lien Hub reste proposé (on ne peut pas en juger)", () => {
    expect(entreeEspace([A, LIBRE], [A.hubTenantId!], null)).toEqual({ action: "choisir" });
  });

  test("claim absent : on s'en tient aux espaces d'ici", () => {
    expect(entreeEspace([A, B], null, null)).toEqual({ action: "choisir" });
    expect(entreeEspace([A], null, null)).toEqual({ action: "poser", id: "a" });
  });

  test("aucun espace : rien à poser, le contexte dira no_workspace", () => {
    expect(entreeEspace([], [], null)).toEqual({ action: "garder" });
  });
});
