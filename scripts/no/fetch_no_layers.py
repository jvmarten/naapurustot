#!/usr/bin/env python3
"""Norway's service and environment layers, by Sweden's (and so Finland's) methods.

Every layer here comes from a source that covers both countries, or from a register of the
same kind, so the Swedish fetchers in scripts/se/ do the work and this file only points
them at Norway's areas, bounding box and files. Their docstrings describe the methods.

  osm       osm_no.json         service counts from the Norway OSM extract (fetch_se_osm.py)
  water     water_no.json       resident-weighted distance to water (fetch_se_water_proximity.py),
                                over SSB's 250 m population grid 2026 — finer than the 1 km
                                grid Sweden publishes
  register  register_no.json    active primary, lower- and upper-secondary schools (Udir's
                                Nasjonalt skoleregister) and kindergartens (Nasjonalt
                                barnehageregister), placed by the registers' coordinates
  air       air_no.json         FMI SILAM (fetch_se_air_quality.py)
  canopy    canopy_no.json      Copernicus Tree Cover Density 2018- (fetch_se_canopy.py)
  light     light_no.json       NASA VIIRS Black Marble 2024 (fetch_se_light.py)
  noise     noise_no.json       road noise of the Environmental Noise Directive's fourth round
                                (Miljødirektoratet, 2022, NLOD): the contours Norway reports
                                to EEA, read from the source: EEA's image service, which
                                Sweden's figures come from, answered 403 (Dec 2026). Same
                                bands, midpoints, background and 10 m cells

`osm`, `water` and `register` need cache/no_raw.geojson (fetch_no_boundaries.py); the other
four need public/data/no_tracts.geojson, so build it first with `build_no_geojson.py --base`.

Usage: python scripts/no/fetch_no_layers.py <layer> [norway-latest.osm.pbf]
"""

from __future__ import annotations

import io
import json
import re
import sys
import time
import zipfile
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
CACHE = HERE / "cache"
RAW = CACHE / "no_raw.geojson"
GEOJSON = ROOT / "public" / "data" / "no_tracts.geojson"
sys.path[:0] = [str(HERE.parent / "se"), str(HERE.parent)]

GRID = "BefolkningsstatistikkRutenett250m2026"
GRID_URL = f"https://nedlasting.geonorge.no/geonorge/Befolkning/{GRID}/GML/Befolkning_0000_Norge_25833_{GRID}_GML.zip"


def osm() -> None:
    import fetch_se_osm as m
    m.RAW, m.OUT = RAW, HERE / "osm_no.json"
    m.main()
    d = json.loads(m.OUT.read_text())
    d["source"] = "OpenStreetMap contributors (ODbL), Norway extract"
    m.OUT.write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n")


def population_grid() -> list[tuple[float, float, int]]:
    """(x, y, residents) per populated 250 m cell centre, EPSG:25833.

    SSB's cell id is the cell's south-west corner: 2|xxxxxxx|yyyyyyy, x offset by 2,000 km."""
    path = CACHE / "grid250.zip"
    if not path.exists():
        r = requests.get(GRID_URL, timeout=600)
        r.raise_for_status()
        path.write_bytes(r.content)
    cells = []
    with zipfile.ZipFile(io.BytesIO(path.read_bytes())) as z:
        text = z.read(next(n for n in z.namelist() if n.lower().endswith(".gml"))).decode("utf-8")
    for member in re.split(r"</(?:gml|wfs):(?:featureMember|member)>", text):
        cid = re.search(r"<[^>]*ssbid250m[^>]*>(\d{14})<", member, re.I)
        pop = re.search(r"<[^>]*popTot[^>]*>(\d+)<", member, re.I)
        if cid and pop and int(pop.group(1)) > 0:
            c = cid.group(1)
            cells.append((int(c[:7]) - 2_000_000 + 125, int(c[7:]) + 125, int(pop.group(1))))
    total = sum(c[2] for c in cells)
    print(f"  grid: {len(cells)} populated cells, {total:,} residents", file=sys.stderr)
    if not 5_300_000 < total < 5_700_000:
        raise SystemExit(f"the population grid holds {total:,} residents: misread or partial")
    return cells


def water() -> None:
    import fetch_se_water_proximity as m
    from pyproj import Transformer
    m.RAW, m.OUT = RAW, HERE / "water_no.json"
    m.to_3006 = Transformer.from_crs("EPSG:4326", "EPSG:25833", always_xy=True).transform
    m.population_grid = population_grid
    m.GRID_LAYER = GRID
    m.main()
    d = json.loads(m.OUT.read_text())
    d["source"] = "OpenStreetMap (natural=water ≥ 1 ha, natural=coastline) + SSB 250 m population grid 2026"
    m.OUT.write_text(json.dumps(d, separators=(",", ":"), sort_keys=True) + "\n")


def get(url: str, params: dict | None = None) -> dict:
    for attempt in range(6):
        try:
            r = requests.get(url, params=params, timeout=60)
            if r.status_code == 200:
                return r.json()
        except requests.RequestException:
            if attempt == 5:
                raise
        time.sleep(2 ** attempt)
    raise SystemExit(f"{url}: no answer")


ADDRESSES = "https://ws.geonorge.no/adresser/v1/sok"


def addresses(**query) -> list[dict]:
    """Every hit of an address search in Kartverket's official register; [] when there are
    none, or too many for the search to return them all (10,000)."""
    hits, page = [], 0
    while True:
        d = get(ADDRESSES, {**query, "treffPerSide": 1000, "side": page})
        hits += d.get("adresser", [])
        total, page = d["metadata"]["totaltAntallTreff"], page + 1
        if total >= 10_000 or not total:
            return []
        if len(hits) >= total or not d.get("adresser"):
            return hits if len(hits) >= total else []


def geocode(rec: dict, tract_of) -> int | None:
    """The tract of a unit the register gives no coordinates, from its visiting address.

    First the house itself: the street and the house number both exist in the unit's own
    kommune ("10-12" is looked up as 10; a number held only as entrances, 15A and 15B, is
    the same property). Otherwise the whole street, then the whole postal code, but only when
    every address there lies in one tract, so that the tract is certain without the house."""
    a = rec.get("Beliggenhetsadresse") or {}
    address, post = (a.get("Adresse") or "").strip(), a.get("Postnummer")
    norm = lambda s: re.sub(r"[^a-zæøå0-9]", "", s.lower())  # noqa: E731
    m = re.match(r"(.*?\D)\s*(\d+)\s*([A-Za-z]?)\b", address)
    name = (m[1] if m else address).strip()
    if name:
        hits = [h for h in addresses(sok=name, kommunenummer=rec["Kommune"]["Kommunenummer"])
                if norm(h.get("adressenavn") or "") == norm(name)]
        if m:
            number, letter = int(m[2]), m[3].upper()
            for h in sorted(hits, key=lambda h: h.get("bokstav") or ""):
                if h.get("nummer") == number and letter in ("", h.get("bokstav") or ""):
                    return tract_of(h)
        tracts = {tract_of(h) for h in hits}
        if len(tracts) == 1:
            return tracts.pop()
    if post:
        tracts = {tract_of(h) for h in addresses(postnummer=post)}
        if len(tracts) == 1:
            return tracts.pop()
    return None


def register() -> None:
    from shapely import STRtree, points
    from shapely.geometry import shape
    fc = json.loads(RAW.read_text())
    codes = [f["properties"]["deso"] for f in fc["features"]]
    tree = STRtree([shape(f["geometry"]) for f in fc["features"]])
    out: dict = {"source": "Utdanningsdirektoratet (Udir): NSR, NBR", "fetched": time.strftime("%Y-%m-%d"), "counts": {}}

    def tract_of(hit: dict) -> int | None:
        p = hit["representasjonspunkt"]
        found = tree.query(points(p["lon"], p["lat"]), predicate="within").tolist()
        return min(found) if found else None

    wanted = {
        "school": ("https://data-nsr.udir.no/v4", lambda u: u["ErSkole"] and (u["ErGrunnskole"] or u["ErVideregaaendeSkole"])),
        "daycare": ("https://data-nbr.udir.no/v4", lambda u: u["ErBarnehage"]),
    }
    for key, (api, keep) in wanted.items():
        units, page, pages = [], 1, 1
        while page <= pages:
            d = get(f"{api}/enheter", {"sidenummer": page, "antallPerSide": 1000})
            units += d["EnhetListe"]
            pages, expected = d["AntallSider"], d["TotaltAntallEnheter"]
            page += 1
        if len(units) != expected:
            raise SystemExit(f"{key}: read {len(units)} of {expected} units")
        # Kommune 2599 is the registers' "abroad"; Svalbard (21xx) is outside the map.
        active = [u["Organisasjonsnummer"] for u in units
                  if u["ErAktiv"] and keep(u) and u["Kommunenummer"][:2] not in ("21", "25")]
        with ThreadPoolExecutor(16) as pool:
            recs = list(pool.map(lambda o, api=api: get(f"{api}/enhet/{o}"), active))
        xy, rest = [], []
        for r in recs:
            k = r.get("Koordinat") or {}
            if k.get("Lengdegrad") and k.get("Breddegrad"):
                xy.append((k["Lengdegrad"], k["Breddegrad"]))
            else:
                rest.append(r)
        pi, gi = tree.query(points(xy), predicate="within")
        first: dict[int, int] = {}
        for p, g in zip(pi.tolist(), gi.tolist()):
            first.setdefault(p, g)
        with ThreadPoolExecutor(8) as pool:
            found = [g for g in pool.map(lambda r: geocode(r, tract_of), rest) if g is not None]
        n: dict[str, int] = defaultdict(int)
        for g in [*first.values(), *found]:
            n[codes[g]] += 1
        placed = len(first) + len(found)
        out["counts"][key] = dict(sorted(n.items()))
        out[key] = {"active": len(active), "by_address": len(found), "unplaced": len(active) - placed}
        print(f"{key}: {out[key]}, {len(n)} areas", file=sys.stderr)
        if placed < 0.97 * len(active):
            raise SystemExit(f"{key}: too few units could be placed")
    (HERE / "register_no.json").write_text(json.dumps(out, separators=(",", ":"), sort_keys=True) + "\n")


def air() -> None:
    import fetch_se_air_quality as m
    m.GEOJSON, m.OUT, m.SWEDEN_BBOX = GEOJSON, HERE / "air_no.json", "4.0,57.5,31.5,71.5"
    m.main()


def canopy() -> None:
    import fetch_se_canopy as m
    m.GEOJSON, m.OUT = GEOJSON, HERE / "canopy_no.json"
    m.main()


def light() -> None:
    import fetch_se_light as m
    m.SE_GEOJSON, m.OUT, m.CACHE = GEOJSON, HERE / "light_no.json", CACHE / "viirs_h5"
    # 10-degree tiles over lon 4-32, lat 57-72 (h18 = 0-10 °E, v01 = 70-80 °N).
    m.TILES = [(18, 2), (18, 3), (19, 1), (19, 2), (19, 3), (20, 1), (20, 2), (21, 1), (21, 2)]
    m.main()


NOISE_FILES = {"stoy_veg.gdb.zip": ("Stoykartlegging_2022_veg.gdb.zip", "MajorRoads_Lden"),
               "stoy_byomrader.gdb.zip": ("Stoykartlegging_2022_byomrader.gdb.zip", "RoadsInAgglomeration_Lden")}
# The bands EEA maps, at the midpoints Finland and Sweden use. The city mapping also has a
# 50-54 band; EEA's contours start at 55, so it counts as outside, as it does elsewhere.
NOISE_BANDS = {"Lden5559": 57.5, "Lden6064": 62.5, "Lden6569": 67.5, "Lden7074": 72.5, "LdenGreaterThan75": 77.5}
NOISE_BELOW = {"Lden5054"}


def noise() -> None:
    import geopandas as gpd
    import numpy as np
    from rasterio.features import rasterize
    from rasterio.transform import from_origin
    from shapely import STRtree
    from shapely.geometry import box

    contours = []
    for local, (remote, layer) in NOISE_FILES.items():
        path = CACHE / local
        if not path.exists():
            r = requests.get(f"https://nedlasting.miljodirektoratet.no/stoy/{remote}", timeout=600)
            r.raise_for_status()
            path.write_bytes(r.content)
        g = gpd.read_file(f"/vsizip/{path}", layer=layer)
        unknown = set(g["category"]) - set(NOISE_BANDS) - NOISE_BELOW
        if unknown:
            raise SystemExit(f"{layer}: unexpected noise bands {unknown}")
        g = g[g["category"].isin(NOISE_BANDS)]
        print(f"  {layer}: {len(g)} contours", file=sys.stderr)
        contours += list(zip(g["category"].map(NOISE_BANDS), g.geometry))
    # Loudest last: where the road and the city mapping overlap, or two bands touch the same
    # cell, the higher level is the one a resident hears.
    contours.sort(key=lambda c: c[0])
    level = np.array([c[0] for c in contours])
    shapes = [c[1] for c in contours]
    areas = gpd.read_file(GEOJSON)[["pno", "geometry"]].to_crs(25833)
    tree, atree = STRtree(shapes), STRtree(areas.geometry.values)
    total, cells = np.zeros(len(areas)), np.zeros(len(areas), dtype=np.int64)
    side, px = 40_000, 4_000  # 10 m cells, EEA's resolution
    x0, y0, x1, y1 = areas.total_bounds
    for x in range(int(x0 // side * side), int(x1) + 1, side):
        for y in range(int(y0 // side * side), int(y1) + 1, side):
            sq = box(x, y, x + side, y + side)
            hits = atree.query(sq, predicate="intersects")
            if not len(hits):
                continue
            tf = from_origin(x, y + side, 10, 10)
            labels = rasterize(((areas.geometry.iloc[i], k + 1) for k, i in enumerate(hits)), out_shape=(px, px),
                               transform=tf, fill=0, dtype="int32")
            db = np.full((px, px), 40.0, dtype="float32")
            loud = np.sort(tree.query(sq, predicate="intersects"))
            if len(loud):
                rasterize(((shapes[j], level[j]) for j in loud), out=db, transform=tf)
            inside = labels > 0
            who = hits[labels[inside] - 1]
            total += np.bincount(who, weights=db[inside], minlength=len(areas))
            cells += np.bincount(who, minlength=len(areas))
    if (cells == 0).any():
        raise SystemExit(f"{int((cells == 0).sum())} areas hold no 10 m cell")
    values = {p: round(float(t / n), 1) for p, t, n in zip(areas["pno"], total, cells)}
    v = sorted(values.values())
    print(f"  median {v[len(v) // 2]}, max {v[-1]}, at background {sum(x == 40.0 for x in v)}", file=sys.stderr)
    (HERE / "noise_no.json").write_text(json.dumps({
        "source": "Miljødirektoratet, strategisk støykartlegging 2022 (END round 4), road Lden, NLOD",
        "values": dict(sorted(values.items()))}, separators=(",", ":")) + "\n")


LAYERS = {f.__name__: f for f in (osm, water, register, air, canopy, light, noise)}

if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] not in LAYERS:
        raise SystemExit(__doc__)
    layer = sys.argv.pop(1)  # the Swedish scripts read the extract from argv[1]
    LAYERS[layer]()
