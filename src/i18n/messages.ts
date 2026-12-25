/**
 * Les messages, un fichier par espace de noms (`messages/<langue>/<espace>.json`), pour que plusieurs mains les écrivent
 * sans se marcher dessus. Ajouter un espace : le créer dans les DEUX langues, puis l'ajouter ici.
 */
import frCommun from "./messages/fr/commun.json";
import frAtlasApp from "./messages/fr/atlas-app.json";
import frAtlasVues from "./messages/fr/atlas-vues.json";
import frAtlasEnvois from "./messages/fr/atlas-envois.json";
import frPages from "./messages/fr/pages.json";
import frLogique from "./messages/fr/atlas-logique.json";
import frLibelles from "./messages/fr/libelles.json";
import enCommun from "./messages/en/commun.json";
import enAtlasApp from "./messages/en/atlas-app.json";
import enAtlasVues from "./messages/en/atlas-vues.json";
import enAtlasEnvois from "./messages/en/atlas-envois.json";
import enPages from "./messages/en/pages.json";
import enLogique from "./messages/en/atlas-logique.json";
import enLibelles from "./messages/en/libelles.json";

import type { Locale } from "./locale";

export const messagesFr = {
  commun: frCommun,
  atlasApp: frAtlasApp,
  atlasVues: frAtlasVues,
  atlasEnvois: frAtlasEnvois,
  pages: frPages,
  libelles: frLibelles,
  atlasLogique: frLogique,
};
export const messagesEn: typeof messagesFr = {
  commun: enCommun,
  atlasApp: enAtlasApp,
  atlasVues: enAtlasVues,
  atlasEnvois: enAtlasEnvois,
  pages: enPages,
  libelles: enLibelles,
  atlasLogique: enLogique,
};

export const MESSAGES: Record<Locale, typeof messagesFr> = { fr: messagesFr, en: messagesEn };
export type Messages = typeof messagesFr;
