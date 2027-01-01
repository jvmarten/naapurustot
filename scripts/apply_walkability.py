#!/usr/bin/env python3
"""Write walkability_index into the committed GeoJSON files of the countries abroad.

The builders (se/build_se_geojson.py, se/build_se_regso.py, no/build_no_geojson.py, nl/build_nl_geojson.py, ie/build_ie_geojson.py, uk/build_uk_geojson.py, es/build_es_geojson.py, fr/build_fr_geojson.py) do the
same on a full rebuild, but need boundary caches that are not in git. This patches the
files in place with the same function. Run it after Finland's service densities change:
every country's walkability is a standing among Finland's postal areas.

Usage: python scripts/apply_walkability.py
"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "se"))
from build_se_geojson import add_walkability, finnish_areas  # noqa: E402

DATA = HERE.parent / "public" / "data"


def main() -> None:
    cohort = finnish_areas()
    for name in ("se_deso", "se_regso", "no_tracts", "nl_wijken", "ie_eds", "uk_areas", "es_areas", "fr_areas"):
        path = DATA / f"{name}.geojson"
        fc = json.loads(path.read_text())
        add_walkability(fc["features"], cohort)
        path.write_text(json.dumps(fc, ensure_ascii=False, separators=(",", ":")) + "\n")
        v = sorted(f["properties"]["walkability_index"] for f in fc["features"]
                   if f["properties"]["walkability_index"] is not None)
        print(f"{name}: {len(v)} areas, median {v[len(v) // 2]}, {v[0]}–{v[-1]}", file=sys.stderr)


if __name__ == "__main__":
    main()
