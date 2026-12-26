#!/usr/bin/env python3
"""Dutch area boundaries, names and regions.

The Dutch unit is CBS's **wijk** of 2023 (3,352 on land): the level at which CBS publishes
income, education, work, tenure and house type, about the size of a postal-code area. The
area id is CBS's own code with its prefix, unchanged: WK + gemeente (4 digits) + wijk (two
characters, letters in Amsterdam), e.g. WK036300. The finer buurt (14,000) was not used:
CBS suppresses much more there.

The 2023 division, not the newest, because it is the last year whose table has income,
education and work filled in (docs/NETHERLANDS_EXPANSION.md).

Outputs
  cache/nl_raw.geojson    wijken, WGS84 (git-ignored)
  wijken.json             {code: {name, gemeente}}
  gemeenten.json          {gemeente code: name}
  regions.json            the 40 COROP regions with their gemeenten

Sources
  Polygons: CBS/Kadaster, Wijk- en buurtkaart 2023 v2 (CC BY 4.0). It draws water (sea,
      IJsselmeer, large rivers) as areas of their own, so the land ones are already cut at
      the shore and need no clipping.
  Regions: CBS table 85385NED, Gebieden in Nederland 2023 (CC BY 4.0). COROP is the
      Netherlands' NUTS 3, regions built around a centre.

Usage: python scripts/nl/fetch_nl_boundaries.py
"""

from __future__ import annotations

import json
import re
import sys
import unicodedata
import zipfile
from collections import Counter
from pathlib import Path

import geopandas as gpd
import requests
import shapely

HERE = Path(__file__).resolve().parent
CACHE = HERE / "cache"
MAP_URL = "https://geodata.cbs.nl/files/Wijkenbuurtkaart/WijkBuurtkaart_2023_v2.zip"
REGIONS_URL = "https://opendata.cbs.nl/ODataApi/odata/85385NED"
WIJKEN, GEMEENTEN, REGIONS = 3352, 342, 40


def slug_id(name: str) -> str:
    """"Agglomeratie 's-Gravenhage" -> 'nl_agglomeratie_s_gravenhage'."""
    s = "".join(c for c in unicodedata.normalize("NFD", name.lower()) if not unicodedata.combining(c))
    return "nl_" + re.sub(r"[^a-z0-9]+", "_", s).strip("_")


def map_file() -> Path:
    out = CACHE / "WijkBuurtkaart_2023_v2" / "wijkenbuurten_2023_v2.gpkg"
    if not out.exists():
        CACHE.mkdir(exist_ok=True)
        path = CACHE / "wijkbuurt.zip"
        with requests.get(MAP_URL, stream=True, timeout=600) as r:
            r.raise_for_status()
            with open(path, "wb") as f:
                for chunk in r.iter_content(1 << 20):
                    f.write(chunk)
        with zipfile.ZipFile(path) as z:
            z.extractall(CACHE)
    return out


def area_name(name: str, code: str, gemeente: str) -> str:
    """CBS's name without its running number ('Wijk 00 Annen' -> 'Annen'). A wijk with no
    name of its own ('Wijk 02') is told apart by its gemeente."""
    own = re.sub(r"^wijk\s+\d+[a-z]?\s*[:\-]?\s*", "", name.strip(), flags=re.I).strip()
    return own or f"{gemeente} {name.strip().lower()}"


def main() -> None:
    g = gpd.read_file(map_file(), layer="wijken", columns=["wijkcode", "wijknaam", "gemeentecode", "gemeentenaam", "water"],
                      where="water = 'NEE'").to_crs(4326).sort_values("wijkcode")
    if len(g) != WIJKEN or g["gemeentecode"].nunique() != GEMEENTEN:
        raise SystemExit(f"expected {WIJKEN} wijken in {GEMEENTEN} gemeenten, got {len(g)} in {g['gemeentecode'].nunique()}")
    if not g["wijkcode"].str.fullmatch(r"WK\d{4}[0-9A-Z]{2}").all():
        raise SystemExit("unexpected wijk code")
    names = {r.wijkcode: area_name(r.wijknaam, r.wijkcode, r.gemeentenaam) for r in g.itertuples()}
    owner = dict(zip(g["wijkcode"], g["gemeentecode"]))
    twice = Counter((owner[c], n) for c, n in names.items())
    names = {c: n if twice[owner[c], n] == 1 else f"{n} ({c[6:]})" for c, n in names.items()}
    gemeenten = dict(sorted(zip(g["gemeentecode"], g["gemeentenaam"])))

    props = requests.get(f"{REGIONS_URL}/DataProperties?$format=json", timeout=120).json()["value"]
    group = {p["ID"]: p["Title"] for p in props if p["Type"] == "TopicGroup"}
    corop = {p["Title"]: p["Key"] for p in props if p["Type"] == "Topic" and "COROP-gebieden" == group.get(p["ParentID"], "").strip()}
    code_key = next(k for t, k in corop.items() if "ode" in t)
    name_key = next(k for t, k in corop.items() if "aam" in t)
    rows = requests.get(f"{REGIONS_URL}/TypedDataSet?$format=json", timeout=120).json()["value"]
    regions: dict[str, dict] = {}
    for r in rows:
        gem = r["RegioS"].strip()
        if gem not in gemeenten:
            raise SystemExit(f"unknown gemeente {gem} in the region table")
        name = r[name_key].strip()
        reg = regions.setdefault(r[code_key].strip(), {"code": r[code_key].strip(), "id": slug_id(name), "name": name, "gemeenten": []})
        reg["gemeenten"].append(gem)
    if len(regions) != REGIONS or sum(len(r["gemeenten"]) for r in regions.values()) != GEMEENTEN:
        raise SystemExit(f"expected {REGIONS} regions over {GEMEENTEN} gemeenten, got {len(regions)}")
    for r in regions.values():
        r["gemeenten"].sort()

    feats = [{"type": "Feature", "properties": {"deso": c}, "geometry": shapely.geometry.mapping(shapely.make_valid(geom))}
             for c, geom in zip(g["wijkcode"], g.geometry)]  # `deso`: what the shared fetchers call an area id
    (CACHE / "nl_raw.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats}))
    dump = lambda p, d: (HERE / p).write_text(json.dumps(d, ensure_ascii=False, indent=1, sort_keys=True) + "\n")  # noqa: E731
    dump("wijken.json", {c: {"name": names[c], "gemeente": owner[c]} for c in names})
    dump("gemeenten.json", gemeenten)
    dump("regions.json", sorted(regions.values(), key=lambda r: r["code"]))
    print(f"{len(names)} wijken, {len(gemeenten)} gemeenten, {len(regions)} regions", file=sys.stderr)


if __name__ == "__main__":
    main()
