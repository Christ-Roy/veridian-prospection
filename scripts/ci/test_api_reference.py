#!/usr/bin/env python3
"""Le garde api-reference.py vu ROUGE sur chaque violation, puis vert sur le dépôt réel. `python3 scripts/ci/test_api_reference.py`.

Chaque sabotage se joue sur une copie du dépôt : route neuve, méthode neuve, fuite d'une route d'administration vers le CLI
client, doc en retard, route disparue, outil MCP muet, exemption d'une route couverte. Le CLI client refuse une commande
d'administration et `appliquer` refuse un fichier faux, l'un et l'autre AVANT le moindre appel réseau.
"""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

RACINE = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
HORS_RESEAU = {"PROSPECTION_URL": "http://127.0.0.1:9", "PROSPECTION_HUB_API_SECRET": "", "VERIDIAN_CREDS": "/nonexistent", "PATH": "/usr/bin:/bin"}


def copie():
    d = tempfile.mkdtemp(prefix="apiref-")
    for x in ("src/app", "src/atlas/outils-mcp.ts", "src/atlas/outils-liaisons.ts", "cli", "scripts/ci", "docs/API.md", "exemples"):
        s, t = os.path.join(RACINE, x), os.path.join(d, x)
        if not os.path.exists(s):
            continue
        os.makedirs(os.path.dirname(t), exist_ok=True)
        (shutil.copytree if os.path.isdir(s) else shutil.copy)(s, t)
    return d


def jouer(d):
    p = subprocess.run([sys.executable, os.path.join(d, "scripts/ci/api-reference.py")], capture_output=True, text=True)
    return p.returncode, p.stdout


def remplacer(d, fichier, avant, apres):
    f = os.path.join(d, fichier)
    with open(f, encoding="utf-8") as h:
        s = h.read()
    assert avant in s, (fichier, avant)
    with open(f, "w", encoding="utf-8") as h:
        h.write(s.replace(avant, apres, 1))


class Garde(unittest.TestCase):
    def setUp(self):
        self.d = copie()

    def tearDown(self):
        shutil.rmtree(self.d)

    def test_vert_sur_le_depot(self):
        rc, out = jouer(self.d)
        self.assertEqual(rc, 0, out)

    def test_route_neuve_sans_commande(self):
        os.makedirs(os.path.join(self.d, "src/app/api/neuve"))
        with open(os.path.join(self.d, "src/app/api/neuve/route.ts"), "w") as f:
            f.write("export async function GET() {}\n")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1)
        self.assertIn("GET /api/neuve", out)

    def test_methode_neuve_sur_route_couverte(self):
        remplacer(self.d, "src/app/api/version/route.ts", "export async function GET", "export async function DELETE() {}\nexport async function GET")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1)
        self.assertIn("DELETE /api/version", out)

    def test_methode_exportee_par_destructuration(self):
        # `export const { GET, POST } = handlers` (Auth.js) : une méthode ajoutée ainsi est vue aussi.
        remplacer(self.d, "src/app/api/auth/[...nextauth]/route.ts", "export const { GET } = handlers;", "export const { GET, PUT } = handlers;")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1)
        self.assertIn("PUT /api/auth/[...nextauth]", out)

    def test_fuite_admin_vers_client(self):
        remplacer(self.d, "cli/prospection_cli.py", '[("GET", "/api/v1/marches/[[...chemin]]")]', '[("GET", "/api/v1/marches/[[...chemin]]"), ("POST", "/api/tenants/suspend")]')
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1)
        self.assertIn("FUITE", out)

    def test_doc_en_retard(self):
        remplacer(self.d, "cli/prospection_cli.py", "Commit servi, version et date de construction.", "Version (aide changée).")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1)
        self.assertIn("docs/API.md", out)

    def test_route_disparue(self):
        shutil.rmtree(os.path.join(self.d, "src/app/api/tenants/link-hub"))
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1)
        self.assertIn("/api/tenants/link-hub", out)

    def test_outil_sans_description(self):
        remplacer(self.d, "src/atlas/outils-mcp.ts", 'description: "Catalogue des champs', 'description: "", x: "Catalogue des champs')
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1)
        self.assertIn("lister_champs", out)

    def test_exemption_d_une_route_couverte(self):
        remplacer(self.d, "cli/prospection_cli.py", '    ("POST", "/api/csp"):', '    ("GET", "/api/version"): "doublon.",\n    ("POST", "/api/csp"):')
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1)
        self.assertIn("exemption inutile", out)

    def test_extraction_suspecte_non_abouti(self):
        shutil.rmtree(os.path.join(self.d, "src/app/api/tenants"))
        shutil.rmtree(os.path.join(self.d, "src/app/api/hub"))
        rc, out = jouer(self.d)
        self.assertEqual(rc, 2, out)
        self.assertIn("NON ABOUTI", out)

    def test_client_refuse_admin_avant_reseau(self):
        p = subprocess.run([sys.executable, os.path.join(self.d, "cli/prospection"), "espace:suspendre", "--json", "{}"], capture_output=True, text=True,
                           env={**os.environ, **HORS_RESEAU})
        self.assertEqual(p.returncode, 1)
        self.assertIn("réservée à Veridian", p.stderr)

    def test_appliquer_refuse_un_fichier_faux_avant_reseau(self):
        f = os.path.join(self.d, "org.json")
        with open(f, "w", encoding="utf-8") as h:
            h.write('{"nom": "X", "tenant": "t", "inconnu": 1, "marches": [{"nom": "M", "filtre": {}}, {"nom": "M", "filtre": {"conditions": []}, "dossier": "absent"}]}')
        p = subprocess.run([sys.executable, os.path.join(self.d, "cli/prospection-admin"), "appliquer", f], capture_output=True, text=True,
                           env={**os.environ, **HORS_RESEAU})
        self.assertEqual(p.returncode, 1, p.stderr)
        for attendu in ("clés inconnues", "filtre.conditions", "nom en double", "dossier « absent »", "rien n'a été fait"):
            self.assertIn(attendu, p.stderr)

    def test_appliquer_reconnait_dossiers_et_segments_existants(self):
        # Forme réelle de lister_segments_atlas (relevée en prod le 15/12) : sans elle, appliquer recréait les dossiers.
        sys.path.insert(0, os.path.join(self.d, "cli"))
        import prospection_cli
        r = {"dossiers": [{"id": "d1", "nom": "Analyse marché", "parent_id": None, "sous_dossiers": [{"id": "d2", "nom": "Sous"}]}],
             "segments": [{"id": "s1", "nom": "Paysagistes", "dossier_id": "d1", "parent_id": None, "version": 1, "scoring": 1}], "peut_ecrire": True}
        self.assertEqual(prospection_cli._arbre(r), ({"Analyse marché": "d1", "Sous": "d2"}, {"Paysagistes": "s1"}))

    def test_exemple_d_organisation_lisible_et_valide(self):
        try:
            import yaml  # noqa: F401
        except ImportError:
            self.skipTest("PyYAML absent sur ce nœud : le CLI le dit lui-même (NON ABOUTI) ; le bastion l'a")
        sys.path.insert(0, os.path.join(self.d, "cli"))
        import prospection_cli
        chemin = os.path.join(RACINE, "exemples/organisation.exemple.yaml")
        d = prospection_cli.lire_description(chemin)
        self.assertEqual(prospection_cli._valider(d, os.path.dirname(chemin)), [])
        self.assertTrue(d["nom"] and d["marches"])


if __name__ == "__main__":
    unittest.main(verbosity=1)
