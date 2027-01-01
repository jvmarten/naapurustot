#!/usr/bin/env python3
"""Build public/data/fr_areas.geojson, France's counterpart of uk_areas.geojson.

One feature per area (INSEE's districts in divided communes, postal codes elsewhere:
fetch_fr_boundaries.py), with simplified geometry, its department and the metrics from stats.json
and the layer files. A build:data INPUT only: it never ships in dist/. Also writes
src/utils/regionsFr.ts and region_outlines.geojson.

Levels. The area's own: everything but the three that are published per commune (crime, rent,
the election), which are `is_proxy` in data_sources.json (countries.fr).

Definitions follow INSEE. Where a key is shared with Finland, what differs is in the metric's note
(`note.fr_*`), and a measure that is not comparable has its own colour stops. No figure is imputed.

Usage: python scripts/fr/build_fr_geojson.py [--base]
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

OUT = ROOT / "public" / "data" / "fr_areas.geojson"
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
        osm = load("osm_fr.json")["counts"] | {"transit": load("stops_fr.json")["counts"]}
        water, schools = load("water_fr.json")["values"], load("schools_fr.json")["counts"]
        air, canopy = load("air_fr.json")["values"], load("canopy_fr.json")
        light = load("light_fr.json")["values"] if (HERE / "light_fr.json").exists() else None

    weather = load_weather()
    geoms = simplified_geometry(HERE / "cache" / "fr_raw.geojson")
    if set(geoms) != set(areas):
        raise SystemExit("simplified geometry and area list disagree")
    features = []
    for a in sorted(areas):
        d, c = areas[a], stats["core"][a]
        crime, election = c["crime"] or {}, c["election"] or {}
        pop, land = c["pop"], d["area_m2"] / 1e6
        geom = geoms[a]
        pt = shape(geom).representative_point()
        props = {
            "pno": a, "nimi": d["name"], "namn": d["name"], "kunta": d["la"], "municipality": authorities[d["la"]],
            "city": region_of[d["la"]], "lat": round(pt.y, 5), "lon": round(pt.x, 5), "vuosi": 2023,
            "pinta_ala": d["area_m2"],
            "he_vakiy": round(pop), "he_naiset": round(c["women"]), "he_miehet": round(c["men"]),
            "population_density": round(pop / land, 2),
            "elderly_ratio_pct": share(c["age65"], pop),
            "gender_ratio": ratio(c["women"], c["men"]),
            "foreign_background_pct": share(c["immigrants"], pop),
            "te_taly": round(c["hh"]),
            "avg_household_size": ratio(c["hh_people"], c["hh"]),
            "single_person_hh_pct": share(c["hh_single"], c["hh"]),
            "families_with_children_pct": share(c["fam_children"], c["hh"]),
            "single_parent_hh_pct": share(c["hh_lone"], c["hh"]),
            "household_income_eur": c["income"],
            "property_price_sqm": c["price"],
            "house_price_change_pct": c["price_change"],
            "rental_price_sqm": c["rent"],
            "ownership_rate": share(c["owned"], c["homes"]),
            "rental_rate": share(c["rented"], c["homes"]),
            "detached_house_share": share(c["houses"], c["homes"]),
            "avg_construction_year": c["built"],
            "higher_education_rate": share(c["edu_high"], c["edu"]),
            "employment_rate": share(c["at_work"], c["adults"]),
            "unemployment_rate": share(c["jobless"], c["at_work"] + c["jobless"]),
            "violent_crime_rate": crime.get("violent"), "property_crime_rate": crime.get("property"), "crime_index": crime.get("all"),
            # Injury accidents a year per 1,000 residents, three years; a business district's few residents give no rate.
            "traffic_accident_rate": round(c["accidents"] / 3 / pop * 1000, 2) if pop >= 500 else None,
            "voter_turnout_pct": election.get("turnout"), "party_diversity_index": election.get("diversity"),
            # The census's counts behind the rates, so a region is their sum and not a mean of means.
            # No pair for employment: it covers ages 15 to 64.
            "se_edu": round(c["edu"]), "se_edu3": round(c["edu_high"]),
            "se_ten": round(c["homes"]), "se_own": round(c["owned"]), "se_rent": round(c["rented"]),
            "se_hus": round(c["homes"]), "se_smahus": round(c["houses"]),
            "se_land": round(land, 4),
        }
        if not base:
            for key, density, count in OSM_SERVICES:
                props.update(services({key: osm[key].get(a, 0)}, key, props["pinta_ala"], density, count))
            props.update(services({"ev": osm["ev"].get(a, 0)}, "ev", props["pinta_ala"], "ev_charging_density", None))
            props.update(services({"s": schools.get(a, 0)}, "s", props["pinta_ala"], "school_density", "school_count"))
            props["air_quality_index"] = air.get(a)
            props["water_proximity_m"] = water.get(a)
            props["tree_canopy_pct"] = canopy["values"].get(a)
            props["tree_canopy_history"] = canopy["history"].get(a)
            if light:  # needs a NASA Earthdata token (docs/FRANCE_EXPANSION.md, Left out)
                props["light_pollution"] = light.get(a)
            props.update(weather_props(weather, a))
        features.append({"type": "Feature", "properties": props,
                         "geometry": {"type": geom["type"], "coordinates": round_coords(geom["coordinates"])}})
    if not base:
        add_walkability(features, finnish_areas())
    write_region_table("fr", "Metropolitan France's departments", "INSEE's and IGN's IRIS", regions, features)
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
