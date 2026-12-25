#!/usr/bin/env python3
"""CLI de Prospection (Atlas) : UN code, DEUX commandes (Robert, 15/12/2026, paradigme commun à toutes les apps).

  prospection-admin   Veridian seulement (bastion). Secret du Hub (HMAC v2) pour les routes du contrat Hub, gestes du Hub
                      (`hub`), et `appliquer` : un client configuré par un fichier (organisation as code).
  prospection         Le client. Sa connexion Veridian (`veridian login`, outils MCP de son rôle, `--org`) et la clé `atl_`
                      de son espace (API par marché). Ne lit JAMAIS un secret de Veridian ; une commande d'administration est
                      refusée AVANT tout appel réseau.

Le registre COMMANDES est la source unique : l'aide, la référence d'API (docs/API.md) et le garde de couverture
(scripts/ci/api-reference.py, Husky et CI) en sont tirés. Une route sans commande ni exemption motivée fait échouer le push.
Codes de sortie : 0 fait, 1 refusé par l'app ou partiel, 2 erreur ou non abouti.
"""
from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from typing import Callable

BASE = os.environ.get("PROSPECTION_URL", "https://prospection.app.veridian.site").rstrip("/")
CREDS = os.path.expanduser(os.environ.get("VERIDIAN_CREDS", "~/credentials/.all-creds.env"))


def die(msg: str, code: int = 2):
    print(msg, file=sys.stderr)
    sys.exit(code)


def sortie(statut: int, corps) -> None:
    if isinstance(corps, (dict, list)):
        print(json.dumps(corps, ensure_ascii=False, indent=2))
    elif isinstance(corps, bytes):
        sys.stdout.buffer.write(corps)
    elif corps:
        print(corps)
    # 207 : fait en partie, c'est un refus partiel (1), jamais un succès.
    sys.exit(0 if 200 <= statut < 300 and statut != 207 else 1 if statut == 207 or 400 <= statut < 500 else 2)


# --------------------------------------------------------------------------- transports

def _secret_hub() -> str:
    s = os.environ.get("PROSPECTION_HUB_API_SECRET")
    if s:
        return s
    try:
        with open(CREDS, encoding="utf-8") as f:
            for ligne in f:
                ligne = ligne.strip()
                if ligne.startswith("export "):
                    ligne = ligne[7:]
                if ligne.startswith("PROSPECTION_HUB_API_SECRET="):
                    return ligne.split("=", 1)[1].strip().strip("'\"")
    except OSError:
        pass
    die("NON ABOUTI : PROSPECTION_HUB_API_SECRET absent (environnement ou coffre). prospection-admin ne tourne que chez Veridian.")
    return ""


def _http(methode: str, url: str, corps: bytes | None, entetes: dict):
    req = urllib.request.Request(url, data=corps, method=methode, headers=entetes)
    try:
        r = urllib.request.build_opener(_SansRedirection).open(req, timeout=90)
        statut, brut, type_ = r.status, r.read(), r.headers.get("content-type", "")
    except urllib.error.HTTPError as e:
        statut, brut, type_ = e.code, e.read(), e.headers.get("content-type", "")
    except urllib.error.URLError as e:
        die(f"NON ABOUTI : {url} injoignable ({e.reason})")
    if "json" in type_:
        try:
            return statut, json.loads(brut or b"null")
        except ValueError:
            pass
    return statut, brut


class _SansRedirection(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


def hmac_hub(methode: str, chemin: str, corps=None):
    """Appel signé comme le Hub (v2 : horodatage, méthode, chemin, requête, empreinte du corps). Prospection exige la v2."""
    x = json.dumps(corps).encode() if corps is not None else b""
    ts = str(int(time.time() * 1000))
    u = urllib.parse.urlsplit(BASE + chemin)
    a_signer = "\n".join([ts, methode, u.path, u.query, hashlib.sha256(x).hexdigest()])
    sig = hmac.new(_secret_hub().encode(), a_signer.encode(), hashlib.sha256).hexdigest()
    h = {"content-type": "application/json", "x-veridian-sig-version": "2", "x-veridian-timestamp": ts, "x-veridian-hub-signature": sig}
    return _http(methode, BASE + chemin, x or None, h)


def cle_atl(methode: str, chemin: str):
    cle = os.environ.get("PROSPECTION_API_KEY", "")
    if not cle.startswith("atl_"):
        die("NON ABOUTI : PROSPECTION_API_KEY absente (clé atl_… de l'espace, accès avancé : outil creer_cle_api).")
    return _http(methode, BASE + chemin, None, {"authorization": f"Bearer {cle}", "accept": "application/json"})


def public(methode: str, chemin: str):
    return _http(methode, BASE + chemin, None, {"accept": "application/json"})


def _lire_resultat_mcp(texte: str):
    try:
        v = json.loads(texte)
    except ValueError:
        return texte
    return v


def mcp(outil: str, args: dict, org: str | None = None):
    """Un outil MCP de Prospection, par la porte du Hub, avec la connexion Veridian de la personne (`veridian login`)."""
    v = shutil.which("veridian")
    if not v:
        die("NON ABOUTI : le CLI `veridian` manque (installation : https://app.veridian.site, puis `veridian login`).")
    cmd = [v, "prospection", outil, json.dumps(args, ensure_ascii=False)] + (["--org", org] if org else [])
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    brut = (p.stdout or p.stderr).strip()
    # En échec, `veridian` préfixe la réponse de l'outil (« veridian : {...} ») : on rend l'objet, pas le texte.
    for texte in (brut, brut.split(" : ", 1)[-1]):
        try:
            return (200 if p.returncode == 0 else 400), json.loads(texte)
        except ValueError:
            continue
    return (200 if p.returncode == 0 else 400), (p.stdout + p.stderr).strip()


class CompteService:
    """Jeton d'app d'un compte de service d'ORGANISATION (contrat CLI §6.5) : appel direct de /api/mcp, sans la porte.
    Le jeton vient de `hub compte-service run` (identifiants au coffre sous <PREFIXE>_CLIENT_ID et _CLIENT_SECRET) et n'est
    jamais affiché ni écrit ; il vit 15 min, on le renouvelle au besoin."""

    def __init__(self, prefixe: str):
        self.prefixe, self.jeton, self.lu = prefixe, "", 0.0

    def _jeton(self) -> str:
        if self.jeton and time.time() - self.lu < 600:
            return self.jeton
        h = shutil.which("hub") or os.path.expanduser("~/bin/hub")
        p = subprocess.run([h, "compte-service", "run", "--variable", self.prefixe, "--audience", "prospection", "--",
                            "sh", "-c", 'printf "%s" "$VERIDIAN_JETON"'], capture_output=True, text=True, timeout=120)
        if p.returncode != 0 or p.stdout.count(".") != 2:
            die(f"NON ABOUTI : jeton du compte de service {self.prefixe} non obtenu ({(p.stderr or '').strip()[:200]})")
        self.jeton, self.lu = p.stdout.strip(), time.time()
        return self.jeton

    def appel(self, outil: str, args: dict, org: str | None = None):
        corps = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": outil, "arguments": args}}).encode()
        h = {"content-type": "application/json", "accept": "application/json", "authorization": f"Bearer {self._jeton()}"}
        if org:
            h["x-veridian-org"] = org
        st, r = _http("POST", BASE + "/api/mcp", corps, h)
        if not isinstance(r, dict):
            return st, r
        if "error" in r:
            return (st if st >= 400 else 400), r["error"]
        res = r.get("result") or {}
        texte = "".join(c.get("text", "") for c in res.get("content", []) if isinstance(c, dict))
        return (400 if res.get("isError") else 200), _lire_resultat_mcp(texte)


def hub_cli(*args: str):
    """Geste d'identité : seul le Hub crée un compte ou une organisation. On appelle son CLI d'administration."""
    h = shutil.which("hub") or os.path.expanduser("~/bin/hub")
    if not os.path.exists(h):
        die("NON ABOUTI : CLI `hub` introuvable (skill hub-admin).")
    p = subprocess.run([h, *args], capture_output=True, text=True, timeout=180)
    try:
        return p.returncode, json.loads(p.stdout)
    except ValueError:
        return p.returncode, (p.stdout + p.stderr).strip()


# --------------------------------------------------------------------------- registre

@dataclass
class Commande:
    nom: str
    mode: str  # "admin" | "client" | "commun"
    aide: str
    routes: list[tuple[str, str]]  # (MÉTHODE, chemin du dépôt, ex. /api/tenants/[id]/health)
    fn: Callable
    args: list[tuple[tuple, dict]] = field(default_factory=list)


COMMANDES: list[Commande] = []


def commande(nom, mode, aide, routes=(), args=()):
    def deco(fn):
        COMMANDES.append(Commande(nom, mode, aide, list(routes), fn, list(args)))
        return fn
    return deco


def A(*n, **k):
    return (n, k)


def lire_json(v: str | None):
    if v is None:
        return None
    if v == "-":
        return json.load(sys.stdin)
    if v.startswith("@"):
        with open(v[1:], encoding="utf-8") as f:
            return json.load(f)
    return json.loads(v)


def q(v: str) -> str:
    return urllib.parse.quote(v, safe="")


# --- commun : public

@commande("sante", "commun", "État de l'app (base comprise) : 200 ou 503 en 2 s au plus.", [("GET", "/api/health")])
def c_sante(a):
    sortie(*public("GET", "/api/health"))


@commande("version", "commun", "Commit servi, version et date de construction.", [("GET", "/api/version")])
def c_version(a):
    sortie(*public("GET", "/api/version"))


@commande("vivant", "commun", "Sonde de vie : 503 seulement si le pool de connexions à la base est figé, jamais quand la base est absente.", [("GET", "/api/vivant")])
def c_vivant(a):
    sortie(*public("GET", "/api/vivant"))


@commande("statut", "admin", "Contrôles détaillés (base, authentification) et leurs durées, pour la surveillance. Un anonyme ne lit que l'état global.", [("GET", "/api/status")])
def c_statut(a):
    sortie(*hmac_hub("GET", "/api/status"))


# --- client : outils MCP (sa connexion Veridian) et API par marché (sa clé atl_)

@commande("outils", "client", "Les outils MCP ouverts à votre rôle dans votre espace.", [("POST", "/api/mcp")])
def c_outils(a):
    v = shutil.which("veridian") or die("NON ABOUTI : CLI `veridian` absent")
    sys.exit(subprocess.run([v, "prospection"]).returncode)


@commande("outil", "client", "Exécute un outil MCP : prospection outil explorer_marche '{\"filtre\":{...}}' [--org <organisation>].",
          [("POST", "/api/mcp")], [A("nom"), A("json", nargs="?", default="{}"), A("--org")])
def c_outil(a):
    sortie(*mcp(a.nom, lire_json(a.json) or {}, a.org))


@commande("marche", "client", "API par marché (clé atl_ de l'espace) : liste des marchés, puis /<id>, /<id>/entreprises…",
          [("GET", "/api/v1/marches/[[...chemin]]")], [A("chemin", nargs="?", default="")])
def c_marche(a):
    sortie(*cle_atl("GET", "/api/v1/marches" + (("/" + a.chemin.strip("/")) if a.chemin else "")))


# --- admin : outils MCP au nom de l'opérateur, et organisation as code

@commande("outil:admin", "admin", "Exécute un outil MCP dans une organisation (--org), avec la connexion de l'opérateur ou un compte "
          "de service d'organisation (--compte-service <PRÉFIXE du coffre>).", [("POST", "/api/mcp")],
          [A("nom"), A("json", nargs="?", default="{}"), A("--org"), A("--compte-service")])
def c_outil_admin(a):
    if a.compte_service:
        sortie(*CompteService(a.compte_service).appel(a.nom, lire_json(a.json) or {}, a.org))
    sortie(*mcp(a.nom, lire_json(a.json) or {}, a.org))


# --- admin : espaces (contrat Hub, HMAC v2)

def _corps(a):
    return lire_json(a.json) if getattr(a, "json", None) else {}


ESPACE = [
    ("espace:provisionner", "Crée l'espace d'un compte à adresse prouvée (ce que fait le Hub à l'ouverture de l'app).",
     "POST", "/api/tenants/provision", "{tenant_id, owner_hub_user_id, owner_email, email_proven, hub_tenant_id, plan}"),
    ("espace:lier", "Pose le lien d'un espace existant avec son organisation au Hub, sans rien d'autre.",
     "POST", "/api/tenants/link-hub", "{hub_user_id, hub_tenant_id}"),
    ("espace:attacher-proprio", "Rattache le propriétaire d'un espace à son identité Hub.",
     "POST", "/api/tenants/attach-owner", "{tenant_id, hub_user_id, email}"),
    ("espace:suspendre", "Suspend un espace (fermé partout, données gardées).", "POST", "/api/tenants/suspend", "{tenant_id, reason?}"),
    ("espace:reprendre", "Rouvre un espace suspendu.", "POST", "/api/tenants/resume", "{tenant_id}"),
    ("espace:plan", "Change le plan d'un espace (le Hub reste maître des plans).", "POST", "/api/tenants/update-plan", "{tenant_id, plan}"),
]
for _nom, _aide, _m, _ch, _forme in ESPACE:
    def _f(a, m=_m, ch=_ch):
        sortie(*hmac_hub(m, ch, _corps(a)))
    commande(_nom, "admin", _aide, [(_m, _ch)], [A("--json", required=True, help=_forme)])(_f)

PAR_ESPACE = [
    ("espace:sante", "Santé d'un espace : propriétaire relié, membres, liens (GET).", "GET", "health", False),
    ("espace:supprimer", "Suppression douce d'un espace (récupérable par espace:restaurer).", "POST", "soft-delete", True),
    ("espace:restaurer", "Restaure un espace supprimé en douceur.", "POST", "restore", True),
    ("espace:purger", "Purge définitive d'un espace supprimé (irréversible).", "POST", "purge", True),
    ("membre:sync", "Crée ou met à jour un membre : {hub_user_id, email, email_proven, role}.", "POST", "sync-member", True),
    ("membre:retirer", "Retire un membre : {hub_user_id, reason?}.", "POST", "remove-member", True),
    ("membre:restaurer", "Rend l'accès à un membre retiré : {hub_user_id}.", "POST", "restore-member", True),
    ("membres:geler", "Gèle des membres (lecture seule, plan dépassé) : {hub_user_ids?, reason?}.", "POST", "freeze-members", True),
    ("membres:degeler", "Dégèle les membres d'un espace.", "POST", "unfreeze-members", True),
]
for _nom, _aide, _m, _suffixe, _corps_requis in PAR_ESPACE:
    def _f(a, m=_m, s=_suffixe):
        sortie(*hmac_hub(m, f"/api/tenants/{q(a.tenant)}/{s}", _corps(a) if m != "GET" else None))
    commande(_nom, "admin", _aide, [(_m, f"/api/tenants/[id]/{_suffixe}")],
             [A("tenant", help="id local de l'espace, ou hub_tenant_id")] + ([A("--json", default="{}")] if _corps_requis else []))(_f)


@commande("membre:attacher", "admin", "Attache un membre à un espace de travail (contrat Hub §5.22) : {hub_user_id, email, role…}.",
          [("POST", "/api/veridian/workspaces/[workspaceId]/attach-member")], [A("workspace"), A("--json", required=True)])
def c_membre_attacher(a):
    sortie(*hmac_hub("POST", f"/api/veridian/workspaces/{q(a.workspace)}/attach-member", _corps(a)))


# --- admin : identités (copies locales du Hub)

@commande("utilisateur", "admin", "Un compte et ses espaces, par hub_user_id ou adresse (ce que lit `hub reconcile`).",
          [("GET", "/api/users/by-email")], [A("--hub-user-id"), A("--email")])
def c_utilisateur(a):
    p = {k: v for k, v in (("hub_user_id", a.hub_user_id), ("email", a.email)) if v}
    if not p:
        die("--hub-user-id ou --email exigé", 1)
    sortie(*hmac_hub("GET", "/api/users/by-email?" + urllib.parse.urlencode(p)))


@commande("utilisateurs", "admin", "Comptes connus de Prospection et leur lien au Hub (relevé de réconciliation).",
          [("GET", "/api/hub/users")], [A("--requete", default="", help="paramètres bruts, ex. limit=50&offset=0")])
def c_utilisateurs(a):
    sortie(*hmac_hub("GET", "/api/hub/users" + (("?" + a.requete) if a.requete else "")))


@commande("utilisateur:sync", "admin", "Copie d'un compte du Hub : {hub_user_id, email?, name?, locale?, deleted?, revoke_sessions?}.",
          [("POST", "/api/hub/users/sync")], [A("--json", required=True)])
def c_utilisateur_sync(a):
    sortie(*hmac_hub("POST", "/api/hub/users/sync", _corps(a)))


@commande("admins", "admin", "Administrateurs de plateforme d'un espace (--workspace, GET), ou pose et retrait (--json, POST).",
          [("GET", "/api/hub/workspace-admins"), ("POST", "/api/hub/workspace-admins")], [A("--workspace", help="workspace_id (id local ou hub_tenant_id)"), A("--json")])
def c_admins(a):
    if a.json:
        sortie(*hmac_hub("POST", "/api/hub/workspace-admins", _corps(a)))
    if not a.workspace:
        die("--workspace exigé pour lire", 1)
    sortie(*hmac_hub("GET", "/api/hub/workspace-admins?workspace_id=" + q(a.workspace)))


@commande("organisation", "admin", "Document d'organisation servi (GET), ou applique celui du Hub (--json, POST : nom, type, marque, membres).",
          [("GET", "/api/hub/organisations/sync"), ("POST", "/api/hub/organisations/sync")], [A("--hub-tenant-id"), A("--json")])
def c_organisation(a):
    if a.json:
        sortie(*hmac_hub("POST", "/api/hub/organisations/sync", _corps(a)))
    if not a.hub_tenant_id:
        die("--hub-tenant-id exigé pour lire", 1)
    sortie(*hmac_hub("GET", "/api/hub/organisations/sync?hub_tenant_id=" + q(a.hub_tenant_id)))


@commande("ia:fils", "admin", "Fils d'une session IA reliée (GET), ou leur écriture par le Hub (--json, PUT).",
          [("GET", "/api/hub/ia/fils/[session]"), ("PUT", "/api/hub/ia/fils/[session]")], [A("session"), A("--json")])
def c_ia_fils(a):
    ch = f"/api/hub/ia/fils/{q(a.session)}"
    sortie(*(hmac_hub("PUT", ch, _corps(a)) if a.json else hmac_hub("GET", ch)))


@commande("lien", "admin", "Lien d'entrée d'EMPRUNT (hub open) : seul un emprunt signé ouvre le rebond, sinon 410. Préférez `hub open`.",
          [("POST", "/api/sso/issue-magic-link")], [A("--json", required=True, help="{hub_user_id, email, emprunt:{id, par, expire_le}}")])
def c_lien(a):
    sortie(*hmac_hub("POST", "/api/sso/issue-magic-link", _corps(a)))


# --------------------------------------------------------------------------- organisation as code

CLES_FICHIER = {"nom", "responsable", "tenant", "type", "apps", "membres", "dossiers", "marches", "clients"}


def lire_description(chemin: str) -> dict:
    with open(chemin, encoding="utf-8") as f:
        if chemin.endswith((".yaml", ".yml")):
            try:
                import yaml
            except ImportError:
                die("NON ABOUTI : PyYAML absent ; écrire le fichier en JSON")
            return yaml.safe_load(f) or {}
        return json.load(f)


def _valider(d: dict, base: str) -> list[str]:
    """Tout ce qui se juge AVANT le premier appel : un fichier faux ne fait rien à moitié."""
    f = []
    inconnues = set(d) - CLES_FICHIER
    if inconnues:
        f.append(f"clés inconnues : {sorted(inconnues)} (connues : {sorted(CLES_FICHIER)})")
    if not d.get("nom"):
        f.append("« nom » exigé")
    if not d.get("tenant") and not (d.get("responsable") or {}).get("email"):
        f.append("« tenant » ou « responsable.email » exigé")
    dossiers = d.get("dossiers") or []
    if not isinstance(dossiers, list) or not all(isinstance(x, str) and x.strip() for x in dossiers):
        f.append("« dossiers » : une liste de noms")
    noms = set()
    for i, m in enumerate(d.get("marches") or []):
        if not isinstance(m, dict) or not str(m.get("nom") or "").strip():
            f.append(f"marché {i + 1} : « nom » exigé")
            continue
        if m["nom"] in noms:
            f.append(f"marché {i + 1} : nom en double ({m['nom']})")
        noms.add(m["nom"])
        if not isinstance(m.get("filtre"), dict) or not isinstance(m["filtre"].get("conditions"), list):
            f.append(f"marché « {m['nom']} » : « filtre.conditions » exigé (liste de {{champ, op, valeur}})")
        if m.get("dossier") and m["dossier"] not in dossiers:
            f.append(f"marché « {m['nom']} » : dossier « {m['dossier']} » absent de « dossiers »")
        if m.get("scoring") is not None and not isinstance((m.get("scoring") or {}).get("criteres"), list):
            f.append(f"marché « {m['nom']} » : « scoring.criteres » doit être une liste")
    c = d.get("clients")
    if c is not None:
        if isinstance(c, str):
            if not os.path.exists(os.path.join(base, c)):
                f.append(f"clients : fichier introuvable ({c})")
        elif not isinstance(c, list):
            f.append("clients : une liste de SIREN/SIRET ou un fichier (une colonne siren ou siret)")
    m = d.get("membres") or []
    if not isinstance(m, list) or not all(isinstance(x, (str, dict)) for x in m):
        f.append("« membres » : une liste d'adresses ou de {email, role}")
    return f


def _numeros_clients(c, base: str) -> list[str]:
    import csv
    if isinstance(c, list):
        brut = [str(x) for x in c]
    else:
        with open(os.path.join(base, c), newline="", encoding="utf-8-sig") as h:
            lignes = list(csv.DictReader(h))
        brut = [str(l.get("siren") or l.get("siret") or l.get("numero") or "") for l in lignes]
    return [n for n in ("".join(ch for ch in x if ch.isdigit()) for x in brut) if len(n) in (9, 14)]


def _arbre(r) -> tuple[dict[str, str], dict[str, str]]:
    """Dossiers et segments de l'espace (nom -> id), lus dans la réponse de lister_segments_atlas : `{dossiers: [...],
    segments: [...]}`. Chaque élément est classé par la liste qui le contient, à toute profondeur (sous-dossiers compris)."""
    dossiers: dict[str, str] = {}
    segments: dict[str, str] = {}

    def visiter(n, cible: dict[str, str] | None):
        if isinstance(n, list):
            for x in n:
                visiter(x, cible)
            return
        if not isinstance(n, dict):
            return
        nom, ident = n.get("nom"), n.get("id")
        if cible is not None and isinstance(nom, str) and isinstance(ident, str):
            cible.setdefault(nom, ident)
        for k, v in n.items():
            if k in ("dossiers", "sous_dossiers"):
                visiter(v, dossiers)
            elif k in ("segments", "marches", "cibles"):
                visiter(v, segments)

    visiter(r, None)
    return dossiers, segments


@commande("appliquer", "admin",
          "Organisation as code : applique un fichier YAML ou JSON (organisation, responsable, membres, dossiers, marchés avec "
          "filtre et scoring, clients). Rejouable : ne refait que ce qui manque. --a-blanc : le plan seul. "
          "--compte-service <PRÉFIXE> : agit par le compte de service de l'organisation au lieu de la connexion de l'opérateur.",
          [], [A("fichier"), A("--a-blanc", action="store_true"), A("--compte-service")])
def c_appliquer(a):
    d = lire_description(a.fichier)
    base = os.path.dirname(os.path.abspath(a.fichier))
    fautes = _valider(d, base)
    if fautes:
        die("fichier refusé, rien n'a été fait :\n  - " + "\n  - ".join(fautes), 1)
    plan: list[dict] = []

    def etape(quoi, etat, detail=None):
        plan.append({"etape": quoi, "etat": etat, **({"detail": detail} if detail not in (None, "", [], {}) else {})})

    svc = CompteService(a.compte_service) if a.compte_service else None

    def outil(nom, args, T):
        return svc.appel(nom, args, T) if svc else mcp(nom, args, T)

    nom, resp = d["nom"], (d.get("responsable") or {})
    # 1. Organisation au Hub (seul à créer une identité).
    T = d.get("tenant")
    if T:
        etape("organisation au Hub", "deja", T)
    elif a.a_blanc:
        etape("organisation au Hub", "a_faire", "créée ou retrouvée avec le compte du responsable")
    else:
        rc, r = hub_cli("users:create", resp["email"], "--organisation", *(["--name", resp["nom"]] if resp.get("nom") else []))
        T = (r.get("organisation") or {}).get("tenant_id") if isinstance(r, dict) else None
        etape("organisation au Hub", ("deja" if isinstance(r, dict) and r.get("already_existed") else "fait") if T else "echec", None if T else r)
    if not T and not a.a_blanc:
        sortie(500, {"plan": plan})
    # 2. Espace Prospection ouvert (provisionné et relié par le Hub) AVANT le réglage : sinon le document d'organisation part
    #    vers un espace qui n'existe pas encore (tenant_not_linked). Rejouer n'en crée pas un second.
    if a.a_blanc or not T:
        etape("espace Prospection", "a_faire")
    else:
        rc, r = hub_cli("raw", "POST", f"/api/admin/tenants/{T}/ouvrir", "--data", json.dumps({"apps": ["prospection"]}))
        etat = next((x.get("etat") for x in (r.get("apps") or []) if x.get("app") == "prospection"), None) if isinstance(r, dict) else None
        etape("espace Prospection", "fait" if etat in ("ouverte", "deja_ouverte", "deja") else "echec", None if etat else r)
    # 3. Organisation réglée au Hub, Prospection cochée : le document d'organisation part vers Prospection (membres compris).
    apps = d.get("apps") or ["prospection"]
    if "prospection" not in apps:
        apps = [*apps, "prospection"]
    if a.a_blanc or not T:
        etape("organisation réglée au Hub (modules)", "a_faire", {"apps": apps})
    else:
        rc, r = hub_cli("org", "regler", T, "--type", d.get("type", "organisation"), "--nom", nom, "--modules", ",".join(apps))
        emissions = r.get("emissions", []) if isinstance(r, dict) else []
        ok = rc == 0 and all(e.get("etat") == "applique" for e in emissions if e.get("app") == "prospection")
        etape("organisation réglée au Hub (modules)", "fait" if ok else "echec", None if ok else r)
    # 4. Membres : pré-inscrits au Hub (ils entrent avec leur adresse prouvée, puis rejoignent l'organisation).
    membres = [{"email": x.strip().lower(), "role": "member"} if isinstance(x, str) else {"email": x["email"].strip().lower(), "role": x.get("role", "member")} for x in d.get("membres") or []]
    if membres:
        if not T:
            etape("membres", "a_faire", [m["email"] for m in membres])
        else:
            import csv
            import tempfile
            with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False) as f:
                w = csv.writer(f)
                w.writerow(["email", "role"])
                for m in membres:
                    w.writerow([m["email"], m["role"]])
            rc, r = hub_cli("org", "importer", T, f.name, *(["--a-blanc"] if a.a_blanc else []))
            os.unlink(f.name)
            lignes = r.get("lignes", []) if isinstance(r, dict) else []
            etape("membres", ("a_faire" if a.a_blanc else "fait") if rc == 0 else "echec", [[l.get("email"), l.get("etat")] for l in lignes] or r)
    # 5. Contenu de l'espace, lu tel qu'il est, puis complété : dossiers, marchés (filtre, scoring), clients.
    dossiers_voulus = d.get("dossiers") or []
    marches = d.get("marches") or []
    if not (dossiers_voulus or marches or d.get("clients") is not None):
        pass
    elif a.a_blanc or not T:
        for x in dossiers_voulus:
            etape(f"dossier {x}", "a_faire")
        for m in marches:
            etape(f"marché {m['nom']}", "a_faire", {"filtre": m["filtre"], **({"scoring": m["scoring"]} if m.get("scoring") else {})})
        if d.get("clients") is not None:
            etape("clients", "a_faire", f"{len(_numeros_clients(d['clients'], base))} numéros")
    else:
        st, arbre = outil("lister_segments_atlas", {}, T)
        if st >= 400:
            etape("lecture de l'espace", "echec", arbre)
            sortie(500 if len(plan) == 1 else 207, {"organisation": T, "a_blanc": False, "plan": plan})
        dossiers, segments = _arbre(arbre)
        for x in dossiers_voulus:
            if x in dossiers:
                etape(f"dossier {x}", "deja")
                continue
            st, r = outil("creer_dossier", {"nom": x}, T)
            if isinstance(r, dict) and r.get("id"):
                dossiers[x] = r["id"]
                etape(f"dossier {x}", "fait")
            else:
                etape(f"dossier {x}", "echec", r)
        for m in marches:
            quoi = f"marché {m['nom']}"
            if m["nom"] in segments:
                etape(quoi, "deja")
                continue
            corps = {"nom": m["nom"], "filtre": m["filtre"], **({"dossier_id": dossiers[m["dossier"]]} if m.get("dossier") in dossiers else {}),
                     **({"colonnes": m["colonnes"]} if m.get("colonnes") else {}), **({"note": m["note"]} if m.get("note") else {})}
            st, r = outil("creer_segment", corps, T)
            sid = r.get("id") if isinstance(r, dict) else None
            if not sid:
                etape(quoi, "echec", r)
                continue
            segments[m["nom"]] = sid
            detail = {"entreprises": r.get("total", r.get("nombre"))}
            if m.get("scoring"):
                st, rs = outil("definir_scoring", {"segment_id": sid, "scoring": m["scoring"]}, T)
                if st >= 400:
                    etape(quoi, "echec", {"segment": sid, "scoring": rs})
                    continue
                detail["scoring"] = "posé"
            etape(quoi, "fait", detail)
        if d.get("clients") is not None:
            nums = _numeros_clients(d["clients"], base)
            if not nums:
                etape("clients", "echec", "aucun SIREN ou SIRET lisible")
            else:
                st, r = outil("importer_clients", {"numeros": nums}, T)
                etape("clients", "fait" if st < 400 else "echec", r)
    echecs = [e for e in plan if e["etat"] == "echec"]
    sortie(500 if echecs and len(echecs) == len(plan) else 207 if echecs else 200,
           {"organisation": T, "a_blanc": a.a_blanc, "plan": plan})


# --------------------------------------------------------------------------- exemptions (écran ou machine, jamais un humain en CLI)
# Chaque route sans commande est listée ICI avec sa raison et l'équivalent en CLI s'il existe. Le garde refuse une route ni couverte ni listée.

EXEMPTIONS: dict[tuple[str, str], str] = {
    **{(m, "/api/[...introuvable]"): "machine : réponse 404 JSON de toute adresse /api inconnue ; rien à appeler." for m in ("GET", "POST", "PUT", "PATCH", "DELETE")},
    ("POST", "/api/atlas/[outil]"): "écran : les mêmes outils que le MCP, appelés par l'écran avec la session ; en CLI : `prospection outil <nom>`.",
    ("GET", "/api/atlas/communes/[dep]"): "écran : contours des communes pour la carte ; en CLI : `prospection outil repartir_marche`.",
    ("GET", "/api/atlas/export"): "écran : bouton Excel ou CSV d'un segment ; en CLI : `prospection outil extraire_segment`.",
    ("GET", "/api/atlas/rapport"): "écran : téléchargement du rapport PDF ; en CLI : `prospection outil creer_rapport`.",
    ("GET", "/api/auth/[...nextauth]"): "écran : session Auth.js du navigateur ; en CLI : `veridian login`.",
    ("POST", "/api/auth/[...nextauth]"): "écran : session Auth.js du navigateur ; en CLI : `veridian login`.",
    ("GET", "/api/auth/token"): "écran : entrée par lien d'emprunt signé ; en CLI : `prospection-admin lien` (ou `hub open`).",
    ("POST", "/api/csp"): "navigateur : rapports de violation CSP envoyés par le navigateur lui-même.",
    ("POST", "/api/errors"): "navigateur : erreurs de l'écran remontées au journal.",
    ("GET", "/api/espaces"): "écran : liste des organisations pour le menu ; en CLI : `veridian whoami` puis `--org`.",
    ("POST", "/api/espaces"): "écran : choix de l'organisation (cookie) ; en CLI : `--org <organisation>` sur chaque appel.",
    ("GET", "/api/liaisons/[action]"): "écran : état des liaisons vers le CRM et Mail dans Atlas ; en CLI : `prospection outil mes_droits`.",
    ("POST", "/api/liaisons/[action]"): "écran : envoi d'un segment vers le CRM ou Mail depuis Atlas (poignée de session) ; en CLI : par l'app cible.",
    ("GET", "/api/mcp"): "machine : 405, le MCP sans état ne sert que POST (pas de flux serveur).",
    ("DELETE", "/api/mcp"): "machine : 405, aucune session MCP à fermer.",
    ("GET", "/api/me"): "écran : compte et espace de la session du navigateur ; en CLI : `veridian whoami`.",
    ("POST", "/api/oidc/backchannel-logout"): "machine : déconnexion OIDC poussée par le Hub (jeton de déconnexion signé).",
    ("GET", "/api/oidc/login"): "écran : départ vers le Hub (code + PKCE) ; en CLI : `veridian login`.",
    ("POST", "/api/oidc/logout"): "écran : bouton « Se déconnecter » ; en CLI : `veridian logout`.",
    ("GET", "/api/trial"): "écran : bandeau d'essai de la session ; en CLI : `prospection outil mes_droits`.",
    ("POST", "/api/veridian/actions/[action]"): "machine : action entre apps avec un jeton d'action émis par le Hub à une autre app ; aucun humain.",
    ("GET", "/auth/callback"): "écran : retour OIDC du Hub (code + PKCE) ; en CLI : `veridian login`.",
    ("GET", "/auth/session-ended"): "écran : page de session terminée.",
}


def couverture() -> dict:
    return {
        "app": "prospection",
        "commandes": [{"nom": c.nom, "mode": c.mode, "aide": c.aide, "routes": [list(r) for r in c.routes]} for c in COMMANDES],
        "exemptions": [{"route": list(k), "raison": v} for k, v in EXEMPTIONS.items()],
    }


# Routes que SEUL le Hub (ou l'opérateur) peut appeler : une commande client qui en citerait une est une fuite.
PREFIXES_ADMIN = ("/api/tenants", "/api/hub/", "/api/users/", "/api/sso/", "/api/veridian/")


# --------------------------------------------------------------------------- entrée

def main(mode: str) -> None:
    prog = "prospection-admin" if mode == "admin" else "prospection"
    visibles = [c for c in COMMANDES if c.mode in (mode, "commun")]
    if len(sys.argv) > 1 and sys.argv[1] == "__couverture":
        print(json.dumps(couverture(), ensure_ascii=False, indent=2))
        return
    if len(sys.argv) > 1 and mode == "client" and any(c.nom == sys.argv[1] and c.mode == "admin" for c in COMMANDES):
        die(f"commande « {sys.argv[1]} » refusée par prospection : réservée à Veridian (prospection-admin).", 1)
    p = argparse.ArgumentParser(prog=prog, description=(
        "Prospection, administration Veridian (secret du Hub, gestes du Hub, organisation as code)." if mode == "admin" else
        "Prospection pour votre organisation : votre connexion Veridian (`veridian login`) et votre clé atl_."),
        epilog=f"Cible : {BASE} (PROSPECTION_URL). Référence complète : docs/API.md du dépôt. Codes : 0 fait, 1 refusé, 2 erreur.")
    sous = p.add_subparsers(dest="cmd", metavar="commande")
    for c in visibles:
        sp = sous.add_parser(c.nom, help=c.aide, description=c.aide)
        for n, k in c.args:
            sp.add_argument(*n, **k)
        sp.set_defaults(fn=c.fn)
    a = p.parse_args()
    if not getattr(a, "fn", None):
        p.print_help()
        sys.exit(2)
    a.fn(a)


if __name__ == "__main__":
    main("admin" if os.path.basename(sys.argv[0]).startswith("prospection-admin") else "client")
