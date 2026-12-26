#!/usr/bin/env python3
"""Ireland's service, environment and register layers, per Electoral Division.

Where a source covers every country, the Swedish fetcher in scripts/se/ does the work and
this file points it at the Irish areas and files; the fetchers' docstrings hold the methods.

  osm       osm_ie.json       service counts from the OSM extract (fetch_se_osm.py); also
                              cache/towns.json, the towns `transit` measures to
  water     water_ie.json     resident-weighted distance to water (fetch_se_water_proximity.py)
  air       air_ie.json       FMI SILAM (fetch_se_air_quality.py)
  canopy    canopy_ie.json    Copernicus Tree Cover Density (fetch_se_canopy.py)
  light     light_ie.json     NASA VIIRS Black Marble 2024 (fetch_se_light.py)
  noise     noise_ie.json     road-traffic Lden 2022 from the EPA's strategic noise maps, major
                              roads and the Dublin, Cork and Limerick agglomerations (CC BY 4.0)
  transit   transit_ie.json   door-to-door public transport to the county's largest town
                              (fetch_se_transit.py) on the National Transport Authority's
                              timetable (GTFS, CC BY 4.0)
  stops     stops_ie.json     the stops a timetabled service calls at, from the same archive.
                              OpenStreetMap has two thirds of them, and few in the country
  register  register_ie.json  primary, post-primary and special schools with their coordinates
                              (Department of Education and Youth, CC BY 4.0)
  election  election_ie.json  the general election of 29 November 2024 per constituency
                              (Department of Housing, CC BY 4.0); a division takes the
                              constituency most of its residents live in

Residents are placed with cache/residents.json (fetch_ie_boundaries.py). `osm`, `water`,
`noise`, `register` and `election` need cache/ie_raw.geojson; the rest need public/data/ie_eds.geojson,
so build it first with `build_ie_geojson.py --base`.

Usage: python scripts/ie/fetch_ie_layers.py <layer> [file]
       file: the OSM extract for osm and water
             (download.openstreetmap.fr/extracts/europe/ireland-latest.osm.pbf), the GTFS
             archive for transit and stops (transportforireland.ie/transitData/Data/GTFS_All.zip)
"""

from __future__ import annotations

import json
import math
import re
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
CACHE = HERE / "cache"
RAW = CACHE / "ie_raw.geojson"
GEOJSON = ROOT / "public" / "data" / "ie_eds.geojson"
GRID = "small_areas_2022_on_1km_grid"
sys.path[:0] = [str(HERE.parent / "se"), str(HERE.parent)]

SCHOOLS = "https://services-eu1.arcgis.com/9HteQxumPOXiqlpG/arcgis/rest/services/Schools_Map_WFL1/FeatureServer/0/query"
CONSTITUENCIES = ("https://services-eu1.arcgis.com/FH5XCsx8rYXqnjF5/arcgis/rest/services/"
                  "ConstituencyBoundariesUngeneralised_National_Electoral_Boundaries_2023/FeatureServer/0/query")
RESULTS = ("https://opendata.housing.gov.ie/dataset/7ca52e7b-dd4d-4edd-b159-6ae111bbe538/resource/"
           "fb8a1f97-2683-4515-bac4-e2617222b20d/download/2024-dail-general-election-results.xlsx")
NOISE = "https://epa-inspire-atom.s3-eu-west-1.amazonaws.com/files/HH"  # the EPA's INSPIRE download feed
# The largest town of each county (Census 2022).
TOWNS = {
    "carlow": "Carlow", "cavan": "Cavan", "clare": "Ennis", "cork": "Cork", "donegal": "Letterkenny", "dublin": "Dublin",
    "galway": "Galway", "kerry": "Tralee", "kildare": "Naas", "kilkenny": "Kilkenny", "laois": "Portlaoise",
    "leitrim": "Carrick-on-Shannon", "limerick": "Limerick", "longford": "Longford", "louth": "Drogheda", "mayo": "Castlebar",
    "meath": "Navan", "monaghan": "Monaghan", "offaly": "Tullamore", "roscommon": "Roscommon", "sligo": "Sligo",
    "tipperary": "Clonmel", "waterford": "Waterford", "westmeath": "Athlone", "wexford": "Wexford", "wicklow": "Bray",
}


def write(name: str, data: dict) -> None:
    (HERE / name).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n")


def summary(name: str, values: dict) -> None:
    v = sorted(values.values())
    print(f"{name}: {len(v)} areas, min {v[0]}, median {v[len(v) // 2]}, p90 {v[int(len(v) * .9)]}, max {v[-1]}", file=sys.stderr)


def residents() -> list[tuple[float, float, float]]:
    cells = [tuple(c) for c in json.loads((CACHE / "residents.json").read_text()) if c[2] > 0]
    total = sum(c[2] for c in cells)
    if not 5_100_000 < total < 5_200_000:
        raise SystemExit(f"{total:,} residents: misread or partial")
    return cells


def itm(module) -> None:
    from pyproj import Transformer
    module.to_3006 = Transformer.from_crs("EPSG:4326", "EPSG:2157", always_xy=True).transform


def osm() -> None:
    import fetch_se_osm as m
    import osmium
    m.RAW, m.OUT = RAW, HERE / "osm_ie.json"
    m.main()
    write("osm_ie.json", json.loads(m.OUT.read_text()) | {"source": "OpenStreetMap contributors (ODbL), Ireland extract"})
    towns = defaultdict(list)
    for n in osmium.FileProcessor(sys.argv[1], osmium.osm.NODE).with_filter(osmium.filter.KeyFilter("place")):
        name = n.tags.get("name:en") or n.tags.get("name")
        if n.tags["place"] in ("city", "town") and name in TOWNS.values():
            towns[name].append([n.location.lon, n.location.lat])
    if any(len(towns[t]) != 1 for t in TOWNS.values()):
        raise SystemExit(f"towns not found once: { {t: towns[t] for t in TOWNS.values() if len(towns[t]) != 1} }")
    (CACHE / "towns.json").write_text(json.dumps({t: p[0] for t, p in towns.items()}))


def water() -> None:
    import fetch_se_water_proximity as m
    itm(m)
    m.RAW, m.OUT, m.population_grid, m.GRID_LAYER = RAW, HERE / "water_ie.json", residents, GRID
    m.main()
    write("water_ie.json", json.loads(m.OUT.read_text()) | {
        "source": "OpenStreetMap (natural=water ≥ 1 ha, natural=coastline) + CSO small areas and 1 km grid, Census 2022"})


def air() -> None:
    import fetch_se_air_quality as m
    m.GEOJSON, m.OUT, m.SWEDEN_BBOX = GEOJSON, HERE / "air_ie.json", "-11.0,51.0,-5.0,56.0"
    m.main()


def canopy() -> None:
    import fetch_se_canopy as m
    m.GEOJSON, m.OUT = GEOJSON, HERE / "canopy_ie.json"
    m.main()


def light() -> None:
    import fetch_se_light as m
    m.SE_GEOJSON, m.OUT, m.CACHE = GEOJSON, HERE / "light_ie.json", CACHE / "viirs_h5"
    m.TILES = [(16, 3), (17, 3)]  # 20 °W to 0, 50-60 °N
    m.main()


def noise() -> None:
    """The bands' midpoints averaged over each division on 10 m cells, unmapped ground at the
    40 dB background: Finland's method, and the one fetch_se_noise.py uses."""
    import zipfile

    import numpy as np
    from lxml import etree
    from pyproj import Transformer
    from rasterio.features import rasterize
    from rasterio.transform import from_origin
    from shapely.geometry import Polygon, mapping
    gml, hh = "{http://www.opengis.net/gml/3.2}", "{http://inspire.ec.europa.eu/schemas/hh/5.0}"
    to = Transformer.from_crs(4258, 2157, always_xy=True).transform
    band = {59: 57.5, 64: 62.5, 69: 67.5, 74: 72.5, 99: 77.5}  # by a band's upper end

    def ring(el):
        c = np.fromstring(el.find(f".//{gml}posList").text, sep=" ").reshape(-1, 2)
        return np.column_stack(to(c[:, 1], c[:, 0]))

    cell, west, south, east, north = 10, 410_000, 510_000, 780_000, 970_000
    grid = np.zeros(((north - south) // cell, (east - west) // cell), dtype=np.uint8)
    at = from_origin(west, north, cell, cell)
    shapes = defaultdict(list)
    for f in ("HH_IE_EPA_NOISE_Road_Lden", "HH_IE_EPA_NOISE_Road_Agglomeration_Lden"):
        path = CACHE / "noise" / f"{f}.zip"
        if not path.exists():
            path.parent.mkdir(exist_ok=True)
            with requests.get(f"{NOISE}/{f}.zip", stream=True, timeout=900) as r:
                r.raise_for_status()
                with open(path, "wb") as out:
                    for chunk in r.iter_content(1 << 20):
                        out.write(chunk)
        with zipfile.ZipFile(path) as z, z.open(f"{f}.gml") as src:
            polygons = []
            for _, el in etree.iterparse(src, tag=(f"{gml}PolygonPatch", f"{gml}Polygon", f"{hh}EnvHealthDeterminantMeasure"), huge_tree=True):
                if el.tag == f"{hh}EnvHealthDeterminantMeasure":
                    top = next(int(m.text) for m in el.iter(f"{hh}measure") if m.get("uom") == "dB_High")
                    shapes[top] += polygons
                    polygons = []
                else:
                    outer = ring(el.find(f"{gml}exterior"))
                    if len(outer) >= 4:
                        polygons.append(mapping(Polygon(outer, [h for i in el.findall(f"{gml}interior") if len(h := ring(i)) >= 4])))
                el.clear()
    print({k: len(v) for k, v in shapes.items()}, file=sys.stderr)
    if set(shapes) != set(band):
        raise SystemExit("unexpected noise bands")
    for top in sorted(shapes):  # the loudest last, where road and city mapping overlap
        rasterize(((g, top) for g in shapes[top]), out=grid, transform=at)
    areas = divisions_itm()
    level = np.full(256, 40.0)
    for top, mid in band.items():
        level[top] = mid
    values = {}
    for a, g in zip(areas["deso"], areas.geometry.values):
        x0, y0, x1, y1 = g.bounds
        c0, c1, r0, r1 = int((x0 - west) // cell), int((x1 - west) // cell) + 1, int((north - y1) // cell), int((north - y0) // cell) + 1
        inside = rasterize([(g, 1)], out_shape=(r1 - r0, c1 - c0), transform=from_origin(west + c0 * cell, north - r0 * cell, cell, cell), dtype="uint8")
        values[a] = round(float(level[grid[r0:r1, c0:c1][inside == 1]].mean()), 1)
    summary("noise", values)
    write("noise_ie.json", {"source": "EPA Ireland, strategic noise maps 2022 (END round 4), roads, Lden (CC BY 4.0)", "values": values})


def divisions_itm():
    import geopandas as gpd
    return gpd.read_file(RAW).to_crs(2157)


def transit() -> None:
    import fetch_se_transit as m
    import numpy as np
    import shapely
    from pyproj import Transformer
    towns = json.loads((CACHE / "towns.json").read_text())
    itm(m)
    m.SE_GEOJSON, m.CACHE, m.OUT, m.BIN = GEOJSON, CACHE, HERE / "transit_ie.json", CACHE / "transit_profile"
    m.SERVICE_DATE, m.WEST = "20270119", -11.0  # a Tuesday outside the school holidays
    m.TRAVEL_CENTRE = r"(?!)"  # stop names do not say which one is the centre's
    to = Transformer.from_crs(4326, 2157, always_xy=True).transform
    at = {t: to(*p) for t, p in towns.items()}
    m.hub_municipalities = lambda: [("ie_" + c, [(t, t)]) for c, t in sorted(TOWNS.items())]
    # The hub is the busiest stop near the town's centre, so only divisions there count as it.
    fc = json.loads(GEOJSON.read_text())["features"]
    here = {}
    for f in fc:
        g = shapely.transform(shapely.geometry.shape(f["geometry"]), to, interleaved=False)
        town = TOWNS[f["properties"]["city"][3:]]
        here[f["properties"]["pno"]] = town if g.distance(shapely.Point(at[town])) < 1000 else ""
    m.municipality_of = here.__getitem__

    def origins(codes, geoms):
        cells = np.array(residents())
        pi, gi = shapely.STRtree(geoms).query(shapely.points(cells[:, :2]), predicate="within")
        pi, first = np.unique(pi, return_index=True)
        owner = gi[first]
        rest = sorted(set(range(len(codes))) - set(owner.tolist()))
        rep = [geoms[g].representative_point() for g in rest]
        print(f"  {len(pi)} populated points, {len(rest)} divisions at their representative point", file=sys.stderr)
        return (np.vstack([cells[pi, :2], np.array([(p.x, p.y) for p in rep]).reshape(-1, 2)]),
                np.concatenate([cells[pi, 2], np.ones(len(rest))]), np.concatenate([owner, np.array(rest, dtype=int)]))

    m.origin_points, m.water.GRID_LAYER = origins, GRID
    m.main()
    write("transit_ie.json", json.loads(m.OUT.read_text()) | {
        "source": "GTFS (National Transport Authority, CC BY 4.0) + CSO small areas and 1 km grid, Census 2022"})


def stops() -> None:
    import csv
    import io
    import zipfile

    import geopandas as gpd
    import shapely
    with zipfile.ZipFile(sys.argv[1]) as z:
        def rows(name):
            return csv.DictReader(io.TextIOWrapper(z.open(name), "utf-8-sig"))
        served = {r["stop_id"] for r in rows("stop_times.txt")}
        at = {r["stop_id"]: shapely.Point(float(r["stop_lon"]), float(r["stop_lat"])) for r in rows("stops.txt") if r["stop_id"] in served}
        version = next(rows("feed_info.txt"), {}).get("feed_version")
    areas = divisions_itm()
    points = gpd.GeoSeries(list(at.values()), crs=4326).to_crs(2157)
    # 200 m past the edge: piers and stops on the coast road. Farther is Northern Ireland.
    pi, ai = shapely.STRtree(areas.geometry.values).query_nearest(points.values, max_distance=200, all_matches=False)
    n = Counter(areas["deso"][i] for i in ai)
    print(f"stops: {len(at)}, {len(pi)} in {len(n)} divisions", file=sys.stderr)
    if len(at) < 12_000 or len(pi) < .98 * len(at):
        raise SystemExit("not the whole timetable")
    write("stops_ie.json", {"source": "National Transport Authority, GTFS (CC BY 4.0)", "feed_version": version, "counts": n})


def arcgis(url: str, **query) -> list[dict]:
    out: list[dict] = []
    total = requests.get(url, params={"where": "1=1", "returnCountOnly": "true", "f": "json"}, timeout=120).json()["count"]
    while len(out) < total:
        r = requests.get(url, params={"where": "1=1", "resultOffset": len(out), "resultRecordCount": 1000,
                                      "f": "geojson", **query}, timeout=600)
        r.raise_for_status()
        page = r.json()["features"]
        if not page:
            raise SystemExit(f"{url}: got {len(out)} of {total}")
        out += page
    return out


def register() -> None:
    import shapely
    rows = arcgis(SCHOOLS, outFields="Roll_Number,Year,School_Type", orderByFields="OBJECTID", outSR=2157)
    schools = {f["properties"]["Roll_Number"]: f for f in rows}
    print(Counter((f["properties"]["Year"], f["properties"]["School_Type"]) for f in rows), file=sys.stderr)
    areas = divisions_itm()
    points = [shapely.Point(f["geometry"]["coordinates"]) if f["geometry"] else None for f in schools.values()]
    tree = shapely.STRtree(areas.geometry.values)
    n, unplaced = Counter(), 0
    for p in points:
        i = None if p is None else tree.nearest(p)
        if i is None or areas.geometry.values[i].distance(p) > 500:
            unplaced += 1
        else:
            n[areas["deso"][i]] += 1
    print(f"schools: {len(schools)}, {unplaced} without a place, {len(n)} divisions", file=sys.stderr)
    if len(schools) < 3800 or unplaced > 40:
        raise SystemExit("not the whole register")
    write("register_ie.json", {"source": "Department of Education and Youth, schools (CC BY 4.0)", "fetched": time.strftime("%Y-%m-%d"),
                               "active": len(schools), "unplaced": unplaced, "counts": {"school": n}})


def election() -> None:
    import geopandas as gpd
    import numpy as np
    import openpyxl
    import shapely
    path = CACHE / "election" / "ge2024.xlsx"
    if not path.exists():
        path.parent.mkdir(exist_ok=True)
        r = requests.get(RESULTS, timeout=300)
        r.raise_for_status()
        path.write_bytes(r.content)
    book = openpyxl.load_workbook(path, read_only=True, data_only=True)
    turnout, votes, valid = {}, defaultdict(dict), {}
    for r in book["General Statistics 2024"].iter_rows(values_only=True):
        if isinstance(r[1], int) and r[0] != "Totals":
            turnout[r[0].strip()] = round(r[3] / r[2] * 100, 1)
            valid[r[0].strip()] = r[7]
    parties: dict[int, str] = {}
    for r in book["Party Table 2025"].iter_rows(values_only=True):
        if r[0] == "Constituency":  # a new block of three parties, some of their names a column off
            parties = dict(zip((5, 10, 15), (str(v).strip() for v in r[4:] if v), strict=True))
        elif isinstance(r[1], int) and r[0].strip() != "Totals":
            for col, party in parties.items():
                votes[r[0].strip()][party] = r[col] or 0
    print(sorted({p for v in votes.values() for p in v}), file=sys.stderr)
    if len(turnout) != 43 or set(votes) != set(turnout):
        raise SystemExit(f"{len(turnout)} constituencies, votes for {len(votes)}")
    out = {}
    for c in turnout:
        n = [v for v in votes[c].values() if v]
        if sum(n) != valid[c]:
            raise SystemExit(f"{c}: the parties add up to {sum(n)}, not {valid[c]}")
        out[c] = {"turnout": turnout[c], "diversity": round(-sum(v / valid[c] * math.log(v / valid[c]) for v in n) / math.log(len(n)), 3)}

    g = gpd.GeoDataFrame.from_features(arcgis(CONSTITUENCIES, outFields="ENG_NAME_VALUE", outSR=2157))
    g["name"] = [re.sub(r"\s*\(\d\)$", "", n) for n in g["ENG_NAME_VALUE"]]
    if set(g["name"]) != set(out):
        raise SystemExit(f"names differ: {set(g['name']) ^ set(out)}")
    areas, people = divisions_itm(), np.array(residents())
    points = shapely.points(people[:, :2])

    def holder(geoms) -> np.ndarray:
        who = np.full(len(points), -1)
        gi, pi = shapely.STRtree(points).query(geoms, predicate="contains")
        who[pi] = gi
        off = np.nonzero(who < 0)[0]  # just off a shoreline
        who[off] = shapely.STRtree(geoms).nearest(points[off])
        return who
    ed, con = holder(areas.geometry.values), holder(shapely.make_valid(g.geometry.values))
    share: dict[str, Counter] = defaultdict(Counter)
    for e, c, n in zip(ed.tolist(), con.tolist(), people[:, 2].tolist()):
        share[areas["deso"][e]][g["name"][c]] += n
    values = {}
    for e, geom in zip(areas["deso"], areas.geometry.values):
        c = share[e].most_common(1)[0][0] if share[e] else g["name"][int(shapely.STRtree(g.geometry.values).nearest(geom.representative_point()))]
        values[e] = {"constituency": c, **out[c]}
    split = sum(max(s.values()) / sum(s.values()) < .95 for s in share.values())
    print(f"{len(values)} divisions, {split} with over 5 % of residents in another constituency", file=sys.stderr)
    write("election_ie.json", {"source": "Department of Housing, Local Government and Heritage, 34th Dáil General Election 29-11-2024 (CC BY 4.0)", "values": values})


LAYERS = {f.__name__: f for f in (osm, water, air, canopy, light, noise, transit, stops, register, election)}

if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] not in LAYERS:
        raise SystemExit(__doc__)
    layer = sys.argv.pop(1)  # the Swedish scripts read their file from argv[1]
    LAYERS[layer]()
