#!/usr/bin/env python3
"""Build public/data/es_areas.geojson, Spain's counterpart of uk_areas.geojson.

One feature per area (8,131 municipalities, the largest of them divided: fetch_es_boundaries.py),
with simplified geometry, its province and the metrics from stats.json and the layer files. A
build:data INPUT only: it never ships in dist/. Also writes src/utils/regionsEs.ts and
region_outlines.geojson.

Levels. The area's own: everything but crime, which is recorded per municipality (towns over
20,000 residents) or for the rest of the province, and so `is_proxy` in data_sources.json.

Definitions follow INE. Where a key is shared with Finland, what differs is in the metric's note
(`note.es_*`), and a measure that is not comparable has its own colour stops. No figure is imputed.

Usage: python scripts/es/build_es_geojson.py [--base]
       --base  boundaries and statistics only, for the fetchers that need the polygons first
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from shapely.geometry import shape

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path[:0] = [str(HERE.parent / "se"), str(HERE.parent)]
from build_se_geojson import (  # noqa: E402
    OSM_SERVICES, add_walkability, finnish_areas, pct, ratio, round_coords, services, simplified_geometry, write_outlines,
)
from region_table import write_region_table  # noqa: E402
from weather_props import load_weather, weather_props  # noqa: E402

OUT = ROOT / "public" / "data" / "es_areas.geojson"
FEWEST = 20  # people or homes under a census share; below it the share is noise


def load(name: str):
    return json.loads((HERE / name).read_text())


def share(part: float | None, whole: float | None) -> float | None:
    return pct(part, whole) if part is not None and whole and whole >= FEWEST else None


def main() -> None:
    base = "--base" in sys.argv
    areas, authorities, regions, stats = load("areas.json"), load("authorities.json"), load("regions.json"), load("stats.json")
    region_of = {a: r["id"] for r in regions for a in r["authorities"]}
    if not base:
        osm, water, schools = load("osm_es.json")["counts"], load("water_es.json")["values"], load("schools_es.json")["counts"]
        air, canopy = load("air_es.json")["values"], load("canopy_es.json")
        light = load("light_es.json")["values"] if (HERE / "light_es.json").exists() else None
        election = load("election_es.json")["values"]

    weather = load_weather()
    geoms = simplified_geometry(HERE / "cache" / "es_raw.geojson")
    if set(geoms) != set(areas):
        raise SystemExit("simplified geometry and area list disagree")
    features = []
    for a in sorted(areas):
        d, c = areas[a], stats["core"][a]
        atlas, census = c.get("atlas") or {}, c.get("census") or {}
        crime = stats["crime"].get(d["la"]) or stats["crime"][d["la"][:2]]
        pop, land = c["pop"], d["area_m2"] / 1e6
        geom = geoms[a]
        pt = shape(geom).representative_point()
        r1 = lambda k: round(atlas[k], 1) if atlas.get(k) is not None else None  # noqa: B023, E731
        props = {
            "pno": a, "nimi": d["name"], "namn": d["name"], "kunta": d["la"], "municipality": authorities[d["la"]],
            "city": region_of[d["la"]], "lat": round(pt.y, 5), "lon": round(pt.x, 5), "vuosi": 2026,
            "pinta_ala": d["area_m2"],
            "he_vakiy": pop, "he_naiset": c["women"], "he_miehet": c["men"],
            "he_kika": r1("age"),
            "population_density": round(pop / land, 2),
            "elderly_ratio_pct": r1("old"),
            "gender_ratio": ratio(c["women"], c["men"]),
            "foreign_background_pct": pct(c["born_abroad"], pop),
            "avg_household_size": round(atlas["size"], 2) if atlas.get("size") is not None else None,
            "single_person_hh_pct": r1("single"),
            "household_income_eur": round(atlas["income"]) if atlas.get("income") is not None else None,
            "rental_price_sqm": c.get("rent"),
            "ownership_rate": share(census.get("owned"), census.get("tenure")),
            "rental_rate": share(census.get("rented"), census.get("tenure")),
            "higher_education_rate": share(census.get("edu_high"), census.get("adults")),
            "employment_rate": share(census.get("at_work"), census.get("adults")),
            "unemployment_rate": share(census["active"] - census["at_work"], census["active"]) if census.get("active") is not None else None,
            "population_history": c["history"],
            "violent_crime_rate": crime["violent"], "property_crime_rate": crime["property"], "crime_index": crime["all"],
            # The census's counts behind the rates, so a region is their sum and not a mean of means.
            # No pair for employment: it covers everyone aged 16 and over.
            "se_land": round(land, 4),
        }
        for k, v in (("se_edu", "adults"), ("se_edu3", "edu_high"), ("se_ten", "tenure"), ("se_own", "owned"), ("se_rent", "rented")):
            props[k] = round(census[v]) if census.get(v) is not None else None
        if not base:
            e = election.get(a)
            props["voter_turnout_pct"], props["party_diversity_index"] = (e["turnout"], e["diversity"]) if e else (None, None)
            for key, density, count in OSM_SERVICES:
                props.update(services({key: osm[key].get(a, 0)}, key, props["pinta_ala"], density, count))
            props.update(services({"ev": osm["ev"].get(a, 0)}, "ev", props["pinta_ala"], "ev_charging_density", None))
            props.update(services({"s": schools.get(a, 0)}, "s", props["pinta_ala"], "school_density", "school_count"))
            props["air_quality_index"] = air.get(a)
            props["water_proximity_m"] = water.get(a)
            props["tree_canopy_pct"] = canopy["values"].get(a)
            props["tree_canopy_history"] = canopy["history"].get(a)
            if light:  # needs a NASA Earthdata token (docs/SPAIN_EXPANSION.md, Left out)
                props["light_pollution"] = light.get(a)
            props.update(weather_props(weather, a))
        features.append({"type": "Feature", "properties": props,
                         "geometry": {"type": geom["type"], "coordinates": round_coords(geom["coordinates"])}})
    if not base:
        add_walkability(features, finnish_areas())
    write_region_table("es", "Spain's provinces with Ceuta and Melilla", "INE's municipalities and census sections", regions, features)
    write_outlines(features, HERE / "region_outlines.geojson")
    OUT.write_text(json.dumps({"type": "FeatureCollection", "features": features}, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"wrote {OUT} ({len(features)} features, {OUT.stat().st_size / 1e6:.1f} MB)", file=sys.stderr)
    skip = {"pno", "nimi", "namn", "kunta", "municipality", "city", "lat", "lon", "vuosi"}
    for k in features[0]["properties"]:
        v = sorted(f["properties"][k] for f in features if isinstance(f["properties"][k], (int, float)))
        if k in skip or not v:
            continue
        q = [v[round(p * (len(v) - 1))] for p in (0, .02, .1, .25, .5, .75, .9, .98, 1)]
        print(f"  {k:28} n={len(v):5} {q}", file=sys.stderr)


if __name__ == "__main__":
    main()
