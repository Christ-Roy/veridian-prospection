import type { Locale } from "./locale";
import type { Messages } from "./messages";

// Clés typées : une clé inconnue fait échouer `tsc`.
declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: Messages;
  }
}
