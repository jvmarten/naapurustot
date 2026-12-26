#!/usr/bin/env python3
"""The United Kingdom's service, environment and register layers, per area.

Where a source covers every country, the Swedish fetcher in scripts/se/ does the work and
this file points it at the British areas and files; the fetchers' docstrings hold the methods.

  osm       osm_uk.json       service counts from the OSM extract (fetch_se_osm.py)
  water     water_uk.json     resident-weighted distance to water (fetch_se_water_proximity.py)
  air       air_uk.json       FMI SILAM (fetch_se_air_quality.py)
  canopy    canopy_uk.json    Copernicus Tree Cover Density (fetch_se_canopy.py)
  light     light_uk.json     NASA VIIRS Black Marble 2024 (fetch_se_light.py)
  stops     stops_uk.json     Great Britain's register of stops, NaPTAN (DfT, OGL v3.0): bus stops
                              and bays, railway and metro stations, ferry terminals. Northern
                              Ireland is not in it, and OpenStreetMap has a fifth of its stops, so
                              it has no figure
  register  register_uk.json  state-funded schools: England's Get Information about Schools (DfE),
                              Wales' maintained schools (Welsh Government), Scotland's school roll
                              (Scottish Government), all OGL v3.0. Northern Ireland's list is not
                              open to programs, so it has no figure
  election  election_uk.json  the general election of 4 July 2024 per constituency (UK Parliament,
                              Open Parliament Licence v3.0); an area takes the constituency most
                              of its residents live in

`osm`, `water`, `stops`, `register` and `election` need cache/uk_raw.geojson; the rest need
public/data/uk_areas.geojson, so build it first with `build_uk_geojson.py --base`.

Left out: noise (England's, Scotland's, Wales' and Northern Ireland's maps are separate files of
different years) and public transport journey times (the rail timetable needs an account).

Usage: python scripts/uk/fetch_uk_layers.py <layer> [file]
       file: the OSM extract for osm and water
             (download.openstreetmap.fr/extracts/europe/united_kingdom-latest.osm.pbf)
"""

from __future__ import annotations

import csv
import json
import math
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
import shapely
from fetch_uk_boundaries import CACHE, HERE, ONS, SCOT, layer
from fetch_uk_stats import Places, reg

ROOT = HERE.parent.parent
RAW = CACHE / "uk_raw.geojson"
GEOJSON = ROOT / "public" / "data" / "uk_areas.geojson"
GRID = "output_areas_2021_2022"
sys.path[:0] = [str(HERE.parent / "se"), str(HERE.parent)]

NAPTAN = "https://naptan.api.dft.gov.uk/v1/access-nodes?dataFormat=csv"
SCHOOLS_E = "https://ea-edubase-api-prod.azurewebsites.net/edubase/downloads/public/edubasealldata20261226.csv"
SCHOOLS_W = ("https://datamap.gov.wales/geoserver/ows?service=WFS&version=2.0.0&request=GetFeature"
             "&typeNames=geonode:maintained_schools_wg&outputFormat=application/json")
SCHOOLS_S = f"{SCOT}/ScotGov/UtilityGovernmental/MapServer/0"
RESULTS = "https://electionresults.parliament.uk/general-elections/6/candidacies.csv"
CONSTITUENCIES = f"{ONS}/Westminster_Parliamentary_Constituencies_July_2024_Boundaries_UK_BGC/FeatureServer/0"
STATE = {"Academies", "Local authority maintained schools", "Free Schools", "Special schools"}
NOT_STATE = {"Other independent special school", "Local authority nursery school"}


def write(name: str, data: dict) -> None:
    (HERE / name).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n")


def filtered(name: str, tags: set[tuple[str, str]], any_value: tuple[str, ...] = ()) -> str:
    """The extract cut down to the tags a fetcher reads (and the nodes they need): the whole
    kingdom does not fit in the memory a location index of every node takes."""
    import osmium
    out = CACHE / f"{name}.osm.pbf"
    if not out.exists():
        part = CACHE / f"{name}.part.osm.pbf"
        keys = {k for k, _ in tags} | set(any_value)
        with osmium.BackReferenceWriter(str(part), ref_src=sys.argv[1], overwrite=True) as w:
            # One pass, so the objects stay in the order the readers need.
            for obj in osmium.FileProcessor(sys.argv[1]).with_filter(osmium.filter.KeyFilter(*keys)):
                if any((t.k, t.v) in tags or t.k in any_value for t in obj.tags):
                    w.add(obj)
        part.rename(out)
    return str(out)


def osm() -> None:
    import fetch_se_osm as m
    tags = {("amenity", v) for v in m.HEALTHCARE_AMENITY | m.RESTAURANT_AMENITY | {"charging_station"}}
    tags |= {("shop", v) for v in m.GROCERY_SHOP} | {("railway", v) for v in m.TRANSIT_RAILWAY}
    tags |= {("highway", "cycleway"), ("cycleway", "lane"), ("cycleway", "track"), ("bicycle", "designated"), ("highway", "bus_stop")}
    small, collect = filtered("services", tags, ("healthcare",)), m.collect
    m.collect = lambda _: collect(small)  # the date still comes from the whole extract
    m.RAW, m.OUT = RAW, HERE / "osm_uk.json"
    m.main()
    write("osm_uk.json", json.loads(m.OUT.read_text()) | {"source": "OpenStreetMap contributors (ODbL), United Kingdom extract"})


def water() -> None:
    import fetch_se_water_proximity as m
    from pyproj import Transformer
    m.to_3006 = Transformer.from_crs("EPSG:4326", "EPSG:27700", always_xy=True).transform
    small, geometries = filtered("water", {("natural", "water"), ("natural", "coastline")}), m.water_geometries
    m.water_geometries = lambda _: geometries(small)
    m.population_grid = lambda: [tuple(c) for c in json.loads((CACHE / "residents.json").read_text()) if c[2] > 0]
    m.RAW, m.OUT, m.GRID_LAYER = RAW, HERE / "water_uk.json", GRID
    m.main()
    write("water_uk.json", json.loads(m.OUT.read_text()) | {
        "source": "OpenStreetMap (natural=water ≥ 1 ha, natural=coastline) + residents by output area, Census 2021 and 2022"})


def air() -> None:
    import fetch_se_air_quality as m
    m.GEOJSON, m.OUT, m.SWEDEN_BBOX = GEOJSON, HERE / "air_uk.json", "-9.0,49.5,2.5,61.2"
    m.main()


def canopy() -> None:
    import fetch_se_canopy as m
    m.GEOJSON, m.OUT = GEOJSON, HERE / "canopy_uk.json"
    m.main()


def light() -> None:
    import fetch_se_light as m
    m.SE_GEOJSON, m.OUT, m.CACHE = GEOJSON, HERE / "light_uk.json", CACHE / "viirs_h5"
    m.TILES = [(17, 3), (18, 3), (17, 4), (17, 2)]  # 10 °W to 10 °E, 50-60 °N; Lizard Point and Shetland
    m.main()


def count(at: Places, xy: list, limit: float) -> tuple[Counter, int]:
    who = at.holder(at.tree, shapely.points(np.array(xy, dtype=float)), limit)
    return Counter(at.codes[i] for i in who.tolist() if i >= 0), int((who < 0).sum())


def stops() -> None:
    at, xy = Places(), []
    with open(reg(NAPTAN, "naptan.csv"), newline="", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            # HAR and FLX are stretches of road and areas, not stops.
            if r["Status"] == "active" and r["StopType"] in ("BCT", "BCS", "BCQ", "RLY", "MET", "FER") and r["BusStopType"] not in ("HAR", "FLX") and r["Easting"]:
                xy.append((float(r["Easting"]), float(r["Northing"])))
    n, off = count(at, xy, 200)
    print(f"stops: {len(xy)}, {off} outside, {len(n)} areas", file=sys.stderr)
    if len(xy) < 330_000 or off > .01 * len(xy):
        raise SystemExit("not the whole register")
    n = Counter({a: v for a, v in n.items() if a[0] != "N"})
    write("stops_uk.json", {"source": "NaPTAN (Department for Transport, OGL v3.0), Great Britain",
                            "fetched": time.strftime("%Y-%m-%d"), "counts": n})


def register() -> None:
    at, out = Places(), {}
    with open(reg(SCHOOLS_E, "edubase.csv"), newline="", encoding="cp1252") as f:
        out["E"] = [(float(r["Easting"]), float(r["Northing"])) if r["Easting"] not in ("", "0") else None for r in csv.DictReader(f)
                    if r["EstablishmentStatus (name)"].startswith("Open") and r["EstablishmentTypeGroup (name)"] in STATE
                    and r["TypeOfEstablishment (name)"] not in NOT_STATE]
    out["W"] = [tuple(f["geometry"]["coordinates"]) if f["geometry"] else None for f in json.loads(reg(SCHOOLS_W, "w_schools.json").read_text())["features"]]
    out["S"] = [tuple(f["g"]["coordinates"]) if f["g"] else None for f in layer(SCHOOLS_S, "s_schools", "*", "objectid", step=1000)]
    n: Counter = Counter()
    for nation, xy in out.items():
        c, off = count(at, [p for p in xy if p], 500)
        if any(a[0] != nation for a in c):
            print(nation, "placed in another nation:", sum(v for a, v in c.items() if a[0] != nation), file=sys.stderr)
        print(f"schools {nation}: {len(xy)}, {off + xy.count(None)} without a place", file=sys.stderr)
        if len(xy) < {"E": 21_500, "W": 1_400, "S": 2_350}[nation] or off + xy.count(None) > .01 * len(xy):
            raise SystemExit("not the whole register")
        n += c
    write("register_uk.json", {"source": "DfE, Welsh Government, Scottish Government: state-funded schools (OGL v3.0)",
                               "fetched": time.strftime("%Y-%m-%d"), "active": {k: len(v) for k, v in out.items()}, "counts": {"school": n}})


def election() -> None:
    at = Places()
    seats: dict[str, dict] = {}
    votes: dict[str, Counter] = defaultdict(Counter)
    with open(reg(RESULTS, "candidacies.csv"), newline="", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            c = r["Constituency geographic code"]
            seats[c] = {"name": r["Constituency name"], "valid": int(r["Election valid vote count"]),
                        "cast": int(r["Election valid vote count"]) + int(r["Election invalid vote count"] or 0), "electorate": int(r["Electorate"])}
            votes[c][r["Main party name"] or "Independent"] += int(r["Candidate vote count"])
    out = {}
    for c, s in seats.items():
        v = [n for n in votes[c].values() if n]
        if sum(v) != s["valid"]:
            raise SystemExit(f"{s['name']}: the parties add up to {sum(v)}, not {s['valid']}")
        out[c] = {"turnout": round(s["cast"] / s["electorate"] * 100, 1), "diversity": round(-sum(n / s["valid"] * math.log(n / s["valid"]) for n in v) / math.log(len(v)), 3)}
    shapes = layer(CONSTITUENCIES, "pcon", "PCON24CD", "FID", step=50)
    codes, geoms = [f["p"]["PCON24CD"] for f in shapes], shapely.make_valid([shapely.geometry.shape(f["g"]) for f in shapes])
    if len(codes) != 650 or set(codes) != set(out):
        raise SystemExit(f"{len(codes)} constituencies, results for {len(out)}")
    seat = at.holder(shapely.STRtree(geoms), at.points)
    share: dict[str, Counter] = defaultdict(Counter)
    for a, c, n in zip(at.area.tolist(), seat.tolist(), at.n.tolist()):
        share[at.codes[a]][codes[c]] += n
    values = {}
    for a in at.codes:
        c = share[a].most_common(1)[0][0]
        values[a] = {"constituency": seats[c]["name"], **out[c]}
    split = sum(max(s.values()) / sum(s.values()) < .95 for s in share.values())
    print(f"{len(values)} areas, {split} with over 5 % of residents in another constituency", file=sys.stderr)
    write("election_uk.json", {"source": "UK Parliament, general election 4 July 2024 (Open Parliament Licence v3.0)", "values": values})


LAYERS = {f.__name__: f for f in (osm, water, air, canopy, light, stops, register, election)}

if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] not in LAYERS:
        raise SystemExit(__doc__)
    name = sys.argv.pop(1)  # the Swedish scripts read their file from argv[1]
    LAYERS[name]()
