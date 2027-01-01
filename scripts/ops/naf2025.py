#!/usr/bin/env python3
"""Écrit src/atlas/naf-2025.ts depuis la table officielle de l'INSEE (bibliothèque standard seule).

  curl -fsSLo corr.xlsx https://www.insee.fr/fr/statistiques/fichier/8181066/Correspondances_NAFrev2-NAF2025.xlsx
  python3 -I scripts/ops/naf2025.py corr.xlsx src/atlas/naf-2025.ts
Refuse une table incomplète (732 anciens codes, 746 nouveaux) ou un code présent dans les deux nomenclatures : tout le code s'appuie dessus.
"""
import json
import re
import sys
import xml.etree.ElementTree as E
import zipfile

N = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
CODE = re.compile(r"\d{2}\.\d{2}[A-Z]")


def lignes(chemin):
    z = zipfile.ZipFile(chemin)
    textes = ["".join(t.text or "" for t in si.iter(N + "t")) for si in E.fromstring(z.read("xl/sharedStrings.xml"))]
    for r in E.fromstring(z.read("xl/worksheets/sheet1.xml")).iter(N + "row"):
        ligne = {}
        for c in r:
            v = c.find(N + "v")
            if v is not None:
                ligne[re.match("[A-Z]+", c.get("r")).group()] = textes[int(v.text)] if c.get("t") == "s" else v.text
        yield ligne


def main(source, sortie):
    vers, libelles = {}, {}
    for l in lignes(source):
        a, d = l.get("A", "").strip(), l.get("D", "").strip()
        if not (CODE.fullmatch(a) and CODE.fullmatch(d)):
            continue
        d = d.replace(".", "")
        vers.setdefault(a.replace(".", ""), set()).add(d)
        libelles[d] = re.sub(r"\s+", " ", l.get("E", "")).replace("\u2019", "'").strip()
    communs = set(vers) & set(libelles)
    if len(vers) != 732 or len(libelles) != 746 or communs or not all(libelles.values()):
        sys.exit(f"table refusée : {len(vers)} anciens, {len(libelles)} nouveaux, {len(communs)} communs")
    with open(sortie, "w", encoding="utf-8") as f:
        f.write("/**\n * NAF 2025 (INSEE) : libellés des 746 sous-classes, et correspondances depuis les 732 codes de la NAF rév. 2. GÉNÉRÉ par\n"
                " * `scripts/ops/naf2025.py`, ne pas modifier à la main. Aucun code n'existe dans les deux nomenclatures.\n */\n")
        f.write("export const NAF_2025_LIBELLES: Readonly<Record<string, string>> = {\n")
        f.writelines(f"  {json.dumps(c)}: {json.dumps(libelles[c], ensure_ascii=False)},\n" for c in sorted(libelles))
        f.write("};\n\n/** Ancien code → nouveaux codes, séparés par une espace. */\nexport const REV2_VERS_2025: Readonly<Record<string, string>> = {\n")
        f.writelines(f"  {json.dumps(c)}: {json.dumps(' '.join(sorted(vers[c])))},\n" for c in sorted(vers))
        f.write("};\n")


if __name__ == "__main__":
    main(*sys.argv[1:3])
