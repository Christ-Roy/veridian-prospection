import { describe, expect, it } from "vitest";
import { CHAMPS } from "@/atlas/champs";
import { compilerFiltre } from "@/atlas/filtres";
import { SourceClickHouse } from "@/atlas/source";

/**
 * ClickHouse substitue un alias du SELECT à la colonne du même nom partout dans la requête, WHERE compris
 * (prefer_column_name_to_alias = 0, réglage interdit par le profil readonly). Le 23/12, `countIf(…) AS email_envoyable`
 * avec un filtre « email envoyable » rendait l'erreur 184 ILLEGAL_AGGREGATION sur repartir_communes, et
 * `email != '' AS email` avec un filtre sur l'email rendait l'erreur 43 sur la carte. Ce test refuse la classe :
 * aucun alias ne porte le nom d'un identifiant lu par le WHERE de sa requête.
 */
function aliasMasquants(sql: string): string[] {
  const propre = sql.replace(/'(?:[^'\\]|\\.)*'/g, "''").replace(/\{[^}]*\}/g, "?");
  const fautes: string[] = [];
  // Chaque SELECT … FROM … WHERE … ; le WHERE court jusqu'au GROUP BY, ORDER BY ou LIMIT (sous-requêtes comprises, par prudence).
  for (const m of propre.matchAll(/SELECT\s([\s\S]*?)\sFROM\s[\s\S]*?\sWHERE\s([\s\S]*?)(?=\sGROUP BY\s|\sORDER BY\s|\sLIMIT\s|$)/g)) {
    const [, select, where] = m;
    const lus = new Set(where.match(/\b[a-z_][a-z0-9_]*\b/g) ?? []);
    for (const a of select.matchAll(/([^,]+?)\s+AS\s+([a-z_][a-z0-9_]*)/g)) {
      const [, expr, alias] = a;
      if (expr.trim() === alias) continue; // `x AS x` ne change rien
      if (lus.has(alias)) fautes.push(`${alias} (dans « ${sql.slice(0, 90).replace(/\s+/g, " ")}… »)`);
    }
  }
  return fautes;
}

/** Une condition par champ du catalogue qui se compile seule, plus « email envoyable » et « téléphone utilisable ». */
function filtreSurToutChamp() {
  const conditions = CHAMPS.map((c) => ({ champ: c.id, op: c.type === "oui_non" ? "est" : "renseigne", valeur: true })).filter((c) => {
    try {
      compilerFiltre({ conditions: [c] });
      return true;
    } catch {
      return false;
    }
  });
  expect(conditions.map((c) => c.champ)).toEqual(expect.arrayContaining(["email_envoyable", "telephone_envoyable", "email", "site"]));
  // Un filtre porte 40 conditions au plus : un lot par tranche.
  return Array.from({ length: Math.ceil(conditions.length / 40) }, (_, i) => ({ conditions: conditions.slice(i * 40, (i + 1) * 40) }));
}

function sourceEspion() {
  const sqls: string[] = [];
  const fetchImpl = (async (_url: URL, init: RequestInit) => {
    sqls.push(String(init.body));
    return new Response(JSON.stringify({ data: [] }), { status: 200 });
  }) as unknown as typeof fetch;
  return { s: new SourceClickHouse({ url: "http://ch.test/", user: "u", password: "p" }, fetchImpl), sqls };
}

describe("aucun alias ne masque une colonne du WHERE", () => {
  it("le détecteur voit le motif du 23/12 (contrôle positif)", () => {
    expect(aliasMasquants("SELECT countIf(email_envoyable = 1) AS email_envoyable FROM t WHERE email_envoyable = 1 GROUP BY x")).toHaveLength(1);
    expect(aliasMasquants("SELECT email != '' AS email FROM t WHERE email LIKE '%a' LIMIT 3")).toHaveLength(1);
    expect(aliasMasquants("SELECT countIf(x = 1) AS x FROM t WHERE is_deleted = 0 AND empty(b) AND x = 1 GROUP BY y")).toHaveLength(1);
    expect(aliasMasquants("SELECT countIf(email_envoyable = 1) AS n_email_envoyable FROM t WHERE email_envoyable = 1")).toEqual([]);
  });

  it("communes, carte, aperçu, répartition, comptage : filtre sur chaque champ", async () => {
    const { s, sqls } = sourceEspion();
    for (const f of filtreSurToutChamp()) {
      await s.communes(f, "69", "prospection");
      await s.communes(f, "69", "marche");
      await s.points(f, "69");
      await s.compter(f).catch(() => undefined);
      await s.apercu(f, { colonnes: ["nom", "commune", "email", "site", "email_envoyable", "telephone_envoyable"], page: 1, parPage: 10 } as never).catch(() => undefined);
      await s.repartition(f, "taille").catch(() => undefined);
    }
    await s.verifier(["552100554"]);
    expect(sqls.length).toBeGreaterThanOrEqual(5);
    expect(sqls.flatMap(aliasMasquants)).toEqual([]);
  });
});
