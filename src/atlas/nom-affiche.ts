/**
 * Le nom d'une entreprise tel qu'on l'écrit dans un mail (Hub, 01/01/2027) : l'enseigne, sinon la raison sociale sans forme juridique,
 * avec des capitales normales. Mesuré sur le Rhône : 99 % des raisons sociales sont en capitales, 40 % des entreprises ont une enseigne.
 * Un indépendant sans enseigne porte son propre nom : rien n'est écrit, le mail dit « votre entreprise ». Forme juridique inconnue : pareil.
 * Accents perdus par le registre : rendus aux seuls mots courants de `ACCENTS`, jamais devinés ailleurs, ni sur un prénom ou un nom de famille.
 */
const FORMES = new Set(["SARL", "SAS", "SASU", "EURL", "SA", "SCI", "SNC", "SELARL", "SELARLU", "SELAS", "SELASU", "EARL", "GAEC", "EI", "EIRL", "SCP", "SCOP", "SCEA", "SCM"]);
const PETITS = new Set(["de", "du", "des", "la", "le", "les", "et", "à", "a", "au", "aux", "en", "sur", "sous", "par", "pour", "dans", "chez"]);
/** Mots courts qui ne sont pas des sigles, relevés parmi les plus fréquents du registre (01/01/2027) ; tout autre mot de trois lettres ou moins garde ses capitales. */
const COURTS = new Set(
  "ace air aix all ami ana and arc art axe bar bat bel ben big bio bleu blé bob bon box bus by cab cap car cie cle clé com day de dix dom don duo eau eco est ets eva fee fer feu fil fin fit flo for fun fée gaz gel go guy gym hub ile in jet jeu jim jo job jul kid lab lac lea leo lin lit loc lou luc lui lys léa léo ma mas mat max men mer mes mme moi mon mr mur my neo net new nez nid nos nu nus of ohé oie one or oui ours pas peu pic pin pop pot pre pro pré pub pur que qui rat red riz roc roi roy rue run sa sac sam sea sec sel ses six ski sky soc soi sol son spa ste sté sud sun sur tas the thé tir toi tom ton top toy tri ty un une up va val van var ver via vie vif vin vos vue way we web yes you zen zip zoe zoo zoé éco île".split(" "),
);
/**
 * Mots courants dont le registre a perdu l'accent, relevés parmi les 1 500 plus fréquents des entreprises envoyables (02/01/2027). Un mot n'entre ici
 * que si sa forme nue n'existe ni en français, ni en anglais, ni comme nom propre courant : « cote », « media », « medical », « pole », « riviere » n'y sont pas.
 */
const ACCENTS =
  "société sociétés intermarché supermarché supermarchés hypermarché hypermarchés hôtel hôtels hôtelier hôtelière hôtellerie rénovation " +
  "rénovations rénov énergie énergies bâtiment bâtiments électricité électricien électrique électriques électronique électroniques école écoles " +
  "sécurité développement ingénierie éditions édition frère frères création créations créateur créateurs créatrice santé château châteaux " +
  "beauté immobilière financière foncière funèbres funéraire funéraires maçonnerie façade façades contrôle contrôles générale études étude café " +
  "cafés pâtisserie étanchéité mécanique mécaniques propreté plâtrerie plâtrier métallerie tôlerie matériaux matériel décoration décor décors " +
  "déco privé privée vétérinaire vétérinaires équipement équipements établissement établissements étoile étoiles française français européen " +
  "européenne système systèmes intérieur intérieurs coopérative épicerie esthétique prévention kiné négoce élagage événement événements " +
  "événementiel hygiène orthopédie publicité béton fenêtre fenêtres régie réseau réseaux génie médicale crédit gîte gîtes rêve rêves " +
  "déménagement déménagements dépannage aménagement aménagements intérim crèche crèches forêt forêts cheminée cheminées éducation réalisation " +
  "réalisations ébénisterie pépinière pépinières génération maître maîtres maîtrise œuvre œuvres cœur stratégie stratégies crêperie écurie " +
  "écuries théâtre numérique compétences fédération précision comité académie délice délices lumière lumières pièce pièces matière matières " +
  "résine résines décolletage associé associés associée associées père être boîte propriété propriétés copropriété réparation réparations " +
  "qualité activité activités élevage chêne chênes fête fêtes bébé téléphone téléphonie région régional régionale hôpital bière bières crémerie " +
  "ménage ménager électroménager échafaudage échafaudages clôture clôtures carrière carrières planète sérénité liberté résidence résidences " +
  "spécialité spécialités émeraude vallée vallées méditerranée pyrénées vendée rhône réunion légumes céréales église économie " +
  "débarras mutualité métallique métalliques métaux écologie écologique fées cèdre cèdres étiquette étiquettes état découpe découpes décorés façonnage";
const nu = (m: string) => m.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/œ/g, "oe");
const ACCENTUES = new Map(ACCENTS.split(" ").map((m) => [nu(m), m]));
/** « marche » : le marché, sauf après ces mots (« En marche », « La Marche »). */
const PAS_LE_MARCHE = /^(a|en|la|une|de|qui|ça|ca)$/i;

function accentuer(nom: string): string {
  let avant = "";
  return nom.replace(/\p{L}+/gu, (m) => {
    const bas = m.toLowerCase();
    const a = bas === "marche" && !PAS_LE_MARCHE.test(avant) ? "marché" : ACCENTUES.get(bas);
    avant = bas;
    if (!a) return m;
    if (m === m.toUpperCase()) return a.toUpperCase();
    return m[0] === m[0].toUpperCase() ? a[0].toUpperCase() + a.slice(1) : a;
  });
}

/** « SOCIETE D APPLICATION » : l'apostrophe perdue, devant une voyelle ou un H muet courant. Jamais après une autre lettre seule (sigles « R L AUTO », « I & D OPTICIENS »). */
const rendreApostrophes = (nom: string) =>
  nom.replace(/(?<!(?:^|\s)(?:\p{L}|&)\s)(?<=^|\s)([dl]) (?=(?:[aeiouyàâäéèêëîïôöùûü]|h(?:abitat|otel|ôtel|erbe|uile|istoire|orizon|omme))\p{L}{3})/giu, (_, l: string) => `${l}'`);

/** « ST MARCELLIN » est un saint, « ST PAYSAGE » un sigle : seuls ces noms, les plus courants des communes, font un « St ». */
const SAINTS = new Set(
  "AIGNAN AMAND ANDRE ANTOINE APOLLINAIRE AUBIN AUGUSTIN AVOLD BARTH BARTHELEMY BENOIT BERNARD BRICE BRIEUC CERE CHAMOND CHARLES CHRISTOPHE CLAIR CLAUDE CLEMENT CLOUD CYPRIEN CYR DENIS DIE DIZIER EGREVE EMILION ESPRIT ESTEVE ETIENNE FELIX FLORENT FLOUR FRANCOIS GALMIER GAUDENS GENIS GEORGES GERMAIN GERVAIS GILLES GIRONS GRATIEN HERBLAIN HILAIRE HONORE JACQUES JEAN JOSEPH JULIEN JUNIEN JUST LAURENT LEGER LEONARD LO LOUIS LOUP LUC MALO MANDRIER MARC MARCEL MARCELLIN MARTIN MATHIEU MAUR MAURICE MAXIMIN MEDARD MICHEL MIHIEL NAZAIRE NICOLAS OMER OUEN PAUL PHILIPPE PIERRE POURCAIN PRIEST QUAY QUENTIN RAPHAEL REMY ROCH SAUVEUR SAVIN SEBASTIEN SERNIN SEVER SYMPHORIEN THOMAS TROPEZ VALERY VALLIER VICTOR VINCENT YRIEIX YVES".split(" "),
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
  // « U.D.MECA » : des initiales, puis un mot.
  const initiales = /^((?:\p{L}\.)+)(\p{L}{3,})$/u.exec(m);
  if (initiales) return initiales[1].toUpperCase() + capitale(initiales[2]);
  // Sigles : « E.R.T.P. », chiffres, esperluette, aucune voyelle, ou trois lettres au plus.
  if (/[\d&]|^(?:\p{L}\.){2,}\p{L}?$/u.test(m) || !/[aeiouyàâäéèêëîïôöùûü]/i.test(m) || (m.replace(/[^\p{L}]/gu, "").length <= 3 && !COURTS.has(bas) && !PETITS.has(bas))) return m;
  return capitale(m);
}

/** Écrit tout en capitales (ou tout en minuscules) : remis en forme. Un nom déjà écrit avec soin reste tel quel. */
function mettreEnForme(nom: string): string {
  const lettres = nom.replace(/[^\p{L}]/gu, "");
  if (lettres !== lettres.toUpperCase() && lettres !== lettres.toLowerCase()) return nom;
  // Un saint prend « St » ; une lettre seule à côté d'une autre (« S A 2 I ») est un sigle, pas le mot « a ».
  return nom
    .toUpperCase()
    .split(" ")
    .map((m, i, tous) => {
      if (m === "ST" && SAINTS.has((tous[i + 1] ?? "").split("-")[0])) return "St";
      if (m.length === 1 && (tous[i - 1]?.length === 1 || tous[i + 1]?.length === 1)) return m;
      return mot(m, i === 0);
    })
    .join(" ");
}

/** « S A S », « S A R L » : la forme juridique en lettres séparées, à un bout du nom. Deux lettres seules : « S A » seulement. */
function longueurForme(mots: string[], enTete: boolean): number {
  for (let n = Math.min(6, mots.length - 1); n >= 1; n--) {
    const bout = enTete ? mots.slice(0, n) : mots.slice(-n);
    if (n > 1 && !bout.every((m) => sansPoints(m).length === 1)) continue;
    const forme = sansPoints(bout.join(""));
    // « S A 2 I » est un sigle : en lettres séparées, la forme est suivie d'un vrai mot.
    const reste = (enTete ? mots[n] : mots[mots.length - n - 1]) ?? "";
    if (FORMES.has(forme) && (n === 1 || (reste.length > 2 && (n !== 2 || forme === "SA")))) return n;
  }
  return 0;
}

const lettresDe = (s: string) => s.replace(/[^\p{L}\d]/gu, "");
/** Les mots d'un nom, sans forme juridique ni accent : pour comparer une enseigne à la raison sociale. */
const motsDe = (s: string) => nu(s.toLowerCase()).split(/[^a-z0-9]+/).filter((m) => m && !FORMES.has(m.toUpperCase())).sort().join(" ");

/**
 * Un seul nom, sans sa glose (relevé du Hub, 02/01/2027) : « PROTECT CHOC / ACCU ENERGIE », « PFC (PLASTIQUES FACONNAGE…) », et, pour une enseigne
 * seulement, « CELLO PRINT, INEO PACK » ou « CHAVET - TARPIN-CHAVET » quand le premier est la raison sociale. Un indépendant garde son tiret :
 * le premier nom y est souvent celui de la personne. La raison sociale, elle, garde ses virgules (« ARENS, PERON ET ASSOCIES »).
 */
function lePremier(nom: string, raison: string, forme?: string | null): string {
  const garder = (court: string | undefined, min: number) => (court && lettresDe(court).length >= min ? court.trim() : nom);
  nom = garder(nom.split(" / ").find((x) => /\p{L}/u.test(x)), 1);
  nom = garder(nom.replace(/(?: \(|\((?=[^)]{3}))(?:[^()]*\)(?=\s|$)|[^()]*$)/g, ""), 2);
  if (!raison || nom === raison) return nom;
  nom = garder(nom.split(/ ?, ?/)[0], 3);
  const [premier, ...reste] = nom.split(" - ");
  return reste.length && forme && forme !== "1000" && motsDe(premier) === motsDe(raison) ? premier.trim() : nom;
}

export function nomAffiche(e: { raison: string; enseigne?: string | null; forme?: string | null }): string | null {
  const net = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const enseigne = net(e.enseigne);
  if (!enseigne && (!e.forme || e.forme === "1000")) return null;
  const mots = lePremier(enseigne || net(e.raison), enseigne ? net(e.raison) : "", e.forme).split(" ");
  // Forme juridique en tête ou en queue, jamais au milieu, et jamais jusqu'à vider le nom.
  for (let n; (n = longueurForme(mots, true)); ) mots.splice(0, n);
  for (let n; (n = longueurForme(mots, false)); ) mots.splice(-n);
  // « O R I C » : un sigle en lettres séparées, recollé et laissé en capitales.
  const colle = /^(?:[\p{L}\d] ){2,}[\p{L}\d](?=\s|$)/u.exec(mots.join(" "))?.[0];
  const reste = colle ? mots.slice(lettresDe(colle).length) : mots;
  const propre = accentuer(mettreEnForme(rendreApostrophes(reste.join(" "))));
  return [colle && lettresDe(colle).toUpperCase(), propre].filter(Boolean).join(" ") || null;
}
