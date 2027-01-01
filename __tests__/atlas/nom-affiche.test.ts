/** Nom d'une entreprise dans un mail (Hub, 01/01/2027) : enseigne d'abord, forme juridique retirée, capitales normales, sigles gardés. */
import { expect, test } from "vitest";

import { nomAffiche } from "@/atlas/nom-affiche";

test.each([
  ["SARL DUPONT ET FILS", null, "5499", "Dupont et Fils"],
  ["DUPONT ET FILS S.A.R.L.", null, "5499", "Dupont et Fils"],
  ["RESTAURANT DE LA GARE", null, "5710", "Restaurant de la Gare"],
  ["L'ATELIER D'ARGENT", null, "5710", "L'Atelier d'Argent"],
  ["E.R.T.P.", null, "5710", "E.R.T.P."],
  ["SGL LASER COIFFURE", null, "5499", "SGL Laser Coiffure"],
  ["EMC CONCEPT", null, "5710", "EMC Concept"],
  ["AU BON VIN", null, "5499", "Au Bon Vin"],
  ["221B DESIGN", null, "5499", "221B Design"],
  ["SAINT-ETIENNE-DE-CUINES SERVICES", null, "5710", "Saint-Etienne-de-Cuines Services"],
  ["BouygTel Pro", null, "5710", "BouygTel Pro"],
  ["zeiko", null, "5710", "Zeiko"],
  ["SAS", null, "5710", "SAS"],
  ["X", "SARL FRANCK CORROYER", "5499", "Franck Corroyer"],
  ["LE MAS DE LOU", null, "5710", "Le Mas de Lou"],
  ["AUX PIEDS NUS", null, "5710", "Aux Pieds Nus"],
  ["ETS MOREL ET CIE", null, "5710", "Ets Morel et Cie"],
  ["ENSEMBLE.S", null, "5710", "Ensemble.s"],
  ["LOMBARD ALEXANDRA", null, "1000", null],
  ["CHAVRET-RECULON ESTELLE", null, "1000", null],
  ["LE PAPE HANNA", null, "1000", null],
  ["BOIS COLOMB", null, "5710", "Bois Colomb"],
  ["VIGOUROUX CAROLE", "CAROL' BEAUTY", "1000", "Carol' Beauty"],
  ["MIREPOIX ET OLLIER", "M&O", "5499", "M&O"],
  ["  DUPONT   ET  FILS ", "  ", "5499", "Dupont et Fils"],
  ["DUPONT ET FILS", null, null, null],
  ["LOMBARD ALEXANDRA", "ALEX COIFFURE", null, "Alex Coiffure"],
])("%s (%s) : %s", (raison, enseigne, forme, attendu) => {
  expect(nomAffiche({ raison, enseigne, forme })).toBe(attendu);
});
