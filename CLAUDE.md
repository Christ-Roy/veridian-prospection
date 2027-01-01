# Prospection (Atlas) : navigateur du marché sur ODH

> 🔴 **Zéro contournement** (Robert, 10/06) : ni cron bricolé, ni store parallèle, ni job maison pour éviter l'API ou la base
> réelle. Un blocage (accès, credential) se débloque. Détail : CLAUDE.md racine veridian-platform.

## Ce que c'est

Atlas, servi sur « / » : explorer le marché français (ClickHouse ODH, vue
`odh.company_prospection_current`, 1,3 M d'entreprises non bloquées), le découper en segments versionnés,
les prioriser, les envoyer vers Notifuse. L'ancienne app est retirée (15-16/11, migration 0040,
tag `archive/prospection-v1-20261109`, dump `~/archives/prospection-v1-20261115/`). Le pipeline commercial vit dans Twenty.

## Stack

- Next.js 16 (Turbopack, alias `turbopack.resolveAlias`) + npm ; TS 5.9 (TS 7 refusé par eslint-config-next)
- Prisma + PostgreSQL, base `prospection` sur la grappe Patroni `pg-saas` depuis le 09/11 (rôle `prospection`)
- Auth.js v5, sessions JWT
- Playwright (e2e), Vitest (unitaires)

## Vision : `docs/VISION-ATLAS.md` fait foi (Robert, 15/11 : Pappers des marchés, Atlas → Notifuse → CRM → ERP)

Le pipeline commercial part dans Twenty ; Prospection sert à trouver et qualifier un marché.
Maquette : `docs/maquette/atlas-des-marches.html`.
Flux (Robert, 09/11) : **analyse du marché → définition de la cible → priorité (scoring froid) → envoi**.
1. **Marché, sur la base maître** (Robert, 10/11) : la première vue montre toutes les entreprises (cube ODH). Un marché
   = segment racine sur les champs `marche` du catalogue (NAF, division, département, forme, effectif, création).
2. **Cible** : segment enfant qui hérite et ajoute les filtres de prospection (contact, web, signaux), sur les fiches
   prospectables ; sa part contactable et sa part du marché s'affichent tout de suite. Rangés en dossiers.
3. **Priorité** : des règles simples « si … alors +N points », suggestions neutres, IA hautement recommandée.
4. **Export** : Excel ou CSV (`/api/atlas/export`, plans payants, 5 000 lignes, quota du jour), ou `extraire_segment` ; tracés.
4b. **Phrase → vue** (VER-130) : `src/atlas/phrase.ts`, outil `vue_depuis_phrase`, sans LLM (zéro coût).
5. **IA** : carte « Relier mon IA » (voir Mon IA), accueil « avec l'IA / à la main ».
Pilotage par le MCP (OAuth par le Hub), jamais d'IA payée par l'app.

## Identité : le Hub est la source de vérité

Contrat : `veridian-hub/docs/CONTRAT-HUB.md`.

- **Entrée : l'OIDC du Hub** (VER-275, `docs/OIDC.md`) : un bouton, `prompt=none`, `sessions_hub` révoquées par back-channel,
  fin de session avec `id_token_hint` ; batterie Hub 61, 62, 66. Rebond : 410 sauf `emprunt` signé (`hub open`).
- **HMAC §6.1, un seul vérificateur (`src/lib/hub/secrets.ts`, VER-264)** : v1 `{ts}.{body}` et v2 (`X-Veridian-Sig-Version: 2`,
  méthode, chemin, requête, empreinte du corps, usage unique en table `compteurs`), signataire `veridian-hub/lib/hmac/signature-hub.ts`.
  `VERIDIAN_HMAC_REQUIRE_V2=1` (27/11) : v1 refusée, 401. Bearer et `email:ts` coupés.
- **`users.hub_user_id` contient `hub_app.users.supabase_user_id`**, pas le cuid `users.id`.
- **`resolveOrCreateUserFromHub` refuse elle-même** (`ConflitIdentite` → 409) : adresse d'une autre identité Hub, ou compte sans lien
  sans `email_proven: true`. `attach-owner` exige `hub_user_id`.
- **Aucun écho vers le Hub** (27/11) : soft-delete, purge et membres, le Hub note l'issue à sa réponse ; `aucun-echo.test.ts`.
- **Admin de plateforme** (§5.23) : `/api/hub/workspace-admins`, `admin` jamais `owner` ; rétrogradé = retiré (409 `admin_withdrawn`) sauf `reinstate`.
- **Suspendu = fermé** (parente 26/11) : `OUVERT` (`auth/espaces.ts`) l'exclut, MCP `tenant_suspended`, cache vidé à
  l'acquittement, 403 `no_workspace` dit ; données gardées. **Membre gelé** (§5.21) : `ctx.lectureSeule`, 402, ni extraction, export, envoi.
- **Langue fr/en** (Hub, 25/12) : claim OIDC `locale` et champ `locale` de `/api/hub/users/sync`, colonne `users.locale`. Ordre : Hub > Accept-Language > fr, aucun sélecteur local. next-intl sans préfixe d'URL, messages `src/i18n/messages/<langue>/<espace>.json` (`messages.test.ts` refuse une clé manquante). Sorties MCP, API, export, PDF et libellés NAF restent en français.
- **Aucune porte locale** : ni mot de passe, ni Google, ni Microsoft (fournisseur Credentials retiré). Réouvrir : décision de Robert.
- **Sans tenant, pas d'accès** : 403 `no_workspace`. `/api/atlas/*` par session : même site et JSON, sinon 403.
- **CSP à nonce imposée** (VER-265) : `src/lib/csp.ts`.
- `GET /api/users/by-email` expose `workspaces[].tenant_id`, cible de `update-plan` côté Hub.

## MCP (contrat `veridian-hub/docs/CONTRAT-MCP.md`, 09/11)

- `POST /api/mcp`, Streamable HTTP sans état (JSON, pas de session). Seule la porte du Hub l'appelle.
- Jeton : JWT ES256 du Hub (`src/lib/mcp/jeton-hub.ts`, JWKS en cache 1 h, `aud` = `MCP_PUBLIC_URL`). Utilisateur par
  `hub_user_id`, jamais créé (inconnu : 401 `hub_user_unknown`). Claim `tenant_id` : absent = espace par défaut ; relié à
  rien = 403 `tenant_not_linked` ; non membre = 403 `tenant_forbidden`, jamais de repli. Lien : `tenants.hub_tenant_id`,
  posé une fois (provision, ou `POST /api/tenants/link-hub` HMAC). Jamais `provision` rejoué sur un vrai client.
- Outils : `src/atlas/outils-mcp.ts` et `outils-liaisons.ts` (envois CRM et Mail), les mêmes que l'écran. Tout geste d'écran a son outil (Robert, 01/01/2027 : `parite-ecran-ia.test.ts`).
  Espace déduit de l'utilisateur, un `viewer` ne voit pas les outils d'écriture, fiche limitée à 60/min.
  Un outil = une entrée dans `OUTILS_ATLAS`, relue seule par le Hub.
- ClickHouse (`src/atlas/source.ts`) : compte `prospection_ro`, 12 requêtes simultanées pour toute l'app, aucun
  réglage par requête (profil readonly). File de 4 par conteneur (ODH, 25/12), ÉQUITABLE par compte (2 en vol au plus par espace, la place libérée va au compte le moins servi :
  `file-equitable.test.ts`), plafond de 50 en attente par espace (429), et rejeu du code 202 : ne pas les retirer.
  Mesure par compte : `query_id=prospection.<espace>.<uuid>` (ODH, `system.query_log`). Mesuré le 25/12 depuis rise : p95 120 à 500 ms jusqu'à 12 simultanées.
  Limite dépassée : `LimiteDepassee`, 400 lisible ; injoignable : `SourceIndisponible`, 503 (`limites-source.test.ts`).
  Champs : liste blanche `src/atlas/champs.ts`, filtres en paramètres typés (`filtres.ts`).
  Envoyable : `email_envoyable = 1 AND deliverable = 1` (base maître : `prospectable`).
- Cube de marché ODH-0245 (`odh.market_cube_current`, `src/atlas/cube.ts`, outil `analyser_marche`, vue « Taille du
  marché ») : le marché ENTIER, pas que les fiches prospectables. Sélection par LISTE de codes NAF avec
  `naf_rev2 = 1`, jamais par intervalle de chaînes ; prévoir « département inconnu » (diffusion partielle) ;
  afficher `nb_*_livrable` comme « envoyables », `nb_avec_*` comme « connus ».
- Carte : `src/atlas/projection.ts`, communes et EPCI de l'API Géo (`communes.ts`) ; le cube s'arrête au département.
- Accès avancé (`requete_sql`, clés `atl_`) et `extraire_segment` : `docs/claude/acces-avance-et-extraction.md`.
- Quota, porte de connexion : `src/lib/compteurs.ts` (en base) ; `isRateLimited` : confort, par instance.
- IA (§5.24) : UN bouton « Connecter Claude » (`data-veridian-ia`) vers le Hub ; état au Hub (`ia-etat.ts`) ; fils `ia_fils` (HMAC), purgés au retrait.
- JWT d'app (CLI §8), `aud: prospection` : personne (`X-Veridian-Org`) ou service d'org (son org) ; sans `apps:ecriture` : lecture.
- Journaux : `obs search '\[mcp\] outil='` ; écran : `[liaisons]`, `[atlas][coordonnees]` (VER-249, `scripts/ops/coordonnees-releve.py`).
- Envoi CRM et Mail (VER-246) : `docs/LIAISONS.md`, `ATLAS_LIAISONS`. Clients, API par marché, pages publiques : `docs/CLIENTS-ET-MARCHES.md`.

## Déploiement et promotion

On travaille sur `main`, seule branche (staging retirée le 27/11, tag `archive/staging-20261127`).
Préproduction (01/01/2027) : `prospection.staging.veridian.site` (tailnet, dort), même image, `deploy/k8s/valeurs-staging.yaml` ; adresses lues à l'exécution (`src/lib/adresses.ts`, jamais `NEXT_PUBLIC_*` seul).

Prod sur **k3s** (`~/veridian-cluster`, `apps/prospection-prod.yaml`, `docs/PROCEDURE.md`).
UN SEUL chemin : un push sur `main` construit `prospection:<sha7>` et `prospection-migrations:<sha7>` (action commune `fusion-dependabot/image`, Trivy
bloquant avant publication), puis `deploy-prod` (action `deployer`) COMMITE le tag dans `deploy/k8s/valeurs-prod.yaml`, attend le sha40 sur `/api/version`
et revert seul sur écart ; Argo CD joue le Job `migrations` (PreSync) puis remplace les deux pods. Retour arrière : annuler ce commit, ou lancer la CI avec `image_existante=<sha7>`. Jamais de `kubectl apply` durable à la main.
- `kubectl` : `~/.local/opt/k8s/kubectl`, `KUBECONFIG=~/.kube/veridian.yaml`, namespace `prospection`. Base : `prospection-pg.bases.svc`.
- Vie : `/api/vivant` (503 seulement si une requête Prisma dure plus de 90 s, `src/lib/pool-vivant.ts`), jamais `/api/health`.
- Tag entre guillemets (`"0e07098"` sans guillemets = le nombre 0). Écarts restants : `deploy/k8s/SECRETS.md`.
- Nomad arrêté : jobspec retiré le 25/12 (tag `archive/nomad-20261225`), contrôles et tests lisent `deploy/k8s`.

Tiers : 🟢 doc, test → publier · 🟡 route non-auth, UI → tests verts, publier · 🔴 auth, migration, lib partagée, déploiement →
parcours réel en prod, `auto_revert` en filet · 💀 DROP COLUMN, rotation de secret, refonte session → go de Robert.

### Pièges

- **Migrations Prisma** : le Job `migrations` (PreSync) joue `prisma migrate deploy` avant les pods ; un échec bloque le
  déploiement, l'ancienne version reste servie. Une migration destructive (DROP, renommage) reste 💀 : d'abord le code sans la colonne, puis le DROP au déploiement suivant.
- **Bascule pg-saas (base muette)** : `src/lib/db-bornes.ts` borne l'ouverture des connexions (posé au
  démarrage par `src/instrumentation.ts`). Une requête en cours sur une connexion muette attend sans fin
  dans Prisma 6, `socket_timeout` compris (mesuré) : le filet est la sonde de vie `/api/vivant`.
  `__tests__/lib/db-bornes.test.ts` refuse de les retirer.
- **Un seul client Prisma** (`src/lib/prisma.ts`), pool de 8 (pg-saas : 100 connexions, cinq apps).
  Jamais de `new PrismaClient` ailleurs : un test le refuse.
- **Rôle `prospection` : `statement_timeout` et `idle_in_transaction_session_timeout` à 60 s** (09/11).
  Une migration longue commence par `SET statement_timeout = 0;`.
- **Un compte de test a une adresse prouvée au Hub**, sinon il revient sur `/dashboard` (voulu).
- **Jamais de test sur le compte d'un vrai client.** Sur le compte de Robert, un parcours ne clique ni filtre
  ni barre d'un marché enregistré : un clic crée une version (16/11, « Marché animalier » réécrit puis restauré).

### Veto Robert

`stop`/`attends` : annule ou bloque la promo · `rollback` : `git revert` + push `main` jusqu'au retour · `freeze`/`unfreeze` : gèle ou reprend.

## Structure

`src/atlas/` (moteur, outils MCP), `src/components/atlas/` (interface, `docs/maquette`), `src/app/api/`, `e2e/core/` bloquants,
`e2e/integration/` (Postgres), `__tests__/` (Vitest), `deploy/k8s/`.

## Commandes

`npm ci`, `tsc --noEmit`, `vitest run` par `lourd`.
CLI `prospection-admin`/`prospection` (`cli/`, `appliquer`) ; route sans commande ou `docs/API.md` en retard : push refusé (`api-reference.py`).

## Multi-tenant

- Tables Atlas (`atlas_*`) bornées au tenant ; la base ne garde que l'identité, le contrat Hub et Atlas (22 tables).
- Résolution : cookie `veridian-espace`, sinon `tenants.user_id`, sinon `workspace_members` (cache 60 s).
- Organisation (VER-252) : `veridian_orgs` × appartenance locale (`entreeEspace`) ; plusieurs : `/espaces`. Membres par `/api/hub/organisations/sync`. Cas 70.

## Règles

- Jamais de signup en e2e. `checkTrialExpired` = `return false` (à recâbler).

## Dette

- `audit_log` absent en prod.
- `check-test-mapping.sh` aveugle sur un push vers `main`.
- react-hooks v7 `set-state-in-effect`, `refs` en `warn` (30 cas).
