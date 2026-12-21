/**
 * Adresse du client vue par le dernier proxy de confiance (audit du 21/12/2026) : la gauche de X-Forwarded-For est
 * écrite par le client, on lit de droite à gauche en sautant Traefik, le réseau interne et Cloudflare.
 */
import { describe, expect, test } from "vitest";
import { adresseClient, cleDebitClient } from "@/lib/ip-client";

const h = (xff?: string) => new Headers(xff === undefined ? {} : { "x-forwarded-for": xff });

describe("adresseClient", () => {
  test("client direct : la seule adresse posée par Traefik", () => {
    expect(adresseClient(h("81.2.3.4"))).toBe("81.2.3.4");
  });
  test("une gauche forgée est ignorée : l'adresse la plus à droite hors proxys gagne", () => {
    expect(adresseClient(h("1.1.1.1, 81.2.3.4"))).toBe("81.2.3.4");
    expect(adresseClient(h("pas-une-ip, 81.2.3.4"))).toBe("81.2.3.4");
  });
  test("derrière Cloudflare : l'adresse ajoutée par Cloudflare, jamais celle de Cloudflare", () => {
    expect(adresseClient(h("6.6.6.6, 81.2.3.4, 172.69.222.130"))).toBe("81.2.3.4");
    expect(adresseClient(h("2001:db8::1, 2a06:98c0::5"))).toBe("2001:db8::1");
  });
  test("proxys internes sautés (Docker, tailnet, boucle locale)", () => {
    expect(adresseClient(h("81.2.3.4, 10.0.5.3, 100.101.1.2"))).toBe("81.2.3.4");
  });
  test("chaîne entièrement interne : l'adresse la plus lointaine", () => {
    expect(adresseClient(h("100.64.0.9, 10.0.0.2"))).toBe("100.64.0.9");
  });
  test("valeur illisible juste après nos proxys : jamais rendue telle quelle", () => {
    expect(adresseClient(h("81.2.3.4, <script>"))).toBe("illisible");
  });
  test("formes à normaliser : port, crochets, v4 dans v6", () => {
    expect(adresseClient(h("81.2.3.4:5555"))).toBe("81.2.3.4");
    expect(adresseClient(h("[2001:db8::7]:443"))).toBe("2001:db8::7");
    expect(adresseClient(h("::ffff:81.2.3.4"))).toBe("81.2.3.4");
  });
  test("sans en-tête : inconnue", () => {
    expect(adresseClient(h())).toBe("inconnue");
  });
});

describe("cleDebitClient", () => {
  test("v4 : l'adresse entière ; v6 : le /64, pour qu'un abonné ne tourne pas dans son préfixe", () => {
    expect(cleDebitClient(h("81.2.3.4"))).toBe("81.2.3.4");
    expect(cleDebitClient(h("2001:db8:1:2:aaaa::1"))).toBe("2001:db8:1:2::/64");
    expect(cleDebitClient(h("2001:db8:1:2:bbbb::9"))).toBe("2001:db8:1:2::/64");
    expect(cleDebitClient(h("2001:db8::1"))).toBe("2001:db8:0:0::/64");
  });
});
