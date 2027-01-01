#!/usr/bin/env python3
"""Spain's service, environment and election layers, per area.

Where a source covers every country, the Swedish fetcher in scripts/se/ does the work and
this file points it at the Spanish areas and files; the fetchers' docstrings hold the methods.

  osm       osm_es.json       service counts from the OSM extract (fetch_se_osm.py), stops included:
                              Spain's own register of stops needs an account
  water     water_es.json     resident-weighted distance to water (fetch_se_water_proximity.py)
  schools   schools_es.json   schools on OpenStreetMap: the ministry's register has no coordinates
  air       air_es.json       FMI SILAM (fetch_se_air_quality.py); not the Canary Islands
  canopy    canopy_es.json    Copernicus Tree Cover Density (fetch_se_canopy.py); not the Canary
                              Islands
  light     light_es.json     NASA VIIRS Black Marble 2024 (fetch_se_light.py)
  election  election_es.json  general election of 23 July 2023 per census section: the Ministry of
                              the Interior's count, as mapaelectoral.es publishes it (CC BY 4.0;
                              the ministry's own files sit behind a bot check). Without the votes of
                              Spaniards living abroad. The election of 29 November 2026 had only
                              provisional results when this was fetched

`osm`, `water` and `schools` need cache/es_raw.geojson; the rest need public/data/es_areas.geojson, so build
it first with `build_es_geojson.py --base`.

Usage: python scripts/es/fetch_es_layers.py <layer> [file]
       file: the OSM extract for osm, water and schools (see fetch_es_boundaries.py)
"""

from __future__ import annotations

import csv
import json
import math
import subprocess
import sys
from collections import Counter, defaultdict

from fetch_es_boundaries import CACHE, HERE, download

ROOT = HERE.parent.parent
RAW = CACHE / "es_raw.geojson"
GEOJSON = ROOT / "public" / "data" / "es_areas.geojson"
GRID = "census_sections_2021_on_eurostat_grid"
sys.path[:0] = [str(HERE.parent / "se"), str(HERE.parent)]

VOTES = "https://datos.mapaelectoral.es/generales-2026/descargas/resultados_secciones_largo.csv"
NOT_PARTIES = {"tract_code", "censo", "blancos", "nulos", "candidaturas", "votantes", "eleccion", "mun_code", "OTROS"}


def write(name: str, data: dict) -> None:
    (HERE / name).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n")


def filtered(name: str, *tags: str) -> str:
    """The extract cut down to the tags a fetcher reads, and the nodes they need."""
    out = CACHE / f"{name}.osm.pbf"
    if not out.exists():
        subprocess.run(["osmium", "tags-filter", "-O", "-o", str(out), sys.argv[1], *tags], check=True)
    return str(out)


def osm() -> None:
    import fetch_se_osm as m
    small, collect = filtered(
        "services", "nwr/amenity=" + ",".join(sorted(m.HEALTHCARE_AMENITY | m.RESTAURANT_AMENITY | {"charging_station"})),
        "nwr/shop=" + ",".join(sorted(m.GROCERY_SHOP)), "nwr/healthcare", "n/railway=" + ",".join(sorted(m.TRANSIT_RAILWAY)),
        "n/highway=bus_stop", "w/highway=cycleway", "w/cycleway=lane,track", "w/bicycle=designated"), m.collect
    m.collect = lambda _: collect(small)  # the date still comes from the whole extract
    m.RAW, m.OUT = RAW, HERE / "osm_es.json"
    m.main()
    write("osm_es.json", json.loads(m.OUT.read_text()) | {"source": "OpenStreetMap contributors (ODbL), Spain extract"})


def water() -> None:
    import fetch_se_water_proximity as m
    from pyproj import Transformer
    m.to_3006 = Transformer.from_crs("EPSG:4326", "EPSG:3035", always_xy=True).transform
    small, geometries = filtered("water", "nwr/natural=water,coastline"), m.water_geometries
    m.water_geometries = lambda _: geometries(small)
    m.population_grid = lambda: [tuple(c) for c in json.loads((CACHE / "residents.json").read_text()) if c[2] > 0]
    m.RAW, m.OUT, m.GRID_LAYER = RAW, HERE / "water_es.json", GRID
    m.main()
    write("water_es.json", json.loads(m.OUT.read_text()) | {
        "source": "OpenStreetMap (natural=water ≥ 1 ha, natural=coastline) + residents by census section 2021, placed by Eurostat's 1 km grid"})


def schools() -> None:
    import osmium
    import pandas as pd
    import shapely
    from pyproj import Transformer
    small = filtered("schools", "nwr/amenity=school")
    points = []
    for o in osmium.FileProcessor(small).with_locations().with_areas().with_filter(osmium.filter.KeyFilter("amenity")):
        if o.tags.get("amenity") != "school":
            continue
        if o.is_node():
            points.append((o.lon, o.lat))
        elif o.is_area():
            ring = [(n.lon, n.lat) for n in next(iter(o.outer_rings()))]
            points.append((sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)))
    areas = pd.read_pickle(CACHE / "areas.pkl")
    xy = shapely.points(*Transformer.from_crs(4326, 3035, always_xy=True).transform(*zip(*points)))
    _, ai = shapely.STRtree(areas.geometry.values).query_nearest(xy, max_distance=200, all_matches=False)
    n = Counter(areas["id"].iloc[i] for i in ai.tolist())
    print(f"{len(points):,} schools, {sum(n.values()):,} in {len(n)} areas", file=sys.stderr)
    write("schools_es.json", {"source": "OpenStreetMap contributors (ODbL), Spain extract", "counts": n})


def mainland():
    """The build input without the Canary Islands, which FMI's air model and Copernicus' tree cover leave out."""
    fc = json.loads(GEOJSON.read_text())
    fc["features"] = [f for f in fc["features"] if f["properties"]["pno"][2:4] not in ("35", "38")]
    path = CACHE / "es_mainland.geojson"
    path.write_text(json.dumps(fc))
    return path


def air() -> None:
    import fetch_se_air_quality as m
    m.GEOJSON, m.OUT, m.SWEDEN_BBOX = mainland(), HERE / "air_es.json", "-10.0,35.0,5.0,44.5"
    m.main()


def canopy() -> None:
    import fetch_se_canopy as m
    m.GEOJSON, m.OUT = mainland(), HERE / "canopy_es.json"
    m.main()


def light() -> None:
    import fetch_se_light as m
    m.SE_GEOJSON, m.OUT, m.CACHE = GEOJSON, HERE / "light_es.json", CACHE / "viirs_h5"
    m.TILES = [(17, 4), (18, 4), (17, 5), (18, 5), (16, 6)]  # 10 °W to 10 °E, 30-50 °N; the Canary Islands
    m.main()


def election() -> None:
    at = json.loads((CACHE / "sections.json").read_text())
    with open(download(VOTES, "el_largo.csv"), newline="", encoding="utf-8") as f:
        rows = [r for r in csv.DictReader(f) if r["eleccion"] == "2023_07"]
    import pandas as pd
    import shapely
    from fetch_es_boundaries import sections
    # Sections of 2023: the code of 2021, or else the place the code has in 2024.
    new = {r["tract_code"] for r in rows} - set(at)
    areas = pd.read_pickle(CACHE / "areas.pkl")
    later = sections(2024)
    later = later[later.CUSEC.isin(new)]
    near = shapely.STRtree(areas.geometry.values).query_nearest(shapely.point_on_surface(later.geometry.values), all_matches=False)[1]
    at |= {s: areas["id"].iloc[i] for s, i in zip(later.CUSEC, near.tolist())}
    n: dict[str, Counter] = defaultdict(Counter)
    votes: dict[str, Counter] = defaultdict(Counter)
    lost = 0
    for r in rows:
        a = at.get(r["tract_code"])
        if a is None:
            lost += float(r["votantes"])
            continue
        n[a]["roll"] += float(r["censo"])
        n[a]["cast"] += float(r["votantes"])
        for p, v in r.items():
            if p not in NOT_PARTIES and v:
                votes[a][p] += float(v)
        votes[a]["others"] += float(r["OTROS"] or 0)
    total = sum((c for c in n.values()), Counter())
    print(f"{len(rows)} sections, turnout {total['cast'] / total['roll']:.2%}, {lost:,.0f} votes without a place", file=sys.stderr)
    # The ministry: 70.40 % of the 35.1 million living in Spain voted.
    if not .700 < total["cast"] / total["roll"] < .708 or lost > .002 * total["cast"]:
        raise SystemExit("not the election's result")
    out = {}
    for a, c in n.items():
        v = [x for x in votes[a].values() if x]
        if not c["roll"] or not v or c["cast"] > c["roll"]:
            continue
        s = sum(v)
        out[a] = {"turnout": round(c["cast"] / c["roll"] * 100, 1),
                  "diversity": round(-sum(x / s * math.log(x / s) for x in v) / math.log(len(v)), 3) if len(v) > 1 else 0}
    print(f"{len(out)} areas", file=sys.stderr)
    write("election_es.json", {"source": "Ministry of the Interior, general election 23 July 2023, via mapaelectoral.es (CC BY 4.0)", "values": out})


LAYERS = {f.__name__: f for f in (osm, water, schools, air, canopy, light, election)}

if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] not in LAYERS:
        raise SystemExit(__doc__)
    name = sys.argv.pop(1)  # the Swedish scripts read their file from argv[1]
    LAYERS[name]()
