#!/usr/bin/env python3
"""Weather score per area for every country on the map -> scripts/weather.json.

How often the weather is good for being outdoors, April to October, by one method and from
one source everywhere. Every day of YEARS gets 0-100 from three things that all have to be
right at once, and the area's score is the mean over those days:

    100 x warmth(daily high) x dryness(rain) x sun(share of the day the sun shone)

    warmth   0 at 10 C or colder, rising to 1 at 20 C, 1 up to 26 C, falling to 0 at 34 C
    dryness  1 up to 0.3 mm, falling to 0 at 5 mm
    sun      0.1 under full overcast, rising to 1 when the sun shone 70 % of the daylight

The idea (a product of temperature, cloud and rain scores) is that of the tourism score
WeatherSpark publishes; the thresholds are ours and none of its data is used: it is
licensed and closed to crawlers. November to March is left out because a high of 10 C is
rare then in the north, so those months would only add zeros. A country in the southern
hemisphere needs its own season before it can be added.

A "fine day" is counted beside it, in days a year: a high of 18 C or more, under 1 mm of
rain, and sun for at least half of the daylight.

Source: ECMWF's global model IFS on its 9 km grid (O1280), hourly, read in byte ranges from
Open-Meteo's public archive on S3 (CC BY 4.0, no key). It covers the world, so a new country
needs no new source: a line in COUNTRIES and its population grid in population_cells(). It is
a model fed with observations, not a measurement, so it was checked against them (daily
figures, April-October 2021-2025):

  * 32 KNMI stations in the Netherlands: highs 0.9 C too cool, too much drizzle (87 days
    a season with 0.3 mm or more became 120), sun right once divided by SUN_BIAS, which had
    been set on Finnish and Swedish stations. HIGH_BIAS and DRIZZLE were set here. With them
    the station's score is met within 0.8 points on average.
  * MET Norway's 1 km observation grid at 12,390 areas in Finland, Sweden and Norway, with
    the same constants and nothing refitted: highs +0.1-0.3 C, days of 1 mm or more 68/69,
    64/66, 89/88. The score differs by 1.1-1.5 points on average, r 0.95-0.98; up to 6 on
    small islands, which read warmer than they are, and 12 in a few Norwegian valleys.
  * Sunshine at 15 Finnish and Swedish stations: 0.95-1.07 of the measured hours. No
    Norwegian station could be read without a key.
  * Ireland, same constants: highs -0.3 to +0.9 C at six stations, rainy days right on average,
    sunshine 0.98-1.19 of the measured at four (docs/IRELAND_EXPANSION.md).
  * France, same constants: highs -0.6 C at 249 stations, rainy days 66 against 63, sunshine 1.02
    at 27 (docs/FRANCE_EXPANSION.md). Spain: highs +0.1 C and rainy days 38 against 33 at 49
    stations, sunshine not checked (docs/SPAIN_EXPANSION.md).
Check a new country the same way before publishing it.

Tried before: MET Norway's grid (NGCD) itself, which stops at 52.4 N and dates its highs and
its rain differently (the file of day D holds D's high but D-1's rain); ERA5 and ERA5-Land,
coarser and further off; SMHI's STRANG sunshine, 27-30 % too high in Helsinki.

Read at one point per area, where people live: the populated grid cell nearest the
residents' centre of gravity, or a point inside the polygon when nobody lives there. The
high is moved from the model's ground level to the point's by LAPSE. A day missing from the
source leaves the area without a score, never filled. Each country and variable is kept
under scripts/cache/weather/ once fetched: delete a country's files after its areas change.
Network, so NOT part of build:data.

Needs omfiles, s3fs, scipy, pyproj, shapely 2.1+, and what the countries' own population-grid
modules import (osmium, pyogrio, geopandas).

Usage: python scripts/fetch_weather.py          every country, then writes weather.json
       python scripts/fetch_weather.py nl       fetches one alone, to run several side by side
       python scripts/fetch_weather.py nl --add replaces that country's values in weather.json
       then python scripts/apply_weather.py and npm run build:data
"""
from __future__ import annotations

import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import s3fs
from omfiles import OmFileReader
from pyproj import Transformer
from scipy.spatial import cKDTree
from shapely import STRtree, points, transform
from shapely.geometry import shape

HERE = Path(__file__).resolve().parent
DATA = HERE.parent / "public" / "data"
CACHE = HERE / "cache" / "weather"
OUT = HERE / "weather.json"
YEARS = range(2021, 2026)
MONTHS = range(4, 11)
SEASON = 214  # days from 1 April to 31 October
S3 = "openmeteo/data"
MODEL = f"{S3}/ecmwf_ifs"
LINES = 1280  # O1280: latitude lines from pole to equator, 20 cells on the first, 4 more on each next
MAX_SHORE_KM = 30  # further than this from the model's land, no value
LAPSE = 0.0065  # C per metre
# What the model gets evenly wrong against stations (see above).
SUN_BIAS = 1.12
HIGH_BIAS = 0.9  # C
DRIZZLE = 0.8  # mm a day

# {country: the build inputs holding its areas}. A new country is one line here and one in
# population_cells().
COUNTRIES = {
    "fi": ["metro_neighborhoods.geojson"],
    "se": ["se_deso.geojson", "se_regso.geojson"],
    "no": ["no_tracts.geojson"],
    "nl": ["nl_wijken.geojson"],
    "ie": ["ie_eds.geojson"],
    "uk": ["uk_areas.geojson"],
    "es": ["es_areas.geojson"],
    "fr": ["fr_areas.geojson"],
}
# No read-ahead: every read is a few kB at its own place in a 14 GB file.
fs = s3fs.S3FileSystem(anon=True, default_cache_type="none", config_kwargs={"max_pool_connections": 120})


def population_cells(country: str) -> tuple[list, int]:
    """(x, y, residents) of the national population grid and its EPSG code."""
    sys.path[:0] = [str(HERE / d) for d in ("se", "no", "nl", "ie", "uk", "es", "fr")]
    if country == "fi":
        path = HERE / "cache" / "population_grid_1km.json"
        if not path.exists():
            raise SystemExit("Run scripts/fetch_population_grid.py first")
        return json.loads(path.read_text())["cells"], 3067
    if country == "se":
        import fetch_se_water_proximity
        return fetch_se_water_proximity.population_grid(), 3006
    if country == "no":
        import fetch_no_layers
        return fetch_no_layers.population_grid(), 25833
    if country == "nl":
        import fetch_nl_layers
        return fetch_nl_layers.population_grid(), 28992
    if country == "ie":  # the CSO's small areas, at a point inside each: finer than a 1 km grid
        import fetch_ie_layers
        return fetch_ie_layers.residents(), 2157
    if country == "uk":  # output areas, about 130 households each
        return json.loads((HERE / "uk" / "cache" / "residents.json").read_text()), 27700
    if country in ("es", "fr"):  # census sections spread on Eurostat's 1 km grid; INSEE's 200 m squares
        return json.loads((HERE / country / "cache" / "residents.json").read_text()), 3035
    raise SystemExit(f"{country}: no population grid")


def home_points(country: str) -> dict[str, tuple[float, float]]:
    """{area id: (lon, lat)}: where the area's residents are."""
    path = CACHE / f"points_{country}.json"
    if path.exists():
        return {k: tuple(v) for k, v in json.loads(path.read_text()).items()}
    cells, epsg = population_cells(country)
    c = np.array(cells, float)
    x, y, pop, tree = c[:, 0], c[:, 1], c[:, 2], STRtree(points(c[:, 0], c[:, 1]))
    project = Transformer.from_crs(4326, epsg, always_xy=True).transform
    back = Transformer.from_crs(epsg, 4326, always_xy=True).transform
    out = {}
    for file in COUNTRIES[country]:
        for f in json.loads((DATA / file).read_text())["features"]:
            poly = transform(shape(f["geometry"]), project, interleaved=False).buffer(0)
            i = tree.query(poly, predicate="contains")
            if len(i):
                cx, cy = np.average(x[i], weights=pop[i]), np.average(y[i], weights=pop[i])
                j = i[np.argmin((x[i] - cx) ** 2 + (y[i] - cy) ** 2)]
                px, py = x[j], y[j]
            else:
                p = poly.representative_point()
                px, py = p.x, p.y
            lon, lat = back(px, py)
            out[f["properties"]["pno"]] = (round(lon, 5), round(lat, 5))
    path.write_text(json.dumps(out))
    return out


def elevations(country: str, lon: np.ndarray, lat: np.ndarray) -> np.ndarray:
    """Metres above sea level at each point (Copernicus DEM, 90 m)."""
    path = CACHE / f"dem_{country}.npy"
    if path.exists():
        return np.load(path)
    readers = {b: OmFileReader.from_fsspec(fs, f"{S3}/copernicus_dem90/static/lat_{b}.om")
               for b in np.unique(np.floor(lat).astype(int)).tolist()}

    def one(p):
        band = int(np.floor(p[1]))
        r = readers[band]
        row = min(int((p[1] - band) * r.shape[0]), r.shape[0] - 1)
        col = int((p[0] + 180) / 360 * r.shape[1])
        return float(r[row:row + 1, col:col + 1][0, 0])

    with ThreadPoolExecutor(32) as pool:
        dem = np.array(list(pool.map(one, zip(lon, lat))))
    np.save(path, dem)
    return dem


def grid() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """(lat, lon, height) of every cell, north to south; height is under -900 at sea."""
    path = CACHE / "ifs_grid.npy"
    if not path.exists():
        per_line = 20 + 4 * np.minimum(np.arange(2 * LINES), 2 * LINES - 1 - np.arange(2 * LINES))
        step = 180 / (2 * LINES + 0.5)
        lat = np.repeat((LINES - 1 - np.arange(2 * LINES)) * step + step / 2, per_line)
        lon = np.concatenate([np.arange(n) * 360 / n for n in per_line])
        height = OmFileReader.from_fsspec(fs, f"{MODEL}/static/HSURF.om")[0:1, :][0]
        np.save(path, np.stack([lat, np.where(lon >= 180, lon - 360, lon), height]))
    return tuple(np.load(path))


def nearest(lon: np.ndarray, lat: np.ndarray, land_only: bool) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """The four model cells nearest each point, their weights (inverse square of the distance)
    and their heights. Temperature is read over land alone: the sea's is not the shore's."""
    glat, glon, height = grid()
    pad = 2
    near = np.flatnonzero((glat > lat.min() - pad) & (glat < lat.max() + pad)
                          & (glon > lon.min() - 2 * pad) & (glon < lon.max() + 2 * pad)
                          & ((height > -900) | (not land_only)))
    xyz = lambda la, lo: np.c_[np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la)] * 6371  # noqa: E731
    km, k = cKDTree(xyz(np.radians(glat[near]), np.radians(glon[near]))).query(xyz(np.radians(lat), np.radians(lon)), 4)
    w = 1 / np.maximum(km, 1) ** 2
    w[km[:, 0] > MAX_SHORE_KM] = np.nan
    return near[k], w / w.sum(axis=1, keepdims=True), height[near[k]]


def hour_of(d: date) -> int:
    return (d - date(1970, 1, 1)).days * 24


def pieces(year: int) -> list[tuple[str, int, int]]:
    """(file, first hour, end hour) covering the season and a day on each side."""
    a, b = hour_of(date(year, 3, 31)), hour_of(date(year, 11, 2))
    if year <= 2022:  # a file a year up to here, then one per 21 days
        first = hour_of(date(year, 1, 1))
        return [(f"year_{year}", first, a, b)]
    return [(f"chunk_{n}", n * 504, max(a, n * 504), min(b, (n + 1) * 504)) for n in range(a // 504, (b - 1) // 504 + 1)]


def hourly(var: str, cells: np.ndarray, year: int) -> np.ndarray:
    """(cells, hours) from 31 March to 1 November, UTC. `cells` is sorted."""
    files = pieces(year)
    out = np.full((len(cells), files[-1][3] - files[0][2]), np.nan, "f4")
    readers = {f[0]: OmFileReader.from_fsspec(fs, f"{MODEL}/{var}/{f[0]}.om") for f in files}
    # Short runs, because one read fetches its pieces (6 cells by 21 days) one after another.
    block = cells // 24
    runs = np.split(np.arange(len(cells)), np.flatnonzero(np.diff(block)) + 1)
    jobs = [(f, i) for f in files for i in runs]

    def read(job):
        (name, start, a, b), i = job
        lo = int(cells[i[0]])
        for attempt in range(5):
            try:
                block = readers[name][0:1, lo:int(cells[i[-1]]) + 1, a - start:b - start]
                break
            except Exception as e:  # noqa: BLE001 - the reader's own error types vary
                if attempt == 4:
                    raise SystemExit(f"{var} {name}: {e}") from e
                time.sleep(2 ** attempt)
        out[i, a - files[0][2]:b - files[0][2]] = block.reshape(-1, b - a)[cells[i] - lo]

    with ThreadPoolExecutor(120) as pool:
        list(pool.map(read, jobs))
    return out


def sin_altitude(lat: np.ndarray, lon: np.ndarray, hours: np.ndarray) -> np.ndarray:
    """Sine of the sun's height, (cells, hours); hours since 1970."""
    n = hours / 24 - 10957.5
    g = np.radians((357.528 + 0.9856003 * n) % 360)
    lam = np.radians((280.46 + 0.9856474 * n) % 360 + 1.915 * np.sin(g) + 0.02 * np.sin(2 * g))
    eps = np.radians(23.439)
    dec = np.arcsin(np.sin(eps) * np.sin(lam))
    ra = np.arctan2(np.cos(eps) * np.sin(lam), np.cos(lam))
    h = np.radians((18.697374558 + 24.06570982441908 * n) % 24 * 15) - ra + np.radians(lon)[:, None]
    la = np.radians(lat)[:, None]
    return np.sin(la) * np.sin(dec) + np.cos(la) * np.cos(dec) * np.cos(h)


def sunny_minutes(direct: np.ndarray, lat: np.ndarray, lon: np.ndarray, hours: np.ndarray) -> np.ndarray:
    """Minutes of sunshine in each hour, from the direct radiation on the level (W/m2, mean of
    the hour ending at `hours`) against a clear sky's."""
    sines = np.stack([sin_altitude(lat, lon, hours - m / 60) for m in (5, 15, 25, 35, 45, 55)])
    up = (sines > np.sin(np.radians(3))).mean(axis=0)
    height = np.maximum(np.clip(sines, 0, None).mean(axis=0), 0.02)
    clear = 1353 * 0.7 ** ((1 / np.maximum(height, 0.05)) ** 0.678)  # Meinel, facing the sun
    return 60 * up * np.clip(direct / height / (0.9 * clear), 0, 1) / SUN_BIAS


def daily(country: str, var: str, cells: np.ndarray) -> np.ndarray:
    """(cells, days of all seasons): the high, the rain or the minutes of sun of each local day,
    the hour being the sun's (longitude / 15) rather than the clock's."""
    path = CACHE / f"{var}_{country}.npy"
    if path.exists():
        return np.load(path)
    lat, lon = (g[cells] for g in grid()[:2])
    offset = np.round(lon / 15).astype(int)
    out = []
    for year in YEARS:
        x = hourly(var, cells, year)
        if var == "direct_radiation":
            first = hour_of(date(year, 3, 31))
            x = sunny_minutes(x, lat, lon, first + np.arange(x.shape[1], dtype=float))
        # 1 April, 01:00 local to 24:00 local: each value is the hour that ends there.
        take = 25 - offset[:, None] + np.arange(SEASON * 24)[None, :]
        x = np.take_along_axis(x, take, axis=1).reshape(len(cells), SEASON, 24)
        out.append(x.max(axis=2) if var == "temperature_2m" else x.sum(axis=2))
        print(f"{country} {var} {year}", flush=True)
    result = np.concatenate(out, axis=1)
    np.save(path, result)
    return result


def at_points(country: str, var: str, cells: np.ndarray, weights: np.ndarray, shift=0.0) -> np.ndarray:
    """(points, days): the cells around each point, weighted; `shift` is added per cell."""
    unique, index = np.unique(cells, return_inverse=True)
    values, index = daily(country, var, unique), index.reshape(cells.shape)
    shift = np.broadcast_to(shift, weights.shape)
    return sum((values[index[:, k]] + shift[:, k, None]) * weights[:, k, None] for k in range(4))


def season_days() -> list[date]:
    return [date(y, 4, 1) + timedelta(n) for y in YEARS for n in range(SEASON)]


def country_days(country: str) -> tuple[list[str], np.ndarray, tuple[np.ndarray, np.ndarray, np.ndarray]]:
    """Area ids, latitudes, and the model's own (high, rain, minutes of sun) as (areas, days)."""
    home = home_points(country)
    lon, lat = np.array(list(home.values())).T
    cells, w, height = nearest(lon, lat, land_only=True)
    lift = (height - elevations(country, lon, lat)[:, None]) * LAPSE
    tx = at_points(country, "temperature_2m", cells, w, lift)
    cells, w, _ = nearest(lon, lat, land_only=False)
    return list(home), lat, (tx, at_points(country, "precipitation", cells, w),
                             at_points(country, "direct_radiation", cells, w))


def day_minutes(lat: np.ndarray, days: list[date]) -> np.ndarray:
    """Minutes from sunrise to sunset, (areas, days)."""
    dec = np.radians(23.44) * np.sin(2 * np.pi * (np.array([d.timetuple().tm_yday for d in days]) - 81) / 365.25)
    la = np.radians(lat)[:, None]
    cos_h = (np.sin(np.radians(-0.833)) - np.sin(la) * np.sin(dec)) / (np.cos(la) * np.cos(dec))
    return 1440 * np.arccos(np.clip(cos_h, -1, 1)) / np.pi


def day_score(tx, rr, sun_share):
    """0-100; tx in C, rr in mm, sun_share 0-1."""
    warmth = np.interp(tx, [10, 20, 26, 34], [0, 1, 1, 0])
    dryness = np.interp(rr, [0.3, 5], [1, 0])
    sun = np.interp(sun_share, [0, 0.7], [0.1, 1])
    return 100 * warmth * dryness * sun


def score_country(country: str) -> dict[str, dict]:
    ids, lat, (tx, rr, minutes) = country_days(country)
    tx, rr = tx + HIGH_BIAS, np.maximum(0, rr - DRIZZLE)
    days = season_days()
    share = np.clip(minutes / day_minutes(lat, days), 0, 1)
    ok = np.isfinite(tx) & np.isfinite(rr) & np.isfinite(minutes)
    month = np.array([d.month for d in days])
    a_year = lambda x: np.where(ok, x, 0).sum(axis=1) / len(YEARS)  # noqa: E731
    score = np.where(ok, day_score(tx, rr, share), 0)
    fine, sun, rain = a_year((tx >= 18) & (rr < 1) & (share >= 0.5)), a_year(minutes / 60), a_year(rr >= 1)
    months = np.stack([score[:, month == m].mean(axis=1) for m in MONTHS], axis=1)
    good = ok.all(axis=1)
    print(f"{country}: {good.sum()} of {len(ids)} areas scored; without: {[a for a, g in zip(ids, good) if not g][:20]}")
    print("  score 0/2/25/50/75/98/100 %:", np.percentile(score[good].mean(axis=1), [0, 2, 25, 50, 75, 98, 100]).round(1))
    if good.mean() < 0.98:
        raise SystemExit(f"{country}: too many areas without a score; nothing written")
    return {a: {"score": round(float(score[i].mean()), 1), "fine": round(float(fine[i])), "sun": round(float(sun[i])),
                "rain": round(float(rain[i])), "months": [round(float(x)) for x in months[i]]}
            for i, a in enumerate(ids) if good[i]}


def main() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    only = [a for a in sys.argv[1:] if a != "--add"]
    if only:  # one or a few countries, to fetch several side by side
        values = {a: v for c in only for a, v in score_country(c).items()}
        if "--add" not in sys.argv:
            return
        ids = {f["properties"]["pno"] for c in only for n in COUNTRIES[c]
               for f in json.loads((DATA / n).read_text())["features"]}
        values |= {a: v for a, v in json.loads(OUT.read_text())["values"].items() if a not in ids}
    else:
        values = {a: v for c in COUNTRIES for a, v in score_country(c).items()}
    OUT.write_text(json.dumps({
        "source": "ECMWF IFS analysis and short forecasts, 9 km, via Open-Meteo (temperature, precipitation, direct radiation)",
        "years": [YEARS[0], YEARS[-1]], "months": [MONTHS[0], MONTHS[-1]],
        "values": dict(sorted(values.items())),
    }, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
