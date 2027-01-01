/**
 * Le nom d'une entreprise tel qu'on l'écrit dans un mail (Hub, 01/01/2027) : l'enseigne, sinon la raison sociale sans forme juridique,
 * avec des capitales normales. Mesuré sur le Rhône : 99 % des raisons sociales sont en capitales, 40 % des entreprises ont une enseigne.
 * Un indépendant sans enseigne porte son propre nom : rien n'est écrit, le mail dit « votre entreprise ». Forme juridique inconnue : pareil. Les accents perdus par le registre ne se devinent pas.
 */
const FORMES = new Set(["SARL", "SAS", "SASU", "EURL", "SA", "SCI", "SNC", "SELARL", "SELARLU", "SELAS", "SELASU", "EARL", "GAEC", "EI", "EIRL", "SCP", "SCOP", "SCEA", "SCM"]);
const PETITS = new Set(["de", "du", "des", "la", "le", "les", "et", "à", "a", "au", "aux", "en", "sur", "sous", "par", "pour", "dans", "chez"]);
/** Mots courts qui ne sont pas des sigles, relevés parmi les plus fréquents du registre (01/01/2027) ; tout autre mot de trois lettres ou moins garde ses capitales. */
const COURTS = new Set(
  "ace air aix all ami ana and arc art axe bar bat bel ben big bio bleu blé bob bon box bus by cab cap car cie cle clé com day de dix dom don duo eau eco est ets eva fee fer feu fil fin fit flo for fun fée gaz gel go guy gym hub ile in jet jeu jim jo job jul kid lab lac lea leo lin lit loc lou luc lui lys léa léo ma mas mat max men mer mes mme moi mon mr mur my neo net new nez nid nos nu nus of ohé oie one or oui ours pas peu pic pin pop pot pre pro pré pub pur que qui rat red riz roc roi roy rue run sa sac sam sea sec sel ses six ski sky soc soi sol son spa ste sté sud sun sur tas the thé tir toi tom ton top toy tri ty un une up va val van var ver via vie vif vin vos vue way we web yes you zen zip zoe zoo zoé éco île".split(" "),
);
const sansPoints = (m: string) => m.replace(/\./g, "").toUpperCase();
const capitale = (m: string) => m.charAt(0).toUpperCase() + m.slice(1).toLowerCase();

function mot(m: string, premier: boolean): string {
  const bas = m.toLowerCase();
  if (!premier && PETITS.has(bas)) return bas;
  // « L'ATELIER », « D'ARC » : l'élision, puis le mot.
  const elision = /^([ldjmnst]|qu)(['’])(.+)$/i.exec(m);
  if (elision) return `${premier ? capitale(elision[1]) : elision[1].toLowerCase()}${elision[2]}${mot(elision[3], true)}`;
  if (m.includes("-")) return m.split("-").map((x, i) => (x ? mot(x, i === 0) : x)).join("-");
  // Sigles : « E.R.T.P. », chiffres, esperluette, aucune voyelle, ou trois lettres au plus.
  if (/[\d&]|^(?:\p{L}\.){2,}\p{L}?$/u.test(m) || !/[aeiouyàâäéèêëîïôöùûü]/i.test(m) || (m.replace(/[^\p{L}]/gu, "").length <= 3 && !COURTS.has(bas) && !PETITS.has(bas))) return m;
  return capitale(m);
}

/** Écrit tout en capitales (ou tout en minuscules) : remis en forme. Un nom déjà écrit avec soin reste tel quel. */
function mettreEnForme(nom: string): string {
  const lettres = nom.replace(/[^\p{L}]/gu, "");
  if (lettres !== lettres.toUpperCase() && lettres !== lettres.toLowerCase()) return nom;
  return nom.toUpperCase().split(" ").map((m, i) => mot(m, i === 0)).join(" ");
}

export function nomAffiche(e: { raison: string; enseigne?: string | null; forme?: string | null }): string | null {
  const net = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const enseigne = net(e.enseigne);
  if (!enseigne && (!e.forme || e.forme === "1000")) return null;
  const mots = (enseigne || net(e.raison)).split(" ");
  // Forme juridique en tête ou en queue, jamais au milieu, et jamais jusqu'à vider le nom.
  while (mots.length > 1 && FORMES.has(sansPoints(mots[0]))) mots.shift();
  while (mots.length > 1 && FORMES.has(sansPoints(mots[mots.length - 1]))) mots.pop();
  return mettreEnForme(mots.join(" ")) || null;
}
