/** Libellés ODH en deux langues : le français ne change pas (défaut), l'anglais traduit, mêmes clés partout. */
import { describe, expect, test } from "vitest";

import { cleDepuisSaisie, formaterDate, libelleAvecCode, libelleChamp, libelleGroupe, libelleValeur, titreValeur, valeurCorrespond } from "@/atlas/libelles";
import { CHAMPS } from "@/atlas/champs";
import { messagesEn, messagesFr } from "@/i18n/messages";

const cles = (o: object): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === "object" && v ? cles(v).map((x) => `${k}.${x}`) : [k]));

describe("libelles : fr par défaut, en sur demande", () => {
  test("le français est le défaut et ne change pas", () => {
    expect(libelleValeur("forme_juridique", "5710")).toBe("SAS");
    expect(libelleValeur("forme_juridique", "5710", "fr")).toBe("SAS");
    expect(libelleValeur("effectif", "12")).toBe("20 à 49 salariés");
    expect(libelleValeur("effectif", "")).toBe("Non renseignée");
    expect(libelleValeur("departement", "")).toBe("Département inconnu");
    expect(libelleValeur("signal_90j", "cessation")).toBe("Cessation");
    expect(libelleValeur("logiciel", "interne:erp")).toBe("Outil interne (ERP (gestion))");
    expect(titreValeur("forme_juridique", "5498")).toBe("Entreprise unipersonnelle à responsabilité limitée (SARL à associé unique) (code 5498)");
    expect(formaterDate("1970-01-01")).toBe("Inconnue");
    expect(libelleChamp("forme_juridique")).toBe("Forme juridique");
    expect(libelleGroupe("Taille et finances")).toBe("Taille et finances");
  });

  test("l'anglais traduit les énumérations", () => {
    expect(libelleValeur("effectif", "12", "en")).toBe("20 to 49 employees");
    expect(libelleValeur("effectif", "", "en")).toBe("Not provided");
    expect(libelleValeur("forme_juridique", "1000", "en")).toBe("Sole proprietor");
    expect(libelleValeur("forme_juridique", "catégorie 7210", "en")).toBe("Municipality");
    expect(libelleValeur("statut", "ferme", "en")).toBe("Closed");
    expect(libelleValeur("signal_90j", "cessation,reprise", "en")).toBe("Cessation, Activity resumed");
    expect(libelleValeur("logiciel", "interne:crm", "en")).toBe("In-house tool (CRM)");
    expect(libelleValeur("departement", "99", "en")).toBe("Abroad");
    expect(libelleValeur("departement", "", "en")).toBe("Unknown department");
    expect(libelleAvecCode("forme_juridique", "5499", "en")).toBe("SARL · 5499");
    expect(titreValeur("forme_juridique", "5499", "en")).toBe("Limited liability company (code 5499)");
    expect(formaterDate("1970-01-01", "en")).toBe("Unknown");
    expect(libelleChamp("effectif", "en")).toBe("Headcount range");
    expect(libelleGroupe("Taille et finances", "en")).toBe("Size and finances");
  });

  test("ce qui n'a pas de traduction officielle reste en français dans les deux langues", () => {
    expect(libelleValeur("naf", "0149Z", "en")).toBe(libelleValeur("naf", "0149Z", "fr"));
    expect(libelleValeur("departement", "69", "en")).toBe("Rhône (69)");
    expect(libelleValeur("naf_division", "10", "en")).toBe(libelleValeur("naf_division", "10", "fr"));
  });

  test("valeur inconnue : rendue telle quelle dans les deux langues", () => {
    expect(libelleValeur("effectif", "ZZ", "en")).toBe("ZZ");
    expect(libelleValeur("grade", "constructor", "en")).toBe("constructor");
  });

  test("saisie libre : la langue de la personne et le français sont compris", () => {
    expect(cleDepuisSaisie("effectif", "20 to 49 employees", "en")).toBe("12");
    expect(cleDepuisSaisie("effectif", "20 à 49 salariés", "en")).toBe("12");
    expect(cleDepuisSaisie("effectif", "20 à 49 salariés")).toBe("12");
    expect(cleDepuisSaisie("effectif", "20 to 49 employees")).toBe("20 to 49 employees");
    expect(cleDepuisSaisie("forme_juridique", "SAS", "en")).toBe("5710");
    expect(valeurCorrespond("effectif", "12", "employees", "en")).toBe(true);
    expect(valeurCorrespond("effectif", "12", "employees")).toBe(false);
  });

  test("mêmes clés en fr et en, et tous les champs du catalogue sont traduits", () => {
    expect(cles(messagesEn.libelles)).toEqual(cles(messagesFr.libelles));
    for (const c of CHAMPS) {
      expect(libelleChamp(c.id)).toBe(c.libelle);
      expect(libelleChamp(c.id, "en")).not.toBe("");
      expect(Object.keys(messagesEn.libelles.groupes)).toContain(c.groupe);
    }
  });
});
