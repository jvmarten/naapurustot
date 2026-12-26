#!/usr/bin/env python3
"""British and Northern Irish area boundaries, names and regions.

One unit per nation, each its statistics office's own and of about the same size: England and
Wales' **Middle layer Super Output Areas** of 2021 (E02 / W02, 7,264), Scotland's **Intermediate
Zones** of 2022 (S02, 1,334), Northern Ireland's **Super Data Zones** of 2021 (N21, 850). The
area id is the official code; the four never collide.

Regions are what people call the counties: England's ceremonial counties (the City of London
with Greater London), Wales' eight preserved counties, Scotland's 32 council areas and Northern
Ireland's 11 districts. A local authority goes whole to the county most of it lies in.

Outputs
  cache/uk_raw.geojson    areas, WGS84 (git-ignored)
  cache/residents.json    [[x, y, residents], ...] in the British National Grid: output areas
                          (England and Wales at a point inside, Scotland at the population-weighted
                          centre) and Northern Ireland's Data Zones (population-weighted centre)
  cache/output_areas.json {output area: area}, for tables published by output area only
  areas.json              {id: {name, la, area_m2}}
  authorities.json        {code: name}, the 361 local authorities of 2024
  regions.json            98 regions with their local authorities

Sources (all Open Government Licence v3.0 unless said)
  ONS Open Geography: output areas 2021 (20 m, clipped to the coast), lookups.
  House of Commons Library: names of the English and Welsh areas (Open Parliament Licence v3.0).
  National Records of Scotland / Scottish Government: Intermediate Zones and output areas 2022.
  NISRA: Data Zones 2021 and their centres.
  Ordnance Survey Boundary-Line: ceremonial and preserved counties.
  Residents: Census 2021 (ONS, NISRA) and Scotland's Census 2022 (NRS).

Usage: python scripts/uk/fetch_uk_boundaries.py
"""

from __future__ import annotations

import csv
import io
import json
import re
import sys
import time
import unicodedata
import zipfile
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import geopandas as gpd
import requests
import shapely
from pyproj import Transformer
from shapely.geometry import mapping, shape

HERE = Path(__file__).resolve().parent
CACHE = HERE / "cache"
ONS = "https://services1.arcgis.com/ESMARspQHYMw9BZ9/arcgis/rest/services"
SCOT = "https://maps.gov.scot/server/rest/services"
NAMES = "https://houseofcommonslibrary.github.io/msoanames/MSOA-Names-2.3.csv"
NI_ZONES = "https://www.nisra.gov.uk/files/nisra/publications/geography-dz2021-geojson.zip"
NI_CENTRES = "https://www.nisra.gov.uk/system/files/statistics/geography-census-2021-population-weighted-centroids-csv.zip"
COUNTIES = "https://api.os.uk/downloads/v1/products/BoundaryLine/downloads?area=GB&format=ESRI%C2%AE+Shapefile&redirect"
COUNT = {"E": 6856, "W": 408, "S": 1334, "N": 850}
AREA_ID = re.compile(r"(E02|W02|S02|N21)\d{6}")


def download(url: str, name: str) -> Path:
    path = CACHE / name
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        with requests.get(url, stream=True, timeout=900) as r:
            r.raise_for_status()
            part = path.with_suffix(".part")
            with open(part, "wb") as out:
                for chunk in r.iter_content(1 << 20):
                    out.write(chunk)
        part.rename(path)
    return path


def layer(url: str, name: str, fields: str, oid: str, geometry: bool = True, step: int = 2000) -> list[dict]:
    """Every feature of an ArcGIS layer in the British National Grid, cached and complete."""
    path = CACHE / f"{name}.json"
    if path.exists():
        return json.loads(path.read_text())
    total = requests.get(f"{url}/query", params={"where": "1=1", "returnCountOnly": "true", "f": "json"}, timeout=120).json()["count"]

    def page(offset: int) -> list[dict]:
        q = {"where": "1=1", "outFields": fields, "orderByFields": oid, "outSR": 27700, "resultOffset": offset,
             "resultRecordCount": step, "returnGeometry": str(geometry).lower(), "f": "geojson" if geometry else "json"}
        for attempt in range(4):
            r = requests.get(f"{url}/query", params=q, timeout=600)
            try:
                d = r.json()
            except ValueError:  # an error page
                d = {}
            if "features" in d:
                return [{"p": f.get("properties") or f.get("attributes"), "g": f.get("geometry")} for f in d["features"]]
            time.sleep(2 ** attempt)
        raise SystemExit(f"{name}: page {offset} failed")

    # The server may cap a page below what was asked for.
    first = page(0)
    step = min(step, len(first))
    with ThreadPoolExecutor(4) as pool:
        out = first + [f for page_ in pool.map(page, range(step, total, step)) for f in page_]
    if len(out) != total:
        raise SystemExit(f"{name}: got {len(out)} of {total}")
    path.write_text(json.dumps(out))
    return out


def census(table: str, level: str) -> list[dict]:
    """One of the ONS's 2021 census tables, from Nomis' bulk files."""
    z = zipfile.ZipFile(download(f"https://www.nomisweb.co.uk/output/census/2021/census2021-{table}.zip", f"nomis/{table}.zip"))
    name = next(n for n in z.namelist() if n.endswith(f"-{level}.csv"))
    return list(csv.DictReader(io.TextIOWrapper(z.open(name), "utf-8-sig")))


def slug(s: str) -> str:
    s = "".join(c for c in unicodedata.normalize("NFD", s.lower()) if not unicodedata.combining(c))
    return re.sub(r"[^a-z]+", "_", s.replace("&", "and")).strip("_")


def ni_residents() -> list[dict]:
    import openpyxl
    book = openpyxl.load_workbook(download("https://www.nisra.gov.uk/system/files/statistics/census-2021-ms-a01.xlsx", "ni/a01.xlsx"), read_only=True)
    rows = [r for r in book["DZ"].iter_rows(values_only=True)]
    head = next(i for i, r in enumerate(rows) if r[0] == "Geography")
    return [dict(zip(rows[head], r)) for r in rows[head + 1:] if r[1]]


def counties() -> gpd.GeoDataFrame:
    folder = CACHE / "bdline"
    if not list(folder.glob("*.shp")):
        with zipfile.ZipFile(download(COUNTIES, "bdline.zip")) as z:
            folder.mkdir(exist_ok=True)
            for n in z.namelist():
                if "ceremonial-counties" in n:
                    (folder / Path(n).name).write_bytes(z.read(n))
        (CACHE / "bdline.zip").unlink()
    return gpd.read_file(next(folder.glob("*.shp")))


def main() -> None:
    CACHE.mkdir(exist_ok=True)
    areas: dict[str, dict] = {}
    shapes: dict[str, object] = {}
    residents: list[list[float]] = []
    parts: dict[str, str] = {}  # output area -> area
    authorities: dict[str, str] = {}

    # England and Wales, out of output areas.
    people = {r["geography code"]: int(r["Residence type: Total; measures: Value"]) for r in census("ts001", "oa")}
    up = {f["p"]["OA21CD"]: f["p"]["MSOA21CD"] for f in layer(f"{ONS}/OA_LSOA_MSOA_EW_DEC_2021_LU_v3/FeatureServer/0", "ew_lookup", "OA21CD,MSOA21CD", "ObjectId", geometry=False)}
    pieces = defaultdict(list)
    for f in layer(f"{ONS}/OA_2021_EW_BGC_V2_RUC/FeatureServer/0", "ew_oa", "OA21CD", "FID"):
        oa, g = f["p"]["OA21CD"], shapely.make_valid(shape(f["g"]))
        pieces[up[oa]].append(g)
        parts[oa] = up[oa]
        p = g.representative_point()
        residents.append([round(p.x), round(p.y), people[oa]])
    if len(parts) != 188880 or set(parts) != set(people):
        raise SystemExit(f"{len(parts)} output areas, {len(people)} with residents")
    names = {r["msoa21cd"]: r["msoa21hclnm"].strip() for r in csv.DictReader(io.StringIO(requests.get(NAMES, timeout=120).content.decode("utf-8-sig")))}
    la = {}
    for f in layer(f"{ONS}/MSOA21_WD24_LAD24_EW_LU_v2/FeatureServer/0", "ew_la", "MSOA21CD,LAD24CD,LAD24NM", "ObjectId", geometry=False):
        la[f["p"]["MSOA21CD"]] = f["p"]["LAD24CD"]
        authorities[f["p"]["LAD24CD"]] = f["p"]["LAD24NM"]
    for a, gs in pieces.items():
        shapes[a] = shapely.union_all(gs, grid_size=.01)
        areas[a] = {"name": names[a], "la": la[a]}

    # Scotland.
    for f in layer(f"{SCOT}/ScotGov/StatisticalUnits/MapServer/12", "s_iz", "izcode,izname", "objectid", step=100):
        shapes[f["p"]["izcode"]] = shapely.make_valid(shape(f["g"]))
        areas[f["p"]["izcode"]] = {"name": f["p"]["izname"].strip()}
    zones = [a for a in areas if a[0] == "S"]
    tree, council = shapely.STRtree([shapes[a] for a in zones]), defaultdict(Counter)
    for f in layer(f"{SCOT}/NRS/Census2022/MapServer/2", "s_oa", "code,popcount,council,easting,northing", "objectid", step=1000):
        p = f["p"]
        at = shapely.Point(int(p["easting"]), int(p["northing"]))
        a = zones[tree.nearest(at)]
        if shapes[a].distance(at) > 300:
            raise SystemExit(f"{p['code']} is in no zone")
        parts[p["code"]] = a
        council[a][p["council"]] += 1
        residents.append([int(p["easting"]), int(p["northing"]), int(p["popcount"])])
    for a in zones:
        areas[a]["la"] = council[a].most_common(1)[0][0]

    # Northern Ireland, out of Data Zones.
    with zipfile.ZipFile(download(NI_ZONES, "ni_zones.zip")) as z:
        zone = gpd.read_file(io.BytesIO(z.read(next(n for n in z.namelist() if n.endswith("json"))))).to_crs(27700)
    with zipfile.ZipFile(download(NI_CENTRES, "ni_centres.zip")) as z:
        centre = {n: list(csv.DictReader(io.TextIOWrapper(z.open(n), "utf-8-sig"))) for n in z.namelist() if n.endswith(".csv")}
    people = {r["Geography Code"]: int(r["All usual residents"]) for r in ni_residents()}
    for z_, g in zone.groupby("SDZ2021_cd"):
        r = g.iloc[0]
        shapes[z_] = shapely.union_all(shapely.make_valid(g.geometry.values))
        areas[z_] = {"name": r["SDZ2021_nm"].replace("_", " "), "la": r["LGD2014_cd"]}
        authorities[r["LGD2014_cd"]] = r["LGD2014_nm"]
    irish = Transformer.from_crs(29902, 27700, always_xy=True).transform
    for r in next(v for k, v in centre.items() if k.endswith("centroids-data-zone.csv")):
        x, y = irish(float(r["X"]), float(r["Y"]))
        residents.append([round(x), round(y), people[r["DZ2021_code"]]])
    for r in zone.itertuples():
        parts[r.DZ2021_cd] = r.SDZ2021_cd

    if Counter(a[0] for a in areas) != COUNT or not all(AREA_ID.fullmatch(a) for a in areas):
        raise SystemExit(f"unexpected areas: {Counter(a[0] for a in areas)}")
    if not 66_800_000 < sum(r[2] for r in residents) < 67_100_000:  # 59.60 + 5.44 + 1.90 million
        raise SystemExit(f"{sum(r[2] for r in residents):,} residents")

    # Scotland's council names, and the county each authority lies in.
    for f in layer(f"{ONS}/Local_Authority_Districts_December_2024_Boundaries_UK_BGC/FeatureServer/0", "la", "LAD24CD,LAD24NM", "FID", geometry=False):
        authorities.setdefault(f["p"]["LAD24CD"], f["p"]["LAD24NM"])
    order = sorted(areas)
    for a in order:
        areas[a]["area_m2"] = round(shapes[a].area)
    county, tree = counties(), None
    tree, inside = shapely.STRtree(county.geometry.values), defaultdict(Counter)
    for a in order:
        if a[0] in "EW":
            inside[areas[a]["la"]][county["NAME"][tree.nearest(shapes[a].representative_point())]] += 1
    regions: dict[str, dict] = {}
    used = sorted({d["la"] for d in areas.values()})
    for c in used:
        name = inside[c].most_common(1)[0][0] if c in inside else authorities[c]
        name = {"City and County of the City of London": "Greater London", "Tyne & Wear": "Tyne and Wear", "Durham": "County Durham"}.get(name, name)
        regions.setdefault(name, {"id": "uk_" + slug(name), "name": name, "authorities": []})["authorities"].append(c)
    if len(used) != 361 or len(regions) != 98 or len({r["id"] for r in regions.values()}) != 98:
        raise SystemExit(f"{len(used)} local authorities, {len(regions)} regions")
    # Areas of one name in one authority get the end of their code.
    twice = Counter((d["la"], d["name"]) for d in areas.values())
    for a, d in areas.items():
        if twice[d["la"], d["name"]] > 1:
            d["name"] += f" ({int(a[-4:])})"

    # Ten metres off the outline drops most of its points and keeps shared borders shared.
    to_wgs = Transformer.from_crs(27700, 4326, always_xy=True).transform
    out = []
    for nation in ("EW", "S", "N"):
        ids = [a for a in order if a[0] in nation]
        slim = shapely.coverage_simplify([shapes[a] for a in ids], 10)
        if not all(g.area for g in slim):
            raise SystemExit("an area vanished in the simplification")
        for a, g in zip(ids, slim):
            g = shapely.set_precision(shapely.transform(g, to_wgs, interleaved=False), 1e-6)
            out.append({"type": "Feature", "properties": {"deso": a}, "geometry": mapping(g)})  # `deso`: the shared fetchers' name for an area id
    (CACHE / "uk_raw.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": out}))
    (CACHE / "residents.json").write_text(json.dumps(residents))
    (CACHE / "output_areas.json").write_text(json.dumps(parts))
    dump = lambda p, d: (HERE / p).write_text(json.dumps(d, ensure_ascii=False, indent=1, sort_keys=True) + "\n")  # noqa: E731
    dump("areas.json", areas)
    dump("authorities.json", {c: authorities[c] for c in used})
    dump("regions.json", sorted(regions.values(), key=lambda r: r["id"]))
    print(f"{len(areas)} areas, {len(used)} local authorities, {len(regions)} regions", file=sys.stderr)

if __name__ == "__main__":
    main()
