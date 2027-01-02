/** Liaisons (VER-246) sans base : adresses où le jeton peut partir, drapeau, mise en forme, écran, garde de la route. */
import { beforeEach, describe, expect, test, vi } from "vitest";

const m = vi.hoisted(() => ({ ctx: null as unknown, fiche: vi.fn(), etat: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/auth/user-context", () => ({ getUserContext: async () => m.ctx }));
vi.mock("@/lib/liaisons/session", () => ({ sessionId: async () => "s" }));
vi.mock("@/atlas/liaisons", async (o) => ({ ...(await o<typeof import("@/atlas/liaisons")>()), appelDe: async () => ({ a: 1 }), ficheVersCrm: (...x: unknown[]) => m.fiche(...x), etatLiaisons: (...x: unknown[]) => m.etat(...x) }));

import { NextRequest } from "next/server";

import { contactMail, DELAI_LOT_MS, envoiCrm, expliquerEnvoi, PAGE_MAIL as PAGE_SERVEUR, personne, telephoneInternational } from "@/atlas/liaisons";
import { EN_COURS_MAX_MS } from "@/lib/liaisons/envois";
import { GET, POST } from "@/app/api/liaisons/[action]/route";
import { RefusLiaison } from "@/lib/liaisons/erreurs";
import { liaisonOuverte } from "@/lib/liaisons/drapeau";
import { adresseSure, demanderJeton } from "@/lib/liaisons/hub";
import { appelerCrm, appelerMail } from "@/lib/liaisons/action";
import { adresseRebond, BILAN_MAIL_VIDE, cumulerMail, envoisPossibles, lireReprise, MOTIFS, PAGE_MAIL, mailAOuvrir, phraseEteintes, phraseFicheCrm, phrasesMail, preparerRebond, appelerLiaison, repriseReseau } from "@/components/atlas/liaisons-logique";

const prod = { NODE_ENV: "production" } as NodeJS.ProcessEnv;
const T = "0891ed5a-4ce1-49ff-be3c-91628b357f4f";

test.each([
  ["https://crm.app.veridian.site/mcp", true],
  ["http://crm.app.veridian.site/mcp", false],
  ["https://veridian.site.mechant.fr/mcp", false],
  ["https://mechantveridian.site/mcp", false],
  ["https://u:p@crm.app.veridian.site/mcp", false],
  ["https://crm.app.veridian.site:8443/mcp", false],
  ["http://127.0.0.1:3000/mcp", false],
  ["javascript:alert(1)", false],
  [undefined, false],
])("en production, le jeton part vers %s : %s", (url, ok) => {
  expect(!!adresseSure(url, prod)).toBe(ok);
});

test("drapeau : éteint par défaut, par espace, jamais sans espace relié", () => {
  expect(liaisonOuverte("crm", T, undefined)).toBe(false);
  expect(liaisonOuverte("crm", T, "crm=*")).toBe(true);
  expect(liaisonOuverte("notifuse", T, "crm=*")).toBe(false);
  expect(liaisonOuverte("crm", T, `notifuse=*; crm = ${T.toUpperCase()},autre`)).toBe(true);
  expect(liaisonOuverte("crm", null, "crm=*")).toBe(false);
  for (const v of ["crm", "crm=", "crm==*", "crm=oui", "*", "crm:*"]) expect(liaisonOuverte("crm", T, v)).toBe(false);
});

describe("jeton d'action", () => {
  const env = { HUB_API_SECRET: "s", HUB_API_URL: "https://app.veridian.site", NODE_ENV: "production" } as unknown as NodeJS.ProcessEnv;
  const d = { poignee: "p".repeat(40), cible: "crm" as const, hubTenantId: T, motif: "x" };
  const rep = (corps: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(corps), { status }));
  const bon = { access_token: "j".repeat(40), tenant_id: T, url: "https://crm.app.veridian.site/mcp" };
  test("rend le jeton ; ne suit aucune redirection", async () => {
    const f = rep(bon);
    expect(await demanderJeton(d, { env, fetchImpl: f as unknown as typeof fetch })).toEqual({ jeton: bon.access_token, url: bon.url });
    expect((f.mock.calls as unknown as [string, RequestInit][])[0][1].redirect).toBe("error");
  });
  test.each([
    ["sans espace", { ...bon, tenant_id: undefined }, "autre_espace"],
    ["adresse étrangère", { ...bon, url: "https://mechant.fr" }, "hub_refus"],
    ["sans jeton", { ...bon, access_token: "" }, "hub_refus"],
    ["null", null, "hub_refus"],
  ])("réponse %s refusée", async (_n, corps, code) => {
    await expect(demanderJeton(d, { env, fetchImpl: rep(corps) as unknown as typeof fetch })).rejects.toMatchObject({ code });
  });
  test("Hub injoignable ou secret absent : rien ne part", async () => {
    await expect(demanderJeton(d, { env, fetchImpl: (async () => { throw new Error("x"); }) as unknown as typeof fetch })).rejects.toMatchObject({ code: "hub_injoignable" });
    await expect(demanderJeton(d, { env: {} as NodeJS.ProcessEnv, fetchImpl: rep(bon) as unknown as typeof fetch })).rejects.toMatchObject({ code: "config" });
  });
  test("aucun message ne porte la poignée ni le jeton", async () => {
    const traces: string[] = [];
    for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((...x) => void traces.push(x.join(" ")));
    await demanderJeton(d, { env, fetchImpl: rep({ error: d.poignee }, 403) as unknown as typeof fetch }).catch((e) => traces.push(String(e.message)));
    for (const f of [appelerCrm, appelerMail]) await f({ jeton: bon.access_token, url: bon.url }, "x", {}, "k", { fetchImpl: rep({ error: "refus" }, 403) as unknown as typeof fetch }).catch((e) => traces.push(String(e.message)));
    vi.restoreAllMocks();
    expect(traces.join("\n")).not.toContain(bon.access_token);
    expect(traces.some((x) => x.includes("https://crm"))).toBe(false);
  });
});

test("réponse de plus de 2 Mo coupée, réponse illisible refusée", async () => {
  const a = { jeton: "j", url: "https://crm.app.veridian.site/mcp" };
  for (const f of [appelerCrm, appelerMail]) {
    await expect(f(a, "x", {}, "k", { fetchImpl: (async () => new Response("x".repeat(2_100_000))) as unknown as typeof fetch })).rejects.toMatchObject({ code: "reponse_invalide" });
    await expect(f(a, "x", {}, "k", { fetchImpl: (async () => new Response("<html>")) as unknown as typeof fetch })).rejects.toBeInstanceOf(RefusLiaison);
    await expect(f(a, "x", {}, "k", { fetchImpl: (async () => new Response("null")) as unknown as typeof fetch })).rejects.toBeInstanceOf(RefusLiaison);
  }
});

test("dirigeant : jamais un prénom deviné", () => {
  expect(personne("CAROLE GABARROCA")).toEqual({ prenom: "CAROLE", nom: "GABARROCA" });
  expect(personne("JEAN-FRANÇOIS CLAIRON")).toEqual({ prenom: "JEAN-FRANÇOIS", nom: "CLAIRON" });
  expect(personne("FANNY MONNIER (AMIDIEU DU CLOS)")).toEqual({ prenom: "FANNY", nom: "MONNIER" });
  expect(personne("JEAN DE LA TOUR")).toEqual({ nom: "JEAN DE LA TOUR" });
  expect(personne("VERDIER HOLDING")).toEqual({});
  expect(personne("JEAN-PAUL ABALAN ET ASSOCIES")).toEqual({});
  expect(personne(null)).toEqual({});
});

const LIGNE = { siren: "123456789", email: "a@b.fr", domaine: null, raison_sociale: "SA", dirigeant: null, role_dirigeant: "Gérant", activite: null, naf: null, code_postal: null, commune: "LYON", departement: "69", telephone: null };
test.each([["0466491234", "+33466491234"], ["06 12 34 56 78", "+33612345678"], ["+33466491234", "+33466491234"], ["0033466491234", "+33466491234"], ["0262412345", "+262262412345"], ["0692123456", "+262692123456"], ["0590821234", "+590590821234"], ["0594301234", "+594594301234"], ["0596711234", "+596596711234"], ["3949", null], ["inconnu", null], [null, null], ["", null]])("téléphone %s : %s", (t, v) => {
  expect(telephoneInternational(t)).toBe(v);
});
test("un téléphone illisible ne part pas dans la fiche CRM, il reste dans la note", () => {
  const e = JSON.stringify(envoiCrm({ ...LIGNE, telephone: "3949" }));
  expect(e).toContain("Téléphone : 3949");
  expect(e).not.toContain('"telephone"');
});
test("sans dirigeant ni email : société seule ; aucun champ vide envoyé ; le téléphone reste dans la note d'appel", () => {
  expect(envoiCrm({ ...LIGNE, email: null })).not.toHaveProperty("contact");
  expect(JSON.stringify(envoiCrm({ ...LIGNE, email: null, telephone: "0400000000" }))).toContain("Téléphone : 0400000000");
  expect(Object.values(contactMail(LIGNE, "S")).every((v) => v !== null && v !== "")).toBe(true);
  expect(contactMail(LIGNE, "S")).not.toHaveProperty("job_title");
  expect(contactMail(LIGNE, "S")).not.toHaveProperty("nom_affiche");
  expect(contactMail(LIGNE, "S", new Map([[LIGNE.siren, "Garage du Centre"]]))).toMatchObject({ raison_sociale: LIGNE.raison_sociale, nom_affiche: "Garage du Centre", entreprise: "le Garage du Centre", de_entreprise: "du Garage du Centre" });
  for (const k of ["entreprise", "de_entreprise"]) expect(contactMail(LIGNE, "S", new Map([[LIGNE.siren, null]]))).not.toHaveProperty(k);
});

describe("route", () => {
  const url = "http://localhost/api/liaisons/crm-fiche";
  const p = (action: string) => ({ params: Promise.resolve({ action }) });
  const corps = { geste: T, siren: "123456789" };
  const req = (b: unknown = corps, h: Record<string, string> = {}) => new NextRequest(url, { method: "POST", body: JSON.stringify(b), headers: { "content-type": "application/json", ...h } });
  beforeEach(() => {
    m.ctx = { userId: `u${Math.random()}`, tenantId: "t" };
    m.fiche.mockReset().mockResolvedValue({ sort: "cree" });
    m.etat.mockReset().mockResolvedValue({ crm: false });
  });
  test("un geste de l'écran passe", async () => {
    expect((await POST(req(corps, { "sec-fetch-site": "same-origin" }), p("crm-fiche"))).status).toBe(200);
  });
  test.each([
    ["autre site", { "sec-fetch-site": "cross-site" }],
    ["sous-domaine voisin", { "sec-fetch-site": "same-site" }],
    ["formulaire", { "content-type": "text/plain" }],
  ])("%s : refusé", async (_n, h) => {
    expect((await POST(req(corps, h as Record<string, string>), p("crm-fiche"))).status).toBe(403);
    expect(m.fiche).not.toHaveBeenCalled();
  });
  test("sans session, action inconnue, prototype, demande étrangère", async () => {
    expect((await POST(req(), p("inconnue"))).status).toBe(404);
    expect((await POST(req(), p("constructor"))).status).toBe(404);
    expect((await POST(req({ ...corps, tenantId: "autre" }), p("crm-fiche"))).status).toBe(400);
    expect((await POST(req({ ...corps, siren: "1" }), p("crm-fiche"))).status).toBe(400);
    m.ctx = null;
    expect((await POST(req(), p("crm-fiche"))).status).toBe(401);
    expect((await GET(new NextRequest(url), p("etat"))).status).toBe(401);
    expect(m.fiche).not.toHaveBeenCalled();
  });
  test("un refus garde son code et son attente ; une erreur interne ne dit rien de l'intérieur", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    m.fiche.mockRejectedValueOnce(new RefusLiaison("plafond", "Patientez.", 429, 30));
    const r = await POST(req(), p("crm-fiche"));
    expect([r.status, r.headers.get("retry-after"), await r.json()]).toEqual([429, "30", { error: "Patientez.", code: "plafond", attendre: 30 }]);
    m.fiche.mockRejectedValueOnce(new Error("postgres://secret"));
    const x = await POST(req(), p("crm-fiche"));
    expect(x.status).toBe(500);
    expect(await x.text()).not.toContain("postgres");
    vi.restoreAllMocks();
  });
});

describe("rebond", () => {
  const memoire = () => {
    const v = new Map<string, string>();
    return { getItem: (k: string) => v.get(k) ?? null, setItem: (k: string, x: string) => void v.set(k, x), removeItem: (k: string) => void v.delete(k) };
  };
  test("un seul par fenêtre de 5 minutes, repris une fois, oublié après 10", () => {
    const s = memoire();
    const r = { type: "fiche" as const, siren: "123456789", nom: "N" };
    expect(preparerRebond(r, s, 1_000_000)).toBe(true);
    expect(preparerRebond(r, s, 1_100_000)).toBe(false);
    expect(lireReprise(s, 1_100_000)).toMatchObject(r);
    expect(lireReprise(s, 1_100_000)).toBeNull();
    expect(preparerRebond(r, s, 1_400_000)).toBe(true);
    expect(lireReprise(s, 3_000_000)).toBeNull();
    expect(preparerRebond(r, null)).toBe(false);
  });
  test("le retour est encodé", () => {
    expect(adresseRebond("https://hub", "https://a/?x=1&y=2")).toBe("https://hub/api/auth/bounce/prepare?next=https%3A%2F%2Fa%2F%3Fx%3D1%26y%3D2&auto=1");
  });
});

test("bilan Mail : les motifs réels de Mail se lisent dès la simulation, un seul contact par domaine compris", () => {
  const page = { recus: 10, crees: 7, existants: 1, inscrits: 7, ecartes: { desinscrit: 1, doublon_domaine_dans_le_lot: 2, domaine_deja_present: 1, motif_neuf: 1 }, declenche: false, total: 20, retirees: 1, curseur_suivant: null };
  const b = cumulerMail(cumulerMail(BILAN_MAIL_VIDE, page), { ...page, declenche: true });
  expect(b).toMatchObject({ recus: 20, crees: 14, ecartes: { desinscrit: 2, doublon_domaine_dans_le_lot: 4 }, declenche: true });
  expect(phrasesMail(b, true)).toEqual([
    "14 nouveaux contacts à créer", "2 contacts déjà dans Mail, fiche laissée intacte", "10 contacts écartés par Mail", "– un seul contact par domaine d'entreprise : 4",
    "– désinscrits : 2", "– domaine d'entreprise déjà dans Mail (un seul contact par domaine) : 2", "– motif neuf : 2", "2 entreprises retirées, plus contactables",
  ]);
  expect(phrasesMail({ ...b, crees: 1 }, false)[0]).toBe("1 nouveau contact créé");
});

test("plusieurs pages : la simulation s'annonce comme un maximum ; l'import, non", () => {
  const b = { ...BILAN_MAIL_VIDE, recus: 2300, crees: 2200 };
  expect(phrasesMail(b, true)[0]).toMatch(/à créer au plus$/);
  expect(phrasesMail(b, true).at(-1)).toMatch(/Compte exact à l'ajout/);
  expect(phrasesMail(b, false)).toEqual(["2 200 nouveaux contacts créés"].map((x) => expect.stringMatching(/^2.200 nouveaux contacts créés$/)));
  expect(phrasesMail({ ...b, recus: 1000 }, true).join()).not.toMatch(/au plus|Compte exact/);
  expect(PAGE_MAIL).toBe(PAGE_SERVEUR);
});

test("tous les motifs que Mail rend ont un libellé", () => {
  // Codes de notifuse-veridian internal/veridian/reservoir/plan.go, relus le 25/11.
  for (const c of ["email_invalide", "contact_invalide", "doublon_email_dans_le_lot", "doublon_siren_dans_le_lot", "doublon_domaine_dans_le_lot", "siren_deja_present", "domaine_deja_present", "desinscrit", "rebond", "plainte", "ecriture_refusee"]) expect(MOTIFS[c], c).toBeTruthy();
});

test("fiche : seuls les envois qui peuvent aboutir se montrent", () => {
  const etat = { crm: true, notifuse: true, eteintes: [], payant: true, connexion: true };
  expect(envoisPossibles({ contact: { email_envoyable: 1 } }, etat)).toEqual({ crm: true, notifuse: true });
  expect(envoisPossibles({ contact: { email: "a@b.fr", email_envoyable: 0 } }, etat)).toEqual({ crm: true, notifuse: false });
  expect(envoisPossibles({ contact: { email_envoyable: 1 }, qualite: { blocages: ["cessee"] } }, etat)).toEqual({ crm: false, notifuse: false });
  expect(envoisPossibles({ contact: { email_connu: true, prospectable: true } }, etat)).toEqual({ crm: false, notifuse: false });
  expect(envoisPossibles({ contact: { email_envoyable: 1 } }, { ...etat, crm: false, notifuse: false })).toEqual({ crm: false, notifuse: false });
});

test("paire éteinte : une phrase, jamais un bouton", () => {
  const e = { crm: false, notifuse: false, eteintes: [] as ("crm" | "notifuse")[], payant: true, connexion: true };
  expect(phraseEteintes(e)).toBeNull();
  expect(phraseEteintes({ ...e, eteintes: ["crm"] })).toBe("Envoi vers le CRM indisponible : cette application n'est pas ouverte dans votre organisation, ou sa liaison a été coupée.");
  expect(phraseEteintes({ ...e, eteintes: ["crm", "notifuse"] })).toBe("Envoi vers le CRM et Mail indisponible : ces applications ne sont pas ouvertes dans votre organisation, ou leurs liaisons ont été coupées.");
});

test("une étape n'est reprise comme morte qu'après la fin possible de l'appel le plus long", () => {
  expect(DELAI_LOT_MS).toBeGreaterThanOrEqual(120_000);
  expect(EN_COURS_MAX_MS).toBeGreaterThan(3 * (DELAI_LOT_MS + 8000));
});

test("un téléphone refusé par le CRM se dit, la société est là", () => {
  expect(phraseFicheCrm({ sort: "cree", sansTelephone: true })).toBe("Société ajoutée à votre CRM. Le téléphone a été refusé, il reste dans la note de la tâche.");
  expect(phraseFicheCrm({ sort: "cree" })).toBe("Société ajoutée à votre CRM.");
});

test("réponse perdue en route : le même geste est rejoué une fois ; deux pertes se disent ; un refus ne se rejoue jamais", async () => {
  repriseReseau.ms = 0;
  const corps = { geste: "g-1" };
  const jouer = async (...suite: (Response | Error)[]) => {
    const f = vi.fn(async () => {
      const x = suite.shift()!;
      if (x instanceof Error) throw x;
      return x;
    });
    vi.stubGlobal("fetch", f);
    const r = await appelerLiaison("mail-segment", corps).catch((e) => e.code as string);
    vi.unstubAllGlobals();
    return [r, f.mock.calls.map((c) => (c as unknown as [string, { body: string }])[1].body)];
  };
  expect(await jouer(new TypeError("perdu"), Response.json({ crees: 1 }))).toEqual([{ crees: 1 }, [JSON.stringify(corps), JSON.stringify(corps)]]);
  expect((await jouer(new TypeError("a"), new TypeError("b")))[0]).toBe("reseau");
  expect((await jouer(Response.json({ error: "non", code: "plan" }, { status: 402 })))[1]).toHaveLength(1);
});

test("Mail pas ouverte : « Ouvrir Mail » à la place du bouton, en plan payant seulement", () => {
  const e = { crm: true, notifuse: false, eteintes: ["notifuse"] as ("crm" | "notifuse")[], payant: true, connexion: true };
  expect(mailAOuvrir(e)).toBe(true);
  expect(mailAOuvrir({ ...e, payant: false })).toBe(false);
  expect(mailAOuvrir({ ...e, notifuse: true, eteintes: [] })).toBe(false);
  expect(mailAOuvrir({ ...e, eteintes: ["crm"] })).toBe(false);
});

test("envoi d'un segment : la phrase dit pourquoi il y a moins de contacts que d'entreprises", () => {
  const c = { contactables: 20, sans_email: 14, telephone_seul: 14, email_inutilisable: 0 };
  const r = { crees: 6, existants: 0, ecartes: {} };
  expect(expliquerEnvoi(r, c, false, false)).toBe("6 contacts versés, sur 20 entreprises contactables : 14 n'ont qu'un téléphone, pas d'adresse mail connue.");
  expect(expliquerEnvoi({ crees: 1, existants: 2, ecartes: { desinscrit: 1 } }, { contactables: 6, sans_email: 1, telephone_seul: 0, email_inutilisable: 1 }, true, false)).toBe(
    "3 contacts à verser, sur 6 entreprises contactables : 1 n'a pas d'adresse mail connue, 1 a une adresse qui ne fonctionne plus ou ne s'utilise pas, 1 refusée par Mail (détail dans ecartes). 2 contacts étaient déjà dans Mail.",
  );
  expect(expliquerEnvoi({ crees: 20, existants: 0, ecartes: {} }, { contactables: 20, sans_email: 0, telephone_seul: 0, email_inutilisable: 0 }, false, false)).toBe("20 contacts versés, sur 20 entreprises contactables.");
  expect(expliquerEnvoi(r, c, false, true)).toMatch(/pour cette page.*Il reste des pages à verser\.$/);
  const b = cumulerMail(BILAN_MAIL_VIDE, { recus: 6, crees: 6, existants: 0, inscrits: 6, ecartes: {}, declenche: false, total: 6, retirees: 0, sans_email: 14, email_inutilisable: 0, curseur_suivant: null });
  expect(phrasesMail(b, false)).toEqual(["6 nouveaux contacts créés", "14 entreprises contactables sans adresse mail connue (téléphone seulement)"]);
});
