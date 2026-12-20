#!/usr/bin/env python3
"""
Nearby services as POINTS, for the profile page's area explorer (Palvelut / Services).

Every point is a real, named place from its publisher; nothing is derived or estimated.

  OpenStreetMap (ODbL 1.0), one Overpass query per region bbox, classified locally:
    stop        highway=bus_stop; railway=tram_stop|station|halt
    shop        shop=supermarket|convenience
    school      amenity=school
    daycare     amenity=kindergarten
    health      amenity=hospital|clinic|doctors|dentist|pharmacy
    library     amenity=library
    playground  leisure=playground
  LIPAS (University of Jyväskylä, CC BY 4.0), all active Finnish sites, by type code:
    outdoor     < 1000       recreation areas and their services (lean-tos, campfire sites, ...)
    route       4400–4499    exercise and outdoor routes, ski tracks (drawn at the route's
                             midpoint, as fetch_lipas.py places them)
    sport       the rest, except 7xxx (maintenance buildings)

Output: a grid of small static shards, so a profile page fetches only the cells around
its area (and an area on a region border still sees its neighbours' services):
  public/data/services_shards/<row>_<col>.json  row = floor(lat / 0.1), col = floor(lon / 0.2)
      (about 11 × 11 km: Helsinki's densest cell is ~30 kB gzipped)
      {"c": [category, ...], "p": [[categoryIndex, lon×1e5, lat×1e5, name], ...]}
  src/data/services_manifest.json  snapshot date, cell size, per-cell and per-category counts

A partial national set is never written. Overpass reports a server-side timeout as
HTTP 200 with a `remark`; that, any failed category, or any failed LIPAS page aborts
the run before a single file is touched (see CLAUDE.md, "A partial national fetch must
never be written").

Network only — NOT part of `npm run build:data`. Usage:
    python scripts/fetch_services.py
    OVERPASS_URL=https://maps.mail.ru/osm/tools/overpass/api/interpreter python scripts/fetch_services.py
"""

import datetime as dt
import json
import math
import os
import shutil
import sys
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
SHARD_DIR = ROOT / "public" / "data" / "services_shards"
MANIFEST = ROOT / "src" / "data" / "services_manifest.json"
UA = {"User-Agent": "naapurustot.fi data pipeline (+https://naapurustot.fi)"}

OVERPASS_URLS = [u for u in [os.environ.get("OVERPASS_URL"),
                             "https://overpass-api.de/api/interpreter",
                             "https://maps.mail.ru/osm/tools/overpass/api/interpreter"] if u]
LIPAS_URL = "https://api.lipas.fi/v2/sports-sites"

CELL_LAT, CELL_LON = 0.1, 0.2
CATEGORIES = ["stop", "shop", "school", "daycare", "health", "library", "playground",
              "sport", "outdoor", "route"]

# One query per region bbox (the pipeline's 69 seutukunta boxes, regions_config.ALL_BBOXES)
# returns every OSM category at once; each element is classified here. A national
# single query is what public mirrors time out on.
OSM_FILTERS = [
    'node["highway"="bus_stop"]', 'node["railway"~"^(tram_stop|station|halt)$"]',
    'nwr["shop"~"^(supermarket|convenience)$"]',
    'nwr["amenity"~"^(school|kindergarten|hospital|clinic|doctors|dentist|pharmacy|library)$"]',
    'nwr["leisure"="playground"]',
]
OSM_CATEGORIES = ["stop", "shop", "school", "daycare", "health", "library", "playground"]
CACHE_DIR = ROOT / "scripts" / "cache" / "services"


def osm_category(tags: dict) -> str | None:
    a = tags.get("amenity")
    if tags.get("highway") == "bus_stop" or tags.get("railway") in ("tram_stop", "station", "halt"):
        return "stop"
    if tags.get("shop") in ("supermarket", "convenience"):
        return "shop"
    if a == "school":
        return "school"
    if a == "kindergarten":
        return "daycare"
    if a in ("hospital", "clinic", "doctors", "dentist", "pharmacy"):
        return "health"
    if a == "library":
        return "library"
    if tags.get("leisure") == "playground":
        return "playground"
    return None


def overpass_bbox(bbox: str) -> list:
    """One region's elements; cached per bbox so a rerun resumes rather than refetching."""
    cached = CACHE_DIR / f"osm_{bbox.replace(',', '_')}.json"
    if cached.exists():
        return json.loads(cached.read_text())
    q = "[out:json][timeout:300];(" + "".join(f"{f}({bbox});" for f in OSM_FILTERS) + ");out center qt;"
    last = None
    for attempt in range(4):
        for url in OVERPASS_URLS:
            try:
                r = requests.post(url, data={"data": q}, headers=UA, timeout=(30, 400))
                r.raise_for_status()
                data = r.json()
                if data.get("remark"):
                    raise RuntimeError(f"Overpass remark (truncated answer): {data['remark']}")
                els = data.get("elements", [])
                CACHE_DIR.mkdir(parents=True, exist_ok=True)
                cached.write_text(json.dumps(els))
                return els
            except Exception as e:  # noqa: BLE001 — retried, then fatal below
                last = e
                print(f"    {bbox}: {url} failed: {e}", flush=True)
        time.sleep(20 * (attempt + 1))
    raise RuntimeError(f"Overpass bbox {bbox} failed on every endpoint: {last} — refusing a partial set")


def osm() -> dict[str, list[tuple[float, float, str]]]:
    sys.path.insert(0, str(ROOT / "scripts"))
    from regions_config import ALL_BBOXES  # noqa: PLC0415
    out: dict[str, list] = {c: [] for c in OSM_CATEGORIES}
    seen = set()
    for i, bbox in enumerate(ALL_BBOXES, 1):
        els = overpass_bbox(bbox)
        print(f"  OSM {i}/{len(ALL_BBOXES)} {bbox}: {len(els)}", flush=True)
        for el in els:
            eid = (el.get("type"), el.get("id"))
            if eid in seen:  # the region boxes overlap
                continue
            seen.add(eid)
            tags = el.get("tags") or {}
            cat = osm_category(tags)
            lat = el.get("lat", (el.get("center") or {}).get("lat"))
            lon = el.get("lon", (el.get("center") or {}).get("lon"))
            if cat and lat is not None and lon is not None:
                out[cat].append((lon, lat, tags.get("name", "")))
    for c in OSM_CATEGORIES:
        if not out[c]:
            raise RuntimeError(f"OSM {c}: no elements nationally — refusing")
        print(f"  {c}: {len(out[c])}", flush=True)
    return out


def lipas_category(code: int) -> str | None:
    if code // 1000 == 7:
        return None
    if code < 1000:
        return "outdoor"
    if 4400 <= code < 4500:
        return "route"
    return "sport"


def lipas_point(item: dict) -> tuple[float, float] | None:
    feats = (((item.get("location") or {}).get("geometries") or {}).get("features")) or []
    if not feats:
        return None
    g = feats[0].get("geometry") or {}
    c, t = g.get("coordinates"), g.get("type")
    if t == "Point" and c:
        return c[0], c[1]
    if t == "LineString" and c:
        return c[len(c) // 2][0], c[len(c) // 2][1]
    if t == "Polygon" and c and c[0]:
        ring = c[0]
        return sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)
    return None


def lipas() -> dict[str, list[tuple[float, float, str]]]:
    cached = CACHE_DIR / "lipas.json"
    if cached.exists():
        return json.loads(cached.read_text())
    out: dict[str, list] = {"sport": [], "outdoor": [], "route": []}
    page, pages = 1, None
    while True:
        params = {"page-size": 100, "page": page, "statuses": "active"}
        for attempt in range(1, 6):
            try:
                r = requests.get(LIPAS_URL, params=params, headers=UA, timeout=60)
                r.raise_for_status()
                resp = r.json()
                break
            except Exception as e:  # noqa: BLE001
                if attempt == 5:
                    raise RuntimeError(f"LIPAS page {page}/{pages} failed: {e} — refusing a partial set") from e
                time.sleep(3 * attempt)
        if pages is None:
            pages = resp["pagination"]["total-pages"]
            print(f"  LIPAS: {resp['pagination']['total-items']} sites over {pages} pages", flush=True)
        for item in resp.get("items", []):
            cat = lipas_category(((item.get("type") or {}).get("type-code")) or 0)
            pt = lipas_point(item) if cat else None
            if pt:
                out[cat].append((pt[0], pt[1], item.get("name") or ""))
        if page >= pages:
            break
        page += 1
        time.sleep(0.05)
    for k, v in out.items():
        print(f"  {k}: {len(v)}", flush=True)
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cached.write_text(json.dumps(out))  # complete walks only: a failed page raised above
    return out


def cell_of(lon: float, lat: float) -> str:
    return f"{math.floor(lat / CELL_LAT)}_{math.floor(lon / CELL_LON)}"


def main() -> None:
    points = osm()
    points.update(lipas())

    cells: dict[str, list] = {}
    for ci, cat in enumerate(CATEGORIES):
        seen = set()
        for lon, lat, name in points[cat]:
            key = (round(lon * 1e5), round(lat * 1e5))
            if key in seen:  # a node and its stop_position twin, or a duplicated site
                continue
            seen.add(key)
            cells.setdefault(cell_of(lon, lat), []).append([ci, key[0], key[1], name])

    # Everything fetched: only now replace the previous set, all at once.
    if SHARD_DIR.exists():
        shutil.rmtree(SHARD_DIR)
    SHARD_DIR.mkdir(parents=True)
    for cid, pts in sorted(cells.items()):
        pts.sort(key=lambda p: (p[0], p[1], p[2], p[3]))
        (SHARD_DIR / f"{cid}.json").write_text(
            json.dumps({"c": CATEGORIES, "p": pts}, ensure_ascii=False, separators=(",", ":")) + "\n",
            encoding="utf-8")
    manifest = {
        "snapshot": dt.date.today().isoformat(),
        "cell": [CELL_LAT, CELL_LON],
        "shardPattern": "data/services_shards/{cell}.json",
        "categories": {c: sum(1 for pts in cells.values() for p in pts if p[0] == i)
                       for i, c in enumerate(CATEGORIES)},
        "cells": {cid: len(pts) for cid, pts in sorted(cells.items())},
    }
    MANIFEST.write_text(json.dumps(manifest, indent=1) + "\n", encoding="utf-8")
    print(f"Wrote {len(cells)} shards, {sum(manifest['categories'].values())} points", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001
        print(f"ERROR: {e}", file=sys.stderr)
        sys.exit(1)
