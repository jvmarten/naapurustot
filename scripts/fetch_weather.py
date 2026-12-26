#!/usr/bin/env python3
"""Weather score per area for Finland, Sweden and Norway -> scripts/weather.json.

How often the weather is good for being outdoors, April to October, by one method in all
three countries. Every day of YEARS gets 0-100 from three things that all have to be right
at once, and the area's score is the mean over those days:

    100 x warmth(daily high) x dryness(rain) x sun(share of the day the sun shone)

    warmth   0 at 10 C or colder, rising to 1 at 20 C, 1 up to 26 C, falling to 0 at 34 C
    dryness  1 up to 0.3 mm, falling to 0 at 5 mm
    sun      0.1 under full overcast, rising to 1 when the sun shone 70 % of the daylight

The idea (a product of temperature, cloud and rain scores) is that of the tourism score
WeatherSpark publishes; the thresholds are ours and none of its data is used: it is
licensed and closed to crawlers. November to March is left out because a high of 10 C is
rare then, so those months would only add zeros.

A "fine day" is counted beside it, in days a year: a high of 18 C or more, under 1 mm of
rain, and sun for at least half of the daylight.

Sources, both CC BY 4.0 and keyless:
  * MET Norway, Nordic Gridded Climate Dataset (NGCD, type 1): observed daily high (TX) and
    rain (RR) on a 1 km grid. THE FILE DATED D COVERS 06 UTC ON D-1 TO 06 UTC ON D, so a
    day's weather is in the next day's file. MET asks callers not to open parallel
    sessions: one download at a time, only the part of each file that holds the values.
  * Copernicus ERA5 (hourly direct radiation, 0.25 degrees, ~28 km), read from Open-Meteo's
    public archive on S3 in byte ranges. An hour counts as sunny by its direct radiation
    against a clear sky's, interpolated between the cells and divided by SUN_BIAS.

SMHI's STRANG has sunshine itself at 2.5 km and was tried first. Checked against stations
(April-October 2023-2024) it ran 27-30 % too sunny in Helsinki and Vantaa but 8 % in
Stockholm, which would have put sun on the map that never shone. The ERA5 figure is 12 %
high on average in Finland (6 stations) and in Sweden (9), 5-22 % by station: an even error,
so one factor takes it out. No Norwegian station could be read without a key.

Read at one point per area, where people live: the populated grid cell nearest the
residents' centre of gravity (the national population grids the water layer uses), or a
point inside the polygon when nobody lives there. A mean over the polygon would give a
fjord village the weather of the mountains above it.

A day missing from any source is dropped, never filled. Resumable: everything fetched is kept
under scripts/cache/weather/. Network, so NOT part of build:data.

Needs h5py, omfiles, s3fs, scipy, pyproj, shapely 2.1+ and osmium (imported by the population-grid module).

Usage: python scripts/fetch_weather.py [--partial]   then python scripts/apply_weather.py
       --partial scores whatever is cached, for a look before the download is done.
"""
from __future__ import annotations

import io
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path

import h5py
import numpy as np
import requests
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
NGCD = ("https://thredds.met.no/thredds/fileServer/ngcd/version_26.09/{v}/type1/{d:%Y}/{d:%m}/"
        "NGCD_{v}_type1_version_26.09_{d:%Y%m%d}.nc")
# ERA5's rows and columns over the three countries (54-72 N, 4-32 E), as Open-Meteo counts them.
ERA_ROWS, ERA_COLS = np.arange(576, 649), np.arange(736, 849)
SUN_BIAS = 1.12
MAX_SHORE_M = 15_000  # a point on the grid's sea takes the nearest land cell this close

session = requests.Session()


def request(url: str, headers: dict | None = None, status: int = 200) -> requests.Response:
    for attempt in range(6):
        try:
            r = session.get(url, headers=headers, timeout=90)
            if r.status_code == status:
                return r
            why = r.status_code
        except requests.RequestException as e:
            why = e
        time.sleep(2 ** attempt)
    raise SystemExit(f"{url}: {why}")


def home_points() -> dict[str, tuple[float, float]]:
    """{area id: (x, y)} in EPSG:3035, where the area's residents are."""
    path = CACHE / "points.json"
    if path.exists():
        return {k: tuple(v) for k, v in json.loads(path.read_text()).items()}
    sys.path[:0] = [str(HERE / "se"), str(HERE / "no")]
    import fetch_no_layers
    import fetch_se_water_proximity
    fi = HERE / "cache" / "population_grid_1km.json"
    if not fi.exists():
        raise SystemExit("Run scripts/fetch_population_grid.py first")
    grids = [
        (["metro_neighborhoods.geojson"], json.loads(fi.read_text())["cells"], 3067),
        (["se_deso.geojson", "se_regso.geojson"], fetch_se_water_proximity.population_grid(), 3006),
        (["no_tracts.geojson"], fetch_no_layers.population_grid(), 25833),
    ]
    to_laea = Transformer.from_crs(4326, 3035, always_xy=True).transform
    out: dict[str, tuple[float, float]] = {}
    for files, cells, epsg in grids:
        c = np.array(cells, float)
        x, y = Transformer.from_crs(epsg, 3035, always_xy=True).transform(c[:, 0], c[:, 1])
        pop, tree = c[:, 2], STRtree(points(x, y))
        for file in files:
            for f in json.loads((DATA / file).read_text())["features"]:
                poly = transform(shape(f["geometry"]), to_laea, interleaved=False).buffer(0)
                i = tree.query(poly, predicate="contains")
                if len(i):
                    cx, cy = np.average(x[i], weights=pop[i]), np.average(y[i], weights=pop[i])
                    j = i[np.argmin((x[i] - cx) ** 2 + (y[i] - cy) ** 2)]
                    out[f["properties"]["pno"]] = (round(x[j]), round(y[j]))
                else:
                    p = poly.representative_point()
                    out[f["properties"]["pno"]] = (round(p.x), round(p.y))
    path.write_text(json.dumps(out))
    return out


def days() -> list[date]:
    """Every day of the season, every 16th first, so a run cut short still spans all years."""
    all_days = [date(y, 4, 1) + timedelta(n) for y in YEARS for n in range(214)]
    return [d for k in range(16) for d in all_days[k * 5 % 16::16]]


class RemoteFile(io.RawIOBase):
    """A file read over HTTP in ranges. Nine tenths of an NGCD file is the same lat/lon grid
    every day; h5py asks only for the parts it needs, ~1.5 MB of 10."""

    def __init__(self, url: str, ahead: list[tuple[int, int]]):
        self.url, self.pos, self.parts, self.size = url, 0, [], 0
        for a, b in ahead:
            self.fetch(a, b)

    def fetch(self, a: int, b: int) -> None:
        r = request(self.url, {"Range": f"bytes={a}-{b - 1}"}, 206)
        self.size = int(r.headers["Content-Range"].split("/")[1])
        self.parts.append((a, r.content))

    def readable(self): return True
    def seekable(self): return True
    def tell(self): return self.pos

    def seek(self, n, whence=0):
        self.pos = n + (0, self.pos, self.size)[whence]
        return self.pos

    def readinto(self, buf):
        n = min(len(buf), self.size - self.pos)
        if n <= 0:
            return 0
        for _ in range(2):
            for a, data in self.parts:
                if a <= self.pos and self.pos + n <= a + len(data):
                    buf[:n] = data[self.pos - a:self.pos - a + n]
                    self.pos += n
                    return n
            self.fetch(self.pos, min(self.size, self.pos + max(n, 1 << 17)))
        raise OSError(f"{self.url}: short read")


# Where the values sit in the files; a miss only costs one more request.
AHEAD = {"TX": [(0, 1 << 16), (6_250_000, 7_480_000)], "RR": [(0, 760_000), (6_860_000, 7_060_000)]}


def ngcd_grid(v: str, day: date) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    with h5py.File(RemoteFile(NGCD.format(v=v, d=day + timedelta(1)), AHEAD[v]), "r") as d:
        want = (day - date(1900, 1, 1)).days + 0.25
        if abs(d["time_bounds"][0][0] - want) > 0.01:
            raise SystemExit(f"{v} {day}: the file covers another day ({d['time_bounds'][0]})")
        grid = d[v][0]
        return np.where(grid == d[v].attrs["_FillValue"], np.nan, grid).astype("f4"), d["X"][:], d["Y"][:]


def fetch_ngcd(pts: np.ndarray) -> None:
    idx_path = CACHE / "cells.npy"
    if not idx_path.exists():
        grid, gx, gy = ngcd_grid("TX", days()[0])
        r, c = np.nonzero(np.isfinite(grid))
        dist, k = cKDTree(np.c_[gx[c], gy[r]]).query(pts)
        print(f"cells: {np.sum(dist > 1000)} points off the grid's land, furthest {dist.max():.0f} m", flush=True)
        far = dist > MAX_SHORE_M
        idx = np.where(far, -1, r[k] * grid.shape[1] + c[k])
        np.save(idx_path, idx)
    idx = np.load(idx_path)
    todo = [(v, d) for d in days() for v in ("TX", "RR") if not (CACHE / f"{v}_{d}.npy").exists()]
    t0 = time.time()
    for n, (v, d) in enumerate(todo, 1):
        grid = ngcd_grid(v, d)[0].ravel()
        out = CACHE / f"{v}_{d}.npy"
        tmp = out.with_suffix(".tmp.npy")
        np.save(tmp, np.where(idx < 0, np.nan, grid[idx]))
        tmp.replace(out)
        if n % 50 == 0:
            print(f"NGCD {n}/{len(todo)}  {(time.time() - t0) / n:.1f} s each", flush=True)


def sin_altitude(lat: np.ndarray, lon: np.ndarray, hours: np.ndarray) -> np.ndarray:
    """Sine of the sun's height, (hours, lat, lon); hours since 1970."""
    n = hours / 24 - 10957.5
    g = np.radians((357.528 + 0.9856003 * n) % 360)
    lam = np.radians((280.46 + 0.9856474 * n) % 360 + 1.915 * np.sin(g) + 0.02 * np.sin(2 * g))
    eps = np.radians(23.439)
    dec = np.arcsin(np.sin(eps) * np.sin(lam))[:, None, None]
    ra = np.arctan2(np.cos(eps) * np.sin(lam), np.cos(lam))
    gmst = np.radians((18.697374558 + 24.06570982441908 * n) % 24 * 15)
    h = (gmst - ra)[:, None, None] + np.radians(lon)[None, None, :]
    la = np.radians(lat)[None, :, None]
    return np.sin(la) * np.sin(dec) + np.cos(la) * np.cos(dec) * np.cos(h)


def sunny_share(direct: np.ndarray, hours: np.ndarray) -> np.ndarray:
    """Share of each hour with sunshine, from ERA5's direct radiation on the level (W/m2,
    mean of the hour ending at `hours`)."""
    lat, lon = ERA_ROWS / 4 - 90, ERA_COLS / 4 - 180
    sines = np.stack([sin_altitude(lat, lon, hours - m / 60) for m in (5, 15, 25, 35, 45, 55)])
    up = (sines > np.sin(np.radians(3))).mean(axis=0)
    height = np.maximum(np.clip(sines, 0, None).mean(axis=0), 0.02)
    clear = 1353 * 0.7 ** ((1 / np.maximum(height, 0.05)) ** 0.678)  # Meinel, facing the sun
    return up * np.clip(direct / height / (0.9 * clear), 0, 1) / SUN_BIAS


def era_files() -> dict[str, int]:
    """{file: its first hour since 1970}. Whole years up to 2021, then 21-day pieces."""
    hour = lambda d: (d - date(1970, 1, 1)).days * 24  # noqa: E731
    out = {}
    for y in YEARS:
        if y <= 2021:
            out[f"year_{y}"] = hour(date(y, 1, 1))
        else:
            for n in range(hour(date(y, 4, 1)) // 504, hour(date(y, 10, 31)) // 504 + 1):
                out[f"chunk_{n}"] = n * 504
    return out


def fetch_sun() -> None:
    """Minutes of sunshine per UTC day and ERA5 cell -> one array per file."""
    fs = s3fs.S3FileSystem(anon=True, config_kwargs={"max_pool_connections": 32})
    for n, (name, start) in enumerate(era_files().items(), 1):
        path = CACHE / f"sun_{name}.npy"
        if path.exists():
            continue
        reader = OmFileReader.from_fsspec(fs, f"openmeteo/data/copernicus_era5/direct_radiation/{name}.om")
        row = lambda r: reader[r:r + 1, ERA_COLS[0]:ERA_COLS[-1] + 1, :][0]  # noqa: B023, E731
        with ThreadPoolExecutor(32) as pool:
            direct = np.stack(list(pool.map(row, ERA_ROWS)))  # lat, lon, hour
        if not np.isfinite(direct).all():
            raise SystemExit(f"ERA5 {name}: holes in the radiation")
        hours = start + np.arange(direct.shape[2], dtype=float)
        minutes = 60 * sunny_share(direct.transpose(2, 0, 1), hours)
        np.save(path, minutes.reshape(-1, 24, *minutes.shape[1:]).sum(axis=1).astype("f4"))
        print(f"ERA5 {n}/{len(era_files())}", flush=True)


def load_sun(lat: np.ndarray, lon: np.ndarray) -> dict[date, np.ndarray]:
    """{day: minutes of sunshine at each point}, between the four nearest cells."""
    y, x = (lat + 90) * 4 - ERA_ROWS[0], (lon + 180) * 4 - ERA_COLS[0]
    y0, x0 = y.astype(int), x.astype(int)
    fy, fx = y - y0, x - x0
    out = {}
    for name, start in era_files().items():
        for i, g in enumerate(np.load(CACHE / f"sun_{name}.npy")):
            out[date(1970, 1, 1) + timedelta(start // 24 + i)] = (
                (g[y0, x0] * (1 - fx) + g[y0, x0 + 1] * fx) * (1 - fy)
                + (g[y0 + 1, x0] * (1 - fx) + g[y0 + 1, x0 + 1] * fx) * fy)
    return out


def day_minutes(lat: np.ndarray, day: date) -> np.ndarray:
    """Minutes from sunrise to sunset."""
    dec = np.radians(23.44) * np.sin(2 * np.pi * (day.timetuple().tm_yday - 81) / 365.25)
    la = np.radians(lat)
    cos_h = (np.sin(np.radians(-0.833)) - np.sin(la) * np.sin(dec)) / (np.cos(la) * np.cos(dec))
    return 1440 * np.arccos(np.clip(cos_h, -1, 1)) / np.pi


def day_score(tx, rr, sun_share):
    """0-100; tx in C, rr in mm, sun_share 0-1."""
    warmth = np.interp(tx, [10, 20, 26, 34], [0, 1, 1, 0])
    dryness = np.interp(rr, [0.3, 5], [1, 0])
    sun = np.interp(sun_share, [0, 0.7], [0.1, 1])
    return 100 * warmth * dryness * sun


def main() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    partial = "--partial" in sys.argv
    home = home_points()
    ids, pts = list(home), np.array(list(home.values()), float)
    print(f"{len(ids)} areas", flush=True)
    if not partial:
        fetch_sun()
        fetch_ngcd(pts)

    lon, lat = Transformer.from_crs(3035, 4326, always_xy=True).transform(pts[:, 0], pts[:, 1])
    suns = load_sun(lat, lon)

    # Per calendar month: sums and how many days had all three figures.
    n = np.zeros((len(MONTHS), len(ids)))
    total, fine, rain, sunny = (np.zeros_like(n) for _ in range(4))
    for d in days():
        files = [CACHE / f"{v}_{d}.npy" for v in ("TX", "RR")]
        if partial and not all(p.exists() for p in files):
            continue
        tx, rr = np.load(files[0]) - 273.15, np.load(files[1])
        minutes = suns[d]
        ok = np.isfinite(tx) & np.isfinite(rr) & np.isfinite(minutes)
        share = np.clip(minutes / day_minutes(lat, d), 0, 1)
        m = d.month - MONTHS[0]
        n[m] += ok
        total[m] += np.where(ok, day_score(tx, rr, share), 0)
        fine[m] += ok & (tx >= 18) & (rr < 1) & (share >= 0.5)
        rain[m] += ok & (rr >= 1)
        sunny[m] += np.where(ok, minutes / 60, 0)

    length = np.array([30, 31, 30, 31, 31, 30, 31])[:, None]
    need = 0.3 if partial else 0.9
    good = (n >= need * length * len(YEARS)).all(axis=0)
    per_month = lambda s: s / np.maximum(n, 1)  # noqa: E731
    year = lambda s: (per_month(s) * length).sum(axis=0)  # noqa: E731
    score, fine_y, rain_y, sun_y, months = year(total) / length.sum(), year(fine), year(rain), year(sunny), per_month(total)
    values = {a: {"score": round(float(score[i]), 1), "fine": round(float(fine_y[i])), "sun": round(float(sun_y[i])),
                  "rain": round(float(rain_y[i])), "months": [round(float(x)) for x in months[:, i]]}
              for i, a in enumerate(ids) if good[i]}
    print(f"{len(values)} of {len(ids)} areas scored; without: {[a for i, a in enumerate(ids) if not good[i]][:20]}")
    print("score 0/2/25/50/75/98/100 %:", np.percentile(score[good], [0, 2, 25, 50, 75, 98, 100]).round(1))
    if partial:
        json.dump(values, open(CACHE / "partial.json", "w"))
        return
    if len(values) < 0.98 * len(ids):
        raise SystemExit("Too many areas without a score; nothing written")
    OUT.write_text(json.dumps({
        "source": "MET Norway NGCD 26.09 (type 1, 1 km: TX, RR); Copernicus ERA5 via Open-Meteo (0.25 deg: direct radiation)",
        "years": [YEARS[0], YEARS[-1]], "months": [MONTHS[0], MONTHS[-1]],
        "values": dict(sorted(values.items())),
    }, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
