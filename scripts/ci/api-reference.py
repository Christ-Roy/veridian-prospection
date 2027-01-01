#!/usr/bin/env python3
"""Référence d'API de Prospection et garde de couverture (Robert, 15/12/2026 : « si l'API est mise à jour, le CLI et la doc
doivent l'être aussi, avec le même système de blocage que les tests d'API » ; modèle : veridian-academy).

Sources de vérité, jamais recopiées : les fichiers `route.ts` de src/app (routes et méthodes), les outils MCP de
src/atlas/outils-mcp.ts, le registre du CLI (cli/prospection_cli.py : COMMANDES, EXEMPTIONS, PREFIXES_ADMIN).

  python3 scripts/ci/api-reference.py            vérifie (Husky et CI) ; 0 vert, 1 rouge, 2 non abouti
  python3 scripts/ci/api-reference.py --ecrire   régénère docs/API.md

Rouge quand : une route (ou une méthode) n'a ni commande ni exemption motivée ; une commande cite une route qui n'existe
plus ; une commande CLIENT cite une route d'administration ; une exemption vise une route couverte ou disparue ; un outil
MCP n'a pas de description ; docs/API.md n'est pas celui que l'on régénère (la doc doit être aussi avancée que l'API).
"""
from __future__ import annotations

import os
import re
import sys

RACINE = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
DOC = os.environ.get("API_REF_DOC", os.path.join(RACINE, "docs", "API.md"))
METHODES = ("GET", "POST", "PUT", "PATCH", "DELETE")
PLANCHER_ROUTES = 40
PLANCHER_OUTILS = 30


def non_abouti(msg: str):
    print(f"NON ABOUTI : {msg}")
    sys.exit(2)


def routes_du_code(racine_app: str) -> dict[tuple[str, str], str]:
    """(MÉTHODE, chemin) -> fichier, pour chaque route.ts sous src/app (groupes « (x) » retirés)."""
    trouvees: dict[tuple[str, str], str] = {}
    for dossier, _, fichiers in os.walk(racine_app):
        if "route.ts" not in fichiers:
            continue
        f = os.path.join(dossier, "route.ts")
        rel = os.path.relpath(dossier, racine_app).replace(os.sep, "/")
        chemin = "/" + "/".join(p for p in rel.split("/") if not (p.startswith("(") and p.endswith(")")))
        with open(f, encoding="utf-8") as h:
            src = h.read()
        meths = set(re.findall(r"export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b", src))
        meths |= set(re.findall(r"export\s+const\s+(GET|POST|PUT|PATCH|DELETE)\b", src))
        # `export const { GET, POST } = handlers;` (Auth.js) et `export { GET, POST }`.
        for grp in re.findall(r"export\s+const\s*\{([^}]*)\}", src) + re.findall(r"export\s*\{([^}]*)\}", src):
            meths |= set(re.findall(r"\b(GET|POST|PUT|PATCH|DELETE)\b", grp))
        for m in meths:
            trouvees[(m, chemin)] = os.path.relpath(f, RACINE)
    return trouvees


LITTERAL = r'"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`'


def outils_mcp(fichier: str, liste: str = "OUTILS_BRUTS") -> list[dict]:
    """Chaque outil de OUTILS_BRUTS : `name`, `description` (une chaîne ou des chaînes concaténées), écriture d'après
    `readOnlyHint`, réservé d'après `acces`."""
    with open(fichier, encoding="utf-8") as h:
        src = h.read()
    try:
        debut = src.index(liste)
    except ValueError:
        non_abouti(f"{liste} introuvable dans {os.path.relpath(fichier, RACINE)}")
    blocs = list(re.finditer(r'^    name: "([a-z_]+)",\n', src[debut:], re.M))
    outils = []
    for i, b in enumerate(blocs):
        corps = src[debut + b.end(): debut + (blocs[i + 1].start() if i + 1 < len(blocs) else len(src) - debut)]
        d = re.search(r"description:\s*((?:" + LITTERAL + r"\s*\+?\s*)+)", corps)
        # Chaque morceau sans ses guillemets ; un gabarit garde ses ${…} tels quels (la doc dit la forme, pas la valeur).
        texte = "".join(x[1:-1] for x in re.findall(LITTERAL, d.group(1))).replace('\\"', '"') if d else ""
        a = re.search(r"annotations:\s*(\{[^}]*\}|[A-Z_]+)", corps)
        lecture = re.search(r"readOnlyHint:\s*(true|false)", a.group(1)) if a else None
        if a and not lecture:
            lecture = re.match(r"\{?\s*(?:\.\.\.)?(LECTURE|ECRITURE)\b", a.group(1).lstrip("{ "))
            lecture = re.match(r"(true|false)", {"LECTURE": "true", "ECRITURE": "false"}[lecture.group(1)]) if lecture else None
        acces = re.search(r'acces:\s*"([a-z]+)"', corps)
        outils.append({"nom": b.group(1), "description": texte, "ecriture": (lecture.group(1) == "false") if lecture else None,
                       "pour": {"avance": "accès avancé", "admin": "admin Atlas"}.get(acces.group(1), acces.group(1)) if acces else "tous"})
    return outils


def charger_cli():
    sys.path.insert(0, os.environ.get("API_REF_CLI", os.path.join(RACINE, "cli")))
    try:
        import prospection_cli  # noqa: E402
    except Exception as e:  # le registre illisible : on ne conclut rien
        non_abouti(f"registre du CLI illisible ({e})")
    return prospection_cli


def generer(routes, outils, cli) -> str:
    cmds = cli.COMMANDES
    par_route: dict[tuple[str, str], list[str]] = {}
    for c in cmds:
        for m, ch in c.routes:
            par_route.setdefault((m, ch), []).append(("prospection-admin " if c.mode == "admin" else "prospection " if c.mode == "client" else "prospection[-admin] ") + c.nom)
    L = ["# Prospection : référence d'API et des deux CLI", "",
         "> Généré par `python3 scripts/ci/api-reference.py --ecrire` depuis le code (routes, outils MCP, registre du CLI).",
         "> Ne pas éditer à la main : le push est refusé si ce fichier diffère de ce que l'on régénère.", "",
         "## Deux CLI, un seul code (`cli/prospection_cli.py`)", "",
         "| | `prospection-admin` (Veridian) | `prospection` (client) |", "|---|---|---|",
         "| Qui | l'opérateur, sur le bastion | une organisation cliente, un script, son IA |",
         "| Authentification | secret du Hub (HMAC v2), gestes du Hub (`hub`), outils MCP par `veridian login` de l'opérateur ou par un compte de service d'organisation | sa connexion Veridian (`veridian login`, `--org`) et la clé `atl_` de son espace |",
         "| Portée | toute la plateforme | son espace, selon son rôle |",
         "| Refus | — | toute commande d'administration, AVANT tout appel réseau |", "",
         "Installation sur le bastion : `ln -s $PWD/cli/prospection-admin ~/bin/prospection-admin` (et `cli/prospection` pour essayer le client).",
         "Cible : `PROSPECTION_URL` (défaut `https://prospection.app.veridian.site`). Codes de sortie : 0 fait, 1 refusé ou partiel, 2 erreur ou non abouti.",
         "Pour un script ou un agent sans la CLI : `veridian jeton prospection` (JWT d'app d'une personne) ou le jeton d'un compte de service",
         "d'organisation, en `Authorization: Bearer` sur `POST /api/mcp`, l'organisation par `X-Veridian-Org`.", "",
         "### Configurer un client par un fichier", "",
         "```bash", "prospection-admin appliquer client.yaml --a-blanc   # le plan, rien n'est écrit",
         "prospection-admin appliquer client.yaml             # rejouable : ne refait que ce qui manque", "```", "",
         "Format : `docs/ORGANISATION-AS-CODE.md`, exemple : `exemples/organisation.exemple.yaml`.", ""]
    for titre, mode in (("Commandes `prospection-admin`", "admin"), ("Commandes `prospection`", "client"), ("Commandes communes aux deux", "commun")):
        L += [f"## {titre}", "", "| Commande | Ce qu'elle fait | Routes |", "|---|---|---|"]
        for c in sorted((c for c in cmds if c.mode == mode), key=lambda c: c.nom):
            r = "<br>".join(f"`{m} {ch}`" for m, ch in c.routes) or "Hub + outils MCP"
            L.append(f"| `{c.nom}` | {c.aide.replace('|', '/')} | {r} |")
        L.append("")
    L += ["## Routes HTTP", "", "| Méthode | Route | Fichier | Couverte par |", "|---|---|---|---|"]
    for (m, ch) in sorted(routes, key=lambda k: (k[1], k[0])):
        couv = ", ".join(f"`{x}`" for x in sorted(par_route.get((m, ch), []))) or f"écran ou machine : {cli.EXEMPTIONS.get((m, ch), '?')}"
        L.append(f"| {m} | `{ch}` | `{routes[(m, ch)]}` | {couv} |")
    L += ["", "## Outils MCP (`prospection outil <nom>`, `prospection-admin outil:admin <nom> --org <organisation>`)", "",
          "Servis par `/api/mcp` (porte du Hub, JWT d'app d'une personne ou d'un compte de service d'organisation). Visibles selon le rôle,",
          "les droits de l'espace et la portée du jeton (lecture seule sans `apps:ecriture:prospection`).", "",
          "| Outil | Pour | Écrit | Description |", "|---|---|---|---|"]
    for o in sorted(outils, key=lambda o: o["nom"]):
        L.append(f"| `{o['nom']}` | {o['pour']} | {'oui' if o['ecriture'] else 'non'} | {o['description'].replace('|', '/')} |")
    return "\n".join(L) + "\n"


def main():
    ecrire = "--ecrire" in sys.argv
    app = os.environ.get("API_REF_APP", os.path.join(RACINE, "src", "app"))
    routes = routes_du_code(app)
    if len(routes) < PLANCHER_ROUTES:
        non_abouti(f"extraction des routes suspecte ({len(routes)}, plancher {PLANCHER_ROUTES})")
    outils = outils_mcp(os.environ.get("API_REF_OUTILS", os.path.join(RACINE, "src", "atlas", "outils-mcp.ts")))
    outils += outils_mcp(os.path.join(RACINE, "src", "atlas", "outils-liaisons.ts"), "OUTILS_LIAISONS")
    if len(outils) < PLANCHER_OUTILS:
        non_abouti(f"extraction des outils MCP suspecte ({len(outils)}, plancher {PLANCHER_OUTILS})")
    cli = charger_cli()
    fautes = []
    couvertes: dict[tuple[str, str], list[str]] = {}
    for c in cli.COMMANDES:
        for m, ch in c.routes:
            couvertes.setdefault((m, ch), []).append(c.nom)
            if (m, ch) not in routes:
                fautes.append(f"commande {c.nom} : la route {m} {ch} n'existe pas dans le code")
            if c.mode != "admin" and ch.startswith(cli.PREFIXES_ADMIN):
                fautes.append(f"FUITE : la commande {c.mode} « {c.nom} » cite une route d'administration ({m} {ch})")
        if not c.aide.strip():
            fautes.append(f"commande {c.nom} sans aide")
    for k in routes:
        if k not in couvertes and not cli.EXEMPTIONS.get(k, "").strip():
            fautes.append(f"route sans commande ni exemption motivée : {k[0]} {k[1]} ({routes[k]}) — ajouter une commande dans cli/prospection_cli.py")
    for k in cli.EXEMPTIONS:
        if k not in routes:
            fautes.append(f"exemption d'une route qui n'existe plus : {k[0]} {k[1]}")
        elif k in couvertes:
            fautes.append(f"exemption inutile, la route est couverte : {k[0]} {k[1]}")
    for o in outils:
        if not o["description"].strip():
            fautes.append(f"outil MCP sans description : {o['nom']}")
    attendu = generer(routes, outils, cli)
    if ecrire:
        os.makedirs(os.path.dirname(DOC), exist_ok=True)
        with open(DOC, "w", encoding="utf-8") as h:
            h.write(attendu)
        print(f"écrit {os.path.relpath(DOC, RACINE)}")
    else:
        try:
            with open(DOC, encoding="utf-8") as h:
                actuel = h.read()
        except OSError:
            actuel = ""
        if actuel != attendu:
            fautes.append("docs/API.md n'est pas à jour : python3 scripts/ci/api-reference.py --ecrire")
    if fautes:
        print("ROUGE : API, CLI et doc divergent")
        for f in fautes:
            print("  - " + f)
        sys.exit(1)
    nc = sum(1 for k in routes if k in couvertes)
    print(f"VERT : {len(routes)} routes ({nc} par une commande, {len(routes) - nc} écran ou machine motivés), {len(outils)} outils MCP, "
          f"{len(cli.COMMANDES)} commandes, aucune fuite admin vers client, docs/API.md à jour")


if __name__ == "__main__":
    main()
