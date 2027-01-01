#!/usr/bin/env python3
"""Structure de la base de production, et comparaison avec la préproduction (aucune donnée lue, hors noms de migrations).

  python3 scripts/ops/structure-prod.py --ecrire     régénère prisma/base-neuve.sql (base neuve de préproduction)
  python3 scripts/ops/structure-prod.py --comparer   0 : identiques ; 1 : écarts, listés ; 2 : mesure non aboutie
Une préproduction au schéma différent donnerait de faux verts : schema.prisma ne dit ni les CHECK, ni les index partiels, et déclare deux
tables absentes de la production (audit_log, push_subscriptions).
"""
import os
import re
import subprocess
import sys

K = [os.path.expanduser("~/.local/opt/k8s/kubectl"), f"--kubeconfig={os.path.expanduser('~/.kube/veridian.yaml')}", "-n", "bases"]
BASES = {"prod": ("pg-saas", "prospection"), "staging": ("non-prod", "prospection_staging")}


def non_abouti(message):
    print(f"NON ABOUTI : {message}", file=sys.stderr)
    sys.exit(2)


def lancer(*args):
    try:
        r = subprocess.run([*K, *args], capture_output=True, text=True, timeout=90)
    except (OSError, subprocess.TimeoutExpired) as e:
        non_abouti(type(e).__name__)
    if r.returncode or not r.stdout.strip():
        non_abouti(f"{args[0]} ({r.returncode}) {r.stderr.strip()[:300]}")
    return r.stdout


def dans_base(cible, *commande):
    grappe, base = BASES[cible]
    pod = lancer("get", "pods", "-l", f"cnpg.io/cluster={grappe},cnpg.io/instanceRole=primary", "-o", "name").split()[0]
    return lancer("exec", pod, "-c", "postgres", "--", commande[0], "-d", base, *commande[1:])


def structure(cible):
    brut = dans_base(cible, "pg_dump", "--schema-only", "--no-owner", "--no-privileges", "--no-comments", "-n", "public", "-T", "public._prisma_migrations")
    # Reste de l'ancienne application, que plus rien n'appelle.
    brut = re.sub(r"CREATE FUNCTION public\.run_upsert_prod\(\).*?(\$\w*\$).*?\1;", "", brut, flags=re.S)
    lignes = [l for l in brut.split("\n") if not re.match(r"(--|SET |SELECT pg_catalog|\\|CREATE SCHEMA public)", l)]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lignes)).strip() + "\n"


def elements(sql):
    """Un élément par colonne, contrainte, index ou type ; l'ordre des colonnes d'une table ne compte pas."""
    sortie = set()
    for o in sql.split(";\n"):
        m = re.match(r"\s*CREATE TABLE (\S+) \(\n(.*)\n\)\s*$", o, re.S)
        if m:
            sortie |= {f"{m.group(1)} : {c.strip().rstrip(',')}" for c in m.group(2).split("\n")}
        elif o.strip():
            sortie.add(re.sub(r"\s+", " ", o).strip())
    return sortie


if sys.argv[1:] == ["--ecrire"]:
    faites = dans_base("prod", "psql", "-Atc",
                       "SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY 1").split()
    texte = structure("prod")
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../prisma/base-neuve.sql"), "w", encoding="utf-8") as f:
        f.write("-- Structure de la base de production, sans aucune donnée. GÉNÉRÉ par scripts/ops/structure-prod.py --ecrire.\n"
                f"-- jusqu'a : {faites[-1]}\n\n{texte}")
    print(f"écrit, jusqu'à {faites[-1]} ({len(faites)} migrations)")
elif sys.argv[1:] == ["--comparer"]:
    a, b = elements(structure("prod")), elements(structure("staging"))
    if len(a) < 100:
        non_abouti(f"{len(a)} éléments lus en production")
    for o in sorted(a - b):
        print("production seule :", o[:200])
    for o in sorted(b - a):
        print("préproduction seule :", o[:200])
    print(f"{'ÉCARTS' if a ^ b else 'IDENTIQUES'} : {len(a)} éléments en production, {len(a ^ b)} écart(s)")
    sys.exit(1 if a ^ b else 0)
else:
    sys.exit(__doc__)
