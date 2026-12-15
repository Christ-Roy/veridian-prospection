# Organisation as code : configurer un client Prospection par un fichier

`prospection-admin appliquer <fichier> [--a-blanc] [--compte-service <PRÉFIXE>]` (Robert, 15/12/2026 : « le CLI ou des templates
as code doivent nous permettre de configurer chaque organisation »). Exemple complet : `exemples/organisation.exemple.yaml`.

Le fichier d'un vrai client vit dans son dossier (`~/veridian/clients/<client>/prospection/`), jamais dans ce dépôt.

## Ce que fait la commande, dans l'ordre

| Étape | Par | Rejouée |
|---|---|---|
| Organisation et compte du responsable | `hub users:create <email> --organisation` (le Hub seul crée une identité) | retrouvée (`deja`) |
| Espace Prospection ouvert et relié | `POST /api/admin/tenants/<id>/ouvrir` au Hub (provisionnement de Prospection) | `deja` (ouvert AVANT le réglage, sinon le document d'organisation n'a pas où aller) |
| Organisation réglée, module Prospection coché | `hub org regler` : le document d'organisation part vers Prospection | réappliquée |
| Membres | `hub org importer` : pré-inscrits, ils entrent avec leur adresse prouvée | ligne par ligne |
| Dossiers | outil `creer_dossier` | `deja` si le nom existe |
| Marchés (filtre, colonnes, note) puis scoring | outils `creer_segment`, `definir_scoring` | `deja` si le nom existe |
| Clients (SIREN ou SIRET) | outil `importer_clients` | idempotent |

Chaque étape rend `fait`, `deja`, `a_faire` (à blanc) ou `echec`. Code de sortie : 0 tout fait, 1 en partie (207), 2 rien.

## Validé avant le premier appel

Clés inconnues, `nom` absent, ni `tenant` ni `responsable.email`, marché sans `filtre.conditions` ou en double, dossier cité
mais non déclaré, `scoring.criteres` qui n'est pas une liste, fichier de clients introuvable : le fichier est refusé, rien
n'est fait. Les champs et opérateurs eux-mêmes sont jugés par l'app (outil `lister_champs`) : un filtre faux rend `echec`
sur son seul marché.

## Qui agit dans l'espace

- Par défaut, l'opérateur (`veridian login`) avec `--org <organisation>` : il doit y avoir sa place (administrateur de
  plateforme posé dans l'espace).
- `--compte-service <PRÉFIXE>` : le compte de service de l'organisation (contrat CLI §6.5), identifiants au coffre sous
  `<PRÉFIXE>_CLIENT_ID` et `<PRÉFIXE>_CLIENT_SECRET`. Il n'agit que dans SON organisation ; ses actes sont signés
  « compte de service ».

## Format

```yaml
nom: <nom de l'organisation>            # exigé
responsable: { email: ..., nom: ... }   # exigé sans `tenant`
tenant: <tenant_id du Hub>              # facultatif
type: organisation                      # ou individuel
apps: [prospection]                     # prospection est toujours ajouté
membres: [adresse, {email, role}]       # role : member, admin, viewer
dossiers: [Nom, ...]
marches:
  - nom: <nom unique>
    dossier: <un nom de `dossiers`>
    filtre: { conditions: [{ champ, op, valeur }] }
    colonnes: [champ, ...]
    note: <texte>
    scoring: { criteres: [{ champ, op, valeur, poids }] }
clients: clients.csv                    # colonne siren ou siret, ou une liste de numéros
```
