/**
 * Garde-fou SSRF de la lecture de sites tiers (src/lib/fetch-sur.ts) : schéma et port, IP interdites, DNS résolu une fois et connexion
 * à l'IP vérifiée, redirections revérifiées, délai, taille, type.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, test, vi } from "vitest";

import { creerRequeteur, domaineEnregistrable, ErreurFetch, ipPublique, lireUrlSure, optionsHttps, verifierUrl, type Requeteur, type Resolveur } from "@/lib/fetch-sur";

const UA = "VeridianAtlas/1.0 (+https://prospection.app.veridian.site)";
const base = { delaiMs: 4000, octetsMax: 1_000_000, types: ["text/html"], userAgent: UA };
const html = (corps = "<html></html>", extra: Record<string, string> = {}) => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8", ...extra }, corps: Buffer.from(corps) });
const redirige = (location: string) => ({ status: 301, headers: { location }, corps: Buffer.alloc(0) });
const publique: Resolveur = async () => [{ address: "93.184.216.34", family: 4 }];
const code = (p: Promise<unknown>) => p.then(() => "aucune erreur", (e: ErreurFetch) => e.code);

describe("schéma, port, identifiants, domaine", () => {
  test("https:443 seul par défaut ; http:80 seulement sur autorisation ; tout autre port refusé", () => {
    const d = "exemple.fr";
    expect(verifierUrl("https://exemple.fr/a", d).href).toBe("https://exemple.fr/a");
    expect(verifierUrl("https://exemple.fr:443/a", d).port).toBe("");
    expect(() => verifierUrl("http://exemple.fr/", d)).toThrow(expect.objectContaining({ code: "protocole" }));
    expect(verifierUrl("http://exemple.fr/", d, true).protocol).toBe("http:");
    for (const u of ["https://exemple.fr:8443/", "https://exemple.fr:80/", "http://exemple.fr:8080/", "http://exemple.fr:443/"]) {
      expect(() => verifierUrl(u, d, true), u).toThrow(expect.objectContaining({ code: "port" }));
    }
    for (const u of ["ftp://exemple.fr/", "file:///etc/passwd", "gopher://exemple.fr/", "javascript:alert(1)", "pas une url"]) expect(() => verifierUrl(u, d, true), u).toThrow(ErreurFetch);
    expect(() => verifierUrl("https://u:p@exemple.fr/", d)).toThrow(expect.objectContaining({ code: "identifiants" }));
  });

  test("jamais une adresse IP en guise de nom, jamais un autre domaine", () => {
    for (const u of ["https://127.0.0.1/", "https://169.254.169.254/latest/meta-data", "https://[::1]/", "https://100.64.0.1/", "https://2130706433/", "https://0x7f000001/"]) {
      expect(() => verifierUrl(u, "exemple.fr"), u).toThrow(ErreurFetch);
    }
    expect(() => verifierUrl("https://autre.fr/", "exemple.fr")).toThrow(expect.objectContaining({ code: "domaine" }));
    expect(() => verifierUrl("https://exemple.fr.evil.com/", "exemple.fr")).toThrow(expect.objectContaining({ code: "domaine" }));
    expect(verifierUrl("https://www.exemple.fr/", "exemple.fr").hostname).toBe("www.exemple.fr");
    expect(domaineEnregistrable("a.b.exemple.co.uk")).toBe("exemple.co.uk");
    expect(domaineEnregistrable("www.exemple.fr")).toBe("exemple.fr");
  });
});

describe("adresses interdites", () => {
  test("privées, loopback, link-local, métadonnées, CGNAT du tailnet, ULA, mappées : refusées ; publiques : permises", () => {
    for (const ip of ["10.1.2.3", "127.0.0.1", "127.255.255.254", "169.254.169.254", "169.254.0.1", "100.64.0.1", "100.100.100.100", "100.127.255.255", "172.16.0.1", "172.31.255.255", "192.168.1.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1",
      "::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:7f00:1", "2001:db8::1", "2002:a9fe:a9fe::1", "2002:7f00:1::", "::127.0.0.1", "::a00:1", "::a9fe:a9fe", "pas une ip", ""]) {
      expect(ipPublique(ip), ip).toBe(false);
    }
    for (const ip of ["93.184.216.34", "8.8.8.8", "100.63.255.255", "100.128.0.1", "172.15.0.1", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) expect(ipPublique(ip), ip).toBe(true);
  });

  test("après une redirection du même domaine, la nouvelle adresse est résolue et vérifiée : une interne n'est jamais contactée", async () => {
    for (const ip of ["10.0.0.5", "2002:a00:5::1", "::10.0.0.5"]) {
      const requete = vi.fn<Requeteur>(async () => redirige("https://interne.exemple.fr/"));
      const dns: Resolveur = async (h) => [h === "interne.exemple.fr" ? { address: ip, family: ip.includes(":") ? 6 : 4 } : { address: "93.184.216.34", family: 4 }];
      expect(await code(lireUrlSure("https://exemple.fr/", { ...base, resoudre: dns, requete })), ip).toBe("ip_interdite");
      expect(requete, ip).toHaveBeenCalledOnce();
    }
  });

  test("une seule réponse DNS privée parmi plusieurs suffit à refuser, et aucune connexion n'est ouverte", async () => {
    const requete = vi.fn<Requeteur>(async () => html());
    const dns: Resolveur = async () => [{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.5", family: 4 }];
    expect(await code(lireUrlSure("https://exemple.fr/", { ...base, resoudre: dns, requete }))).toBe("ip_interdite");
    for (const ip of ["127.0.0.1", "169.254.169.254", "100.64.0.9", "::1", "fd00::1", "2002:a9fe:a9fe::1", "::10.0.0.1"]) {
      expect(await code(lireUrlSure("https://exemple.fr/", { ...base, resoudre: async () => [{ address: ip, family: ip.includes(":") ? 6 : 4 }], requete })), ip).toBe("ip_interdite");
    }
    expect(requete).not.toHaveBeenCalled();
    expect(await code(lireUrlSure("https://exemple.fr/", { ...base, resoudre: async () => [], requete }))).toBe("dns");
    expect(await code(lireUrlSure("https://exemple.fr/", { ...base, resoudre: async () => { throw new Error("NXDOMAIN"); }, requete }))).toBe("dns");
  });

  test("le DNS est résolu une fois par saut et la connexion va à l'IP vérifiée, jamais au nom", async () => {
    const resoudre = vi.fn<Resolveur>(publique);
    const requete = vi.fn<Requeteur>(async () => html());
    await lireUrlSure("https://exemple.fr/a", { ...base, resoudre, requete });
    expect(resoudre).toHaveBeenCalledTimes(1);
    expect(requete.mock.calls[0][1]).toEqual({ address: "93.184.216.34", family: 4 });
    // La socket : `lookup` rend l'IP vérifiée quel que soit le nom demandé ; SNI et Host gardent le nom d'origine.
    const opt = optionsHttps(new URL("https://exemple.fr/a?x=1"), { address: "93.184.216.34", family: 4 }, { delaiMs: 4000, accept: "text/html", userAgent: UA });
    expect(opt.port).toBe(443);
    expect(opt.servername).toBe("exemple.fr");
    expect((opt.headers as Record<string, string>)["User-Agent"]).toBe(UA);
    (opt.lookup as (h: string, o: object, cb: (e: null, a: string, f: number) => void) => void)("exemple.fr", {}, (_e, a, f) => {
      expect([a, f]).toEqual(["93.184.216.34", 4]);
    });
    (opt.lookup as (h: string, o: object, cb: (e: null, a: unknown) => void) => void)("exemple.fr", { all: true }, (_e, a) => expect(a).toEqual([{ address: "93.184.216.34", family: 4 }]));
    expect(optionsHttps(new URL("http://exemple.fr/"), { address: "93.184.216.34", family: 4 }, { delaiMs: 1, accept: "*/*", userAgent: UA }).port).toBe(80);
  });
});

describe("redirections", () => {
  const chaine = (n: number, fin = html()) => {
    let i = 0;
    return vi.fn<Requeteur>(async (u) => (i++ < n ? redirige(`https://www.exemple.fr/etape${i}${u.search}`) : fin));
  };
  test("trois sauts passent, le quatrième est refusé", async () => {
    expect((await lireUrlSure("https://exemple.fr/", { ...base, resoudre: publique, requete: chaine(3) })).status).toBe(200);
    expect(await code(lireUrlSure("https://exemple.fr/", { ...base, resoudre: publique, requete: chaine(4) }))).toBe("redirections");
  });

  test("chaque saut est revérifié : autre domaine, port, schéma, IP privée du nouveau nom", async () => {
    const vers = async (cible: string, http = false, resoudre: Resolveur = publique) => code(lireUrlSure("https://exemple.fr/", { ...base, http, resoudre, requete: async () => redirige(cible) }));
    expect(await vers("https://evil.com/")).toBe("domaine");
    expect(await vers("https://exemple.fr:8443/")).toBe("port");
    expect(await vers("http://exemple.fr/")).toBe("protocole");
    expect(await vers("http://exemple.fr:8080/", true)).toBe("port");
    expect(await vers("https://127.0.0.1/")).toBe("ip_litterale");
    expect(await vers("file:///etc/passwd")).toBe("protocole");
    // Le nouveau nom pointe vers le réseau interne : le DNS du saut est revérifié.
    const dns: Resolveur = async (h) => [{ address: h === "interne.exemple.fr" ? "10.0.0.7" : "93.184.216.34", family: 4 }];
    expect(await vers("https://interne.exemple.fr/", false, dns)).toBe("ip_interdite");
  });

  test("une redirection vers https depuis http est suivie quand http est permis", async () => {
    const requete = vi.fn<Requeteur>(async (u) => (u.protocol === "http:" ? redirige("https://exemple.fr/") : html("ok")));
    const r = await lireUrlSure("http://exemple.fr/", { ...base, http: true, resoudre: publique, requete });
    expect(r.url).toBe("https://exemple.fr/");
  });
});

describe("type, délai, taille (socket réelle sur un serveur local)", () => {
  test("seul le type demandé est accepté", async () => {
    const r = (c: string) => lireUrlSure("https://exemple.fr/", { ...base, resoudre: publique, requete: async () => ({ status: 200, headers: { "content-type": c }, corps: Buffer.from("x") }) });
    expect(await code(r("application/pdf"))).toBe("type");
    expect(await code(r("application/json"))).toBe("type");
    expect(await code(r(""))).toBe("type");
    expect(await code(r("text/html; charset=iso-8859-1"))).toBe("aucune erreur");
  });

  test("le flux est coupé à la taille maximale, le délai est tenu, et la connexion va à l'IP donnée sans résoudre le nom", async () => {
    const lent = createServer(() => undefined); // ne répond jamais
    const gros = createServer((_q, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      const t = setInterval(() => res.write(Buffer.alloc(64 * 1024, 97)), 1);
      res.on("close", () => clearInterval(t));
    });
    const port = async (s: ReturnType<typeof createServer>) => (await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)), (s.address() as AddressInfo).port);
    const [pl, pg] = [await port(lent), await port(gros)];
    try {
      const o = { delaiMs: 300, octetsMax: 100_000, accept: "text/html", userAgent: UA };
      const ip = { address: "127.0.0.1", family: 4 };
      const t0 = Date.now();
      await expect(creerRequeteur(pl)(new URL("http://nom-qui-nexiste-pas.invalid/"), ip, o)).rejects.toMatchObject({ code: "delai" });
      expect(Date.now() - t0).toBeLessThan(2000);
      const r = await creerRequeteur(pg)(new URL("http://nom-qui-nexiste-pas.invalid/"), ip, { ...o, delaiMs: 3000 });
      expect(r.status).toBe(200);
      expect(r.corps.length).toBe(100_000); // coupé, pas 5 Mo, et le nom inexistant n'a jamais été résolu
    } finally {
      lent.closeAllConnections();
      gros.closeAllConnections();
      lent.close();
      gros.close();
    }
  });
});
