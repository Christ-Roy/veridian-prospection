# Connexion par l'OIDC du Hub (VER-275)

Décision de Robert (29/11, `veridian-hub/docs/OIDC-FOURNISSEUR.md`) : chaque app entre par l'OIDC standard du Hub, un seul
bouton « Se connecter ». Prospection passe le 11/12/2026 ; le rebond HMAC est coupé le 12/12 pour les humains.

**Rebond coupé, sauf l'emprunt.** `/api/sso/issue-magic-link` répond 410 `rebond_coupe` à tout appel signé sans
`emprunt: {id, par, expire_le}` valide et futur. Seul l'emprunt d'un opérateur (`hub open`, VER-263), que l'OIDC
refuse par construction, garde ce chemin (même règle qu'Analytics). `provision` et `attach-member` rendent
l'adresse de l'app comme `login_url`, sans jeton : l'app s'ouvre par `prompt=none`. Le Hub envoie toute app de
`APPS_OIDC` à son adresse.

## Le parcours

| Étape | Où |
|---|---|
| Page protégée ou `/login` sans session, vraie navigation | `src/lib/auth/middleware.ts` : `/api/oidc/login?silencieux=1&retour=<page>` (anti-boucle : cookie `veridian-auto-bounce` 5 min, jamais après une déconnexion explicite) |
| Démarrage | `src/app/api/oidc/login` : state, nonce, PKCE S256 dans un cookie chiffré (`__Host-prospection_oidc`, JWE, 10 min), puis `https://app.veridian.site/oidc/auth` (`prompt=none` si silencieux) |
| Retour | `src/app/auth/callback` : `login_required` silencieux → `/login` ; sinon échange du code (openid-client vérifie state, PKCE, nonce, signature ES256), compte retrouvé par `hub_user_id` (`session-hub.ts`, jamais créé ; inconnu → tableau de bord du Hub), session Auth.js ouverte |
| Session | JWT Auth.js habituel, avec `oidc: true` et `sid` ; une ligne `sessions_hub` (`sid`, `hub_sid`) ; `applyActiveUser` refuse une session révoquée (cache 3 s) |
| Déconnexion | `POST /api/oidc/logout` : session révoquée, poignées oubliées, puis fin de session du Hub, qui prévient les autres apps et revient sur `/login` |
| Déconnexion venue du Hub | `POST /api/oidc/backchannel-logout` : logout_token vérifié (émetteur, audience, ES256, événement, sans nonce) ; `sid` → ses sessions ; `sub` seul → toutes, anciennes comprises (`sessions_valid_after`) |

Inscrit au Hub : `redirect_uri` `https://prospection.app.veridian.site/auth/callback`, retour de déconnexion `…/login`,
back-channel `…/api/oidc/backchannel-logout`. Secret : Variable `nomad/jobs/prospection` (`OIDC_CLIENT_ID`,
`OIDC_CLIENT_SECRET`), coffre `PROSPECTION_OIDC_CLIENT_SECRET`. Sans ces deux clés, l'app garde le rebond (`oidcActif`).

## Délégations (liaisons CRM et Mail, VER-246)

Les poignées arrivaient dans le corps du rebond. En OIDC, jamais dans l'id_token (secret au porteur, l'id_token passe par le
navigateur) : le retour appelle `POST <Hub>/api/delegation/poignees {"id_token"}`, signé comme `/api/delegation/paires`
(`poigneesOidc`, `src/lib/liaisons/hub.ts`), et les attache à la session (`attacherASession`). Le Hub ne les rend que pour
les organisations de `veridian_orgs` (portée `veridian` obligatoire). Hub muet : on entre, sans liaison.

## Mesures

`obs search '\[oidc\]'` : `session ouverte`, `entrée refusée motif=`, `back-channel sessions=`, `logout_token refusé`.
Tests : `__tests__/lib/oidc/`, `__tests__/lib/auth/session-hub.test.ts`, `src/lib/auth/middleware.test.ts`.
