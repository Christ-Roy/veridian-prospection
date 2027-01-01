/**
 * Codes NAF d'un métier : radicaux sans accents ni pluriel, libellés officiels, usage réel mesuré sur les
 * noms ; aucune liste figée. La requête ClickHouse reste paramétrée.
 */
import { describe, expect, test } from "vitest";

import { FiltreInvalide } from "@/atlas/filtres";
import { classerActivites, codesParLibelle, formesFamille, motifMot, motsCles, normaliser, validerActivites } from "@/atlas/activites";
import { SourceClickHouse, SourceSimulee } from "@/atlas/source";

describe("mots et libellés", () => {
  test("radicaux : sans accents, pluriels et mots vides retirés", () => {
    expect(normaliser("Élevage")).toBe("elevage");
    expect(motsCles("Les chasseurs")).toEqual(["chass"]);
    expect(motsCles("toilettage pour chiens")).toEqual(["toilett", "chien"]);
    expect(motsCles("éleveurs")).toEqual(["elev-"]);
  });
  test("23/12 : un radical court tiré d'un métier ne ramène pas le mot nu (mariage ≠ Marie, garage ≠ gare)", () => {
    expect(motsCles("mariage")).toEqual(["mari-"]);
    const mariage = formesFamille(motsCles("mariage")[0]);
    expect(mariage).toContain("mariage");
    expect(mariage).not.toContain("marie");
    expect(mariage).not.toContain("mari");
    expect(formesFamille(motsCles("garage")[0])).not.toEqual(expect.arrayContaining(["gare"]));
    expect(formesFamille(motsCles("garage")[0])).toContain("garage");
    // éleveur et élevage restent une famille, sans « élève »
    expect(formesFamille(motsCles("éleveurs")[0])).toEqual(expect.arrayContaining(["eleveur", "elevage"]));
    expect(formesFamille(motsCles("éleveurs")[0])).not.toContain("eleve");
    // même règle côté expression (source simulée, libellés NAF)
    const r = new RegExp(motifMot(motsCles("mariage")[0]));
    expect(r.test("agence mariage lyon")).toBe(true);
    expect(r.test("marie dupont")).toBe(false);
    // un radical long garde toute sa famille, un mot court typé garde le sien
    expect(formesFamille(motsCles("chasseurs")[0])).toContain("chasse");
    expect(formesFamille(motsCles("Marie")[0])).toContain("marie");
  });
  test("libellés officiels : chasse → 0170Z, élevage de chiens → 0149Z jamais en dur", () => {
    expect(codesParLibelle(motsCles("chasse"))).toContain("0170Z");
    expect(codesParLibelle(motsCles("élevage"))).toEqual(expect.arrayContaining(["0141Z", "0149Z"]));
    expect(codesParLibelle([])).toEqual([]);
  });
  test("mot entier de la famille : chasse, chasseurs oui ; Chasseneuil, châssis non", () => {
    const r = new RegExp(motifMot("chass"));
    for (const ok of ["federation des chasseurs", "societe de chasse", "le chasseur"]) expect(r.test(ok), ok).toBe(true);
    for (const non of ["chasseneuil du poitou", "chassagne montrachet", "garage du chassis"]) expect(r.test(non), non).toBe(false);
    expect(new RegExp(motifMot("toilett")).test("salon de toilettage")).toBe(true);
  });

  test("entrée : 3 lettres au moins, erreur lisible", () => {
    expect(() => validerActivites({ mots: "ab" })).toThrow(FiltreInvalide);
    expect(validerActivites({ mots: "Chasseurs" }).radicaux).toEqual(["chass"]);
  });
});

describe("source", () => {
  test("ClickHouse : mots en paramètres, texte sans accents, comptes du cube par code", async () => {
    const corps: string[] = [];
    const urls: URL[] = [];
    const fetchImpl = (async (url: URL, init: RequestInit) => {
      corps.push(String(init.body));
      urls.push(url);
      const sql = String(init.body);
      const data = sql.includes("market_cube")
        ? [{ naf: "9319Z", entreprises: "60000", contactables: "900", email: "500" }, { naf: "0170Z", entreprises: "472", contactables: "20", email: "12" }]
        : [{ naf: "9319Z", n: "218" }, { naf: "0170Z", n: "3" }];
      return new Response(JSON.stringify({ data }));
    }) as unknown as typeof fetch;
    const s = new SourceClickHouse({ url: "http://ch.test/", user: "u", password: "p" }, fetchImpl);
    const r = await s.activites(["chass"], ["0170Z"], 10);
    // Usage mesuré sur la base maître (toutes les entreprises actives), par les mots entiers de la famille.
    expect(corps[0]).toContain("FROM odh.company_master_current WHERE administrative_status = 'A' AND length(naf_code) = 5 AND hasAnyTokens(name_terms, {m0:Array(String)})");
    expect(corps[0]).not.toContain("chass");
    expect(urls[0].searchParams.get("param_m0")).toContain("'chasseurs'");
    // Le code dont le libellé correspond passe en tête, même avec peu de noms : il n'est jamais coupé par la limite.
    expect(r[0]).toMatchObject({ naf: "0170Z", signaux: ["libelle", "usage"], contactables: 20 });
    expect(r[1]).toMatchObject({ naf: "9319Z", signaux: ["usage"], par_nom: 218, entreprises_actives: 60000 });
  });
  test("simulée : même forme, codes par nom", async () => {
    const r = await new SourceSimulee(300).activites(["simulee"], [], 5);
    expect(r.length).toBeGreaterThan(0);
    expect(r[0].signaux).toContain("usage");
  });
});

describe("classement d'un métier (27/11)", () => {
  const c = (naf: string, signaux: ("libelle" | "usage")[], par_nom: number, entreprises_actives: number) => ({ naf, signaux, par_nom, entreprises_actives });
  test("le libellé officiel passe avant tout code porté seulement par le nom, même très fréquent", () => {
    const r = classerActivites([c("6820B", ["usage"], 900, 50000), c("6420Z", ["usage"], 400, 9000), c("1071C", ["libelle", "usage"], 3, 800), c("1071B", ["libelle"], 0, 120)]);
    expect(r.map((x) => x.naf)).toEqual(["1071C", "1071B", "6420Z", "6820B"]); // nom seul : 6420Z 4,4 % du code, 6820B 1,8 %
  });
  test("libellé : par nombre d'entreprises par le nom, puis le marché entier", () => {
    const r = classerActivites([c("A", ["libelle"], 5, 10), c("B", ["libelle"], 5, 99), c("C", ["libelle", "usage"], 7, 1)]);
    expect(r.map((x) => x.naf)).toEqual(["C", "B", "A"]);
  });
  test("nom seul : par PART du code, chiffres réels de « boulangerie » (prod, 27/11) : les codes géants en bas", () => {
    const r = classerActivites([
      c("1071C", ["libelle", "usage"], 6893, 40572), c("1071B", ["libelle", "usage"], 57, 3122),
      c("6820B", ["usage"], 186, 2159828), c("5610C", ["usage"], 77, 170333), c("4724Z", ["usage"], 70, 5246),
      c("1071A", ["usage"], 57, 1112), c("1071D", ["usage"], 31, 11111), c("6420Z", ["usage"], 23, 155162),
      c("9499Z", ["usage"], 22, 589408), c("6820A", ["usage"], 9, 1231554),
    ]);
    expect(r.map((x) => x.naf)).toEqual(["1071C", "1071B", "1071A", "4724Z", "1071D", "5610C", "6420Z", "6820B", "9499Z", "6820A"]);
  });
  test("ne modifie pas la liste reçue", () => {
    const entree = [c("X", ["usage"], 1, 1), c("Y", ["libelle"], 0, 1)];
    classerActivites(entree);
    expect(entree[0].naf).toBe("X");
  });
});
