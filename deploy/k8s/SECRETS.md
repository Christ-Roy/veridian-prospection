# Secrets de Prospection sur k3s (noms et clés, AUCUNE valeur)

La session infra crée les secrets scellés depuis les Variables Nomad. Les clés gardent **le nom** qu'elles ont dans la Variable.

| Secret k8s | Source Nomad | Clés | Usage |
|---|---|---|---|
| `prospection-app` | `nomad/jobs/prospection` | `AUTH_SECRET`, `HUB_API_SECRET`, `HUB_API_SECRET_SECOND` (facultative, vide au 23/12), `HUB_WEBHOOK_TOKEN`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OPENROUTER_VERIDIAN_KEY`, `CLICKHOUSE_PASSWORD`, `PG_SAAS_PASSWORD` | toutes en variables d'environnement de l'app (`secrets:`) ; `PG_SAAS_PASSWORD` compose aussi `DATABASE_URL` de l'app et du Job `migrations` (`envSecret`, seule clé que reçoit ce Job) |
| `pg-saas-ca` | `pki/pg-saas-ac-publique` | `ca.crt` (clé `ca_crt` de la Variable ; certificat public de l'AC, aucun secret) | monté en `/ac` dans l'app et le Job `migrations`, lu par Prisma (`sslcert=/ac/ca.crt`). Posé par la plateforme |

Présence relevée le 23/12/2026 (`nomad-v raw var get -item <clé> … | wc -c`) : toutes non vides sauf `HUB_API_SECRET_SECOND`.

## Écarts avec le job Nomad, à lever avant la bascule

1. **ClickHouse ODH reste sur Nomad.** `CLICKHOUSE_URL` est en dur dans `valeurs-prod.yaml` (`100.96.29.49:28123`, port dynamique
   d'odh-clickhouse-critical-app01). Il faut une adresse stable joignable depuis les pods (port statique, ou service du cluster
   qui pointe vers Nomad), et une sortie réseau autorisée vers elle.
2. **Sonde de vie** : réglée par `/api/vivant` (503 seulement si une requête Prisma est en cours depuis plus de 90 s).
3. **Migrations** : réglées par l'image `ghcr.io/christ-roy/prospection-migrations:<sha7>` (CI, `target: migrations`) et le
   composant `migrations` (`avantDeploiement`). Prouvée une fois sur pg-saas en `migrate status`, pas encore jouée par k3s.
4. **Nom d'hôte du certificat de pg-saas.** `sslaccept=strict` vérifie le nom : `prospection-pg.bases.svc` (un nom par app, posé par l’infra) doit figurer dans les SAN
   du certificat serveur (aujourd'hui vérifié pour `172.26.64.1`).
