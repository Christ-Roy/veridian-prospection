/**
 * Une fiche montre le nom et la commune du REGISTRE (base maître), ceux que la liste affiche, même quand la vue de
 * prospection porte le nom et la ville d'un site web (25/12, première visite : MINIMAX FRANCE listée, la fiche disait
 * « Experts in fire protection, Bad Oldesloe »). Reprendre l'identité de la vue fait échouer ce fichier.
 */
import { describe, expect, test } from "vitest";

import { FileAttente, SourceClickHouse } from "@/atlas/source";

function source(maitre: Record<string, string> | null) {
  const fetchImpl = (async (_u: URL, init: { body: string }) => {
    const sql = String(init.body);
    if (sql.includes("company_master_current")) return new Response(JSON.stringify({ data: maitre ? [maitre] : [] }));
    if (sql.includes("company_tech_stack_current")) return new Response(JSON.stringify({ data: [] }));
    return new Response(JSON.stringify({ data: [{ identite__nom: "Experts in fire protection", identite__siren: "482491974", lieu__commune: "Bad Oldesloe", lieu__code_postal: "38070", contact__email: "webmaster@minimax.de" }] }));
  }) as unknown as typeof fetch;
  return new SourceClickHouse({ url: "http://ch.test/", user: "u", password: "p" }, fetchImpl, new FileAttente(3), 1);
}

describe("fiche : identité du registre", () => {
  test("nom, commune et code postal viennent de la base maître", async () => {
    const f = await source({ legal_name: "MINIMAX FRANCE SAS", city: "SAINT-QUENTIN-FALLAVIER", postal_code: "38070" }).fiche("482491974");
    expect(f?.identite?.nom).toBe("MINIMAX FRANCE SAS");
    expect(f?.lieu?.commune).toBe("SAINT-QUENTIN-FALLAVIER");
    expect(f?.lieu?.code_postal).toBe("38070");
    // Le reste de la fiche (coordonnées) vient toujours de la vue de prospection.
    expect(f?.contact?.email).toBe("webmaster@minimax.de");
  });

  test("registre absent : la fiche garde ce que porte la vue, sans erreur", async () => {
    const f = await source(null).fiche("482491974");
    expect(f?.identite?.nom).toBe("Experts in fire protection");
    expect(f?.lieu?.commune).toBe("Bad Oldesloe");
  });
});
