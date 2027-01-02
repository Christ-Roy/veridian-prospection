# Prospection : référence d'API et des deux CLI

> Généré par `python3 scripts/ci/api-reference.py --ecrire` depuis le code (routes, outils MCP, registre du CLI).
> Ne pas éditer à la main : le push est refusé si ce fichier diffère de ce que l'on régénère.

## Deux CLI, un seul code (`cli/prospection_cli.py`)

| | `prospection-admin` (Veridian) | `prospection` (client) |
|---|---|---|
| Qui | l'opérateur, sur le bastion | une organisation cliente, un script, son IA |
| Authentification | secret du Hub (HMAC v2), gestes du Hub (`hub`), outils MCP par `veridian login` de l'opérateur ou par un compte de service d'organisation | sa connexion Veridian (`veridian login`, `--org`) et la clé `atl_` de son espace |
| Portée | toute la plateforme | son espace, selon son rôle |
| Refus | — | toute commande d'administration, AVANT tout appel réseau |

Installation sur le bastion : `ln -s $PWD/cli/prospection-admin ~/bin/prospection-admin` (et `cli/prospection` pour essayer le client).
Cible : `PROSPECTION_URL` (défaut `https://prospection.app.veridian.site`). Codes de sortie : 0 fait, 1 refusé ou partiel, 2 erreur ou non abouti.
Pour un script ou un agent sans la CLI : `veridian jeton prospection` (JWT d'app d'une personne) ou le jeton d'un compte de service
d'organisation, en `Authorization: Bearer` sur `POST /api/mcp`, l'organisation par `X-Veridian-Org`.

### Configurer un client par un fichier

```bash
prospection-admin appliquer client.yaml --a-blanc   # le plan, rien n'est écrit
prospection-admin appliquer client.yaml             # rejouable : ne refait que ce qui manque
```

Format : `docs/ORGANISATION-AS-CODE.md`, exemple : `exemples/organisation.exemple.yaml`.

## Commandes `prospection-admin`

| Commande | Ce qu'elle fait | Routes |
|---|---|---|
| `admins` | Administrateurs de plateforme d'un espace (--workspace, GET), ou pose et retrait (--json, POST). | `GET /api/hub/workspace-admins`<br>`POST /api/hub/workspace-admins` |
| `appliquer` | Organisation as code : applique un fichier YAML ou JSON (organisation, responsable, membres, dossiers, marchés avec filtre et scoring, clients). Rejouable : ne refait que ce qui manque. --a-blanc : le plan seul. --compte-service <PRÉFIXE> : agit par le compte de service de l'organisation au lieu de la connexion de l'opérateur. | Hub + outils MCP |
| `espace:attacher-proprio` | Rattache le propriétaire d'un espace à son identité Hub. | `POST /api/tenants/attach-owner` |
| `espace:lier` | Pose le lien d'un espace existant avec son organisation au Hub, sans rien d'autre. | `POST /api/tenants/link-hub` |
| `espace:plan` | Change le plan d'un espace (le Hub reste maître des plans). | `POST /api/tenants/update-plan` |
| `espace:purger` | Purge définitive d'un espace supprimé (irréversible). | `POST /api/tenants/[id]/purge` |
| `espace:reprendre` | Rouvre un espace suspendu. | `POST /api/tenants/resume` |
| `espace:restaurer` | Restaure un espace supprimé en douceur. | `POST /api/tenants/[id]/restore` |
| `espace:sante` | Santé d'un espace : propriétaire relié, membres, liens (GET). | `GET /api/tenants/[id]/health` |
| `espace:supprimer` | Suppression douce d'un espace (récupérable par espace:restaurer). | `POST /api/tenants/[id]/soft-delete` |
| `espace:suspendre` | Suspend un espace (fermé partout, données gardées). | `POST /api/tenants/suspend` |
| `ia:fils` | Fils d'une session IA reliée (GET), ou leur écriture par le Hub (--json, PUT). | `GET /api/hub/ia/fils/[session]`<br>`PUT /api/hub/ia/fils/[session]` |
| `lien` | Lien d'entrée d'EMPRUNT (hub open) : seul un emprunt signé ouvre le rebond, sinon 410. Préférez `hub open`. | `POST /api/sso/issue-magic-link` |
| `membre:attacher` | Attache un membre à un espace de travail (contrat Hub §5.22) : {hub_user_id, email, role…}. | `POST /api/veridian/workspaces/[workspaceId]/attach-member` |
| `membre:restaurer` | Rend l'accès à un membre retiré : {hub_user_id}. | `POST /api/tenants/[id]/restore-member` |
| `membre:retirer` | Retire un membre : {hub_user_id, reason?}. | `POST /api/tenants/[id]/remove-member` |
| `membre:sync` | Crée ou met à jour un membre : {hub_user_id, email, email_proven, role}. | `POST /api/tenants/[id]/sync-member` |
| `membres:degeler` | Dégèle les membres d'un espace. | `POST /api/tenants/[id]/unfreeze-members` |
| `membres:geler` | Gèle des membres (lecture seule, plan dépassé) : {hub_user_ids?, reason?}. | `POST /api/tenants/[id]/freeze-members` |
| `organisation` | Document d'organisation servi (GET), ou applique celui du Hub (--json, POST : nom, type, marque, membres). | `GET /api/hub/organisations/sync`<br>`POST /api/hub/organisations/sync` |
| `outil:admin` | Exécute un outil MCP dans une organisation (--org), avec la connexion de l'opérateur ou un compte de service d'organisation (--compte-service <PRÉFIXE du coffre>). | `POST /api/mcp` |
| `statut` | Contrôles détaillés (base, authentification) et leurs durées, pour la surveillance. Un anonyme ne lit que l'état global. | `GET /api/status` |
| `utilisateur` | Un compte et ses espaces, par hub_user_id ou adresse (ce que lit `hub reconcile`). | `GET /api/users/by-email` |
| `utilisateur:sync` | Copie d'un compte du Hub : {hub_user_id, email?, name?, locale?, deleted?, revoke_sessions?}. | `POST /api/hub/users/sync` |
| `utilisateurs` | Comptes connus de Prospection et leur lien au Hub (relevé de réconciliation). | `GET /api/hub/users` |

## Commandes `prospection`

| Commande | Ce qu'elle fait | Routes |
|---|---|---|
| `marche` | API par marché (clé atl_ de l'espace) : liste des marchés, puis /<id>, /<id>/entreprises… | `GET /api/v1/marches/[[...chemin]]` |
| `outil` | Exécute un outil MCP : prospection outil explorer_marche '{"filtre":{...}}' [--org <organisation>]. | `POST /api/mcp` |
| `outils` | Les outils MCP ouverts à votre rôle dans votre espace. | `POST /api/mcp` |

## Commandes communes aux deux

| Commande | Ce qu'elle fait | Routes |
|---|---|---|
| `sante` | État de l'app (base comprise) : 200 ou 503 en 2 s au plus. | `GET /api/health` |
| `version` | Commit servi, version et date de construction. | `GET /api/version` |
| `vivant` | Sonde de vie : 503 seulement si le pool de connexions à la base est figé, jamais quand la base est absente. | `GET /api/vivant` |

## Routes HTTP

| Méthode | Route | Fichier | Couverte par |
|---|---|---|---|
| DELETE | `/api/[...introuvable]` | `src/app/api/[...introuvable]/route.ts` | écran ou machine : machine : réponse 404 JSON de toute adresse /api inconnue ; rien à appeler. |
| GET | `/api/[...introuvable]` | `src/app/api/[...introuvable]/route.ts` | écran ou machine : machine : réponse 404 JSON de toute adresse /api inconnue ; rien à appeler. |
| PATCH | `/api/[...introuvable]` | `src/app/api/[...introuvable]/route.ts` | écran ou machine : machine : réponse 404 JSON de toute adresse /api inconnue ; rien à appeler. |
| POST | `/api/[...introuvable]` | `src/app/api/[...introuvable]/route.ts` | écran ou machine : machine : réponse 404 JSON de toute adresse /api inconnue ; rien à appeler. |
| PUT | `/api/[...introuvable]` | `src/app/api/[...introuvable]/route.ts` | écran ou machine : machine : réponse 404 JSON de toute adresse /api inconnue ; rien à appeler. |
| POST | `/api/atlas/[outil]` | `src/app/api/atlas/[outil]/route.ts` | écran ou machine : écran : les mêmes outils que le MCP, appelés par l'écran avec la session ; en CLI : `prospection outil <nom>`. |
| GET | `/api/atlas/communes/[dep]` | `src/app/api/atlas/communes/[dep]/route.ts` | écran ou machine : écran : contours des communes pour la carte ; en CLI : `prospection outil repartir_marche`. |
| GET | `/api/atlas/export` | `src/app/api/atlas/export/route.ts` | écran ou machine : écran : bouton Excel ou CSV d'un segment ; en CLI : `prospection outil extraire_segment`. |
| GET | `/api/atlas/rapport` | `src/app/api/atlas/rapport/route.ts` | écran ou machine : écran : téléchargement du rapport PDF ; en CLI : `prospection outil creer_rapport`. |
| GET | `/api/auth/[...nextauth]` | `src/app/api/auth/[...nextauth]/route.ts` | écran ou machine : écran : session Auth.js du navigateur ; en CLI : `veridian login`. |
| POST | `/api/auth/[...nextauth]` | `src/app/api/auth/[...nextauth]/route.ts` | écran ou machine : écran : session Auth.js du navigateur ; en CLI : `veridian login`. |
| GET | `/api/auth/token` | `src/app/api/auth/token/route.ts` | écran ou machine : écran : entrée par lien d'emprunt signé ; en CLI : `prospection-admin lien` (ou `hub open`). |
| POST | `/api/csp` | `src/app/api/csp/route.ts` | écran ou machine : navigateur : rapports de violation CSP envoyés par le navigateur lui-même. |
| POST | `/api/errors` | `src/app/api/errors/route.ts` | écran ou machine : navigateur : erreurs de l'écran remontées au journal. |
| GET | `/api/espaces` | `src/app/api/espaces/route.ts` | écran ou machine : écran : liste des organisations pour le menu ; en CLI : `veridian whoami` puis `--org`. |
| POST | `/api/espaces` | `src/app/api/espaces/route.ts` | écran ou machine : écran : choix de l'organisation (cookie) ; en CLI : `--org <organisation>` sur chaque appel. |
| GET | `/api/health` | `src/app/api/health/route.ts` | `prospection[-admin] sante` |
| GET | `/api/hub/ia/fils/[session]` | `src/app/api/hub/ia/fils/[session]/route.ts` | `prospection-admin ia:fils` |
| PUT | `/api/hub/ia/fils/[session]` | `src/app/api/hub/ia/fils/[session]/route.ts` | `prospection-admin ia:fils` |
| GET | `/api/hub/organisations/sync` | `src/app/api/hub/organisations/sync/route.ts` | `prospection-admin organisation` |
| POST | `/api/hub/organisations/sync` | `src/app/api/hub/organisations/sync/route.ts` | `prospection-admin organisation` |
| GET | `/api/hub/users` | `src/app/api/hub/users/route.ts` | `prospection-admin utilisateurs` |
| POST | `/api/hub/users/sync` | `src/app/api/hub/users/sync/route.ts` | `prospection-admin utilisateur:sync` |
| GET | `/api/hub/workspace-admins` | `src/app/api/hub/workspace-admins/route.ts` | `prospection-admin admins` |
| POST | `/api/hub/workspace-admins` | `src/app/api/hub/workspace-admins/route.ts` | `prospection-admin admins` |
| GET | `/api/liaisons/[action]` | `src/app/api/liaisons/[action]/route.ts` | écran ou machine : écran : état des liaisons vers le CRM et Mail dans Atlas ; en CLI : `prospection outil mes_droits`. |
| POST | `/api/liaisons/[action]` | `src/app/api/liaisons/[action]/route.ts` | écran ou machine : écran : envoi d'un segment vers le CRM ou Mail depuis Atlas (poignée de session) ; en CLI : par l'app cible. |
| DELETE | `/api/mcp` | `src/app/api/mcp/route.ts` | écran ou machine : machine : 405, aucune session MCP à fermer. |
| GET | `/api/mcp` | `src/app/api/mcp/route.ts` | écran ou machine : machine : 405, le MCP sans état ne sert que POST (pas de flux serveur). |
| POST | `/api/mcp` | `src/app/api/mcp/route.ts` | `prospection outil`, `prospection outils`, `prospection-admin outil:admin` |
| GET | `/api/me` | `src/app/api/me/route.ts` | écran ou machine : écran : compte et espace de la session du navigateur ; en CLI : `veridian whoami`. |
| POST | `/api/oidc/backchannel-logout` | `src/app/api/oidc/backchannel-logout/route.ts` | écran ou machine : machine : déconnexion OIDC poussée par le Hub (jeton de déconnexion signé). |
| GET | `/api/oidc/login` | `src/app/api/oidc/login/route.ts` | écran ou machine : écran : départ vers le Hub (code + PKCE) ; en CLI : `veridian login`. |
| POST | `/api/oidc/logout` | `src/app/api/oidc/logout/route.ts` | écran ou machine : écran : bouton « Se déconnecter » ; en CLI : `veridian logout`. |
| POST | `/api/sso/issue-magic-link` | `src/app/api/sso/issue-magic-link/route.ts` | `prospection-admin lien` |
| GET | `/api/status` | `src/app/api/status/route.ts` | `prospection-admin statut` |
| POST | `/api/tenants/[id]/freeze-members` | `src/app/api/tenants/[id]/freeze-members/route.ts` | `prospection-admin membres:geler` |
| GET | `/api/tenants/[id]/health` | `src/app/api/tenants/[id]/health/route.ts` | `prospection-admin espace:sante` |
| POST | `/api/tenants/[id]/purge` | `src/app/api/tenants/[id]/purge/route.ts` | `prospection-admin espace:purger` |
| POST | `/api/tenants/[id]/remove-member` | `src/app/api/tenants/[id]/remove-member/route.ts` | `prospection-admin membre:retirer` |
| POST | `/api/tenants/[id]/restore` | `src/app/api/tenants/[id]/restore/route.ts` | `prospection-admin espace:restaurer` |
| POST | `/api/tenants/[id]/restore-member` | `src/app/api/tenants/[id]/restore-member/route.ts` | `prospection-admin membre:restaurer` |
| POST | `/api/tenants/[id]/soft-delete` | `src/app/api/tenants/[id]/soft-delete/route.ts` | `prospection-admin espace:supprimer` |
| POST | `/api/tenants/[id]/sync-member` | `src/app/api/tenants/[id]/sync-member/route.ts` | `prospection-admin membre:sync` |
| POST | `/api/tenants/[id]/unfreeze-members` | `src/app/api/tenants/[id]/unfreeze-members/route.ts` | `prospection-admin membres:degeler` |
| POST | `/api/tenants/attach-owner` | `src/app/api/tenants/attach-owner/route.ts` | `prospection-admin espace:attacher-proprio` |
| POST | `/api/tenants/link-hub` | `src/app/api/tenants/link-hub/route.ts` | `prospection-admin espace:lier` |
| POST | `/api/tenants/provision` | `src/app/api/tenants/provision/route.ts` | écran ou machine : machine : seul le Hub ouvre un espace, avec son organisation (01/01/2027). |
| POST | `/api/tenants/resume` | `src/app/api/tenants/resume/route.ts` | `prospection-admin espace:reprendre` |
| POST | `/api/tenants/suspend` | `src/app/api/tenants/suspend/route.ts` | `prospection-admin espace:suspendre` |
| POST | `/api/tenants/update-plan` | `src/app/api/tenants/update-plan/route.ts` | `prospection-admin espace:plan` |
| GET | `/api/trial` | `src/app/api/trial/route.ts` | écran ou machine : écran : bandeau d'essai de la session ; en CLI : `prospection outil mes_droits`. |
| GET | `/api/users/by-email` | `src/app/api/users/by-email/route.ts` | `prospection-admin utilisateur` |
| GET | `/api/v1/marches/[[...chemin]]` | `src/app/api/v1/marches/[[...chemin]]/route.ts` | `prospection marche` |
| POST | `/api/veridian/actions/[action]` | `src/app/api/veridian/actions/[action]/route.ts` | écran ou machine : machine : action entre apps avec un jeton d'action émis par le Hub à une autre app ; aucun humain. |
| POST | `/api/veridian/workspaces/[workspaceId]/attach-member` | `src/app/api/veridian/workspaces/[workspaceId]/attach-member/route.ts` | `prospection-admin membre:attacher` |
| GET | `/api/version` | `src/app/api/version/route.ts` | `prospection[-admin] version` |
| GET | `/api/vivant` | `src/app/api/vivant/route.ts` | `prospection[-admin] vivant` |
| GET | `/auth/callback` | `src/app/auth/callback/route.ts` | écran ou machine : écran : retour OIDC du Hub (code + PKCE) ; en CLI : `veridian login`. |
| GET | `/auth/session-ended` | `src/app/auth/session-ended/route.ts` | écran ou machine : écran : page de session terminée. |

## Outils MCP (`prospection outil <nom>`, `prospection-admin outil:admin <nom> --org <organisation>`)

Servis par `/api/mcp` (porte du Hub, JWT d'app d'une personne ou d'un compte de service d'organisation). Visibles selon le rôle,
les droits de l'espace et la portée du jeton (lecture seule sans `apps:ecriture:prospection`).

| Outil | Pour | Écrit | Description |
|---|---|---|---|
| `accorder_acces_avance` | admin Atlas | oui | Donne (actif = true) ou retire (false) l'accès avancé (SQL sur ODH, clés API) à l'espace dont l'adresse est propriétaire.  |
| `analyser_marche` | tous | non | Compter combien d'entreprises : la taille du marché ENTIER (pas que les contactables), au total et par axe : naf, departement, forme, effectif,  |
| `annuler_suppression` | tous | oui | Rétablit ce qui a été supprimé ou remplacé depuis 30 jours. corbeille_id : rendu par le geste, ou par lister_corbeille. Ce qui a été refait depuis n'est jamais écrasé.\n |
| `apercu_espace` | tous | non | Aperçu court pour le tableau de bord du Hub : nombre de segments, entreprises contactables, et les 5 segments les plus récents avec leur compte.  |
| `chercher_activites` | tous | non | Trouver un métier : ses codes NAF, décrit en quelques mots (« chasse », « toilettage chien ») : par le libellé et par le nom réel des entreprises, avec la  |
| `classer_segment` | tous | non | Entreprises du segment triées par son scoring (ou par un champ), page par page, avec les colonnes du segment. |
| `clients_resume` | tous | non | Nombre de clients importés, ventes (nombre, montant, période) et taux de pénétration de chacun des marchés de l'espace (12 au plus). |
| `connexions_ia` | tous | non | IA (Claude, ChatGPT…) reliées au compte, avec leur dernier échange, et les liens pour en brancher une autre. |
| `creer_cle_api` | accès avancé | oui | Crée une clé pour appeler les outils Atlas depuis un script : POST https://prospection.app.veridian.site/api/atlas/<outil> avec  |
| `creer_dossier` | tous | oui | Crée un dossier pour ranger des segments (ex. « Analyse marché »), éventuellement dans un dossier parent. |
| `creer_liste_mail` | tous | oui | Crée une liste de contacts vide dans Mail et rend son id. Aucun mail ne part. |
| `creer_rapport` | tous | oui | Crée un rapport PDF d'un marché ou d'une cible : ton titre et ton analyse (texte simple), suivis des chiffres et graphiques d'Atlas (taille, départements,  |
| `creer_segment` | tous | oui | Crée un segment nommé (ex. « Éleveurs canins ») d'après un filtre, et rend son id et son nombre d'entreprises. Comptez d'abord avec explorer_marche. Ensuite : extraire_segment pour en lire les contacts, definir_scoring pour les classer. |
| `definir_scoring` | tous | oui | Nouvelle version du scoring : critères du catalogue pondérés ; renvoie le classement obtenu (top 10). |
| `delier_liste_mail` | tous | oui | Oublie le lien entre un segment et sa liste. Dans Mail, la liste et ses contacts ne bougent pas. S'annule pendant 30 jours : annuler_suppression avec le corbeille_id rendu. |
| `envoyer_au_crm` | tous | oui | Crée ou complète dans le CRM une entreprise (siren) ou celles d'un segment (segment_id). Plans payants ; une société déjà présente n'est jamais doublée.\n |
| `envoyer_vers_mail` | tous | oui | Verse dans une liste de Mail une entreprise (siren) ou celles d'un segment (segment_id) qui ont un email envoyable. Plans payants. Aucun mail ne part, aucune séquence ne démarre.\n |
| `epingler` | tous | oui | Ajoute une entreprise au dossier de travail, avec une note facultative. Le nom est retrouvé par le SIREN s'il n'est pas donné. |
| `explorer_marche` | tous | non | Compter et lister les entreprises CONTACTABLES (prospects, 1,3 M) d'un filtre (métier, département…), sans rien enregistrer ; total, puis page par page.  |
| `extraire_segment` | tous | oui | Récupérer, extraire, exporter les contacts des prospects d'un segment (emails, entreprise, dirigeant) pour Notifuse, un CRM, un tableur. Sans curseur, puis  |
| `fiche_entreprise_atlas` | tous | non | Fiche complète par SIREN : identité, activité, lieu, dirigeant, contact, web, finances, groupe, signaux, qualité. |
| `historique_segment` | tous | non | Versions du filtre et du scoring : auteur (humain ou IA), date, note. |
| `importer_clients` | tous | oui | Marque des entreprises comme clientes de l'espace, par SIREN ou SIRET (5 000 par appel, ${CLIENTS_MAX} en tout). Sert au taux de pénétration (penetration_marche) et au filtre client (est true ou false). Rien n'est envoyé aux entreprises. |
| `importer_ventes` | tous | oui | Enregistre des ventes par SIREN ou SIRET : montant en euros (avoir négatif), date AAAA-MM-JJ et référence facultatives (${VENTES_PAR_APPEL} par appel). La même référence remplace, jamais ne double ; l'entreprise devient cliente. Sert à proposer_priorite.\n |
| `lire_liste_reliee` | tous | non | Dit à quelle liste de Mail un segment est relié, et l'écart : a_ajouter, a_sortir, en_envoi. Ne change rien. |
| `lire_segment` | tous | non | Filtre, colonnes, scoring et nombre d'entreprises d'un segment (avec les conditions héritées de ses parents). |
| `lister_acces_avances` | admin Atlas | non | Les espaces qui ont l'accès avancé, avec l'adresse de leur propriétaire. |
| `lister_champs` | tous | non | Catalogue des champs (id, libellé, type, opérateurs) utilisables dans les filtres, colonnes et scorings. |
| `lister_cles_api` | accès avancé | non | Clés API de l'espace : nom, début de la clé, auteur, dernière utilisation, révocation. La clé elle-même n'est jamais relisible. |
| `lister_corbeille` | tous | non | Ce qui a été supprimé ou remplacé dans l'espace depuis 30 jours : nature, nom, nombre, quand, par qui (personne ou IA), et si c'est déjà rétabli. page_suivante non nul : il en reste. |
| `lister_entreprises` | tous | non | Liste TOUTES les entreprises actives de France (30 M), sans coordonnées : identité, lieu, drapeaux a_email, a_telephone, a_site, prospectable.  |
| `lister_epingles` | tous | non | Entreprises épinglées dans le dossier de travail de l'espace (par l'utilisateur ou une IA). |
| `lister_listes_mail` | tous | non | Listes de contacts de Mail où verser des entreprises. sequence = true : la liste démarre une séquence d'envoi. |
| `lister_segments_atlas` | tous | non | Arbre des dossiers et segments de l'espace, avec le numéro de version courant et le droit d'écriture. |
| `mes_droits` | tous | non | Plan de l'espace, accès avancé (SQL, clés API), administration Atlas, et quota du jour de verifier_entreprises. |
| `mettre_a_jour_liste_mail` | tous | oui | Ajoute à la liste reliée les entreprises entrées dans le segment, et retire celles qui n'y sont plus ou ne se prospectent plus. Aucun mail ne part.\n |
| `modifier_segment` | tous | oui | Nouveau filtre (crée une version), nouveau nom ou nouvelles colonnes affichées. |
| `penetration_marche` | tous | non | Part des entreprises actives d'un marché qui sont déjà clientes (importer_clients), au total et par département ou code NAF. Donner un filtre ou un  |
| `points_carte` | tous | non | Points géolocalisés (latitude, longitude) des entreprises d'un filtre dans un département, les mieux notées d'abord. |
| `preparer_export` | tous | non | Donne les liens de téléchargement Excel et CSV d'un segment (5 000 entreprises au plus, classées par sa priorité, dans le quota du jour), à cliquer par  |
| `profil_societe` | tous | non | Fiche de l'entreprise de CELUI QUI S'INSCRIT (par SIREN) : identité, NAF, adresse, effectif, dirigeant public. Les coordonnées (email générique, téléphone, site) ne sont rendues que si le domaine de l'adresse prouvée de l'utilisateur concorde ; 2 SIREN par jour au plus.\n |
| `proposer_priorite` | tous | non | Propose des règles de priorité d'après les ventes (importer_ventes) ou les clients (importer_clients) : ce qui pèse nettement plus chez eux que dans le segment,  |
| `relier_liste_mail` | tous | oui | Relie un segment à une liste de Mail sans séquence, pour la mettre à jour quand le segment change. Ne verse rien : appelez ensuite mettre_a_jour_liste_mail. Un segment n'a qu'une liste, une liste qu'un segment. |
| `renommer_dossier` | tous | oui | Change le nom d'un dossier de l'espace. |
| `repartir_communes` | tous | non | Compte le marché par commune et par intercommunalité d'un département. base « marche » : toutes les entreprises ; « prospection » : les  |
| `repartir_marche` | tous | non | Nombre d'entreprises par valeur d'un champ (département, secteur, taille…) pour un filtre : base des cartes et diagrammes. |
| `requete_sql` | accès avancé | non | Une requête SELECT (ou WITH) ClickHouse sur les tables d'ODH (voir schema_odh), 1 000 lignes au plus, 10 s, 15 M lignes lues.  |
| `restaurer_version_segment` | tous | oui | Remet une ancienne version du filtre en créant une nouvelle version identique (rien n'est effacé). |
| `retirer_clients` | tous | oui | Retire des entreprises de la liste des clients de l'espace : des numéros, ou tous avec tous = true. Leurs ventes partent avec eux. S'annule pendant 30 jours : annuler_suppression. |
| `retirer_epingle` | tous | oui | Retire une entreprise du dossier de travail. S'annule pendant 30 jours : annuler_suppression avec le corbeille_id rendu. |
| `retirer_ventes` | tous | oui | Retire des ventes par référence, ou toutes avec tous = true. Les clients restent. S'annule pendant 30 jours : annuler_suppression. |
| `revoquer_cle_api` | accès avancé | oui | Révoque une clé de l'espace : elle cesse de marcher tout de suite. |
| `schema_odh` | accès avancé | non | Colonnes des tables lisibles par requete_sql, et comment les lire (fiches contactables, base complète, cube du marché, pile logicielle). |
| `segment_vers_mail` | tous | oui | Onboarding : importe les contacts envoyables d'un segment dans une liste de Mail, en deux temps : simuler = true, puis confirmer = liste_figee_id. Gratuit : 30 par jour.\n |
| `segments_proposer` | tous | non | Propose jusqu'à 3 segments chiffrés (filtre prêt pour creer_segment) d'après UN champ : description, site, siren ou cibles. N'écrit rien, sans coordonnées.\n |
| `societe_chercher` | tous | non | Autoremplissage de l'onboarding : trouve une entreprise par nom, SIREN, SIRET, domaine ou URL (« exemple.fr »), parmi toutes les entreprises actives de France. Sans email ni téléphone. 60 appels par minute.\n |
| `supprimer_dossier` | tous | oui | Supprime un dossier ; ses marchés et sous-dossiers ne sont jamais supprimés avec lui, ils remontent d'un niveau. S'annule pendant 30 jours : annuler_suppression. |
| `supprimer_segment` | tous | oui | Supprime un marché ou une cible de l'espace. Un marché qui a des cibles n'est supprimé avec elles que si avec_cibles = true. S'annule pendant 30 jours : annuler_suppression avec le corbeille_id rendu. |
| `tournee_maps` | tous | non | Ordonne des entreprises en tournée et rend les liens Google Maps à ouvrir (10 arrêts par lien, sans clé ni coût). Par défaut celles du dossier de travail,  |
| `verifier_entreprises` | tous | non | Vérifie une liste de SIREN ou SIRET (200 au plus) : nom, active ou cessée, lieu, NAF, site web, email envoyable, téléphone, logiciels vus,  |
| `vue_depuis_phrase` | tous | non | Propose un filtre d'après une phrase (« plombiers de 10 à 49 salariés en Isère joignables par email ») : métier, zone, taille,  |
