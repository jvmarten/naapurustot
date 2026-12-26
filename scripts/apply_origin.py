#!/usr/bin/env python3
"""Write origin.json (fetch_origin.py) into the five committed build inputs, in place.

prepare_data.py, build_se_geojson.py, build_se_regso.py, build_no_geojson.py and
build_nl_geojson.py do the same
on a full rebuild; this uses their functions and puts the keys where they do.

Usage: python scripts/apply_origin.py, then npm run build:data
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = HERE.parent / "public" / "data"
sys.path[:0] = [str(HERE / "se"), str(HERE / "no"), str(HERE / "nl")]
import build_nl_geojson as nl  # noqa: E402
import build_no_geojson as no  # noqa: E402
import build_se_geojson as se  # noqa: E402

FI_KEYS = no.ORIGIN_KEYS


def patch(name: str, anchor: str, props_of, dump) -> None:
    path = DATA / name
    raw = path.read_text(encoding="utf-8")
    fc = json.loads(raw)
    if dump(fc) != raw:
        raise SystemExit(f"{name} is not formatted as expected; a rewrite would touch every line")
    for f in fc["features"]:
        old = {k: v for k, v in f["properties"].items() if not k.startswith("origin_")}
        if anchor not in old:
            raise SystemExit(f"{name} {old.get('pno')}: no {anchor} to place the shares after")
        new = {}
        for k, v in old.items():
            new[k] = v
            if k == anchor:
                new.update(props_of(old))
        f["properties"] = new
    path.write_text(dump(fc), encoding="utf-8")
    n = len(fc["features"])
    for k in new:
        if k.startswith("origin_"):
            print(f"{name} {k}: {sum(f['properties'][k] is not None for f in fc['features'])} of {n}")


def main() -> None:
    origin = json.loads((HERE / "origin.json").read_text())
    fi = origin["fi"]["areas"]

    def finnish(p: dict) -> dict:
        a = fi.get(str(p.get("kunta") or "").zfill(3), {})
        return {k: a.get(k.removeprefix("origin_").removesuffix("_pct")) for k in FI_KEYS}

    def compact(d: dict) -> str:
        return json.dumps(d, ensure_ascii=False, separators=(",", ":")) + "\n"

    patch("metro_neighborhoods.geojson", "foreign_language_est_pct", finnish, lambda d: json.dumps(d) + "\n")
    for name in ("se_deso.geojson", "se_regso.geojson"):
        patch(name, se.HISTORY_KEYS[-1], lambda p: se.origin_props(origin["se"], p["pno"]), compact)
    patch("no_tracts.geojson", "foreign_background_pct", lambda p: no.origin_props(origin["no"], p["pno"]), compact)
    patch("nl_wijken.geojson", "foreign_background_pct", lambda p: nl.origin_props(origin["nl"], p["pno"]), compact)


if __name__ == "__main__":
    main()
