/**
 * Autoremplissage de l'onboarding : societe_chercher (candidats sans coordonnée, 60 par minute) et profil_societe (l'entreprise de
 * celui qui s'inscrit : coordonnées seulement si le domaine de son adresse prouvée concorde ; 2 SIREN par jour).
 */
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.hoisted(() => {
  process.env.ATLAS_SIMULE = "1";
});
const compteurs = vi.hoisted(() => new Map<string, number>());
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/compteurs", () => ({
  minuitParis: async () => new Date("2026-12-24T23:00:00Z"),
  consommer: async (cle: string, _f: Date, n: number, plafond: number) => {
    const t = compteurs.get(cle) ?? 0;
    if (t + n > plafond) return { accepte: false, total: t };
    compteurs.set(cle, t + n);
    return { accepte: true, total: t + n };
  },
  rendre: async (cle: string, _f: Date, n: number) => void compteurs.set(cle, Math.max(0, (compteurs.get(cle) ?? 0) - n)),
  lireCompteur: async (cle: string) => compteurs.get(cle) ?? 0,
  tropDeRequetes: async (cle: string, plafond: number) => {
    const t = (compteurs.get(cle) ?? 0) + 1;
    compteurs.set(cle, t);
    return t > plafond;
  },
}));

const pages = vi.hoisted(() => ({ lecture: { pages: [] as unknown[], statut: "aucun_site" }, sites: [] as (string | null | undefined)[] }));
vi.mock("@/atlas/pages-societe", () => ({ lirePagesSite: async (site: string | null) => (pages.sites.push(site), pages.lecture) }));

import { OUTILS_ATLAS } from "@/atlas/outils-mcp";
import { domaineConcorde, estWebmail } from "@/atlas/societes";
import { sourceMarche } from "@/atlas/source";
import { traiter } from "@/lib/mcp/protocole";
import type { UserContext } from "@/lib/auth/user-context";

function ctx(email: string, tenantId = "tenant-A", userId = "u-1") {
  const c: UserContext = { userId, email, tenantId, tenantOwnerId: userId, workspaces: [{ id: "w", name: "W", slug: "w", role: "member", visibilityScope: "all" }], isAdmin: false, activeWorkspaceId: "w" };
  return { ctx: c, workspaceId: "w", client: "claude" };
}
const direct = (nom: string, args: Record<string, unknown>, c = ctx("moi@exemple.fr")) => {
  const o = OUTILS_ATLAS.find((x) => x.name === nom)!;
  return o.run(o.input.parse(args), c);
};
const refus = (f: () => Promise<unknown>) => f().then(() => null, (e: Error & { status?: number }) => ({ message: e.message, status: e.status }));
const lignes = () => (sourceMarche() as unknown as { lignes: Record<string, unknown>[] }).lignes;
const avecSiteEtMail = () => lignes().find((l) => l.site && l.email)!;
const COORD = /@|\b0[1-9](?:[ .]?\d{2}){4}\b|"email"|"telephone"/;

beforeEach(() => {
  compteurs.clear();
  pages.sites.length = 0;
  pages.lecture = { pages: [], statut: "aucun_site" };
  process.env.ATLAS_GRATUIT_COORDONNEES = "";
});

describe("societe_chercher", () => {
  test("par nom, par SIREN, par domaine et par URL : des candidats, jamais une coordonnée, même si la source en rend", async () => {
    const l = avecSiteEtMail();
    for (const q of ["entreprise 12", String(l.siren), String(l.site), `https://www.${l.site}/accueil?x=1`]) {
      const r = (await direct("societe_chercher", { q })) as { candidats: Record<string, unknown>[] };
      expect(r.candidats.length, q).toBeGreaterThan(0);
      expect(Object.keys(r.candidats[0]).every((k) => ["siren", "nom", "enseigne", "ville", "code_postal", "naf_libelle", "site", "effectif_tranche"].includes(k))).toBe(true);
      expect(JSON.stringify(r)).not.toMatch(COORD);
    }
    const par = (await direct("societe_chercher", { q: String(l.site) })) as { candidats: { siren: string; site: string }[] };
    expect(par.candidats[0]).toMatchObject({ siren: String(l.siren), site: l.site });

    const espion = vi.spyOn(sourceMarche(), "chercher").mockResolvedValue([
      { siren: "123456789", nom: "Boulangerie Martin", enseigne: null, commune: "Lyon", code_postal: "69001", departement: "69", naf: "1071C", activite: null, effectif: "02", date_creation: null, active: true, prospectable: true, site: "martin.fr", email: "jean@martin.fr", telephone: "0472000000" } as never,
      { siren: "987654321", nom: "Fermée SA", enseigne: null, commune: "Lyon", code_postal: "69001", departement: "69", naf: null, activite: null, effectif: null, date_creation: null, active: false, prospectable: false, site: null } as never,
    ]);
    const r = (await direct("societe_chercher", { q: "martin" })) as { candidats: unknown[] };
    espion.mockRestore();
    expect(r.candidats).toEqual([{ siren: "123456789", nom: "Boulangerie Martin", ville: "Lyon", code_postal: "69001", naf_libelle: expect.any(String), site: "martin.fr", effectif_tranche: "3 à 5 salariés" }]);
    expect(JSON.stringify(r)).not.toMatch(COORD);
  });

  test("limite : 8 par défaut, 20 au plus, actives seulement", async () => {
    expect(OUTILS_ATLAS.find((o) => o.name === "societe_chercher")!.input.safeParse({ q: "entreprise", limite: 21 }).success).toBe(false);
    expect(((await direct("societe_chercher", { q: "entreprise" })) as { candidats: unknown[] }).candidats).toHaveLength(8);
    expect(((await direct("societe_chercher", { q: "entreprise", limite: 20 })) as { candidats: unknown[] }).candidats).toHaveLength(20);
    expect(((await direct("societe_chercher", { q: "entreprise", limite: 3 })) as { candidats: unknown[] }).candidats).toHaveLength(3);
  });

  test("60 appels par minute et par utilisateur : le 61e est refusé en 429 ; un autre utilisateur n'est pas touché", async () => {
    for (let i = 0; i < 60; i++) await direct("societe_chercher", { q: "entreprise", limite: 1 });
    const e = await refus(() => direct("societe_chercher", { q: "entreprise", limite: 1 }));
    expect(e).toMatchObject({ status: 429 });
    expect(e!.message).toMatch(/60 par minute/);
    await expect(direct("societe_chercher", { q: "entreprise", limite: 1 }, ctx("autre@exemple.fr", "tenant-B", "u-2"))).resolves.toBeTruthy();
  });

  test("rien trouvé : réponse lisible", async () => {
    const r = (await direct("societe_chercher", { q: "zzzintrouvablezzz" })) as { candidats: unknown[]; note: string };
    expect(r.candidats).toEqual([]);
    expect(r.note).toMatch(/Aucune entreprise active/);
  });
});

describe("profil_societe : domaine de l'adresse prouvée", () => {
  const profil = (siren: unknown, email: string, tenant = "tenant-A") => direct("profil_societe", { siren: String(siren) }, ctx(email, tenant)) as Promise<{ coordonnees: Record<string, string> | null; coordonnees_statut: string; pages: unknown[]; pages_statut: string; identite: Record<string, unknown>; dirigeant: unknown; activite: { naf: { code: string; libelle: string } } }>;
  const domaineMail = (l: Record<string, unknown>) => String(l.email).split("@")[1];

  test("domaine du site, ou du mail de l'entreprise, ou sous-domaine : coordonnées jointes", async () => {
    const l = avecSiteEtMail();
    for (const email of [`moi@${l.site}`, `moi@${domaineMail(l)}`, `moi@mail.${l.site}`, `MOI@WWW.${String(l.site).toUpperCase()}`]) {
      compteurs.clear();
      const r = await profil(l.siren, email);
      expect(r.coordonnees_statut, email).toBe("jointes");
      expect(r.coordonnees).toEqual({ email: l.email, telephone: l.telephone || null, site: l.site });
    }
  });

  test("domaine différent : identité seule, coordonnees null, domaine_non_concordant, et aucune adresse dans la sortie", async () => {
    const l = avecSiteEtMail();
    const r = await profil(l.siren, "moi@autre-societe.fr");
    expect(r.coordonnees).toBeNull();
    expect(r.coordonnees_statut).toBe("domaine_non_concordant");
    expect(r.identite).toMatchObject({ siren: String(l.siren), nom: l.nom });
    expect(r.activite.naf.code).toBe(l.naf);
    expect(JSON.stringify(r)).not.toMatch(COORD);
    expect(JSON.stringify(r)).not.toContain(String(l.site));
  });

  test("un webmail ne concorde jamais, même quand l'entreprise est elle-même chez ce webmail", async () => {
    const l = avecSiteEtMail();
    for (const w of ["gmail.com", "googlemail.com", "outlook.com", "outlook.fr", "hotmail.fr", "orange.fr", "free.fr", "yahoo.fr", "laposte.net", "icloud.com", "wanadoo.fr", "sfr.fr", "proton.me", "gmail.fr"]) {
      expect(estWebmail(w), w).toBe(true);
      expect(domaineConcorde(`moi@${w}`, [w, `contact@${w}`, String(l.site)]), w).toBe(false);
      compteurs.clear();
      expect((await profil(l.siren, `moi@${w}`)).coordonnees, w).toBeNull();
    }
    const espion = vi.spyOn(sourceMarche(), "fiche").mockResolvedValue({ contact: { email: "boulangerie@orange.fr", telephone: "0472000000" }, web: { site: null } } as never);
    const r = await profil(l.siren, "moi@orange.fr");
    espion.mockRestore();
    expect(r.coordonnees).toBeNull();
    expect(r.coordonnees_statut).toBe("domaine_non_concordant");
  });

  test("adresse illisible, vide ou sans arobase : jamais de coordonnée", () => {
    for (const e of ["", "pas-un-mail", "@", "x@", "x@localhost"]) expect(domaineConcorde(e, ["localhost", "exemple.fr"]), e).toBe(false);
    expect(domaineConcorde("moi@exemple.fr", [null, undefined, ""])).toBe(false);
    expect(domaineConcorde("moi@exemple.fr", ["https://www.exemple.fr/contact"])).toBe(true);
    expect(domaineConcorde("moi@notexemple.fr", ["exemple.fr"])).toBe(false);
    expect(domaineConcorde("moi@exemple.fr.evil.com", ["exemple.fr"])).toBe(false);
  });

  test("le dirigeant public sans son adresse ; pages vides avec leur statut", async () => {
    const l = avecSiteEtMail();
    const espion = vi.spyOn(sourceMarche(), "fiche").mockResolvedValue({
      identite: { nom: "Martin SAS", forme_juridique: "SAS" }, dirigeant: { nom: "Jean Martin", role: "Président", email: "jean.martin@martin.fr" }, contact: { email: "contact@martin.fr", telephone: "04 72 00 00 00" }, web: { site: "martin.fr" },
    } as never);
    const r = await profil(l.siren, "moi@martin.fr");
    espion.mockRestore();
    expect(r.dirigeant).toEqual({ nom: "Jean Martin", role: "Président" });
    expect(JSON.stringify(r)).not.toContain("jean.martin@");
    expect(r.coordonnees).toEqual({ email: "contact@martin.fr", telephone: "04 72 00 00 00", site: "martin.fr" });
    // Les pages lues sur le site (lecteur simulé ici : pages-societe.test.ts) sont rendues telles quelles, avec leur statut.
    expect(pages.sites).toEqual(["martin.fr"]);
    pages.lecture = { pages: [{ url: "https://martin.fr/", titre: "Martin", description: "d", texte: "t" }], statut: "ok" };
    const bis = await profil(l.siren, "moi@martin.fr");
    expect(bis.pages).toHaveLength(1);
    expect(bis.pages_statut).toBe("ok");
    // Un texte de tiers voyage avec son annonce ; sans page, rien à annoncer.
    expect(bis).toHaveProperty("pages_avertissement", expect.stringMatching(/non fiable/i));
    expect(r).not.toHaveProperty("pages_avertissement");
  });

  test("site donné par la personne : lu à la place du site déclaré, sans ouvrir de coordonnée ; 5 domaines par jour ; illisible, refusé", async () => {
    const l = avecSiteEtMail();
    const avec = (site: string, email = "moi@le-mien.fr") => direct("profil_societe", { siren: String(l.siren), site }, ctx(email, "tenant-site")) as Promise<Record<string, unknown>>;
    pages.sites.length = 0;
    const r = await avec("https://www.le-mien.fr/accueil");
    expect(pages.sites).toEqual(["le-mien.fr"]);
    expect(r).toMatchObject({ pages_source: "site_donne", coordonnees: null, coordonnees_statut: "domaine_non_concordant" });
    await avec("le-mien.fr");
    for (const n of [2, 3, 4, 5]) await avec(`site${n}.fr`);
    expect(await refus(() => avec("site6.fr"))).toMatchObject({ status: 429 });
    expect(pages.sites).not.toContain("site6.fr");
    await expect(avec("pas un site")).rejects.toThrow(/adresse de site/);
  });

  test("2 SIREN distincts par jour et par espace, le même SIREN relu ne recompte pas, un autre espace n'est pas touché", async () => {
    const [a, b, c] = lignes().filter((x) => x.site && x.email);
    await profil(a.siren, "moi@exemple.fr");
    await profil(a.siren, "moi@exemple.fr");
    await profil(b.siren, "moi@exemple.fr");
    await profil(a.siren, "moi@exemple.fr");
    const e = await refus(() => profil(c.siren, "moi@exemple.fr"));
    expect(e).toMatchObject({ status: 429 });
    expect(e!.message).toMatch(/2 entreprises distinctes/);
    expect((await profil(c.siren, "moi@exemple.fr", "tenant-B")).identite.siren).toBe(String(c.siren));
  });

  test("SIREN inconnu : 404 lisible, sans consommer le plafond", async () => {
    const e = await refus(() => profil("000000001", "moi@exemple.fr"));
    expect(e).toMatchObject({ status: 404 });
    expect(compteurs.size).toBe(0);
  });

  test("les coordonnées ne sont retirées ni au plan gratuit masqué ni dans un programme : le contrôle est le domaine", async () => {
    process.env.ATLAS_GRATUIT_COORDONNEES = "masque";
    const l = avecSiteEtMail();
    const appel = async (restreint: boolean, email: string) => {
      const r = await traiter({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "profil_societe", arguments: { siren: String(l.siren) } } }, ctx(email), () => {}, false, restreint);
      return JSON.parse((r!.result as { content: { text: string }[] }).content[0].text);
    };
    for (const restreint of [false, true]) {
      compteurs.clear();
      expect((await appel(restreint, `moi@${l.site}`)).coordonnees.email, `restreint=${restreint}`).toBe(l.email);
      compteurs.clear();
      const non = await appel(restreint, "moi@gmail.com");
      expect(non.coordonnees).toBeNull();
      expect(JSON.stringify(non)).not.toMatch(/@/);
    }
  });
});
