/** Plusieurs liens vers une même app (01/01/2027) : le lien de retrait éteint cachait tout l'envoi vers Mail. */
import { expect, test, vi } from "vitest";

import { etatDesPaires } from "@/lib/liaisons/hub";

const ORG = "45c39028-4fe6-473f-b38b-5b4745721438";
const AJOUT = ["notifuse:contacts.ecrire"];
const RETRAIT = ["notifuse:listes.retirer"];
const env = { NODE_ENV: "test", HUB_API_URL: "https://hub.invalid", HUB_API_SECRET: "x".repeat(40), PROSPECTION_HUB_API_SECRET: "x".repeat(40) } as unknown as NodeJS.ProcessEnv;

async function lire(paires: object[]) {
  const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ tenant_id: ORG, paires }), { status: 200, headers: { "content-type": "application/json" } }));
  const r = await etatDesPaires("p".repeat(43), ORG, { env, fetchImpl: fetchImpl as unknown as typeof fetch });
  expect(fetchImpl).toHaveBeenCalledOnce();
  return r?.notifuse;
}
const ligne = (etat: string, portees?: string[]) => ({ audience: "notifuse", etat, portees });

test.each([
  ["retrait éteint après l'ajout", [ligne("allumee", AJOUT), ligne("eteinte", RETRAIT)], "allumee"],
  ["retrait éteint avant l'ajout", [ligne("eteinte", RETRAIT), ligne("allumee", AJOUT)], "allumee"],
  ["retrait non servi", [ligne("allumee", AJOUT), ligne("indisponible", RETRAIT)], "allumee"],
  ["ajout coupé, retrait allumé : le bouton reste caché", [ligne("eteinte", AJOUT), ligne("allumee", RETRAIT)], "eteinte"],
  ["lien inconnu après", [ligne("allumee", AJOUT), ligne("eteinte", RETRAIT), ligne("eteinte", ["notifuse:futur.lire"])], "allumee"],
  ["lien inconnu avant", [ligne("eteinte", ["notifuse:futur.lire"]), ligne("eteinte", RETRAIT), ligne("allumee", AJOUT)], "allumee"],
  ["lien inconnu sans portées, après", [ligne("allumee", AJOUT), ligne("eteinte")], "allumee"],
  ["lien inconnu sans portées, avant", [ligne("eteinte"), ligne("allumee", AJOUT)], "allumee"],
  ["ancien Hub, sans portées", [ligne("eteinte")], "eteinte"],
  ["retrait seul : rien de dit sur l'ajout", [ligne("eteinte", RETRAIT)], "inconnu"],
])("%s", async (_, paires, attendu) => {
  expect(await lire(paires)).toBe(attendu);
});
