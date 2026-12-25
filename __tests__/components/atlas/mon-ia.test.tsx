/**
 * CONTRAT-HUB §5.24.1 et §5.24.2, épreuve côté app : sans moteur, la carte et JAMAIS le cadre, avec UN bouton « Connecter Claude »
 * vers le parcours du Hub, le reste replié (clé d'API au Hub, autres assistants, adresse MCP) ; avec moteur, le cadre du Hub ;
 * sinon rien. Forcer le cadre sans moteur, ou rendre un second bouton visible, doit faire échouer ce fichier.
 */
import { NextIntlClientProvider } from "next-intl";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import type { LiensIA } from "@/components/atlas/ia";
import { BoutonMonIA, FenetreMonIA, lienConnecterClaude } from "@/components/atlas/mon-ia";
import { MESSAGES } from "@/i18n/messages";

/** Les composants lisent leurs textes par next-intl : on les rend avec les messages français. */
const enFrancais = <P extends object>(composant: ComponentType<P>, props: P) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale="fr" messages={MESSAGES.fr}>
      {createElement(composant, props)}
    </NextIntlClientProvider>,
  );

const HUB = "https://app.veridian.site";
// Forme servie par le Hub le 27/11 (`GET /api/mcp/liens-installation?app=prospection`, lue à travers liensIA).
const LIENS: LiensIA = {
  url: "https://app.veridian.site/api/mcp",
  claudeCode: "claude mcp add --transport http veridian https://app.veridian.site/api/mcp",
  assistants: [
    { cle: "claude", libelle: "Ajouter à Claude", installation: "https://claude.ai/customize/connectors?modal=add-custom-connector", etape: null },
    { cle: "chatgpt", libelle: "Ouvrir ChatGPT", installation: "https://chatgpt.com/plugins", etape: "Dans ChatGPT sur le web, page Plugins : bouton +, puis « Add custom MCP server »." },
    { cle: "cursor", libelle: "Ajouter à Cursor", installation: "cursor://anysphere.cursor-deeplink/mcp/install?name=veridian", etape: null },
  ],
};
const RETOUR = "https://prospection.app.veridian.site/?segment=abc";
const CONNECTER = `${HUB}/dashboard/ia?connecter=claude&amp;app=prospection&amp;retour=${encodeURIComponent(RETOUR)}`;
const CLE = `${HUB}/dashboard/ia?cle=1&amp;app=prospection&amp;retour=${encodeURIComponent(RETOUR)}`;
const rendre = (affichage: "cadre" | "carte" | null, org: string | null = "8b9f0c1e-0000-4000-8000-000000000001", liens: LiensIA | null = LIENS) =>
  enFrancais(FenetreMonIA, { affichage, hub: HUB, organisationHub: org, liens, retour: RETOUR, onFermer: () => {} });
/** Ce qui est visible sans déplier : la carte privée de son <details>. */
const visible = (html: string) => html.replace(/<details[\s\S]*<\/details>/, "");

describe("fenêtre Mon IA, sans moteur : « Connecter Claude » (§5.24.2)", () => {
  test("un seul bouton visible, « Connecter Claude », marqué, vers le parcours du Hub en nouvel onglet", () => {
    const html = rendre("carte");
    expect(html).not.toContain("<iframe");
    expect(html).not.toMatch(/<input|<textarea/);
    expect(html).toContain('data-carte="relier-mon-ia"');
    const liensVisibles = visible(html).match(/<a [^>]*>[^<]*<\/a>/g) ?? [];
    expect(liensVisibles).toHaveLength(1);
    expect(liensVisibles[0]).toContain('data-veridian-ia="connecter-claude"');
    expect(liensVisibles[0]).toContain(`href="${CONNECTER}"`);
    expect(liensVisibles[0]).toContain('target="_blank"');
    expect(liensVisibles[0]).toMatch(/>Connecter Claude<\/a>$/);
    expect(html.match(/data-veridian-ia=/g)).toHaveLength(1);
  });
  test("le mot « clé » n'apparaît que dans le lien replié vers la page du Hub", () => {
    const html = rendre("carte");
    expect(visible(html)).not.toMatch(/cl[ée]/i);
    expect(html).toMatch(/<details class="ia-options"><summary>Autres options<\/summary>/);
    expect(html).toContain(`href="${CLE}"`);
    expect(html).toContain("Utiliser une clé d&#x27;API à la place");
    expect(html.match(/cl[ée] d/gi)).toHaveLength(1);
  });
  test("repliés : les autres assistants (sans doublon Claude), l'adresse MCP, la commande Claude Code", () => {
    const html = rendre("carte");
    const plie = html.slice(html.indexOf("<details"));
    expect(plie).toContain(">Ouvrir ChatGPT</a>");
    expect(plie).toContain("« Add custom MCP server »");
    expect(plie).toContain(">Ajouter à Cursor</a>");
    expect(plie).not.toContain("Ajouter à Claude");
    expect(plie).toContain("<code>https://app.veridian.site/api/mcp</code>");
    expect(plie).toContain("<code>claude mcp add --transport http veridian https://app.veridian.site/api/mcp</code>");
  });
  test("liens illisibles : le bouton et le lien de la clé, sans assistants ni adresse", () => {
    const html = rendre("carte", undefined, null);
    expect(html).toContain(`href="${CONNECTER}"`);
    expect(html).toContain(`href="${CLE}"`);
    expect(html).not.toContain("<code>");
    expect(html.match(/<a /g)?.length).toBe(2);
  });
  test("lienConnecterClaude : pas de tenant, l'app et le retour encodé", () => {
    expect(lienConnecterClaude(HUB, RETOUR)).toBe(`${HUB}/dashboard/ia?connecter=claude&app=prospection&retour=${encodeURIComponent(RETOUR)}`);
    expect(lienConnecterClaude(HUB, RETOUR, true)).toBe(`${HUB}/dashboard/ia?cle=1&app=prospection&retour=${encodeURIComponent(RETOUR)}`);
    expect(lienConnecterClaude(HUB, RETOUR)).not.toContain("tenant");
  });
});

describe("fenêtre Mon IA, autres états", () => {
  test("avec moteur : le cadre du Hub pour l'organisation, sans la carte", () => {
    const html = rendre("cadre");
    expect(html).toContain(`<iframe title="Mon IA" src="${HUB}/ia/chat?app=prospection&amp;tenant=8b9f0c1e-0000-4000-8000-000000000001"`);
    expect(html).not.toContain("mon-ia-carte");
    expect(html).not.toContain("Connecter Claude");
    expect(html).toContain('role="dialog" aria-label="Mon IA"');
  });
  test("éteinte, Hub muet ou espace non relié : rien", () => {
    expect(rendre(null)).toBe("");
    expect(rendre("cadre", null)).toBe("");
  });
});

const bouton = (affichage: "cadre" | "carte" | null) =>
  enFrancais(BoutonMonIA, { affichage, ouvert: false, onBasculer: () => {} });

describe("bouton de la barre (marques communes §5.24.1, cas 56 du Hub)", () => {
  test("sans moteur : data-mon-ia=sans_moteur et « Connecter Claude »", () => {
    // Le bouton est DANS la marque : le cas 56 du Hub clique `[data-mon-ia] button`.
    expect(bouton("carte")).toMatch(/^<span [^>]*data-mon-ia="sans_moteur"[^>]*><button [^>]*>Connecter Claude<\/button><\/span>$/);
  });
  test("avec moteur : data-mon-ia=prete et « Mon IA »", () => {
    expect(bouton("cadre")).toMatch(/^<span [^>]*data-mon-ia="prete"[^>]*><button [^>]*>Mon IA<\/button><\/span>$/);
  });
  test("éteinte ou Hub muet : aucune marque", () => {
    expect(bouton(null)).toBe("");
  });
});
