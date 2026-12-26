#!/usr/bin/env python3
"""The Netherlands' service, environment and register layers, per wijk.

Where a source covers every country, the Swedish fetcher in scripts/se/ does the work and
this file points it at the Dutch areas and files; the fetchers' docstrings hold the methods.

  osm       osm_nl.json        service counts from the OSM extract (fetch_se_osm.py)
  water     water_nl.json      resident-weighted distance to water (fetch_se_water_proximity.py)
                               over CBS's 100 m population grid 2023
  air       air_nl.json        FMI SILAM (fetch_se_air_quality.py)
  canopy    canopy_nl.json     Copernicus Tree Cover Density (fetch_se_canopy.py)
  light     light_nl.json      NASA VIIRS Black Marble 2024 (fetch_se_light.py)
  transit   transit_nl.json    door-to-door public transport to the region's centre
                               (fetch_se_transit.py) on the national timetable: GTFS NL
                               (OVapi, CC0). A region's centre is the gemeente it is named
                               after, else its largest one
  register  register_nl.json   DUO's locations of primary and secondary schools, and the
                               childcare register's daycare centres (LRK, type KDV; not
                               childminders or after-school care)
  buildings buildings_nl.json  mean year of construction of the dwellings in use in the
                               buildings and addresses register (BAG, Kadaster)
  accidents accidents_nl.json  road accidents with injuries or deaths 2023-2025, by
                               coordinates (BRON, Rijkswaterstaat)
  election  election_nl.json   the Tweede Kamer election of 29 October 2025 per gemeente
                               (Kiesraad, CC0; data.overheid.nl, "Verkiezingsuitslag Tweede Kamer
                               2025", the CSV archive unpacked into cache/tk/)
  noise     noise_nl.json      road-traffic Lden 2022 on 10 m cells (RIVM), read in the END
                               bands the other countries' maps use: 55-59 ... 75+ at their
                               midpoints, anything quieter at the 40 dB background

Registers give addresses, not coordinates. An address gets its wijk from CBS's own table of
postcode + house number -> wijk 2023. One not in it (built since) gets a wijk only when every
address of its postcode lies in one wijk; the rest are left out and counted.

`osm`, `water` and `transit` need cache/nl_raw.geojson (fetch_nl_boundaries.py); `air`,
`canopy`, `light` and `transit` need public/data/nl_wijken.geojson, so build it first with
`build_nl_geojson.py --base`.

Usage: python scripts/nl/fetch_nl_layers.py <layer> [file]
       file: the OSM extract for osm and water (download.openstreetmap.fr/extracts/europe/
             netherlands-latest.osm.pbf; tags-filtered with osmium first, keeping
             its timestamp, it reads in a fraction of the memory), gtfs-nl.zip for transit (gtfs.ovapi.nl/nl/)
"""

from __future__ import annotations

import csv
import io
import json
import math
import re
import sys
import time
import zipfile
from collections import defaultdict
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
CACHE = HERE / "cache"
RAW = CACHE / "nl_raw.geojson"
GEOJSON = ROOT / "public" / "data" / "nl_wijken.geojson"
MAP = CACHE / "WijkBuurtkaart_2023_v2" / "wijkenbuurten_2023_v2.gpkg"
sys.path[:0] = [str(HERE.parent / "se"), str(HERE.parent)]

GRID = "cbs_vk100_2023"
URLS = {
    "vk100.zip": "https://download.cbs.nl/vierkant/100/2026-cbs_vk100_2023_vol.zip",
    "pc6huisnr.zip": "https://download.cbs.nl/postcode/2023-cbs-pc6huisnr20230801_buurt.zip",
    "vestigingenbo.csv": "https://onderwijsdata.duo.nl/dataset/786f12ea-6224-42fd-ab72-de4d7d879535/resource/dcc9c9a5-6d01-410b-967f-810557588ba4/download/vestigingenbo.csv",
    "vestigingenvo.csv": "https://duo.nl/open_onderwijsdata/images/02.-alle-vestigingen-vo.csv",
    "lrk.csv": "https://www.landelijkregisterkinderopvang.nl/opendata/export_opendata_lrk.csv",
    "bag.gpkg": "https://service.pdok.nl/lv/bag/atom/downloads/bag-light.gpkg",
    "noise.zip": "https://data.rivm.nl/data/alo/rivm_20250101_Geluid_lden_wegverkeer_2022.zip",
    "bron.zip": "https://downloads.rijkswaterstaatdata.nl/bron/01-01-2016_31-12-2025.zip",
}


def write(name: str, data: dict) -> None:
    (HERE / name).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n")


def cached(name: str) -> Path:
    path = CACHE / name
    if not path.exists():
        with requests.get(URLS[name], stream=True, timeout=600) as r:
            r.raise_for_status()
            tmp = path.with_suffix(".part")
            with open(tmp, "wb") as f:
                for chunk in r.iter_content(1 << 20):
                    f.write(chunk)
            tmp.rename(path)
    return path


def summary(name: str, values: dict) -> None:
    v = sorted(values.values())
    print(f"{name}: {len(v)} areas, min {v[0]}, median {v[len(v) // 2]}, p90 {v[int(len(v) * .9)]}, max {v[-1]}", file=sys.stderr)


def wijken_rd():
    """The 2023 land wijken in the Dutch grid (EPSG:28992), full detail."""
    import geopandas as gpd
    return gpd.read_file(MAP, layer="wijken", columns=["wijkcode"], where="water = 'NEE'").sort_values("wijkcode").reset_index(drop=True)


def osm() -> None:
    import fetch_se_osm as m
    m.RAW, m.OUT = RAW, HERE / "osm_nl.json"
    m.main()
    write("osm_nl.json", json.loads(m.OUT.read_text()) | {"source": "OpenStreetMap contributors (ODbL), Netherlands extract"})


def population_grid() -> list[tuple[float, float, int]]:
    """(x, y, residents) per populated 100 m cell centre, EPSG:28992. A cell id gives its
    south-west corner in hectometres. CBS hides cells of fewer than five residents."""
    import pyogrio
    path = CACHE / "cbs_vk100_2023_vol.gpkg"
    if not path.exists():
        with zipfile.ZipFile(cached("vk100.zip")) as z:
            z.extractall(CACHE)
    d = pyogrio.read_dataframe(path, layer=GRID, columns=["crs28992res100m", "aantal_inwoners"], read_geometry=False)
    cells = []
    for cid, n in zip(d["crs28992res100m"], d["aantal_inwoners"]):
        if n and n > 0:
            e, north = re.fullmatch(r"E(\d{4})N(\d{4})", cid).groups()
            cells.append((int(e) * 100 + 50, int(north) * 100 + 50, int(n)))
    total = sum(c[2] for c in cells)
    print(f"  grid: {len(cells)} populated cells, {total:,} residents", file=sys.stderr)
    if not 17_000_000 < total < 18_000_000:
        raise SystemExit(f"the population grid holds {total:,} residents: misread or partial")
    return cells


def rd(module) -> None:
    from pyproj import Transformer
    module.to_3006 = Transformer.from_crs("EPSG:4326", "EPSG:28992", always_xy=True).transform


def water() -> None:
    import fetch_se_water_proximity as m
    rd(m)
    m.RAW, m.OUT, m.population_grid, m.GRID_LAYER = RAW, HERE / "water_nl.json", population_grid, GRID
    m.main()
    write("water_nl.json", json.loads(m.OUT.read_text()) | {
        "source": "OpenStreetMap (natural=water ≥ 1 ha, natural=coastline) + CBS 100 m population grid 2023"})


def air() -> None:
    import fetch_se_air_quality as m
    m.GEOJSON, m.OUT, m.SWEDEN_BBOX = GEOJSON, HERE / "air_nl.json", "3.0,50.5,7.5,53.8"
    m.main()


def canopy() -> None:
    import fetch_se_canopy as m
    m.GEOJSON, m.OUT = GEOJSON, HERE / "canopy_nl.json"
    m.main()


def light() -> None:
    import fetch_se_light as m
    m.SE_GEOJSON, m.OUT, m.CACHE = GEOJSON, HERE / "light_nl.json", CACHE / "viirs_h5"
    m.TILES = [(18, 3)]  # 0-10 °E, 50-60 °N
    m.main()


# A gemeente whose main town has another name.
SEAT = {"'s-Gravenhage": "Den Haag", "Eemsdelta": "Delfzijl", "Smallingerland": "Drachten", "Westland": "Naaldwijk",
        "Súdwest-Fryslân": "Sneek", "Zaanstad": "Zaandam", "'s-Hertogenbosch": "'s-Hertogenbosch", "Velsen": "IJmuiden"}


def transit() -> None:
    import fetch_se_transit as m
    regions, gemeenten, wijken = (json.loads((HERE / f).read_text()) for f in ("regions.json", "gemeenten.json", "wijken.json"))
    core = json.loads((HERE / "cbs.json").read_text())["core"]
    pop: dict[str, int] = defaultdict(int)
    for w, r in wijken.items():
        pop[r["gemeente"]] += core[w]["pop"] or 0

    def hubs():
        out = []
        for r in regions:
            named = [g for g in r["gemeenten"] if re.search(rf"(^|[ /]){re.escape(gemeenten[g])}($|[ /])", r["name"])]
            centres = named or [max(r["gemeenten"], key=lambda g: pop[g])]
            out.append((r["id"], [(g, SEAT.get(gemeenten[g], gemeenten[g])) for g in centres]))
        return out

    rd(m)
    m.SE_GEOJSON, m.CACHE, m.OUT, m.BIN = GEOJSON, CACHE, HERE / "transit_nl.json", CACHE / "transit_profile"
    m.GTFS_CACHE = CACHE / "osm" / "gtfs-nl.zip"
    m.SERVICE_DATE = "20270119"  # a Tuesday outside the school holidays
    # Railway stations are named "Leiden Centraal", "Assen"; bus stops "Assen, Station".
    m.TRAVEL_CENTRE = r"( centraal|, (centraal )?station|, busstation)?"
    m.hub_municipalities, m.municipality_of = hubs, lambda w: wijken[w]["gemeente"]

    def origins(codes, geoms):
        import numpy as np
        import shapely
        cells = population_grid()
        xy = np.array([(c[0], c[1]) for c in cells], dtype=float)
        # The router asks per point: 100 m cells grouped four by four stay finer than Sweden's.
        tree = shapely.STRtree(geoms)
        pi, gi = tree.query(shapely.points(xy), predicate="within")
        groups: dict[tuple, list[float]] = {}
        seen = set()
        for p, g in zip(pi.tolist(), gi.tolist()):
            if p in seen:
                continue
            seen.add(p)
            x, y, n = cells[p]
            t = groups.setdefault((g, x // 200, y // 200), [0, 0, 0])
            t[0] += n
            t[1] += x * n
            t[2] += y * n
        keys = sorted(groups)
        pts = [(groups[k][1] / groups[k][0], groups[k][2] / groups[k][0]) for k in keys]
        w, owner = [groups[k][0] for k in keys], [k[0] for k in keys]
        held = set(owner)
        for g in range(len(codes)):
            if g not in held:
                p = geoms[g].representative_point()
                pts.append((p.x, p.y))
                w.append(1.0)
                owner.append(g)
        print(f"  {len(keys)} populated points, {len(codes) - len(held)} wijken at their representative point", file=sys.stderr)
        return np.array(pts), np.array(w, dtype=float), np.array(owner)

    m.origin_points, m.water.GRID_LAYER = origins, GRID
    m.main()
    write("transit_nl.json", json.loads(m.OUT.read_text()) | {"source": "GTFS NL (OVapi, CC0) + CBS 100 m population grid 2023"})


class Addresses:
    """Postcode + house number -> 2023 wijk, from CBS's table."""

    def __init__(self) -> None:
        path = CACHE / "pc6" / "pc6hnr20230801_gwb.csv"
        if not path.exists():
            with zipfile.ZipFile(cached("pc6huisnr.zip")) as z:
                z.extractall(CACHE / "pc6")
        self.exact, whole = {}, defaultdict(set)
        with open(path, encoding="utf-8-sig") as f:
            for r in csv.DictReader(f, delimiter=";"):
                w = "WK" + r["Wijk2023"].zfill(6)
                self.exact[r["PC6"], int(r["Huisnummer"])] = w
                whole[r["PC6"]].add(w)
        self.whole = {pc: next(iter(ws)) for pc, ws in whole.items() if len(ws) == 1}

    def wijk(self, postcode: str, number: str) -> str | None:
        pc = re.sub(r"\s", "", postcode or "").upper()
        n = re.match(r"\d+", (number or "").strip())
        return (self.exact.get((pc, int(n[0]))) if n else None) or self.whole.get(pc)


def register() -> None:
    known, book = set(json.loads((HERE / "wijken.json").read_text())), Addresses()

    def table(name: str, delimiter: str):
        raw = cached(name).read_bytes()
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = raw.decode("cp1252")
        return list(csv.DictReader(io.StringIO(text), delimiter=delimiter))

    schools = {}
    for name, delimiter in (("vestigingenbo.csv", ","), ("vestigingenvo.csv", ";")):
        for r in table(name, delimiter):
            schools[r["VESTIGINGSCODE"]] = (r["POSTCODE"], r["HUISNUMMER-TOEVOEGING"])
    centres = {}
    for r in table("lrk.csv", ";"):
        if r["type_oko"] == "KDV" and r["status"] == "Ingeschreven":
            number = re.search(r"\s(\d+)\D*$", r["opvanglocatie_adres"]) or re.search(r"\s(\d+)", r["opvanglocatie_adres"])
            centres[r["lrk_id"]] = (r["opvanglocatie_postcode"], number[1] if number else "")
    out: dict = {"source": "DUO (schoolvestigingen po, vo), Landelijk Register Kinderopvang", "fetched": time.strftime("%Y-%m-%d"), "counts": {}}
    for key, units in (("school", schools), ("daycare", centres)):
        n: dict[str, int] = defaultdict(int)
        placed = 0
        for address in units.values():
            w = book.wijk(*address)
            if w in known:
                n[w] += 1
                placed += 1
        out["counts"][key] = n
        out[key] = {"active": len(units), "unplaced": len(units) - placed}
        print(f"{key}: {out[key]}, {len(n)} areas", file=sys.stderr)
        if placed < 0.97 * len(units):
            raise SystemExit(f"{key}: too few units could be placed")
    write("register_nl.json", out)


def _homes(part: tuple[int, int]):
    """Homes in use in one range of the register's rows: per wijk, the sum of their years
    and their number; and how many were read."""
    import sqlite3
    import struct

    import numpy as np
    import shapely
    areas = wijken_rd()
    tree = shapely.STRtree(areas.geometry.values)
    total, count, read = np.zeros(len(areas)), np.zeros(len(areas), dtype=np.int64), 0
    db = sqlite3.connect(f"file:{cached('bag.gpkg')}?mode=ro", uri=True)
    rows = db.execute("SELECT geom, bouwjaar FROM verblijfsobject WHERE feature_id > ? AND feature_id <= ? "
                      "AND gebruiksdoel LIKE '%woonfunctie%' AND status LIKE 'Verblijfsobject in gebruik%' "
                      "AND bouwjaar > 0 AND bouwjaar <= 2027", part)
    while chunk := rows.fetchmany(200_000):
        # A GeoPackage point: header, then WKB (byte order, type, x, y).
        xy = np.array([struct.unpack("<2d" if g[-21] == 1 else ">2d", g[-16:]) for g, _ in chunk])
        year = np.maximum(np.array([y for _, y in chunk]), 1900)
        pi, gi = tree.query(shapely.points(xy), predicate="within")
        pi, first = np.unique(pi, return_index=True)
        total += np.bincount(gi[first], weights=year[pi], minlength=len(areas))
        count += np.bincount(gi[first], minlength=len(areas))
        read += len(chunk)
    return total, count, read


def buildings() -> None:
    """Dwellings built before 1900 count as 1900, the year the other countries' open first
    class stands for; it also neutralises the register's placeholder years (1005)."""
    import sqlite3
    from multiprocessing import Pool
    last = sqlite3.connect(f"file:{cached('bag.gpkg')}?mode=ro", uri=True).execute("SELECT max(feature_id) FROM verblijfsobject").fetchone()[0]
    step = last // 32 + 1
    areas = wijken_rd()
    with Pool(4) as pool:
        parts = pool.map(_homes, [(k * step, (k + 1) * step) for k in range(32)], chunksize=1)
    total, count, read = sum(p[0] for p in parts), sum(p[1] for p in parts), sum(p[2] for p in parts)
    print(f"  {read:,} dwellings, {int(count.sum()):,} placed", file=sys.stderr)
    if not 7_800_000 < read < 9_000_000:
        raise SystemExit("not the whole register")
    # A mean of a handful of homes says nothing about an area.
    values = {w: round(t / n) for w, t, n in zip(areas["wijkcode"], total.tolist(), count.tolist()) if n >= 10}
    summary("buildings", values)
    write("buildings_nl.json", {"source": "BAG (Kadaster), via PDOK", "snapshot": "2026-12", "dwellings": read, "values": values})


def accidents() -> None:
    import numpy as np
    import pandas as pd
    import shapely
    folder = CACHE / "bron"
    if not folder.exists():
        with zipfile.ZipFile(cached("bron.zip")) as z:
            for n in z.namelist():
                if n.endswith(".txt"):
                    (folder / Path(n).name).parent.mkdir(exist_ok=True)
                    (folder / Path(n).name).write_bytes(z.read(n))
    acc = pd.read_csv(folder / "ongevallen.txt", usecols=["JAAR_VKL", "AP3_CODE", "FK_VELD5"], dtype=str)
    acc = acc[acc["JAAR_VKL"].isin(["2023", "2024", "2025"]) & acc["AP3_CODE"].isin(["LET", "DOD"])]
    at = pd.read_csv(folder / "puntlocaties.txt", dtype=str).set_index("FK_VELD5")
    acc = acc.join(at, on="FK_VELD5")
    areas = wijken_rd()
    xy = acc[["X_COORD", "Y_COORD"]].astype(float).values
    pi, gi = shapely.STRtree(areas.geometry.values).query(shapely.points(xy), predicate="intersects")
    pi, first = np.unique(pi, return_index=True)
    n = np.bincount(gi[first], minlength=len(areas))
    print(f"  {len(acc)} accidents, {len(pi)} placed", file=sys.stderr)
    if len(pi) < 0.97 * len(acc):
        raise SystemExit("too few accidents could be placed")
    write("accidents_nl.json", {"source": "BRON (Rijkswaterstaat)", "years": [2023, 2024, 2025],
                                "values": dict(zip(areas["wijkcode"], n.tolist()))})


def election() -> None:
    values: dict[str, dict] = defaultdict(dict)
    votes: dict[str, dict[str, int]] = defaultdict(dict)
    with open(CACHE / "tk" / "TK2025_uitslag.csv", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f, delimiter=";"):
            if not re.fullmatch(r"G\d{4}", r["RegioCode"]):
                continue
            g = "GM" + r["RegioCode"][1:]
            if r["VeldType"] in ("Kiesgerechtigden", "Opkomst"):
                values[g][r["VeldType"]] = int(r["Waarde"])
            elif r["VeldType"] == "LijstAantalStemmen":
                votes[g][r["LijstNaam"]] = int(r["Waarde"])
    gemeenten = json.loads((HERE / "gemeenten.json").read_text())
    if not set(gemeenten) <= set(values):
        raise SystemExit(f"no result for {sorted(set(gemeenten) - set(values))}")
    out = {}
    for g in gemeenten:
        n = [v for v in votes[g].values() if v > 0]
        # Voters with a pass may vote anywhere. In a few small places visitors push the votes
        # cast above the electorate, which is then no turnout at all.
        share = values[g]["Opkomst"] / values[g]["Kiesgerechtigden"] * 100
        h = -sum(v / sum(n) * math.log(v / sum(n)) for v in n) / math.log(len(n))
        out[g] = {"turnout": round(share, 1) if share <= 100 else None, "diversity": round(h, 3)}
    summary("turnout", {g: v["turnout"] for g, v in out.items() if v["turnout"]})
    write("election_nl.json", {"source": "Kiesraad, Tweede Kamerverkiezing 29-10-2025 (CC0)", "values": out})


def noise() -> None:
    import numpy as np
    import rasterio
    from rasterio.features import rasterize
    from rasterio.windows import Window
    from shapely import STRtree
    from shapely.geometry import box
    areas = wijken_rd()
    tree = STRtree(areas.geometry.values)
    total, cells = np.zeros(len(areas)), np.zeros(len(areas), dtype=np.int64)
    # dB -> END band midpoint; below 55 the contours the other countries publish end.
    band = np.full(256, 40.0)
    for lo, mid in ((55, 57.5), (60, 62.5), (65, 67.5), (70, 72.5), (75, 77.5)):
        band[lo:] = mid
    tif = CACHE / "rivm_20250101_Geluid_lden_wegverkeer_2022.tif"
    if not tif.exists():
        with zipfile.ZipFile(cached("noise.zip")) as z:
            z.extractall(CACHE)
    with rasterio.open(tif) as src:
        step = 2000
        for row in range(0, src.height, step):
            win = Window(0, row, src.width, min(step, src.height - row))
            hits = tree.query(box(*src.window_bounds(win)), predicate="intersects")
            if not len(hits):
                continue
            db = src.read(1, window=win)
            labels = rasterize(((areas.geometry.iloc[i], k + 1) for k, i in enumerate(hits)), out_shape=db.shape,
                               transform=src.window_transform(win), fill=0, dtype="int32")
            inside = labels > 0
            who = hits[labels[inside] - 1]
            v = db[inside]
            total += np.bincount(who, weights=band[np.clip(v, 0, 255)], minlength=len(areas))
            cells += np.bincount(who, minlength=len(areas))
    if (cells == 0).any():
        raise SystemExit(f"{int((cells == 0).sum())} areas hold no 10 m cell")
    values = {w: round(float(t / n), 1) for w, t, n in zip(areas["wijkcode"], total, cells)}
    summary("noise", values)
    write("noise_nl.json", {"source": "RIVM, Geluid Lden wegverkeer 2022, 10 m (Atlas Leefomgeving)", "values": values})


LAYERS = {f.__name__: f for f in (osm, water, air, canopy, light, transit, register, buildings, accidents, election, noise)}

if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] not in LAYERS:
        raise SystemExit(__doc__)
    layer = sys.argv.pop(1)  # the Swedish scripts read their file from argv[1]
    LAYERS[layer]()
