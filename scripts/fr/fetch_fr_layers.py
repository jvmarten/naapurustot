#!/usr/bin/env python3
"""France's service and environment layers, per area.

Where a source covers every country, the Swedish fetcher in scripts/se/ does the work and
this file points it at the French areas and files; the fetchers' docstrings hold the methods.

  osm      osm_fr.json      service counts from the OSM extract (fetch_se_osm.py)
  water    water_fr.json    resident-weighted distance to water (fetch_se_water_proximity.py)
  stops    stops_fr.json    stops in the timetables of 400 networks, as the national access point
                            gathers them (transport.data.gouv.fr, Licence Ouverte 2.0). Regional
                            files repeat the towns' own, each with its own coordinates for a stop:
                            one stop is counted per 15 m square
  schools  schools_fr.json  schools, collèges and lycées, public and private: the Ministry of
                            Education's directory (Licence Ouverte 2.0)
  air      air_fr.json      FMI SILAM (fetch_se_air_quality.py)
  canopy   canopy_fr.json   Copernicus Tree Cover Density (fetch_se_canopy.py)
  light    light_fr.json    NASA VIIRS Black Marble 2024 (fetch_se_light.py)

`osm`, `water`, `stops` and `schools` need cache/fr_raw.geojson; the rest need
public/data/fr_areas.geojson, so build it first with `build_fr_geojson.py --base`.

Usage: python scripts/fr/fetch_fr_layers.py <layer> [france-latest.osm.pbf]
       the file for osm and water; download.openstreetmap.fr/extracts/europe/france/metropole-latest.osm.pbf
"""

from __future__ import annotations

import csv
import json
import subprocess
import sys
from collections import Counter

import numpy as np
from fetch_fr_boundaries import CACHE, HERE, download

ROOT = HERE.parent.parent
RAW = CACHE / "fr_raw.geojson"
GEOJSON = ROOT / "public" / "data" / "fr_areas.geojson"
GRID = "insee_filosofi_200m_2021"
sys.path[:0] = [str(HERE.parent / "se"), str(HERE.parent)]

STOPS = "https://static.data.gouv.fr/resources/arrets-de-transport-en-france/20260113-104155/gtfs-stops-france-export-2026-01-13.csv"
SCHOOLS = ("https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets/fr-en-annuaire-education/exports/csv?select=identifiant_de_l_etablissement,"
           "nom_etablissement,type_etablissement,statut_public_prive,latitude,longitude,code_commune,etat,ecole_maternelle,ecole_elementaire")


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
    m.RAW, m.OUT = RAW, HERE / "osm_fr.json"
    m.main()
    write("osm_fr.json", json.loads(m.OUT.read_text()) | {"source": "OpenStreetMap contributors (ODbL), France extract"})


def water() -> None:
    import fetch_se_water_proximity as m
    from pyproj import Transformer
    m.to_3006 = Transformer.from_crs("EPSG:4326", "EPSG:3035", always_xy=True).transform
    small, geometries = filtered("water", "nwr/natural=water,coastline"), m.water_geometries
    m.water_geometries = lambda _: geometries(small)
    m.population_grid = lambda: [tuple(c) for c in json.loads((CACHE / "residents.json").read_text()) if c[2] > 0]
    m.RAW, m.OUT, m.GRID_LAYER = RAW, HERE / "water_fr.json", GRID
    m.main()
    write("water_fr.json", json.loads(m.OUT.read_text()) | {
        "source": "OpenStreetMap (natural=water ≥ 1 ha, natural=coastline) + INSEE's residents by 200 m square 2021"})


def count(lon, lat, limit: float) -> Counter:
    from fetch_fr_stats import Places
    at = Places()
    return Counter(at.ids[i] for i in at.at(lon, lat, limit).tolist() if i >= 0)


def stops() -> None:
    import pandas as pd
    from pyproj import Transformer
    d = pd.read_csv(download(STOPS, "stops.csv"), usecols=["stop_lat", "stop_lon", "location_type"], dtype=str)
    d = d[~d.location_type.isin(["1", "2", "3", "4"])]  # stations, entrances, nodes
    lon, lat = (pd.to_numeric(d[c], errors="coerce").values for c in ("stop_lon", "stop_lat"))
    here = (lon > -6) & (lon < 10) & (lat > 41) & (lat < 52)
    lon, lat = lon[here], lat[here]
    x, y = Transformer.from_crs(4326, 3035, always_xy=True).transform(lon, lat)
    _, first = np.unique(np.stack([x // 15, y // 15]), axis=1, return_index=True)
    n = count(lon[first], lat[first], 50)  # farther is over the border
    print(f"{len(lon):,} rows, {len(first):,} stops, {sum(n.values()):,} in {len(n)} areas", file=sys.stderr)
    if sum(n.values()) < 220_000:
        raise SystemExit("not the whole country")
    write("stops_fr.json", {"source": "transport.data.gouv.fr (Licence Ouverte 2.0)", "version": "2026-01-13", "counts": n})


def schools() -> None:
    with open(download(SCHOOLS, "schools.csv"), newline="", encoding="utf-8-sig") as f:
        rows = [r for r in csv.DictReader(f, delimiter=";") if r["type_etablissement"] in ("Ecole", "Collège", "Lycée") and r["code_commune"][:2] not in ("97", "98")]
    at = [r for r in rows if r["latitude"]]
    n = count([float(r["longitude"]) for r in at], [float(r["latitude"]) for r in at], 500)
    print(f"{len(rows):,} schools, {sum(n.values()):,} in {len(n)} areas", file=sys.stderr)
    if len(rows) < 58_000 or sum(n.values()) < .99 * len(rows):
        raise SystemExit("schools are missing")
    write("schools_fr.json", {"source": "Ministry of Education, Annuaire de l'éducation (Licence Ouverte 2.0)", "counts": n})


def air() -> None:
    import fetch_se_air_quality as m
    m.GEOJSON, m.OUT, m.SWEDEN_BBOX = GEOJSON, HERE / "air_fr.json", "-5.5,41.0,10.0,51.5"
    m.main()


def canopy() -> None:
    import fetch_se_canopy as m
    m.GEOJSON, m.OUT = GEOJSON, HERE / "canopy_fr.json"
    m.main()


def light() -> None:
    import fetch_se_light as m
    m.SE_GEOJSON, m.OUT, m.CACHE = GEOJSON, HERE / "light_fr.json", CACHE / "viirs_h5"
    m.TILES = [(17, 4), (18, 4), (17, 3), (18, 3)]  # 10 °W to 10 °E, 40-60 °N
    m.main()


LAYERS = {f.__name__: f for f in (osm, water, stops, schools, air, canopy, light)}

if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] not in LAYERS:
        raise SystemExit(__doc__)
    name = sys.argv.pop(1)  # the Swedish scripts read their file from argv[1]
    LAYERS[name]()
