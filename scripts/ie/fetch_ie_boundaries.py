#!/usr/bin/env python3
"""Irish area boundaries, names and regions.

The Irish unit is the CSO's **Electoral Division** of 2022 (3,420): the level at which the
census and the income statistics are published. The area id is `ED` and the CSO's own number
(the first one where the CSO merged several), e.g. ED268104. The four divisions the CSO cut in
two (in Dundalk and Cork) share a number, so their halves end in A and B.

Outputs
  cache/ie_raw.geojson    divisions, WGS84 (git-ignored)
  cache/residents.json    [[x, y, residents], ...] in Irish Transverse Mercator: the 18,919 small
                          areas' residents, each spread over the populated 1 km grid cells whose
                          centre is inside it (a rural small area covers several)
  divisions.json          {id: {name, la, lea, guid, area_m2}}
  authorities.json        {code: name}, the 31 local authorities
  regions.json            the 26 counties with their local authorities

Sources
  Polygons: Tailte Éireann / CSO, National Statistical Boundaries 2022, 20 m version (CC BY 4.0). They stop
      at the shore, so they need no clipping.
  Population grid: CSO, 1 km, Census 2022 (CC BY 4.0); cells under six residents count as one.
  Names and residents: CSO PxStat, Census 2022 (CC BY 4.0).

Usage: python scripts/ie/fetch_ie_boundaries.py
"""

from __future__ import annotations

import json
import re
import sys
import unicodedata
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests
import shapely
from pyproj import Transformer
from shapely.geometry import shape

HERE = Path(__file__).resolve().parent
CACHE = HERE / "cache"
SERVICE = "https://services-eu1.arcgis.com/BuS9rtTsYEV5C0xh/arcgis/rest/services"
PXSTAT = "https://ws.cso.ie/public/api.restful/PxStat.Data.Cube_API.ReadDataset/{}/JSON-stat/2.0/en"
DIVISIONS, SMALL_AREAS = 3420, 18919

# The boundary file's county code -> local authority. The cities and counties merged in 2014
# (Limerick, Waterford, Tipperary) still have two codes there.
AUTHORITIES = {
    "01": "Carlow", "02": "Dublin City", "03": "South Dublin", "04": "Fingal", "05": "Dún Laoghaire-Rathdown",
    "06": "Kildare", "07": "Kilkenny", "08": "Laois", "09": "Longford", "10": "Louth", "11": "Meath", "12": "Offaly",
    "13": "Westmeath", "14": "Wexford", "15": "Wicklow", "16": "Clare", "17": "Cork City", "18": "Cork County",
    "19": "Kerry", "20": "Limerick", "21": "Limerick", "22": "Tipperary", "23": "Tipperary", "24": "Waterford",
    "25": "Waterford", "26": "Galway City", "27": "Galway County", "28": "Leitrim", "29": "Mayo", "30": "Roscommon",
    "31": "Sligo", "32": "Cavan", "33": "Donegal", "34": "Monaghan",
}
COUNTY = {"Dublin City": "Dublin", "South Dublin": "Dublin", "Fingal": "Dublin", "Dún Laoghaire-Rathdown": "Dublin",
          "Cork City": "Cork", "Cork County": "Cork", "Galway City": "Galway", "Galway County": "Galway"}


def fold(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", s.lower()) if not unicodedata.combining(c))


def pxstat(table: str) -> dict:
    """A PxStat table (JSON-stat), cached."""
    path = CACHE / f"{table}.json"
    if not path.exists():
        CACHE.mkdir(exist_ok=True)
        r = requests.get(PXSTAT.format(table), timeout=600)
        r.raise_for_status()
        path.write_text(json.dumps(r.json(), ensure_ascii=False))
    return json.loads(path.read_text())


class Table:
    """Cells of a PxStat table by category code, one per dimension in the table's order."""

    def __init__(self, name: str) -> None:
        d = pxstat(name)
        self.ids, self.value, self.updated = d["id"], d["value"], d.get("updated", "")[:10]
        self.labels = [d["dimension"][k]["category"]["label"] for k in self.ids]
        self.pos = []
        for k in self.ids:
            ix = d["dimension"][k]["category"]["index"]
            self.pos.append({c: i for i, c in enumerate(ix)} if isinstance(ix, list) else ix)
        self.size = d["size"]

    def __call__(self, *codes: str):
        i = 0
        for size, pos, c in zip(self.size, self.pos, codes, strict=True):
            i = i * size + pos[c]
        return self.value[i] if isinstance(self.value, list) else self.value.get(str(i))


def layer(name: str, number: int, fields: str) -> list[dict]:
    """Every feature of a layer, in the Irish grid (EPSG:2157) as published."""
    path = CACHE / f"{name}.json"
    if path.exists():
        return json.loads(path.read_text())
    url, out = f"{SERVICE}/{name}/FeatureServer/{number}/query", []
    total = requests.get(url, params={"where": "1=1", "returnCountOnly": "true", "f": "json"}, timeout=120).json()["count"]

    def page(offset: int) -> list[dict]:
        r = requests.get(url, params={"where": "1=1", "outFields": fields, "orderByFields": "OBJECTID", "outSR": 2157,
                                      "resultOffset": offset, "resultRecordCount": 1000, "f": "geojson"}, timeout=600)
        r.raise_for_status()
        return r.json()["features"]

    with ThreadPoolExecutor(3) as pool:
        for features in pool.map(page, range(0, total, 1000)):
            out += features
    if len({f["properties"]["OBJECTID"] for f in out}) != total:
        raise SystemExit(f"{name}: got {len(out)} of {total}")
    path.write_text(json.dumps(out))
    return out


def main() -> None:
    CACHE.mkdir(exist_ok=True)
    feats = layer("CSO_ELECTORAL_DIVISIONS_2022_Genralised_20m_view", 5,
                  "OBJECTID,ED_GUID,ED_ID_STR,COUNTY_CODE,CSO_LEA")
    if len(feats) != DIVISIONS:
        raise SystemExit(f"expected {DIVISIONS} divisions, got {len(feats)}")
    label = Table("SAP2022T1T2ED").labels[-1]
    times = Counter(f["properties"]["ED_ID_STR"].split("/")[0] for f in feats)
    codes = sorted(AUTHORITIES)
    la_code = {name: next(c for c in codes if AUTHORITIES[c] == name) for name in AUTHORITIES.values()}

    halves, seen = {}, Counter()
    for f in sorted(feats, key=lambda f: (f["properties"]["ED_ID_STR"].split("/")[0], f["properties"]["COUNTY_CODE"], f["properties"]["CSO_LEA"])):
        number = f["properties"]["ED_ID_STR"].split("/")[0]
        if times[number] > 1:
            halves[f["properties"]["ED_GUID"]] = "AB"[seen[number]]
            seen[number] += 1

    divisions, raw = {}, []
    to_wgs = Transformer.from_crs(2157, 4326, always_xy=True).transform
    for f in feats:
        p = f["properties"]
        number, la = p["ED_ID_STR"].split("/")[0], AUTHORITIES[p["COUNTY_CODE"]]
        area = f"ED{number}{halves.get(p['ED_GUID'], '')}"
        if area in divisions or not re.fullmatch(r"ED\d{6,7}[AB]?", area):
            raise SystemExit(f"unexpected division id {area}")
        name = label[p["ED_GUID"]].split(", ")[0]
        divisions[area] = {"name": re.sub(r"\s*/\s*", " / ", name), "la": la_code[la],
                           "lea": p["CSO_LEA"], "guid": p["ED_GUID"]}
        flat = shapely.make_valid(shape(f["geometry"]))
        divisions[area]["area_m2"] = round(flat.area)
        raw.append((area, flat))
    # Five metres off the outline drops most of its points and keeps shared borders shared.
    slim = shapely.coverage_simplify([g for _, g in raw], 5)  # tolerance: the root of the triangles removed
    if not all(slim[i].area for i in range(len(slim))):
        raise SystemExit("a division vanished in the simplification")
    raw = [(a, shapely.set_precision(shapely.transform(g, to_wgs, interleaved=False), 1e-6)) for (a, _), g in zip(raw, slim)]
    # Two divisions of one name in a local authority: tell them apart by the local electoral
    # area, and by number when that is the same too.
    nice = {fold(v.rsplit(", ", 1)[0]): v.rsplit(", ", 1)[0] for v in Table("CRP15").labels[-1].values()}
    twice = Counter((d["la"], d["name"]) for d in divisions.values())
    names = {a: f"{d['name']} ({nice.get(fold(d['lea']), d['lea'].title())})" for a, d in divisions.items() if twice[d["la"], d["name"]] > 1}
    again = Counter((divisions[a]["la"], n) for a, n in names.items())
    for a, n in names.items():
        divisions[a]["name"] = n if again[divisions[a]["la"], n] == 1 else f"{divisions[a]['name']} ({a[2:]})"

    regions: dict[str, dict] = {}
    for name, code in la_code.items():
        county = COUNTY.get(name, name)
        regions.setdefault(county, {"id": "ie_" + fold(county), "name": county, "authorities": []})["authorities"].append(code)
    if len(regions) != 26 or len(la_code) != 31:
        raise SystemExit("expected 26 counties and 31 local authorities")

    # Small areas: where the residents live, for the distances and the crime figures.
    pop = Table("SAP2022T1T2SA")
    at = pop.ids.index(next(k for k in pop.ids if len(pop.labels[pop.ids.index(k)]) > 10000))
    cells = [(shapely.centroid(shape(f["geometry"])), f["properties"]["Nominal_population"])
             for f in layer("grid_population_2022_view", 0, "OBJECTID,Nominal_population")]
    tree = shapely.STRtree([c for c, _ in cells])
    points, areas = [], 0
    for f in layer("SMALL_AREA_2022_Genralised_20m_view", small_layer(), "OBJECTID,SA_GUID_2022"):
        key = [None] * len(pop.ids)
        for i, labels in enumerate(pop.labels):
            key[i] = f["properties"]["SA_GUID_2022"] if i == at else ("B" if "B" in labels else "T" if "T" in labels else next(iter(labels)))
        areas += 1
        geom, n = shapely.make_valid(shape(f["geometry"])), pop(*key)
        inside = [cells[i] for i in tree.query(geom, predicate="contains")] or [(geom.representative_point(), 1)]
        total = sum(w for _, w in inside)
        points += [[round(c.x), round(c.y), round(n * w / total, 2)] for c, w in inside]
    if areas != SMALL_AREAS or not 5_100_000 < sum(p[2] for p in points) < 5_200_000:
        raise SystemExit(f"{areas} small areas, {sum(p[2] for p in points):,} residents")
    (CACHE / "residents.json").write_text(json.dumps(points))

    raw.sort(key=lambda r: r[0])
    out = [{"type": "Feature", "properties": {"deso": a}, "geometry": shapely.geometry.mapping(g)} for a, g in raw]
    (CACHE / "ie_raw.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": out}))  # `deso`: the shared fetchers' name for an area id
    dump = lambda p, d: (HERE / p).write_text(json.dumps(d, ensure_ascii=False, indent=1, sort_keys=True) + "\n")  # noqa: E731
    dump("divisions.json", divisions)
    dump("authorities.json", {c: n for n, c in la_code.items()})
    dump("regions.json", sorted(regions.values(), key=lambda r: r["id"]))
    print(f"{len(divisions)} divisions, {len(la_code)} local authorities, {len(regions)} counties", file=sys.stderr)


def small_layer() -> int:
    d = requests.get(f"{SERVICE}/SMALL_AREA_2022_Genralised_20m_view/FeatureServer", params={"f": "json"}, timeout=60).json()
    return d["layers"][0]["id"]


if __name__ == "__main__":
    main()
