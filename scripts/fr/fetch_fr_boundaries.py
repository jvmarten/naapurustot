#!/usr/bin/env python3
"""French area boundaries, names and regions: metropolitan France with Corsica.

Two official units, chosen by whether INSEE divides the commune:

  * In the 1,800-odd communes INSEE divides into IRIS (all over 10,000 residents and most over
    5,000; 38.6 million people) the area is its **grand quartier**, the named district above the
    IRIS: Paris' 80 quartiers, Toulouse's Carmes or Saint-Cyprien. A town whose one grand quartier
    holds over 30,000 people (Brest, Avignon) is divided into INSEE's TRIRIS instead, groups of
    about three IRIS, each named after its most populous IRIS.
  * Elsewhere (33,000 communes, half of them under 450 residents) the undivided communes of one
    **postal code** make an area, named after the largest of them and the code.

The area id is `FR` and the official code: FR7510101 a grand quartier, FR290190101 a TRIRIS (its
first IRIS), FR14170 a postal code. Regions are the 96 departments.

Overseas departments are left out: income by grid square covers only Martinique and Réunion, and
the map's environment sources stop at Europe.

Outputs
  cache/fr_raw.geojson   areas, WGS84 (git-ignored)
  cache/residents.json   [[x, y, residents], ...] in EPSG:3035: INSEE's 200 m squares
  cache/units.json       {IRIS, or commune where undivided: area}
  cache/areas.pkl        the same areas in EPSG:3035
  areas.json             {id: {name, la, area_m2}}
  authorities.json       {commune code: name}; an area of several communes has its largest one
  regions.json           96 regions with their communes

Sources: IGN and INSEE, Contours IRIS, edition 2026 (Géoplateforme, Licence Ouverte 2.0); INSEE, IRIS
reference table 1 January 2025 and census 2023 by IRIS; La Poste, official postal codes; INSEE,
Filosofi 2021 on 200 m squares (Licence Ouverte 2.0).

Usage: python scripts/fr/fetch_fr_boundaries.py
"""

from __future__ import annotations

import csv
import json
import re
import sys
import time
import unicodedata
import zipfile
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import duckdb
import geopandas as gpd
import pandas as pd
import requests
import shapely
from pyproj import Transformer
from shapely.geometry import mapping, shape

HERE = Path(__file__).resolve().parent
CACHE = HERE / "cache"
WFS = "https://data.geopf.fr/wfs/ows"
REFERENCE = "https://www.insee.fr/fr/statistiques/fichier/7708995/reference_IRIS_geo2025.zip"
CENSUS = "https://api.insee.fr/melodi/file/DS_RP_{}_IRIS_2023/PARQUET"
POST = "https://data.laposte.fr/data-fair/api/v1/datasets/laposte-hexasmal/raw"
GRID = ("https://www.data.gouv.fr/api/1/datasets/revenus-pauvrete-et-niveau-de-vie-donnees-carroyees-2019-et-2021-"
        "dispositif-fichier-localise-social-et-fiscal-filosofi/")
LARGEST = 30_000
AREA_ID = re.compile(r"FR\d[\dAB]\d{3}(\d{2}(\d{2})?)?")
DEPARTMENT = dict(zip(
    "01 02 03 04 05 06 07 08 09 10 11 12 13 14 15 16 17 18 19 2A 2B 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 43 44 45 46 47 48 "
    "49 50 51 52 53 54 55 56 57 58 59 60 61 62 63 64 65 66 67 68 69 70 71 72 73 74 75 76 77 78 79 80 81 82 83 84 85 86 87 88 89 90 91 92 93 94 95".split(),
    "Ain|Aisne|Allier|Alpes-de-Haute-Provence|Hautes-Alpes|Alpes-Maritimes|Ardèche|Ardennes|Ariège|Aube|Aude|Aveyron|Bouches-du-Rhône|Calvados|Cantal|"
    "Charente|Charente-Maritime|Cher|Corrèze|Corse-du-Sud|Haute-Corse|Côte-d'Or|Côtes-d'Armor|Creuse|Dordogne|Doubs|Drôme|Eure|Eure-et-Loir|Finistère|"
    "Gard|Haute-Garonne|Gers|Gironde|Hérault|Ille-et-Vilaine|Indre|Indre-et-Loire|Isère|Jura|Landes|Loir-et-Cher|Loire|Haute-Loire|Loire-Atlantique|"
    "Loiret|Lot|Lot-et-Garonne|Lozère|Maine-et-Loire|Manche|Marne|Haute-Marne|Mayenne|Meurthe-et-Moselle|Meuse|Morbihan|Moselle|Nièvre|Nord|Oise|Orne|"
    "Pas-de-Calais|Puy-de-Dôme|Pyrénées-Atlantiques|Hautes-Pyrénées|Pyrénées-Orientales|Bas-Rhin|Haut-Rhin|Rhône|Haute-Saône|Saône-et-Loire|Sarthe|"
    "Savoie|Haute-Savoie|Paris|Seine-Maritime|Seine-et-Marne|Yvelines|Deux-Sèvres|Somme|Tarn|Tarn-et-Garonne|Var|Vaucluse|Vendée|Vienne|Haute-Vienne|"
    "Vosges|Yonne|Territoire de Belfort|Essonne|Hauts-de-Seine|Seine-Saint-Denis|Val-de-Marne|Val-d'Oise".split("|")))


def download(url: str, name: str) -> Path:
    """Resumes: INSEE's server drops long transfers."""
    path = CACHE / name
    if path.exists():
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_suffix(path.suffix + ".part")
    for attempt in range(40):
        have = part.stat().st_size if part.exists() else 0
        try:
            with requests.get(url, stream=True, timeout=(30, 30), headers={"Range": f"bytes={have}-"} if have else {}) as r:
                if r.status_code == 416:
                    break
                r.raise_for_status()
                with open(part, "ab" if r.status_code == 206 else "wb") as out:
                    for chunk in r.iter_content(1 << 20):
                        out.write(chunk)
            break
        except (requests.ConnectionError, requests.Timeout, requests.exceptions.ChunkedEncodingError):
            time.sleep(2)
    else:
        raise SystemExit(f"{name}: too many broken transfers")
    part.rename(path)
    return path


def census(table: str, where: str = "true") -> pd.DataFrame:
    """One of INSEE's census tables by IRIS, and by commune where undivided; France without overseas."""
    path = download(CENSUS.format(table), f"rp/{table}.parquet")
    return duckdb.sql(f"select * exclude (TIME_PERIOD, FREQ, OBS_STATUS) from '{path}' where GEO not like '97%' and {where}").df()


def resource(api: str, title: str) -> str:
    return next(r["url"] for r in requests.get(api, timeout=60).json()["resources"] if title in r["title"])


def grid() -> Path:
    path = CACHE / "grid2021.parquet"
    return path if path.exists() else download(resource(GRID, "met-3035_2021"), "grid2021.parquet")


def outlines() -> gpd.GeoDataFrame:
    path = CACHE / "iris.pkl"
    if path.exists():
        return pd.read_pickle(path)
    q = {"SERVICE": "WFS", "VERSION": "2.0.0", "REQUEST": "GetFeature", "TYPENAMES": "STATISTICALUNITS.IRIS:contours_iris", "COUNT": 2000,
         "SORTBY": "cleabs", "outputFormat": "application/json", "SRSNAME": "EPSG:2154"}
    total = requests.get(WFS, params=q | {"COUNT": 1}, timeout=120).json()["numberMatched"]

    def page(start: int) -> list[dict]:
        for attempt in range(6):
            try:
                return requests.get(WFS, params=q | {"STARTINDEX": start}, timeout=200).json()["features"]
            except (ValueError, KeyError, requests.RequestException):
                time.sleep(3 * attempt + 1)
        raise SystemExit(f"IRIS page {start} failed")
    with ThreadPoolExecutor(4) as pool:
        fs = [f for p in pool.map(page, range(0, total, 2000)) for f in p]
    g = gpd.GeoDataFrame([f["properties"] for f in fs], geometry=shapely.make_valid([shape(f["geometry"]) for f in fs]), crs=2154)
    if len(g) != total or g.code_iris.nunique() != total:
        raise SystemExit(f"{len(g)} of {total} IRIS")
    g.to_pickle(path)
    return g


def slug(s: str) -> str:
    s = "".join(c for c in unicodedata.normalize("NFD", s.lower()) if not unicodedata.combining(c))
    return re.sub(r"[^a-z]+", "_", s).strip("_")


def plain(label: str) -> str:
    """An IRIS label without its running number: "Recouvrance 2" and "Zone-Sud II"."""
    return re.sub(r"[\s-]+(\d+|I{1,3}|IV|V|VI{1,3})$", "", label.strip())


def main() -> None:
    with zipfile.ZipFile(download(REFERENCE, "reference_2025.zip")) as z:
        book = pd.ExcelFile(z.open(z.namelist()[0]))
    ref = book.parse(0, header=5, dtype=str).set_index("CODE_IRIS")
    above = book.parse(1, header=5, dtype=str)
    district = above[above.NIVGEO.str.startswith("GRAND")].drop_duplicates("CODGEO").set_index("CODGEO").LIBGEO.to_dict()
    commune = ref.drop_duplicates("DEPCOM").set_index("DEPCOM").LIBCOM.to_dict()

    c = census("POPULATION_PRINC", "AGE='_T' and SEX='_T' and IMMI='_T' and NATIONALITY_TYPE='_T' and HAR='_T'")
    people, trio = dict(zip(c.GEO, c.OBS_VALUE)), dict(zip(c.GEO, c.TRIRIS))
    if not 66_100_000 < sum(people.values()) < 66_200_000:
        raise SystemExit(f"{sum(people.values()):,.0f} residents")
    undivided = {k for k in people if len(k) == 5}
    size: Counter = Counter()
    for k, n in people.items():
        if len(k) == 9:
            size[k[:7]] += n

    # A commune may have several postal codes: its own line, before its hamlets'.
    post: dict[str, str] = {}
    with open(download(POST, "hexasmal.csv"), newline="", encoding="latin-1") as f:
        for r in sorted(csv.reader(f, delimiter=";"), key=lambda r: (r[4] != "", r[2])):
            post.setdefault(r[0], r[2])

    g = outlines()
    g = g[~g.code_insee.str.startswith("97")].to_crs(3035)
    unit: dict[str, str] = {}  # IRIS on the map -> area key
    lone = []
    for iris, com in zip(g.code_iris, g.code_insee):
        if com in undivided:
            unit[iris] = post.get(com) or ""
            if com not in post:
                lone.append(com)
        elif size[iris[:7]] > LARGEST and com[:2] != "75" and trio.get(iris):
            unit[iris] = f"{iris[:7]}\t{trio[iris]}"
        else:
            unit[iris] = iris[:7]
    # IRIS of a divided district that nobody lives in, or redrawn since the census: with the nearest that has a group.
    g["unit"] = g.code_iris.map(unit)
    for i in g.index[(g.unit.str.len() == 7) & g.code_iris.str[:7].map(lambda k: size[k] > LARGEST and k[:2] != "75")]:
        kin = g[(g.code_iris.str[:7] == g.code_iris[i][:7]) & g.unit.str.contains("\t")]
        g.loc[i, "unit"] = kin.unit[kin.distance(g.geometry[i]).idxmin()]
    for i in g.index[g.unit == ""]:
        kin = g[(g.code_insee.str[:2] == g.code_insee[i][:2]) & (g.unit.str.len() == 5)]
        g.loc[i, "unit"] = kin.unit[kin.distance(g.geometry[i]).idxmin()]
    print(f"{len(lone)} communes without a postal code of their own", file=sys.stderr)

    areas, ids, used = {}, {}, {}
    for u, q in g.groupby("unit"):
        if len(u) == 5:
            towns = {k: people[k] for k in set(q.code_insee)}
            la = max(towns, key=lambda k: (towns[k], k))
            a, name = f"FR{u}", f"{commune[la]} {u}"
        else:
            la = q.code_insee.iloc[0]
            a = f"FR{u}" if len(u) == 7 else f"FR{q.code_iris.min()}"
            name = district.get(u, "")
            if len(u) != 7 or not name or name.startswith(("Sans objet", "Grand Quartier", "Grand quartier")):
                top = max(q.code_iris, key=lambda k: (people.get(k, 0), k))
                name = plain(ref.LIB_IRIS.get(top) or commune[la])
                if name.lower() != commune[la].lower():
                    name = f"{commune[la]} – {name}"
        ids[u] = a
        areas[a] = {"name": name, "la": la}
    g["area"] = g.unit.map(ids)
    # A "Centre" says little in a list of the whole country: names found in several towns carry theirs.
    towns = defaultdict(set)
    for d in areas.values():
        towns[d["name"].lower()].add(d["la"])
    for d in areas.values():
        if len(towns[d["name"].lower()]) > 1 and d["name"].lower() != commune[d["la"]].lower():
            d["name"] = f"{commune[d['la']]} – {d['name']}"
    twice = Counter((d["la"], d["name"]) for d in areas.values())
    for a, d in areas.items():
        if twice[d["la"], d["name"]] > 1:
            d["name"] += f" ({int(a[7:9])}{'-' + str(int(a[9:])) if a[9:] else ''})"
    if not all(AREA_ID.fullmatch(a) for a in areas) or len(areas) != g.unit.nunique():
        raise SystemExit("unexpected area ids")

    shapes = {a: shapely.union_all(q.geometry.values, grid_size=.01) for a, q in g.groupby("area")}
    for a, s in shapes.items():
        areas[a]["area_m2"] = round(s.area)
    order = sorted(shapes)
    flat = gpd.GeoDataFrame({"id": order}, geometry=[shapes[a] for a in order], crs=3035)
    flat.to_pickle(CACHE / "areas.pkl")
    slim = shapely.coverage_simplify(flat.geometry.values, 10)
    if not all(s.area for s in slim):
        raise SystemExit("an area vanished in the simplification")
    to_wgs = Transformer.from_crs(3035, 4326, always_xy=True).transform
    (CACHE / "fr_raw.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": {"deso": a},  # `deso`: the shared fetchers' name for an area id
         "geometry": mapping(shapely.set_precision(shapely.transform(s, to_wgs, interleaved=False), 1e-6))} for a, s in zip(order, slim)]}))

    units = {}
    for iris, com, a in zip(g.code_iris, g.code_insee, g["area"]):
        units[com if com in undivided else iris] = a
    for k in people:
        if k not in units:  # an IRIS redrawn since the census
            units[k] = ids[k[:7]]
    (CACHE / "units.json").write_text(json.dumps(units))
    cells = duckdb.sql(f"select idcar_200m, ind from '{grid()}'").fetchall()
    points = [[int(m[2]) + 100, int(m[1]) + 100, n] for i, n in cells if (m := re.fullmatch(r"CRS3035RES200mN(\d+)E(\d+)", i))]
    if not 62_000_000 < sum(p[2] for p in points) < 67_000_000:
        raise SystemExit(f"{sum(p[2] for p in points):,.0f} residents on the grid")
    (CACHE / "residents.json").write_text(json.dumps(points))

    dump = lambda p, d: (HERE / p).write_text(json.dumps(d, ensure_ascii=False, indent=1, sort_keys=True) + "\n")  # noqa: E731
    # A postal code can cross a department's border: the area goes where its largest commune is.
    la = sorted({d["la"] for d in areas.values()})
    dump("areas.json", areas)
    dump("authorities.json", {k: commune[k] for k in la})
    dump("regions.json", sorted(({"id": "fr_" + slug(n), "name": n, "authorities": [k for k in la if k[:2] == d]} for d, n in DEPARTMENT.items()),
                                key=lambda r: r["id"]))
    print(f"{len(areas)} areas ({Counter(len(a) for a in areas)}), {len(DEPARTMENT)} regions", file=sys.stderr)


if __name__ == "__main__":
    main()
