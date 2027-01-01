#!/usr/bin/env python3
"""Spanish area boundaries, names and regions.

The unit is the **municipality**, and in the 413 with 20,000 residents or more (two Spaniards in
three) a part of it, built from INE's census sections of 2021 so that every figure is a sum of
sections:

  1. the town's own neighbourhoods or districts (barrios, distritos, parroquias), where
     OpenStreetMap has them for at least 90 % of the residents and the sections follow them;
  2. else its postal codes: a section goes to the code most of its street stretches have in INE's
     street register of the same date.

A part under 500 residents joins the neighbour it shares the longest border with. The area id is
`ES` and the municipality's INE code, and for a part also the district and number of its first
section: ES28079 is a municipality, ES2807901001 a part of one.

Regions are the 50 provinces, Ceuta and Melilla.

Outputs
  cache/es_raw.geojson   areas, WGS84 (git-ignored)
  cache/residents.json   [[x, y, residents], ...] in EPSG:3035, at a point inside each inhabited
                         1 km square of Eurostat's census grid, or the section itself when smaller
  cache/sections.json    {section of 2021: area}
  cache/areas.pkl        the same areas in EPSG:3035, for the tables of later years' sections
  areas.json             {id: {name, la, area_m2}}
  authorities.json       {municipality code: name}
  regions.json           52 regions with their municipalities

Sources: INE, census sections 1 January 2021, street register (callejero) 1 January 2021 and the
census of 2021 by section (CC BY 4.0); OpenStreetMap contributors (ODbL).

Usage: python scripts/es/fetch_es_boundaries.py <spain.osm.pbf>
       Needs osmium-tool. Spain's extract at download.openstreetmap.fr (extracts/europe/) leaves out the
       Canary Islands, Ceuta and Melilla (extracts/africa/spain/): join the four with `osmium merge`,
       and keep the date with --output-header=osmosis_replication_timestamp=<the first file's>.
"""

from __future__ import annotations

import io
import json
import re
import subprocess
import sys
import unicodedata
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import requests
import shapely
from pyproj import Transformer
from shapely.geometry import mapping

HERE = Path(__file__).resolve().parent
CACHE = HERE / "cache"
SECTIONS = "https://www.ine.es/prodyser/cartografia/seccionado_{}.zip"
STREETS = "https://www.ine.es/prodyser/callejero/caj_esp/caj_esp_012021.zip"
GRID = "https://gisco-services.ec.europa.eu/census/2021/Eurostat_Census-GRID_2021_V2.2.zip"
CENSUS = "https://www.ine.es/censos2021/C2021_Indicadores.csv"
SPLIT_FROM = 20_000
SMALLEST = 500
AREA_ID = re.compile(r"ES\d{5}(\d{5})?")
# INE's province names, as people say them.
PROVINCE = {
    "01": "Álava", "02": "Albacete", "03": "Alicante", "04": "Almería", "05": "Ávila", "06": "Badajoz", "07": "Islas Baleares",
    "08": "Barcelona", "09": "Burgos", "10": "Cáceres", "11": "Cádiz", "12": "Castellón", "13": "Ciudad Real", "14": "Córdoba",
    "15": "A Coruña", "16": "Cuenca", "17": "Girona", "18": "Granada", "19": "Guadalajara", "20": "Gipuzkoa", "21": "Huelva",
    "22": "Huesca", "23": "Jaén", "24": "León", "25": "Lleida", "26": "La Rioja", "27": "Lugo", "28": "Madrid", "29": "Málaga",
    "30": "Murcia", "31": "Navarra", "32": "Ourense", "33": "Asturias", "34": "Palencia", "35": "Las Palmas", "36": "Pontevedra",
    "37": "Salamanca", "38": "Santa Cruz de Tenerife", "39": "Cantabria", "40": "Segovia", "41": "Sevilla", "42": "Soria",
    "43": "Tarragona", "44": "Teruel", "45": "Toledo", "46": "Valencia", "47": "Valladolid", "48": "Bizkaia", "49": "Zamora",
    "50": "Zaragoza", "51": "Ceuta", "52": "Melilla",
}


def download(url: str, name: str) -> Path:
    path = CACHE / name
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        with requests.get(url, stream=True, timeout=900, headers={"User-Agent": "Mozilla/5.0 (compatible; open-data-fetch)"}) as r:
            r.raise_for_status()
            part = path.with_suffix(".part")
            with open(part, "wb") as out:
                for chunk in r.iter_content(1 << 20):
                    out.write(chunk)
        part.rename(path)
    return path


def census() -> pd.DataFrame:
    d = pd.read_csv(download(CENSUS, "c2021.csv"), dtype={k: str for k in ("ccaa", "cpro", "cmun", "dist", "secc")})
    d.index = d.cpro.str.zfill(2) + d.cmun.str.zfill(3) + d.dist.str.zfill(2) + d.secc.str.zfill(3)
    return d


def sections(year: int) -> gpd.GeoDataFrame:
    """INE's census sections of 1 January, EPSG:3035."""
    path = download(SECTIONS.format(year), f"sec{year}.zip")
    with zipfile.ZipFile(path) as z:
        shp = next(n for n in z.namelist() if n.endswith(".shp"))
    g = gpd.read_file(f"zip://{path}!{shp}")[["CUSEC", "CUMUN", "NMUN", "geometry"]].to_crs(3035)
    g["geometry"] = shapely.make_valid(g.geometry.values)
    return g


def spoken(name: str) -> str:
    """INE files "Coruña, A" under C."""
    def turn(n: str) -> str:
        m = re.fullmatch(r"(.+), (\S+)", n)
        return n if not m else m[2] + ("" if m[2].endswith("'") else " ") + m[1]
    return "/".join(turn(p) for p in name.strip().split("/"))


def slug(s: str) -> str:
    s = "".join(c for c in unicodedata.normalize("NFD", s.lower()) if not unicodedata.combining(c))
    return re.sub(r"[^a-z]+", "_", s).strip("_")


def neighbourhoods(pbf: str) -> dict[str, gpd.GeoDataFrame]:
    """OpenStreetMap's administrative areas below the municipality, by admin_level."""
    import osmium
    from shapely import wkb
    small = CACHE / "es_admin.osm.pbf"
    if not small.exists():
        subprocess.run(["osmium", "tags-filter", "-o", str(small), pbf, "r/boundary=administrative"], check=True)
    make, rows = osmium.geom.WKBFactory(), []
    for o in osmium.FileProcessor(str(small)).with_areas():
        if o.is_area() and not o.from_way() and o.tags.get("boundary") == "administrative" and o.tags.get("admin_level") in ("9", "10") and o.tags.get("name"):
            try:
                rows.append((o.tags["admin_level"], o.tags["name"].strip(), wkb.loads(make.create_multipolygon(o), hex=True)))
            except RuntimeError:  # an open ring
                continue
    return {level: gpd.GeoDataFrame({"name": [r[1] for r in rows if r[0] == level]}, crs=4326,
                                    geometry=[shapely.make_valid(r[2]) for r in rows if r[0] == level]).to_crs(3035) for level in ("9", "10")}


def postal_codes() -> dict[str, str]:
    votes: dict[str, Counter] = defaultdict(Counter)
    with zipfile.ZipFile(download(STREETS, "caj_012021.zip")) as z:
        with zipfile.ZipFile(io.BytesIO(z.read("caj_esp_012021/TRAM-NAL.F201231.zip"))) as y:
            for line in y.open(y.namelist()[0]):
                code = line[42:47].decode("latin1")
                if code.isdigit():
                    votes[line[:10].decode("latin1")][code] += 1
    return {s: v.most_common(1)[0][0] for s, v in votes.items()}


def split(g: gpd.GeoDataFrame, levels: dict, codes: dict[str, str]) -> tuple[dict[str, str], Counter]:
    """{section: name of its part} for the sections of the municipalities that are divided."""
    names, how = {}, Counter()
    share = {}
    for level, b in levels.items():
        si, bi = shapely.STRtree(b.geometry.values).query(g.geometry.values, predicate="intersects")
        a = shapely.area(shapely.intersection(g.geometry.values[si], b.geometry.values[bi]))
        best = pd.DataFrame({"s": g.CUSEC.values[si], "b": bi, "a": a}).sort_values("a").drop_duplicates("s", keep="last").set_index("s")
        share[level] = (best.b, best.a / g.set_index("CUSEC").area.reindex(best.index))
    for mun, q in g.groupby("CUMUN"):
        people, done = q.set_index("CUSEC")["pop"], False
        for level in ("10", "9"):
            at, part = (s.reindex(people.index) for s in share[level])
            inside = part.fillna(0) > .5
            n = at[inside].nunique()
            if n < 2 or people[inside].sum() < .9 * people.sum() or people[part.fillna(0) > .9].sum() < .7 * people.sum() \
                    or people.sum() / n > 30_000 or people.sum() / n < 1000 or people[inside].groupby(at[inside]).sum().max() > 70_000:
                continue
            centre = dict(zip(q.CUSEC, shapely.point_on_surface(q.geometry.values)))
            known = list(at[inside].index)
            tree = shapely.STRtree([centre[s] for s in known])
            for s in people.index:
                home = at[s] if inside[s] else at[known[tree.nearest(centre[s])]]
                names[s] = levels[level].name.iloc[int(home)] + f"\t{int(home)}"
            how["OpenStreetMap level " + level] += 1
            done = True
            break
        if not done:
            for s in people.index:
                names[s] = codes[s]
            how["postal codes"] += 1
    return names, how


def main() -> None:
    CACHE.mkdir(exist_ok=True)
    c, g = census(), sections(2021)
    if set(c.index) != set(g.CUSEC):
        print(f"sections without a polygon: {len(set(c.index) - set(g.CUSEC))}, without a census row: {len(set(g.CUSEC) - set(c.index))}", file=sys.stderr)
    g["pop"] = g.CUSEC.map(c.t1_1).fillna(0).astype(int)
    if not 47_390_000 < g["pop"].sum() < 47_410_000:
        raise SystemExit(f"{g['pop'].sum():,} residents")
    municipality = {m: spoken(n) for m, n in zip(g.CUMUN, g.NMUN)}
    size = g.groupby("CUMUN")["pop"].sum()
    big = g[g.CUMUN.isin(size[size >= SPLIT_FROM].index)]
    names, how = split(big, neighbourhoods(sys.argv[1]), postal_codes())
    print(dict(how), file=sys.stderr)
    g["part"] = [f"{m}\t{names[s]}" if s in names else m for m, s in zip(g.CUMUN, g.CUSEC)]

    parts = g.groupby("part").agg(CUMUN=("CUMUN", "first"), pop=("pop", "sum"))
    shapes = {p: shapely.union_all(q.geometry.values, grid_size=.01) for p, q in g.groupby("part")}
    into: dict[str, str] = {}
    for mun, q in parts[parts.index.str.contains("\t")].groupby("CUMUN"):
        live = dict(q["pop"])
        while len(live) > 1 and min(live.values()) < SMALLEST:
            p = min(live, key=lambda k: (live[k], k))
            others = [o for o in live if o != p]
            border = {o: shapely.length(shapely.intersection(shapes[p].boundary, shapes[o].boundary)) for o in others}
            o = max(others, key=lambda k: (border[k], -shapes[p].distance(shapes[k]), k))
            live[o] += live.pop(p)
            shapes[o] = shapely.union_all([shapes[o], shapes.pop(p)], grid_size=.01)
            into[p] = o
    def last(p: str) -> str:
        while p in into:
            p = into[p]
        return p
    g["part"] = g["part"].map(last)
    first = g.groupby("part").CUSEC.min()
    count = g.drop_duplicates("part").groupby("CUMUN").size()
    ids, areas = {}, {}
    for p in shapes:
        mun = p.split("\t")[0]
        whole = count[mun] == 1
        ids[p] = f"ES{mun}" if whole else f"ES{first[p]}"
        label = p.split("\t")[1] if not whole else ""
        areas[ids[p]] = {"name": municipality[mun] if whole else f"{municipality[mun]} {label}" if label.isdigit() else label,
                         "la": mun, "area_m2": round(shapes[p].area)}
    # A "Centro" says little in a list of the whole country: names found in several towns carry theirs.
    towns = defaultdict(set)
    for d in areas.values():
        towns[d["name"].lower()].add(d["la"])
    for a, d in areas.items():
        if len(a) > 7 and len(towns[d["name"].lower()]) > 1:
            d["name"] = f"{municipality[d['la']]} – {d['name']}"
    twice = Counter((d["la"], d["name"]) for d in areas.values())
    for a, d in areas.items():
        if twice[d["la"], d["name"]] > 1:
            d["name"] += f" ({int(a[-5:-3])}-{int(a[-3:])})"
    if not all(AREA_ID.fullmatch(a) for a in areas) or len(areas) != len(shapes):
        raise SystemExit("unexpected area ids")

    by_id = gpd.GeoDataFrame({"id": [ids[p] for p in shapes]}, geometry=list(shapes.values()), crs=3035).sort_values("id", ignore_index=True)
    by_id.to_pickle(CACHE / "areas.pkl")
    slim = shapely.coverage_simplify(by_id.geometry.values, 10)
    if not all(s.area for s in slim):
        raise SystemExit("an area vanished in the simplification")
    to_wgs = Transformer.from_crs(3035, 4326, always_xy=True).transform
    out = [{"type": "Feature", "properties": {"deso": a},  # `deso`: the shared fetchers' name for an area id
            "geometry": mapping(shapely.set_precision(shapely.transform(s, to_wgs, interleaved=False), 1e-6))} for a, s in zip(by_id.id, slim)]
    (CACHE / "es_raw.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": out}))
    (CACHE / "sections.json").write_text(json.dumps({s: ids[p] for s, p in zip(g.CUSEC, g["part"])}))
    (CACHE / "residents.json").write_text(json.dumps(residents(g.geometry.values, g["pop"].values)))
    province: dict[str, set] = defaultdict(set)
    for m in municipality:
        province[m[:2]].add(m)
    dump = lambda p, d: (HERE / p).write_text(json.dumps(d, ensure_ascii=False, indent=1, sort_keys=True) + "\n")  # noqa: E731
    dump("areas.json", areas)
    dump("authorities.json", municipality)
    dump("regions.json", sorted(({"id": "es_" + slug(PROVINCE[p]), "name": PROVINCE[p], "authorities": sorted(ms)} for p, ms in province.items()), key=lambda r: r["id"]))
    print(f"{len(areas)} areas, {len(municipality)} municipalities, {len(province)} regions", file=sys.stderr)


def residents(shapes: np.ndarray, people: np.ndarray) -> list[list[float]]:
    """[x, y, residents] of each shape (EPSG:3035), shared out between the 1 km squares of Eurostat's
    census grid it reaches by the residents there: a rural section is mostly empty land, so its
    middle says little about where anyone lives."""
    import rasterio
    with rasterio.open(f"/vsizip/{download(GRID, 'census_grid.zip')}/ESTAT_OBS-VALUE-T_2021_V2.tiff") as r:
        grid, t = r.read(1), r.transform
    row, col = np.nonzero(grid > 0)
    x, y = t.c + col * 1000, t.f - row * 1000
    west, south, east, north = shapely.total_bounds(shapes)
    near = (x > west - 1000) & (x < east) & (y > south) & (y < north + 1000)
    x, y, n = x[near], y[near], grid[row[near], col[near]]
    cells = shapely.box(x, y - 1000, x + 1000, y)
    si, gi = shapely.STRtree(cells).query(shapes, predicate="intersects")
    piece = shapely.intersection(shapes[si], cells[gi])
    at = shapely.point_on_surface(piece)
    d = pd.DataFrame({"s": si, "w": shapely.area(piece) * n[gi], "x": shapely.get_x(at), "y": shapely.get_y(at)})
    d = d[d.w > 0]
    d["n"] = d.w / d.groupby("s").w.transform("sum") * people[d.s]
    out = [[round(a), round(b), round(float(c), 2)] for a, b, c in zip(d.x, d.y, d.n) if c > .01]
    for i in sorted(set(range(len(shapes))) - set(d.s)):
        if people[i]:
            p = shapely.point_on_surface(shapes[i])
            out.append([round(p.x), round(p.y), float(people[i])])
    print(f"{len(out)} places with residents, {sum(r[2] for r in out):,.0f} residents", file=sys.stderr)
    return out


if __name__ == "__main__":
    main()
