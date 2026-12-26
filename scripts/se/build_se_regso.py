#!/usr/bin/env python3
"""Build public/data/se_regso.geojson — Sweden's larger areas, the level its map opens on.

One feature per RegSO 2025 area made of several DeSOs (1,665; regso.py says why the other
1,698 need none). scripts/lib/country-files.mjs puts them together with the DeSOs that are
a RegSO by themselves, giving SCB's 3,363 RegSOs; se_deso.geojson stays the finer level.

Where each figure comes from, by how it can be known for a larger area:
  SCB's tables, new buildings, history   SCB's own RegSO figures (fetch_se_regso.py)
  election                               the parts' apportioned votes, summed (fetch_se_election.py)
  service, school and charger counts     summed: a point lies in exactly one DeSO
  canopy, night light, noise             means over ground, so the parts' means weighted by
                                         their area (the shore-clipped polygons they were
                                         measured on)
  air quality                            a 5–10 km model grid, weighted the same way
  water distance, transit reachability   means over residents, so weighted by residents
  crime, rent, prices and the other      the kommun's or city district's figure, as on a
  municipal figures                      DeSO; the district is the one holding most of the area
  school grades                          the mean of the parts that have a school
  weather                                read at the larger area's own home point
  walkability                            its standing among Finland's postal areas, the same yardstick
A part with no value is left out of a weighted mean; with none at all the figure is null.

Geometry is the committed DeSOs dissolved on their shared arcs, so both levels draw the
same shoreline and the larger area's border runs exactly along the smaller ones'.

Usage: python scripts/se/build_se_regso.py   (after build_se_geojson.py or any apply_se_*.py)
"""

from __future__ import annotations

import json
import math
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

from shapely.geometry import shape

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from build_se_geojson import (  # noqa: E402
    OSM_SERVICES, OUT as DESO_GEOJSON, ROOT, add_walkability, crime_props, election_props, extra2_props, finnish_areas,
    extra_props, history_props, later_props, light_props, load, origin_props, round_coords, scb_props, services, transit_props,
)
from regso import regso_members  # noqa: E402
from weather_props import load_weather, weather_props  # noqa: E402

OUT = ROOT / "public" / "data" / "se_regso.geojson"


def dissolve(features: list[dict]) -> dict[str, dict]:
    """{regso: geometry}: the DeSO polygons merged on their shared arcs."""
    with tempfile.TemporaryDirectory() as tmp:
        t = Path(tmp)
        (t / "deso.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": [
            {"type": "Feature", "properties": {"r": f["properties"]["regso"]}, "geometry": f["geometry"]}
            for f in features]}))
        run = lambda cmd: subprocess.run(cmd, shell=True, check=True, cwd=ROOT)  # noqa: E731
        run(f'npx -y -p topojson-server geo2topo deso="{t}/deso.geojson" > "{t}/q.json"')
        run(f'npx -y -p topojson-client topomerge regso=deso -k "d.properties.r" < "{t}/q.json" > "{t}/m.json"')
        run(f'npx -y -p topojson-client topo2geo regso="{t}/r.geojson" < "{t}/m.json"')
        return {f["id"]: f["geometry"] for f in json.loads((t / "r.geojson").read_text())["features"]}


def weighted(values: dict, weights: dict[str, float], parts: list[str], decimals: int):
    """Weighted mean of the parts that have a value; None when none has."""
    have = [(values[d], weights[d]) for d in parts if values.get(d) is not None]
    w = sum(x for _, x in have)
    return round(sum(v * x for v, x in have) / w, decimals) if w > 0 else None


def weighted_history(history: dict, weights: dict[str, float], parts: list[str]):
    """The yearly series, for the years every part has."""
    series = [dict(history[d]) for d in parts if history.get(d)]
    if len(series) != len(parts):
        return None
    years = sorted(set.intersection(*(set(s) for s in series)))
    w = [weights[d] for d in parts]
    return [[y, round(sum(s[y] * x for s, x in zip(series, w)) / sum(w), 1)] for y in years] or None


def main() -> None:
    members = regso_members()
    names = load("regso_2025.json")
    own = load("scb_regso.json")
    scb = own["tables"]
    deso = json.loads(DESO_GEOJSON.read_text())["features"]
    by_code = {f["properties"]["pno"]: f["properties"] for f in deso}

    ground = {}
    for f in deso:
        g = shape(f["geometry"])
        ground[f["properties"]["pno"]] = g.area * math.cos(math.radians(g.centroid.y))
    residents = {c: p["he_vakiy"] or 0 for c, p in by_code.items()}

    def lift(values: dict, weights: dict, decimals: int) -> dict:
        return {r: weighted(values, weights, ds, decimals) for r, ds in members.items()}

    def count(per_deso: dict) -> dict:
        return {r: sum(per_deso.get(d, 0) for d in ds) for r, ds in members.items()}

    osm = {k: count(v) for k, v in load("osm_deso.json")["counts"].items()}
    schools = count(load("schools_deso.json")["counts"])
    air = lift(load("air_quality_deso.json")["values"], ground, 1)
    water = {r: None if v is None else int(round(v / 10) * 10)
             for r, v in lift(load("water_proximity_deso.json")["values"], residents, 3).items()}
    c = load("canopy_deso.json")
    canopy = {"values": lift(c["values"], ground, 1),
              "history": {r: weighted_history(c["history"], ground, ds) for r, ds in members.items()}}
    noise = {"values": lift(load("noise_deso.json")["values"], ground, 1)}
    light = {"values": lift(load("light_deso.json")["values"], ground, 2)}
    transit = {"values": lift(load("transit_deso.json")["values"], residents, 1)}
    grades = {"values": lift(load("school_grades_deso.json")["values"], dict.fromkeys(by_code, 1), 1)}
    extra = {**load("extra_layers.json"), "new_buildings": {"deso": own["new_buildings"]}}
    crime, layers = load("crime_kommun.json"), load("kommun_layers.json")
    election, history = load("election_regso.json"), load("history_regso.json")
    weather = load_weather()

    origin = json.loads((ROOT / "scripts" / "origin.json").read_text())["se"]

    district_of = {}
    deso_district = load("deso_district.json")
    for r, ds in members.items():
        share = Counter()
        for d in ds:
            if d in deso_district:
                share[deso_district[d]] += ground[d]
        if share:
            district_of[r] = share.most_common(1)[0][0]

    geoms = dissolve([f for f in deso if f["properties"]["regso"] in members])
    if set(geoms) != set(members):
        raise SystemExit("dissolved geometry and RegSO list disagree")

    features = []
    for r, ds in members.items():
        first = by_code[ds[0]]
        geom = {"type": geoms[r]["type"], "coordinates": round_coords(geoms[r]["coordinates"])}
        pt = shape(geom).representative_point()
        props = {
            "pno": r, "nimi": names[r]["name"], "namn": names[r]["name"],
            "kunta": first["kunta"], "municipality": first["municipality"], "city": first["city"],
            "regso": r, "lat": round(pt.y, 5), "lon": round(pt.x, 5),
            **scb_props(scb, r),
        }
        for key, density, n in OSM_SERVICES:
            props.update(services({key: osm[key][r]}, key, props["pinta_ala"], density, n))
        props.update(services({"school": schools[r]}, "school", props["pinta_ala"], "school_density", "school_count"))
        props["air_quality_index"] = air[r]
        props["water_proximity_m"] = water[r]
        props.update(crime_props(crime, district_of, r))
        props.update(extra_props(scb["households"]["data"][r], scb["building_age"]["data"][r], canopy, osm,
                                 props["pinta_ala"], r))
        props.update(election_props(election, r))
        props.update(later_props(layers, noise, district_of, r))
        props.update(extra2_props(extra, grades, r))
        props.update(light_props(light, r))
        props.update(transit_props(transit, r))
        props.update(history_props(history, r))
        props.update(origin_props(origin, r))
        props.update(weather_props(weather, r))
        features.append({"type": "Feature", "properties": props, "geometry": geom})

    add_walkability(features, finnish_areas())
    if list(features[0]["properties"]) != list(deso[0]["properties"]):
        raise SystemExit("the two levels carry different properties")
    OUT.write_text(json.dumps({"type": "FeatureCollection", "features": features},
                              ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"wrote {OUT} ({len(features)} features, {OUT.stat().st_size / 1e6:.1f} MB)", file=sys.stderr)


if __name__ == "__main__":
    main()
