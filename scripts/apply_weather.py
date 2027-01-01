#!/usr/bin/env python3
"""Write scripts/weather.json into the nine committed build inputs, in place.

Full rebuilds (prepare_data.py, build_se_geojson.py, build_se_regso.py, build_no_geojson.py,
build_nl_geojson.py, build_ie_geojson.py, build_uk_geojson.py, build_es_geojson.py, build_fr_geojson.py) write the same two keys with the same function; those need caches that are not committed.

Usage: python scripts/apply_weather.py   then npm run build:data
"""
from __future__ import annotations

import json
from pathlib import Path

from weather_props import WEATHER_KEYS, load_weather, weather_props

DATA = Path(__file__).resolve().parent.parent / "public" / "data"
# How each file is serialised, so that nothing but the new keys changes.
COMPACT = {"ensure_ascii": False, "separators": (",", ":")}
FILES = {"metro_neighborhoods.geojson": {}, "se_deso.geojson": COMPACT, "se_regso.geojson": COMPACT, "no_tracts.geojson": COMPACT,
         "nl_wijken.geojson": COMPACT, "ie_eds.geojson": COMPACT, "uk_areas.geojson": COMPACT,
         "es_areas.geojson": COMPACT, "fr_areas.geojson": COMPACT}


def main() -> None:
    values = load_weather()
    for file, style in FILES.items():
        path = DATA / file
        raw = path.read_text(encoding="utf-8")
        fc = json.loads(raw)
        if json.dumps(fc, **style) != raw.rstrip("\n"):
            raise SystemExit(f"{file}: not written in the style expected; it would change throughout")
        for f in fc["features"]:
            old = {k: v for k, v in f["properties"].items() if k not in WEATHER_KEYS}
            new = weather_props(values, old["pno"])
            # A rebuild adds walkability last, once every area is known.
            last = {k: old.pop(k) for k in ("walkability_index",) if style and k in old}
            f["properties"] = {**old, **new, **last}
        path.write_text(json.dumps(fc, **style) + raw[len(raw.rstrip("\n")):], encoding="utf-8")
        n = sum(f["properties"]["weather_score"] is not None for f in fc["features"])
        print(f"{file}: {n} of {len(fc['features'])}")


if __name__ == "__main__":
    main()
