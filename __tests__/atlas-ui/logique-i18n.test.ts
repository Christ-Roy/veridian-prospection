/** Couche logique en deux langues : le français ne change pas (défaut), l'anglais traduit, mêmes clés partout. */
import { describe, expect, test } from "vitest";

import { texteErreur, messageErreur, messageExport, ErreurAtlas } from "@/components/atlas/api";
import { diffFiltres, kpisMarche, nomAuteur } from "@/components/atlas/flux";
import { phrasesCrm, phrasesMail, BILAN_CRM_VIDE, BILAN_MAIL_VIDE } from "@/components/atlas/liaisons-logique";
import { construireCondition, formaterCellule, formaterNombre, indexerChamps, libellePoints, libelleColonne, libelleOperateur, phraseCondition, phraseFiltre, saisieVide } from "@/components/atlas/logique";
import { evolution, part } from "@/components/atlas/marche";
import { enteteFiche, formaterEuros, themesFiche } from "@/components/atlas/fiche-logique";
import { titreZone } from "@/components/atlas/carte-logique";
import type { ChampInfo } from "@/components/atlas/types";
import { messagesEn, messagesFr } from "@/i18n/messages";

const cles = (o: object): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === "object" && v ? cles(v).map((x) => `${k}.${x}`) : [k]));

const champ = (id: string, type: ChampInfo["type"], operateurs: string[], libelle: string, groupe = "Lieu"): ChampInfo => ({ id, libelle, type, groupe, operateurs, repartition: false });
const IDX = indexerChamps([
  champ("departement", "liste", ["dans", "hors"], "Département"),
  champ("effectif", "nombre", ["min", "max", "entre"], "Effectif", "Taille et finances"),
  champ("site", "oui_non", ["renseigne"], "Site web", "Web"),
]);

describe("logique : fr inchangé, en traduit", () => {
  test("phrases de filtres", () => {
    const c = { champ: "departement", op: "dans", valeur: ["69", "01"] };
    expect(phraseCondition(c, IDX)).toBe("Département parmi Rhône (69), Ain (01)");
    expect(phraseCondition(c, IDX, "fr")).toBe("Département parmi Rhône (69), Ain (01)");
    expect(phraseCondition(c, IDX, "en")).toBe("Department is one of Rhône (69), Ain (01)");
    const e = { champ: "effectif", op: "entre", valeur: [1000, 25000] };
    expect(phraseCondition(e, IDX)).toBe(`Effectif entre ${formaterNombre(1000)} et ${formaterNombre(25000)}`);
    expect(phraseCondition(e, IDX, "en")).toBe("Headcount range between 1,000 and 25,000");
    expect(phraseFiltre({ conditions: [] }, IDX)).toBe("Toutes les entreprises");
    expect(phraseFiltre({ conditions: [], inclure_bloques: true }, IDX, "en")).toBe("companies excluded from targeting included");
    expect(phraseFiltre({ conditions: [{ champ: "site", op: "renseigne", valeur: false }] }, IDX, "en")).toBe("Website not filled in");
    expect(libelleOperateur("renseigne", "oui_non")).toBe("renseigné ou non");
    expect(libelleOperateur("renseigne", "oui_non", "en")).toBe("filled in or not");
  });

  test("erreurs de saisie, points, nombres, cellules", () => {
    const f = IDX.get("departement")!;
    expect(construireCondition(f, "dans", saisieVide())).toEqual({ ok: false, erreur: "Département : ajoutez au moins une valeur" });
    expect(construireCondition(f, "dans", saisieVide(), "en")).toEqual({ ok: false, erreur: "Department: add at least one value" });
    expect(libellePoints(1)).toBe("1 point");
    expect(libellePoints(3)).toBe("3 points");
    expect(libellePoints(1, "en")).toBe("1 point");
    expect(libellePoints(0, "en")).toBe("0 points");
    expect(formaterNombre(1234567)).toBe(new Intl.NumberFormat("fr-FR").format(1234567));
    expect(formaterNombre(1234567, "en")).toBe("1,234,567");
    expect(formaterCellule(true)).toBe("Oui");
    expect(formaterCellule(true, undefined, undefined, "en")).toBe("Yes");
    expect(libelleColonne("score", IDX, "en")).toBe("Score");
    expect(libelleColonne("a_email", IDX)).toBe("Email connu");
    expect(libelleColonne("a_email", IDX, "en")).toBe("Email known");
  });

  test("flux, fiche, marché, carte, erreurs", () => {
    expect(diffFiltres(null, { conditions: [] }, IDX)).toEqual(["création"]);
    expect(diffFiltres(null, { conditions: [] }, IDX, "en")).toEqual(["creation"]);
    expect(nomAuteur("humain")).toBe("Interface");
    expect(nomAuteur("ia:claude-ai", "en")).toBe("Claude");
    expect(kpisMarche()[0].libelle).toBe("entreprises sur le marché");
    expect(kpisMarche("en")[0].libelle).toBe("companies in the market");
    expect(formaterEuros(1_500_000)).toBe(`${(1.5).toLocaleString("fr-FR")} M€`);
    expect(formaterEuros(1_500_000, "en")).toBe("€1.5M");
    const fiche = { identite: { nom: "Martin", siren: "123456789" }, finances: { chiffre_affaires: 2500 } };
    expect(themesFiche(fiche).map((t) => t.titre)).toEqual(["Identité", "Finances"]);
    expect(themesFiche(fiche, "en").map((t) => t.titre)).toEqual(["Identity", "Finances"]);
    expect(themesFiche(fiche, "en")[0].lignes.map((l) => l.libelle)).toEqual(["Name", "SIREN"]);
    expect(enteteFiche({}, undefined, "en").titre).toBe("Company");
    expect(part(0, 0, "en")).toBe("–");
    expect(part(1, 1000)).toBe("< 1 %");
    expect(part(1, 1000, "en")).toBe("< 1%");
    expect(part(50, 100, "en")).toBe("50%");
    expect(evolution([{ annee: 2015, n: 10 }, { annee: 2025, n: 40 }], 2026, "en")).toBe("× 4 in ten years");
    expect(titreZone([], {}, "en")).toBe("France");
    expect(titreZone(["22", "29", "35", "56"], {})).toBe("Bretagne");
    expect(titreZone(["22", "29", "35", "56"], {}, "en")).toBe("Brittany");
    expect(titreZone(["69", "38", "01", "75", "13"], { "69": "Rhône", "38": "Isère", "01": "Ain", "75": "Paris", "13": "Bouches-du-Rhône" }, "en")).toBe("Rhône, Isère and 3 others");
    expect(messageErreur(429, null)).toBe("Trop de requêtes, patientez quelques secondes.");
    expect(messageErreur(429, null, "en")).toBe("Too many requests, please wait a few seconds.");
    expect(texteErreur(new ErreurAtlas("x", 401, null), "en")).toBe("Session expired: please sign in again.");
    expect(texteErreur(new ErreurAtlas("Réseau indisponible.", 0), "en")).toBe("Network unavailable.");
    expect(texteErreur(new Error("brut"), "en")).toBe("brut");
    expect(messageExport(402, null, "en")).toBe("Export is reserved for paid Veridian plans.");
    expect(messageExport(402, { message: "Réservé" })).toBe("Réservé");
  });

  test("bilans des envois (CRM, Mail)", () => {
    const crm = { ...BILAN_CRM_VIDE, creees: 2, deja: 1 };
    expect(phrasesCrm(crm)).toEqual(["2 sociétés ajoutées", "1 société déjà dans le CRM"]);
    expect(phrasesCrm(crm, "en")).toEqual(["2 companies added", "1 company already in the CRM"]);
    const mail = { ...BILAN_MAIL_VIDE, crees: 3, recus: 3, ecartes: { desinscrit: 2 } };
    expect(phrasesMail(mail, false)).toEqual(["3 nouveaux contacts créés", "2 contacts écartés par Mail", "– désinscrits : 2"]);
    expect(phrasesMail(mail, false, "en")).toEqual(["3 new contacts created", "2 contacts set aside by Mail", "– unsubscribed: 2"]);
  });

  test("mêmes clés en fr et en pour l'espace atlasLogique", () => {
    expect(cles(messagesEn.atlasLogique).sort()).toEqual(cles(messagesFr.atlasLogique).sort());
    expect(cles(messagesFr.atlasLogique).length).toBeGreaterThan(250);
  });
});
