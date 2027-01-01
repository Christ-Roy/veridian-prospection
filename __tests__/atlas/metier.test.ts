/**
 * Un métier en mots → des codes NAF, sur un vrai relevé d'ODH (`metiers-releve.json`, noms des entreprises actives, 01/01/2027). Les phrases
 * du Hub d'abord : le segment faux y paraissait juste, avec un bon nombre d'entreprises. Un mot absent du relevé fait échouer le test.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

import { proposerVue, type ChercheActivites } from "@/atlas/phrase";

const releve = JSON.parse(readFileSync(path.join(__dirname, "metiers-releve.json"), "utf8")) as { usage: Record<string, [string, number][]>; actives: Record<string, number> };
const chercher: ChercheActivites = async (radicaux) => {
  const cle = [...radicaux].sort().join("+");
  if (!releve.usage[cle]) throw new Error(`« ${cle} » absent du relevé`);
  return releve.usage[cle].map(([naf, n]) => ({ naf, par_nom: n, signaux: ["usage"], entreprises_actives: releve.actives[naf] ?? 0 }));
};
const lire = async (phrase: string) => {
  const p = await proposerVue(phrase, chercher);
  return { retenus: (p.marche.find((c) => c.champ === "naf")?.valeur ?? []) as string[], choix: p.a_choisir?.activites.map((a) => a.naf) ?? [], p };
};
const SALARIES = "de 10 à 49 salariés en France";

describe("phrases relevées par le Hub", () => {
  test.each([
    ["fabricants d'horlogerie en France", ["2652Z"]],
    ["magasins de maroquinerie et d'articles de voyage de 1 à 9 salariés en France", ["4772B"]],
    [`fabricants de matériel de levage et de manutention ${SALARIES}`, ["2822Z"]],
    [`fabricants de machines d'emballage ${SALARIES}`, ["2829A"]],
    [`fabricants de machines pour l'industrie agroalimentaire ${SALARIES}`, ["2893Z"]],
    ["restaurants de 1 à 9 salariés dans le Bas-Rhin", ["5610A"]],
    ["horlogeries-bijouteries de 1 à 9 salariés en France", ["4777Z"]],
  ])("%s → %s", async (phrase, attendu) => {
    const r = await lire(phrase);
    expect(r.retenus).toEqual(attendu);
    expect(r.choix).toEqual([]);
  });
  test("fabricants de matériel médical : 3250A retenu, sans commerce ni cabinet", async () => {
    const r = await lire(`fabricants de matériel médical ${SALARIES}`);
    expect([...r.retenus, ...r.choix]).toContain("3250A");
    for (const c of r.retenus) expect(Number(c.slice(0, 2))).toBeLessThanOrEqual(33);
  });
  test.each([`fabricants d'enseignes et de panneaux publicitaires ${SALARIES}`, `fabricants de stores et de fermetures ${SALARIES}`])("%s : aucun code ne dit tout, on propose sans rien retenir", async (phrase) => {
    const r = await lire(phrase);
    expect(r.retenus).toEqual([]);
    expect(r.choix.length).toBeGreaterThan(1);
    expect(r.choix.length).toBeLessThanOrEqual(8);
    for (const c of r.choix) expect(Number(c.slice(0, 2)), c).toBeLessThanOrEqual(33);
    // La taille, elle, est comprise : le choix de l'activité complète le filtre.
    expect(r.p.marche.map((c) => c.champ)).toEqual(["effectif"]);
  });
  test("« fabricants » ou « magasins » seuls ne désignent aucun métier", async () => {
    for (const phrase of ["fabricants en Isère", "magasins à Lyon", "industrie dans le Nord"]) {
      const r = await lire(phrase);
      expect([...r.retenus, ...r.choix], phrase).toEqual([]);
      expect(r.p.non_compris.length, phrase).toBeGreaterThan(0);
    }
  });
});

describe("métiers courants", () => {
  // Le premier code retenu est le métier ; les autres, s'il y en a, en sont des voisins permis.
  test.each<[string, string, string[]]>([
    ["plombiers", "4322A", ["4322B"]], ["électriciens", "4321A", []], ["boulangeries", "1071C", []], ["coiffeurs", "9602A", []], ["vétérinaires", "7500Z", []],
    ["dentistes", "8623Z", []], ["menuisiers", "4332A", ["4332B", "1623Z", "3109B"]], ["maçons", "4399C", []], ["couvreurs", "4391B", ["4391A"]], ["garages", "4520A", ["4511Z"]],
    ["paysagistes", "8130Z", []], ["architectes", "7111Z", []], ["avocats", "6910Z", []], ["pharmacies", "4773Z", []], ["opticiens", "4778A", []],
    ["fleuristes", "4776Z", []], ["hôtels", "5510Z", []], ["campings", "5530Z", []], ["taxis", "4932Z", []], ["transporteurs", "4941B", ["4941A", "4932Z"]],
    ["déménageurs", "4942Z", []], ["entreprises de nettoyage", "8121Z", ["8122Z"]], ["agences immobilières", "6831Z", []], ["experts-comptables", "6920Z", []],
    ["imprimeries", "1812Z", []], ["photographes", "7420Z", []], ["auto-écoles", "8553Z", []], ["instituts de beauté", "9602B", []], ["carreleurs", "4333Z", []],
    ["serruriers", "4332B", []], ["traiteurs", "5621Z", []], ["infirmiers", "8690D", []], ["kinésithérapeutes", "8690E", []], ["magasins de meubles", "4759A", []],
    ["magasins de chaussures", "4772A", []], ["fabricants de jouets", "3240Z", []], ["location de voitures", "7711A", ["7711B"]],
  ])("%s → %s", async (phrase, attendu, voisins) => {
    const r = await lire(`${phrase} en Isère`);
    expect(r.retenus[0], `retenus ${r.retenus} ; proposés ${r.choix}`).toBe(attendu);
    for (const c of r.retenus.slice(1)) expect(voisins, `${c} en trop`).toContain(c);
  });
  test.each(["viticulteurs", "salles de sport"])("%s : les noms trompent, le bon code est proposé ou retenu, jamais les syndicats", async (phrase) => {
    const r = await lire(phrase);
    const tous = [...r.retenus, ...r.choix];
    expect(tous, `${tous}`).toContain(phrase === "viticulteurs" ? "0121Z" : "9313Z");
    for (const c of tous) expect(c).not.toMatch(/^(94|68|64|0000)/);
  });
});

test("toutes les activités retenues se lisent en clair, aucune n'est cachée derrière « et 3 autres »", async () => {
  const p = (await lire("transporteurs dans le Rhône")).p;
  const codes = p.marche.find((c) => c.champ === "naf")!.valeur as string[];
  const libelle = p.compris.find((c) => c.libelle.startsWith("métier"))!.libelle;
  for (const c of codes) expect(libelle).toContain(`(${c})`);
});
