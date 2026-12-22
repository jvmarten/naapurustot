#!/usr/bin/env python3
"""
Tree-height tiles for the profile page's Aurinko tab (src/components/profile/explorer/shade/).

Source: HSY's land cover (maanpeite 2024), the same measured `korkeus_ka_m` (mean canopy
height per polygon, laser scanning) scripts/fetch_hsy_canopy.py ships for central Helsinki,
here for the whole capital region (Helsinki, Espoo, Vantaa, Kauniainen). Open data, no key.
kartta.hsy.fi sends no CORS header, so a browser cannot ask it; hence the prebuilt tiles.
Elsewhere in Finland the tab asks Luke's forest inventory live.

Output: public/data/canopy_tiles/<x>_<y>.webp  Web Mercator z14, 512 px (~2.4 m a pixel),
                                               lossless grey = height * 5 (0.2 m steps, 0 = no tree)
        src/data/canopy_tiles.json             the tiles that exist, as {y: [[x0, x1], ...]}

A tile is written only where HSY answers for it, so a missing tile means "ask Luke", never
"no trees". Nothing is written unless every request succeeded. NOT part of build:data.

    python scripts/fetch_canopy_tiles.py        # ~12 min, needs Pillow
"""
from __future__ import annotations

import gzip
import json
import math
import shutil
import time
import urllib.parse
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

from PIL import Image, ImageDraw

WFS = "https://kartta.hsy.fi/geoserver/wfs"
BANDS = ("2_10m", "10_15m", "15_20m", "yli20m")
Z, PX = 14, 512
META = 2  # ask 2 x 2 tiles at a time
# Helsinki, Espoo, Vantaa and Kauniainen with their islands (west, south, east, north).
BBOX = (24.50, 59.95, 25.26, 60.41)
HALF = 20037508.342789244
TILE = 2 * HALF / 2**Z
PAGE = 20000
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "data" / "canopy_tiles"
MANIFEST = ROOT / "src" / "data" / "canopy_tiles.json"


def tile_of(lon: float, lat: float) -> tuple[int, int]:
    n = 2**Z
    return int((lon + 180) / 360 * n), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)


def get(params: dict) -> dict:
    url = f"{WFS}?{urllib.parse.urlencode(params)}"
    for attempt in range(6):
        try:
            req = urllib.request.Request(url, headers={"Accept-Encoding": "gzip"})
            with urllib.request.urlopen(req, timeout=45) as r:
                body = r.read()
                return json.loads(gzip.decompress(body) if r.headers.get("Content-Encoding") == "gzip" else body)
        except Exception as exc:  # noqa: BLE001 - transient; the last one is raised
            if attempt == 5:
                raise RuntimeError(f"HSY failed: {exc}") from exc
            time.sleep(2**attempt)
    raise AssertionError


def polygons(x: int, y: int) -> list[tuple[float, float, list]]:
    """Every canopy polygon touching the metatile, as (area, height, rings in EPSG:3857)."""
    w, n = -HALF + x * TILE, HALF - y * TILE
    out = []
    for band in BANDS:
        start = 0
        while True:
            d = get({
                "service": "WFS", "version": "2.0.0", "request": "GetFeature", "outputFormat": "application/json",
                "typeNames": f"asuminen_ja_maankaytto:maanpeite_puusto_{band}_2024", "srsName": "EPSG:3857",
                "count": PAGE, "startIndex": start, "propertyName": "korkeus_ka_m,p_ala_m2,geom",
                "BBOX": f"{w},{n - META * TILE},{w + META * TILE},{n},urn:ogc:def:crs:EPSG::3857",
            })
            for f in d["features"]:
                h, g = f["properties"].get("korkeus_ka_m"), f["geometry"]
                if not g or not isinstance(h, (int, float)) or h <= 0:
                    continue
                for poly in [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]:
                    out.append((f["properties"].get("p_ala_m2") or 0, h, poly))
            start += len(d["features"])
            if len(d["features"]) < PAGE:
                break
    return out


def render(xy: tuple[int, int]) -> dict[tuple[int, int], Image.Image]:
    x, y = xy
    polys = polygons(x, y)
    if not polys:
        return {}
    size = PX * META
    img = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(img)
    w, n, k = -HALF + x * TILE, HALF - y * TILE, PX / TILE
    # Largest first: a patch standing in another's clearing is drawn after the clearing.
    for _, h, rings in sorted(polys, key=lambda p: -p[0]):
        for i, ring in enumerate(rings):
            pts = [((p[0] - w) * k, (n - p[1]) * k) for p in ring]
            if len(pts) > 2:
                draw.polygon(pts, fill=0 if i else min(255, round(h) * 5))
    out = {}
    for dx in range(META):
        for dy in range(META):
            t = img.crop((dx * PX, dy * PX, (dx + 1) * PX, (dy + 1) * PX))
            if t.getbbox():
                out[(x + dx, y + dy)] = t
    return out


def main() -> None:
    x0, y0 = tile_of(BBOX[0], BBOX[3])
    x1, y1 = tile_of(BBOX[2], BBOX[1])
    metas = [(x, y) for x in range(x0, x1 + 1, META) for y in range(y0, y1 + 1, META)]
    tiles: dict[tuple[int, int], Image.Image] = {}
    with ThreadPoolExecutor(8) as pool:
        for i, part in enumerate(as_completed([pool.submit(render, m) for m in metas]), 1):
            tiles.update(part.result())
            if i % 20 == 0:
                print(f"{i}/{len(metas)} metatiles, {len(tiles)} tiles", flush=True)
    if len(tiles) < 300:
        raise SystemExit(f"only {len(tiles)} tiles: refusing to write")
    shutil.rmtree(OUT, ignore_errors=True)
    OUT.mkdir(parents=True)
    rows: dict[int, list[list[int]]] = defaultdict(list)
    for (x, y), img in sorted(tiles.items(), key=lambda t: (t[0][1], t[0][0])):
        img.save(OUT / f"{x}_{y}.webp", lossless=True, method=6)
        if rows[y] and rows[y][-1][1] == x - 1:
            rows[y][-1][1] = x
        else:
            rows[y].append([x, x])
    MANIFEST.write_text(json.dumps({str(y): r for y, r in sorted(rows.items())}, separators=(",", ":")) + "\n")
    size = sum(p.stat().st_size for p in OUT.iterdir())
    print(f"{len(tiles)} tiles, {size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
