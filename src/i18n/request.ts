import { headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";

import { auth } from "@/lib/auth-config";
import { resoudreLocale } from "./locale";
import { MESSAGES } from "./messages";

/** Sans préfixe d'URL : la langue vient de la session (valeur du Hub), sinon du navigateur, sinon fr. */
export default getRequestConfig(async () => {
  let hub: unknown;
  try {
    hub = (await auth())?.user?.locale;
  } catch {
    hub = undefined; // session illisible : on retombe sur le navigateur
  }
  const locale = resoudreLocale(hub, (await headers()).get("accept-language"));
  return { locale, messages: MESSAGES[locale], timeZone: "Europe/Paris" };
});
