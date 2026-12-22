# Secrets de Prospection sur k3s (noms et clés, AUCUNE valeur)

La session infra crée les secrets scellés depuis les Variables Nomad. Les clés gardent **le nom** qu'elles ont dans la Variable.

| Secret k8s | Source Nomad | Clés | Usage |
|---|---|---|---|
| `prospection-app` | `nomad/jobs/prospection` | `AUTH_SECRET`, `HUB_API_SECRET`, `HUB_API_SECRET_SECOND` (facultative, vide au 23/12), `HUB_WEBHOOK_TOKEN`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OPENROUTER_VERIDIAN_KEY`, `CLICKHOUSE_PASSWORD`, `PG_SAAS_PASSWORD` | toutes en variables d'environnement (`secrets:`) ; `PG_SAAS_PASSWORD` sert aussi à composer `DATABASE_URL` (`envSecret`) |
| `pg-saas-ca` | `pki/pg-saas-ac-publique` | `ca.crt` (clé `ca_crt` de la Variable ; certificat public de l'AC, aucun secret) | monté en `/ac`, lu par Prisma (`sslcert=/ac/ca.crt`). Posé par la plateforme |

Présence relevée le 23/12/2026 (`nomad-v raw var get -item <clé> … | wc -c`) : toutes non vides sauf `HUB_API_SECRET_SECOND`.

## Écarts avec le job Nomad, à lever avant la bascule

1. **ClickHouse ODH reste sur Nomad.** `CLICKHOUSE_URL` est en dur dans `valeurs-prod.yaml` (`100.96.29.49:28123`, port dynamique
   d'odh-clickhouse-critical-app01). Il faut une adresse stable joignable depuis les pods (port statique, ou service du cluster
   qui pointe vers Nomad), et une sortie réseau autorisée vers elle.
2. **Sonde de vie sans la base.** `/api/health` rend 503 quand pg-saas ne répond pas : il ne sert pas de sonde `vie`. La vie
   est sur `/api/version`. Le cas que Nomad couvrait par `check_restart` (connexion Prisma figée, requête qui attend sans fin)
   n'est plus couvert. Il faut une route qui échoue seulement quand le pool est figé, pas quand la base est absente.
3. **Migrations.** L'image n'embarque ni le CLI `prisma` ni le dossier `prisma/` (sortie `standalone`) : un composant
   `avantDeploiement` ne peut pas jouer `prisma migrate deploy` avec elle. Il faut une cible d'image dédiée aux migrations
   (même Dockerfile, étape `migrations` avec `prisma@6.19.2` et `prisma/`), construite par la CI.
4. **Nom d'hôte du certificat de pg-saas.** `sslaccept=strict` vérifie le nom : `pg-saas-rw.bases.svc` doit figurer dans les SAN
   du certificat serveur (aujourd'hui vérifié pour `172.26.64.1`).
