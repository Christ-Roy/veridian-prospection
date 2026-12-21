/**
 * Adresse du client, telle que la voit le dernier proxy de confiance (audit du 21/12/2026).
 *
 * Chaque proxy AJOUTE à droite de `X-Forwarded-For` l'adresse du pair qui lui a parlé : la gauche de la chaîne est
 * écrite par le client, donc usurpable ; la droite est écrite par nos proxys. On lit donc de droite à gauche et on
 * saute les proxys de confiance (Traefik et le réseau interne, Cloudflare quand un hôte est proxifié, qui ajoute
 * lui-même l'adresse réelle : c'est la valeur de `CF-Connecting-IP`, lue ici sans croire un en-tête qu'un client
 * direct pourrait poser). La première adresse hors de cette liste est le client.
 * Traefik (ingress, `forwardedHeaders.trustedIPs`) jette déjà le XFF d'un client direct : cette lecture tient même
 * si ce réglage saute.
 */
import { BlockList, isIP } from "node:net";

// Plages Cloudflare publiées (https://www.cloudflare.com/ips/), les mêmes que `trustedIPs` de l'ingress.
const CLOUDFLARE_V4 = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18", "108.162.192.0/18",
  "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
  "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
];
const CLOUDFLARE_V6 = ["2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32"];
// Réseau interne : Docker et Nomad, boucle locale, tailnet (100.64.0.0/10).
const INTERNE_V4 = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8", "100.64.0.0/10"];
const INTERNE_V6 = ["::1/128", "fc00::/7", "fe80::/10"];

const PROXYS = new BlockList();
for (const p of [...CLOUDFLARE_V4, ...INTERNE_V4]) PROXYS.addSubnet(p.split("/")[0], Number(p.split("/")[1]), "ipv4");
for (const p of [...CLOUDFLARE_V6, ...INTERNE_V6]) PROXYS.addSubnet(p.split("/")[0], Number(p.split("/")[1]), "ipv6");

function normaliser(brut: string): string {
  let s = brut.trim().replace(/^"|"$/g, "");
  if (s.startsWith("[")) s = s.slice(1, s.indexOf("]") > 0 ? s.indexOf("]") : undefined); // [v6]:port
  else if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(s)) s = s.slice(0, s.lastIndexOf(":")); // v4:port
  const mappee = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(s);
  return (mappee ? mappee[1] : s).toLowerCase();
}

function deConfiance(ip: string): boolean {
  const v = isIP(ip);
  return v !== 0 && PROXYS.check(ip, v === 4 ? "ipv4" : "ipv6");
}

/** L'adresse du client, ou « inconnue ». Une valeur illisible n'est jamais rendue telle quelle (elle viendrait du client). */
export function adresseClient(headers: Headers): string {
  const chaine = (headers.get("x-forwarded-for") ?? "").split(",").map(normaliser).filter(Boolean);
  for (let i = chaine.length - 1; i >= 0; i--) {
    const ip = chaine[i];
    if (!isIP(ip)) return "illisible";
    if (!deConfiance(ip)) return ip;
  }
  // Toute la chaîne est interne (appel depuis le tailnet ou le cluster) : l'adresse la plus lointaine.
  return chaine[0] ?? "inconnue";
}

/**
 * Clé de débit : une adresse v4 entière, un préfixe /64 en v6 (un abonné reçoit souvent un /64 entier et en changerait
 * à chaque requête).
 */
export function cleDebitClient(headers: Headers): string {
  const ip = adresseClient(headers);
  if (isIP(ip) !== 6) return ip;
  const [tete, queue = ""] = ip.split("::");
  const groupes = [...tete.split(":").filter(Boolean)];
  const fin = queue.split(":").filter(Boolean);
  while (groupes.length + fin.length < 8) groupes.push("0");
  return [...groupes, ...fin].slice(0, 4).join(":") + "::/64";
}
