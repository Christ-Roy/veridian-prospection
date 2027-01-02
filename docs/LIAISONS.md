# Liaisons : « Envoyer au CRM » et « Envoyer vers Mail » (VER-246, INT-1 et INT-3)

Plan : `nomad-veridian/plan/INTEGRATIONS-NATIVES.md` (§2.1 à 2.3, F1, F2). Un humain clique ; jamais par MCP ni par clé API.

- **Drapeau** `ATLAS_LIAISONS` (HCL) : `crm=*;notifuse=<tenant Hub>,<tenant Hub>`. Vide = rien ne s'affiche, les routes répondent 404.
  En prod depuis le 26/11 : `crm=*;notifuse=*` (le CRM pose Liaisons à chaque nouvel espace, c8e67ad ; les 5 espaces clients
  exclus par `VERIDIAN_BASE_APPS_EXCLUDE` reçoivent « La liaison n'est pas encore disponible dans votre CRM. », 409).
- **Poignées** : `delegations: [{hub_tenant_id, grant, expire_le}]` du rebond (Hub, VER-245 b.2), une par organisation. Chiffrées
  (AES-256-GCM, clé dérivée d'`AUTH_SECRET`), d'abord sur le lien de connexion, puis par (session, organisation) dans
  `session_delegations`. Illisibles : on entre quand même, sans liaison. Retirées à la déconnexion, à la suppression du compte, à la
  révocation des sessions, et dès que le Hub en refuse une.
- **Jeton** : `src/lib/liaisons/hub.ts`, `POST <Hub>/api/delegation/jeton`, HMAC-SHA256 de `ts.nonce.corps`, 60 par minute et par
  organisation. Refusé si `tenant_id` n'est pas l'espace de l'utilisateur, ou si l'adresse n'est pas en https sous `.veridian.site`
  (`url` de la réponse, sinon `LIAISON_URL_*`). Un jeton par appel.
- **État** : `POST <Hub>/api/delegation/paires` à l'ouverture de l'écran. Éteinte : une phrase, pas de bouton. Indisponible : rien. Hub muet : le
  bouton reste, le clic dira.
- **CRM** : `tools/call app_envoyer_au_crm` sur son MCP, lot de 20 (plugin liaisons 0.4), un résultat par SIREN. Non traité ou absent de
  la réponse : la page entière se reprend.
- **Mail** : `POST <adresse>/<action>` (fiche 87 de Notifuse), `contacts.importer`, portée `notifuse:contacts.ecrire` ,
  `listes.lister` (`starts_sequence` : liste grisée) et `listes.creer`. Ni `allow_triggers` ni `existing` : Mail les fixe, rien ne peut partir.
- **Un geste** = un uuid choisi par l'écran, gardé s'il réessaie (`atlas_envois`, une ligne par étape, sans coordonnée). Rejoué : premier
  résultat. Deux clics simultanés : un seul travaille. Une étape morte se reprend après 420 s, toujours plus que l'appel le plus long (120 s, trois essais pendant l'installation de Liaisons).
- **Plafonds** : ceux de l'extraction (plan payant, 5 000 lignes par jour et par espace, tracées dans `atlas_exports`, canal
  `liaison`). Segment vers CRM : pages de 20, 100 sociétés par geste. Segment vers Mail : pages de 1 000, simulation obligatoire puis
  confirmation de la même liste figée.
- **Session sans poignée** : un seul rebond silencieux par 5 min, puis l'écran rouvre la fiche ou le segment ; l'utilisateur confirme.
- **Épreuves** : `e2e/integration/liaisons.test.ts` (Hub, CRM et Mail simulés, vrais serveurs HTTP, PostgreSQL),
  `__tests__/lib/liaisons/`.

## Liste de Mail reliée à un segment (VER-323, 01/01/2027)

Robert : « peaufiner dans prospection des segments » pour envoyer depuis Mail. `src/atlas/liste-reliee.ts`, `ATLAS_LISTE_RELIEE=1` (préproduction, et production depuis le 02/01/2027).

- **Mots** : la liste se met à jour d'un clic, elle ne « suit » pas le segment. Jamais d'automatique : chaque clic sur un filtre enregistre une version.
- **Écart** calculé à la lecture (segment affiné, données d'ODH changées), sans tâche planifiée : à ajouter, à sortir, dont ne se prospectent plus.
- **Atlas retient les SIREN** mis dans la liste (`atlas_listes_mail`, `_membres`), aucune coordonnée. Écartés par Mail compris : jamais reproposés.
- **Un segment, une liste** ; 20 000 entreprises au plus ; liste qui démarre une séquence refusée. Mêmes 5 000 lignes par jour.
- **Une mise à jour à la fois** : verrou sur la liste, repris après 420 s, ou 30 s si l'écran s'est fermé entre deux pages.
- **Sorties** (`ATLAS_LISTE_RETRAIT=1`, sinon comptées seulement) : action `listes.retirer` de Mail, portée et jeton à part (`notifuse:listes.retirer`).
  « Ne correspond plus au segment » attend le clic ; « ne se prospecte plus » se retire seule à l'ouverture, une fois, et l'écran dit combien.
  Mail décide et garde avec un motif, retenu dans `garde` : séquence en cours ou mail en file, redemandé au clic suivant ; tout autre, jamais.
  Retirée, l'entreprise est oubliée ici et reviendra si elle revient dans le segment. Vider la liste se confirme. Lien de retrait coupé : les ajouts passent.
- 🔴 **`ATLAS_LISTE_RELIEE` ne s'ouvre que là où Mail sert `listes.retirer`** (fiche 126 de Notifuse ; production : `ded54b29`, 02/01/2027) :
  Mail ne retire que ce dont il a noté l'origine, les contacts versés plus tôt resteraient dans la liste.

## Le sort de chaque action remonte au Hub (contrat §5.19.5 bis, 01/01/2027)

`src/lib/liaisons/resultat.ts`, appelé par `appelerMail` et `appelerCrm` : `jti`, `statut`, `code`, en arrière-plan. « Réussi » veut dire RANGÉ :
une lecture ou une simulation acceptée est `lu`, un lot tout écarté est un refus. Sans `jti`, rien ne part.

## Sens inverse : les autres apps vers Atlas (`/api/veridian/actions/{action}`)

Même enveloppe et mêmes codes que Mail (fiche 87 de Notifuse). `src/lib/actions/jeton-action.ts`, `src/atlas/actions.ts`.

- **Jeton** du Hub : ES256, `aud` = `https://prospection.app.veridian.site/api/veridian/actions`, `act.sub = app:crm` sans chaîne, `tenant_id`,
  `jti` à usage unique (même refusé), 120 s au plus, portée `prospection:entreprise.lire`. Un jeton à `act` est refusé sur `/api/mcp`.
- **`entreprises.chercher`** `{q, code_postal?, limite (1 à 20)}` : nom, SIREN, SIRET ou domaine, dans toutes les entreprises de France.
  Aucune coordonnée, à aucun plan.
- **`entreprises.enrichir`** `{siren}` + `Idempotency-Key` (8 à 128) : identité, activité, lieu, dirigeant, web, finances, signaux, `url` de la fiche
  (`/?siren=`). `coordonnees` : `jointes` (plan payant, `contact {email, telephone}`, comptées dans les 5 000 par jour et tracées, une fois par
  clé), `plan` (`masque` dit ce qui existe), `aucune`, `non_prospectable` (identité publique seule). Rien n'est gardé : un rejeu relit sans recompter.
- **Refus** : 401 `jeton_refuse`, `jeton_deja_vu` ; 403 `portee_insuffisante`, `app_non_autorisee`, `utilisateur_inconnu`, `non_membre`,
  `espace_suspendu` ; 409 `espace_non_relie`, `en_cours` ; 400 `cle_requise`, `demande_invalide` ; 422 `cle_reutilisee` ; 404 `action_inconnue`,
  `entreprise_inconnue` ; 429 `quota`, `trop_de_demandes` (60 par minute) ; 503 `echec`.
- **Épreuve** : `e2e/integration/actions.test.ts`.

## Onboarding IA du freemium : `segments_proposer` et `segment_vers_mail` (25/12)

Contrat : `veridian-hub/docs/ONBOARDING-IA.md`. Le Hub appelle ces deux outils par la porte MCP avec le JWT de l'utilisateur.

- **`segments_proposer`** (`src/atlas/proposer-segments.ts`) : lecture, tous plans. Un seul de `description`, `site`, `cibles` (1 à 5 phrases).
  Aucun LLM : chaque phrase passe par `proposerVue` (`phrase.ts`), le cube chiffre (`entreprises` = marché entier, `contactables`, `envoyables`).
  Jusqu'à 3 segments (`libelle`, `filtre` accepté tel quel par `creer_segment`, `naf`, `departements`, `effectif`). `description` seule : variantes
  simples (département le plus gros du métier, 1 à 9 salariés), sinon une note dit « un seul segment ». `site` : identité publique de l'entreprise
  du client (`entreprises.chercher` par domaine : nom, NAF, département, effectif), `segments: []` et `suite` demande à l'IA des `cibles`. N'écrit rien.
- **`segment_vers_mail`** (`src/atlas/vers-mail.ts`) : écriture (Mail), tous plans, rôle non lecteur. `ATLAS_ONBOARDING_MAIL` vide : 404 « pas encore
  disponible », avec le lien du segment et le bouton de l'écran pour un plan payant (éteint en prod tant que le Hub n'est pas prêt ; non vide = allumé).
  1. `{segment_id, simuler: true}` fige la liste ENVOYABLE (`email_envoyable = 1 AND deliverable = 1`, la liste de l'extraction, `atlas_extractions`) et rend
     `{liste_figee_id, nombre, partiront_aujourd_hui, echantillon}` (5 lignes : nom, commune, NAF, aucune coordonnée). N'appelle ni le Hub ni Mail.
  2. `{segment_id, confirmer: <liste_figee_id>}` importe cette liste, dédoublonnée par adresse, dans une liste de Mail `Atlas · <segment>` créée au besoin
     (`listes.creer`, `contacts.importer`, ni `allow_triggers` ni `existing`). Un geste = `liste_figee_id` (`atlas_envois`) : rejoué, premier résultat ;
     deux appels simultanés, un seul travaille.
  - **D'un jour à l'autre** (01/01/2027) : `confirmer` verse les suivantes, jamais une entreprise déjà versée pour l'espace, écartée par Mail ou non, ni celles d'une
     liste reliée (`atlas_verses_mail`, SIREN seul). Une seule liste de Mail par segment, rendue à chaque fois ; le Hub fait entrer les contacts dans la séquence
     (`reservoir_activate`). `nombre` (facultatif) plafonne un versement. `restant`, et `epuise: true` sans user ni quota ni poignée.
  - **`nom_affiche`** (`src/atlas/nom-affiche.ts`, tous les envois vers Mail) : enseigne de la base maître, sinon raison sociale sans forme juridique, capitales normales.
     Absent pour un indépendant sans enseigne (le mail dit alors « votre entreprise »).
     `entreprise` et `de_entreprise` : les mêmes avec l'article (`shared/texte/nom-entreprise.ts`, règle commune avec le Hub).
     Dans un modèle : `contact.custom_json_1.nom_affiche`.
  - **Plafond** : gratuit 30 contacts par jour et par espace (`compteurs`, clé `onboarding-mail:<espace>`, minuit de Paris, rendu en cas d'échec ou de
     doublon), 429 lisible au-delà. Payant : les 5 000 de l'extraction. Les autres portes du gratuit ne bougent pas (`__tests__/atlas/vers-mail.test.ts`).
  - **Jeton Mail** : `segment_vers_mail {segment_id, confirmer, subject_grant}`. `subject_grant` est la poignée de 15 minutes émise par le Hub au
    clic « Lancer », à UN SEUL échange : jamais gardée (ni base, ni journal, ni erreur ; test), jamais avec `simuler`. `jetonMailPourMcp`
    (`lib/liaisons/hub.ts`, par `appelerHub`) : `POST <Hub>/api/delegation/jeton`, corps strict `{grant_type, subject_grant, audience: "notifuse",
    scope: "notifuse:contacts.ecrire", motif: "segment_vers_mail"}`, réponse `{access_token, expires_in: 120, tenant_id, url}`. `tenant_id` différent
    de l'espace de l'appel : 403, aucun appel à Mail. Sans poignée ou `grant_invalid` : 403 `autorisation_absente`, aucun import. Refus du Hub
    traduits (`pair_not_allowed`, `integration_off`, `app_not_open`, `not_member`, `tenant_suspended`, 429 + Retry-After). Le jeton sert la création
    de la liste puis l'import de la confirmation, jamais au-delà. Le plafond du jour n'est débité que de ce que Mail a CRÉÉ (`created`).
- **`societe_chercher`** (`src/atlas/societes.ts`) : lecture, tous plans. `{q, limite = 8 (20 au plus)}`, nom, SIREN, SIRET, domaine ou URL : la recherche de
  `entreprises.chercher` (`chercherEntreprises`, actions.ts). Entreprises actives, identité publique seule (jamais email ni téléphone). 60 par minute
  et par utilisateur (`tropDeRequetes`, en base), 429 au-delà, hors du quota de `verifier_entreprises`.
- **`profil_societe`** : lecture, tous plans. `{siren}`, l'entreprise de celui qui s'inscrit : identité, NAF, adresse, effectif, dirigeant public.
  `coordonnees` (email générique, téléphone, site) SEULEMENT si le domaine de l'adresse prouvée de l'utilisateur est celui du site ou du mail de
  l'entreprise (un webmail ne concorde jamais), sinon `null` et `coordonnees_statut: "domaine_non_concordant"`. Exemptée du retrait des coordonnées
  (gratuit, programme) : le contrôle est ce domaine. 2 SIREN distincts par jour et par espace (compteurs), 429 au-delà. `segments_proposer` accepte aussi `{siren}`.
  - **Pages** (`src/atlas/pages-societe.ts`) : ODH n'a pas le texte des pages, Atlas lit lui-même, à l'appel, jusqu'à 5 pages du site (accueil, services, à
    propos ; liens de l'accueil puis `/sitemap.xml`) : titre, description, texte de 1 500 caractères au plus. Sortie réseau vers une adresse tierce, donc
    `src/lib/fetch-sur.ts` : https:443, repli http:80 si https ne répond pas ; même domaine registrable ; 3 redirections revérifiées ; DNS résolu ici, toute IP
    privée, loopback, link-local, CGNAT 100.64/10, métadonnées, ULA refusée, connexion à l'IP vérifiée ; 4 s par page, 10 s au total, 1 Mo coupé, text/html ;
    robots.txt (`VeridianAtlas`, sinon `*`) ; User-Agent `VeridianAtlas/1.0 (+https://prospection.app.veridian.site)` ; cache 24 h par domaine en mémoire
    (10 min pour un échec). Échec : `pages: []` et `pages_statut` (`site_injoignable`, `refuse` : 401 ou 403, `refuse_robots`, `aucun_site`, `delai_depasse`), jamais une erreur.
    L'adresse nue muette (réseau, certificat, nom), `www.` est essayé. Un accueil qui redirige vers un autre domaine est suivi UNE fois, avec le robots.txt
    du nouveau ; `domaine_lu` dit le domaine réellement lu, et n'ouvre aucune coordonnée. `site` facultatif : l'adresse donnée par la personne est lue à la place (mêmes contrôles, 5 domaines par jour et par espace,
    `pages_source: site_donne`), sans rien ouvrir non plus. Accents : en-tête, sinon `<meta>`, sinon UTF-8 strict, sinon windows-1252 (01/01/2027, 2 sites sur 20 étaient perdus).

## Les mêmes gestes par l'IA (Robert, 01/01/2027)

- **Règle** : tout geste possible à l'écran a son outil, avec les mêmes droits. `__tests__/atlas/parite-ecran-ia.test.ts` compare les deux listes et échoue sinon.
- **Outils** (`src/atlas/outils-liaisons.ts`) : `envoyer_au_crm`, `lister_listes_mail`, `creer_liste_mail`, `envoyer_vers_mail`, `lire_liste_reliee`, `relier_liste_mail`, `delier_liste_mail`, `mettre_a_jour_liste_mail`.
  Ils appellent les fonctions de l'écran (`src/atlas/actions-liaisons.ts` dit quel geste va à quel outil).
- **Autorisation** : l'outil la demande par `_meta["veridian/autorisation"]` (`crm` ou `mail`) ; la porte MCP du Hub la joint dans `X-Veridian-Subject-Grant`, acceptée
  avec le jeton de la porte seulement, jamais gardée ni journalisée. Absente : 403 `autorisation_absente`, avec le chemin pour allumer la liaison.
- **Résultat rendu au Hub** : le numéro (`jti`) se lit dans le jeton lui-même, pas à côté.
