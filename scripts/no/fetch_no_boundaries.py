#!/usr/bin/env python3
"""Norwegian area boundaries, names and regions.

The Norwegian unit is SSB's **delområde** (statistical tract, 1,547 of them): the finest
level SSB publishes household income at, and about the size of a postal-code area. SSB's
own code is used as the area id, unchanged: 8 digits ending in `00` (03010100 = Sentrum 1
in Oslo), kommune + tract. Tracts coded kommune+9900 are SSB's "Uoppgitt delområde"
(residents with no known address): they have no ground and are left out. So is Svalbard
(21000100), which has no kommune, economic region or grunnkrets polygon.

Outputs
  cache/no_raw.geojson    delområder as Kartverket's grunnkretser dissolved (git-ignored)
  cache/no_land.geojson   the same cut at the shore (git-ignored, input of build_no_geojson.py)
  tracts.json             {tract: {name, kommune, bydeler}}; bydeler maps the city district of
                          each of the tract's grunnkretser, null outside the four cities
  kommuner.json           {kommunenummer: name}
  regions.json            SSB's economic regions with their kommuner

Sources
  Grunnkrets polygons: Kartverket, "Statistiske enheter grunnkretser" (CC BY 4.0),
      nedlasting.geonorge.no, GeoJSON, EPSG:4258 (= WGS84 at this precision).
  Names, kommuner, bydeler, economic regions: SSB KLASS 1, 131, 103, 108 (CC BY 4.0).
      "Økonomiske regioner" is SSB's level between county and municipality, defined as
      Norway's NUTS4 — what Finland's seutukunnat are.
  Shore: OpenStreetMap land polygons (ODbL), the same product Sweden is cut with.

Usage: python scripts/no/fetch_no_boundaries.py <land_polygons.shp>
"""

from __future__ import annotations

import io
import json
import re
import sys
import unicodedata
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

import requests
import shapefile
import shapely
from shapely.geometry import mapping, shape

HERE = Path(__file__).resolve().parent
CACHE = HERE / "cache"
ZIP_URL = ("https://nedlasting.geonorge.no/geonorge/Basisdata/Grunnkretser/GeoJSON/"
           "Basisdata_0000_Norge_4258_Grunnkretser_GeoJSON.zip")
KLASS = "https://data.ssb.no/api/klass/v1/classifications"
DATE = "2026-06-01"
BBOX = (4.0, 57.5, 31.8, 71.5)
GRID = 1e-7  # snap rounding for the overlay, ~1 cm (see scripts/se/clip_deso_land.py)
TRACTS = 1547
REGIONS = 85


def klass(path: str, **params) -> dict:
    r = requests.get(f"{KLASS}/{path}", params=params, headers={"Accept": "application/json"}, timeout=120)
    r.raise_for_status()
    return r.json()


def slug_id(name: str) -> str:
    """'Stavanger/Sandnes' -> 'no_stavanger_sandnes'. ø and æ have no decomposition."""
    s = name.lower().replace("ø", "o").replace("æ", "ae").replace("å", "a")
    s = "".join(c for c in unicodedata.normalize("NFD", s) if not unicodedata.combining(c))
    return "no_" + re.sub(r"[^a-z0-9]+", "_", s).strip("_")


def norwegian_name(name: str) -> str:
    """An economic region's official name without its Sámi twin ('Oslo - Oslove')."""
    return name.split(" - ")[0].strip()


def kommune_names() -> dict[str, str]:
    """Each kommune's Norwegian name (Kartverket). SSB's list puts a kommune's own first
    language first, Sámi in eleven of them ('Kárášjohka - Karasjok'), where the maps and
    the searches say Karasjok. Names two kommuner share (Herøy, Våler) take the county, as
    SSB writes them."""
    r = requests.get("https://ws.geonorge.no/kommuneinfo/v1/kommuner", timeout=120)
    r.raise_for_status()
    names = {k["kommunenummer"]: k["kommunenavnNorsk"] for k in r.json()}
    ssb = {c["code"]: c["name"] for c in klass("131/codesAt.json", date=DATE)["codes"] if c["code"] != "9999"}
    if set(names) != set(ssb):
        raise SystemExit("Kartverket and SSB list different kommuner")
    twice = {n for n in names.values() if list(names.values()).count(n) > 1}
    return {c: ssb[c] if n in twice else n for c, n in sorted(names.items())}


def load_land() -> list:
    minx, miny, maxx, maxy = BBOX
    out = []
    with shapefile.Reader(sys.argv[1]) as r:
        for sr in r.iterShapes():
            x0, y0, x1, y1 = sr.bbox
            if x1 < minx or x0 > maxx or y1 < miny or y0 > maxy:
                continue
            out.append(shape(sr.__geo_interface__))
    return out


def polygons_only(g):
    polys = [p for p in getattr(g, "geoms", [g]) if p.geom_type in ("Polygon", "MultiPolygon")]
    return shapely.union_all(polys, grid_size=GRID) if polys else None


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    CACHE.mkdir(exist_ok=True)
    codes = klass("1/codesAt.json", date=DATE)["codes"]
    names = {c["code"]: c["name"] for c in codes if c["level"] == "1" and c["code"][4:6] != "99" and c["code"][:4] != "2100"}
    parent = {c["code"]: c["parentCode"] for c in codes if c["level"] == "2"}
    if len(names) != TRACTS:
        raise SystemExit(f"expected {TRACTS} delområder, KLASS lists {len(names)}")
    kommuner = kommune_names()
    region_names = {c["code"]: c["name"] for c in klass("108/codesAt.json", date=DATE)["codes"]}
    link = klass("108/corresponds.json", targetClassificationId="131", **{"from": "2024-01-01", "to": "2026-12-01"})
    regions = {code: {"code": code, "id": slug_id(n), "name": norwegian_name(n), "kommuner": []}
               for code, n in region_names.items()}
    seen = {}
    for it in link["correspondenceItems"]:
        k = it["targetCode"]
        if k in seen and seen[k] != it["sourceCode"]:
            raise SystemExit(f"kommune {k} in regions {seen[k]} and {it['sourceCode']}")
        if k not in seen:
            regions[it["sourceCode"]]["kommuner"].append(k)
        seen[k] = it["sourceCode"]
    if set(seen) != set(kommuner):
        raise SystemExit(f"kommuner without a region: {set(kommuner) - set(seen)}, unknown: {set(seen) - set(kommuner)}")
    regions = {c: r for c, r in regions.items() if r["kommuner"]}
    if len(regions) != REGIONS or len({r["id"] for r in regions.values()}) != REGIONS:
        raise SystemExit(f"expected {REGIONS} regions with distinct ids, got {len(regions)}")

    # City districts (Oslo, Bergen, Trondheim, Stavanger) per grunnkrets. Some tracts straddle
    # two; fetch_ssb.py weights their figures by the residents on each side.
    link = klass("1/corresponds.json", targetClassificationId="103", **{"from": "2024-01-01", "to": "2026-12-01"})
    bydeler: dict[str, dict[str, str]] = defaultdict(dict)
    for it in link["correspondenceItems"]:
        bydeler[it["sourceCode"][:6] + "00"][it["sourceCode"]] = it["targetCode"]

    raw_path = CACHE / "grunnkretser.zip"
    if not raw_path.exists():
        r = requests.get(ZIP_URL, timeout=600)
        r.raise_for_status()
        raw_path.write_bytes(r.content)
    with zipfile.ZipFile(io.BytesIO(raw_path.read_bytes())) as z:
        member = next(n for n in z.namelist() if n.endswith("_Grunnkrets_GeoJSON.geojson"))
        feats = json.loads(z.read(member).decode("utf-8-sig"))["features"]
    parts = defaultdict(list)
    skipped = Counter()
    for f in feats:
        code = f["properties"]["grunnkretsnummer"]
        tract = parent.get(code) or code[:6] + "00"
        if tract not in names:
            skipped[tract] += 1
            continue
        parts[tract].append(shapely.make_valid(shape(f["geometry"])))
    print(f"{len(feats)} grunnkretser; outside the tract list: {dict(skipped)}", file=sys.stderr)
    if set(parts) != set(names):
        raise SystemExit(f"tracts without geometry: {sorted(set(names) - set(parts))}")

    land = load_land()
    tree = shapely.STRtree(land)
    raw_out, land_out = [], []
    before = after = 0.0
    for tract in sorted(names):
        g = polygons_only(shapely.union_all(parts[tract], grid_size=GRID))
        pieces = [shapely.intersection(g, land[j], grid_size=GRID) for j in tree.query(g, predicate="intersects")]
        clipped = polygons_only(shapely.union_all(pieces, grid_size=GRID)) if pieces else None
        if clipped is None or clipped.is_empty:
            raise SystemExit(f"{tract} {names[tract]} has no land")
        before, after = before + g.area, after + clipped.area
        # `deso` is what the fetchers shared with Sweden call an area id.
        props = {"deso": tract}
        raw_out.append({"type": "Feature", "properties": props, "geometry": mapping(g)})
        land_out.append({"type": "Feature", "properties": props, "geometry": mapping(clipped)})
    print(f"land is {after / before:.1%} of the polygons' area", file=sys.stderr)

    dump = lambda p, d: p.write_text(json.dumps(d, ensure_ascii=False, indent=1, sort_keys=True) + "\n")  # noqa: E731
    (CACHE / "no_raw.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": raw_out}))
    (CACHE / "no_land.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": land_out}))
    dump(HERE / "tracts.json", {t: {"name": names[t], "kommune": t[:4],
                                    "bydeler": bydeler.get(t)} for t in names})
    dump(HERE / "kommuner.json", kommuner)
    dump(HERE / "regions.json", sorted(({**r, "kommuner": sorted(r["kommuner"])} for r in regions.values()),
                                       key=lambda r: r["code"]))
    print(f"{len(names)} tracts, {len(kommuner)} kommuner, {len(regions)} regions", file=sys.stderr)


if __name__ == "__main__":
    main()
