#!/usr/bin/env python3
"""Statistics per area -> scripts/uk/stats.json.

The area's own figures:
  Census   residents, ages, country of birth, households, tenure, home type, work, qualifications.
           England and Wales 21 March 2021 (ONS, TS tables), Northern Ireland the same day (NISRA's
           table builder), Scotland 20 March 2022 (NRS, output areas summed to Intermediate Zones).
  Income   gross disposable household income 2023 per resident (ONS, statistics in development).
           The ONS publishes totals for the 2011 small areas; they are summed here, a 2011 area
           split by where its residents live. Divided by the residents of 2023 (England and Wales)
           or of the census (Scotland, Northern Ireland: no 2023 estimate on these areas).
  Price    median price of homes sold in 2023, from every sale in HM Land Registry's Price Paid
           Data (England and Wales, by postcode), from Registers of Scotland's medians for the 2011
           Intermediate Zones (weighted by where residents live). 2023 is the last year of the
           Scottish table. Northern Ireland's sales tables are not open to programs: no figure.
  Built    period of building, England and Wales (VOA, council tax stock 2025).
  Crime    data.police.uk, October 2024 to September 2026, England and Wales. Anti-social
           behaviour, which is not a crime, is left out.
Per local authority:
  Crime    Greater Manchester (its police send nothing to data.police.uk): ONS, year to March
           2024. Scotland: recorded crimes 2024/25 and 2025/26 without fraud, with anti-social
           offences, which are public order crimes in England.
           Northern Ireland: data.police.uk, by the coordinates (the areas' own).
  Accidents    injury collisions 2023-2025, Great Britain (DfT, STATS19).
  Price change UK House Price Index, mean of 2020 to mean of 2025.
  Completions  homes completed in the five years to March 2026 (ONS).

All Open Government Licence v3.0. A figure a source does not give is null here.

Usage: python scripts/uk/fetch_uk_stats.py   (after fetch_uk_boundaries.py)
"""

from __future__ import annotations

import csv
import io
import json
import re
import statistics
import sys
import zipfile
from collections import Counter, defaultdict

import geopandas as gpd
import numpy as np
import openpyxl
import requests
import shapely
from fetch_uk_boundaries import CACHE, HERE, ONS, SCOT, census, download, layer

ONS_FILE = "https://www.ons.gov.uk/file?uri=/"
GDHI = ONS_FILE + ("economy/regionalaccounts/grossdisposablehouseholdincome/datasets/"
                   "disaggregatingukannualsubnationalgrossdisposablehouseholdincomegdhitolowerlevelsofgeography")
SCOTTISH_CENSUS = "https://www.scotlandscensus.gov.uk/media/"
NI = "https://build.nisra.gov.uk/en/custom/table.csv?d={}&v=SDZ21&v={}"
SOA = "https://www.nisra.gov.uk/files/nisra/publications/SOA2011_Esri_Shapefile_0.zip"
SCOT_DATA = "https://data.gov.scot/dataset/"
PRICE_PAID = "http://prod.publicdata.landregistry.gov.uk.s3-website-eu-west-1.amazonaws.com/pp-2023.csv"
POSTCODES = "https://api.os.uk/downloads/v1/products/CodePointOpen/downloads?area=GB&format=CSV&redirect"
HPI = "http://publicdata.landregistry.gov.uk/market-trend-data/house-price-index-data/UK-HPI-full-file-2026-10.csv"
STOCK = "https://assets.publishing.service.gov.uk/media/6a0ad479f7c2e79c33db907d/CTSOP4.1.zip"
CRASHES = "https://data.dft.gov.uk/road-accidents-safety-data/dft-road-casualty-statistics-collision-last-5-years.csv"
BUILT = ONS_FILE + ("peoplepopulationandcommunity/housing/datasets/housebuildingukpermanentdwellingsstartedandcompletedbylocalauthority/"
                    "financialyearendingmarch2026/uklahousebuilding.xlsx")
CSP = ONS_FILE + ("peoplepopulationandcommunity/crimeandjustice/datasets/recordedcrimedatabycommunitysafetypartnershiparea/"
                  "yearendingmarch2024/csptablesyemar24correction.xlsx")
ERA = {"pre_1900": 1885, "1900_1918": 1909, "1919_1929": 1924, "1930_1939": 1935, "1945_1954": 1950, "1955_1964": 1960,
       "1965_1972": 1969, "1973_1982": 1978, "1983_1992": 1988, "1993_1999": 1996, "2000_2008": 2004}
VIOLENT = {"Violence and sexual offences", "Robbery"}
PROPERTY = {"Burglary", "Vehicle crime", "Bicycle theft", "Theft from the person", "Other theft", "Shoplifting", "Criminal damage and arson"}
CRIME_MONTHS = [f"{y}-{m:02d}" for y in (2024, 2025, 2026) for m in range(1, 13) if "2024-10" <= f"{y}-{m:02d}" <= "2026-09"]
MIN_SALES = 5
# Barnsley and Sheffield got new codes when a few homes changed sides in 2025.
RECODED = {"E08000038": "E08000016", "E08000039": "E08000019"}
MANCHESTER = {f"E080000{i:02d}" for i in range(1, 11)}


def num(s) -> int:
    return 0 if s in ("-", "", None) else int(str(s).replace(",", ""))


def reg(url: str, name: str):
    return download(url, f"reg/{name}")


def england_wales() -> dict[str, dict]:
    out: dict[str, dict] = defaultdict(dict)

    def table(ts: str, prefix: str) -> dict[str, dict[str, int]]:
        rows = {}
        for r in census(ts, "msoa"):
            rows[r["geography code"]] = {re.sub(r"\s*:\s*", ": ", k.removesuffix("; measures: Value").strip()).removeprefix(prefix + ": "): v for k, v in r.items()}
        if len(rows) != 7264:
            raise SystemExit(f"{ts}: {len(rows)} areas")
        return rows

    for a, r in table("ts007a", "Age").items():
        ages = {(int(re.search(r"\d+", k)[0]) if "under" not in k else 0): num(v) for k, v in r.items() if k.startswith("Aged")}
        out[a] |= age_figures({k: (v, k + 2.5) for k, v in ages.items()} | {85: (ages[85], 90.0)})
    for a, r in table("ts008", "Sex").items():
        out[a] |= {"women": num(r["Female"]), "men": num(r["Male"])}
    for a, r in table("ts004", "Country of birth").items():
        uk = num(r["Europe: United Kingdom"])
        out[a] |= {"born": num(r["Total"]), "born_uk": uk, "born_europe": num(r["Europe"]) - uk,
                   "born_africa": num(r["Africa"]), "born_asia": num(r["Middle East and Asia"])}
    one = "Single family household: "
    for a, r in table("ts003", "Household composition").items():
        lone = num(r[one + "Lone parent family: With dependent children"])
        out[a] |= {"hh": num(r["Total"]), "hh_single": num(r["One person household"]), "hh_lone": lone,
                   "hh_children": lone + num(r[one + "Married or civil partnership couple: Dependent children"])
                   + num(r[one + "Cohabiting couple family: With dependent children"]) + num(r["Other household types: With dependent children"])}
    for a, r in table("ts017", "Household size").items():
        out[a] |= {"hh_people": sum(n * num(v) for k, v in r.items() if re.match(r"\d", k) and "in household" in k for n in [int(k[0])]),
                   "hh_sized": sum(num(v) for k, v in r.items() if re.match(r"[1-8]", k) and "in household" in k)}
    for a, r in table("ts044", "Accommodation type").items():
        out[a] |= {"homes": num(r["Total: All households"]), "houses": sum(num(r[k]) for k in ("Detached", "Semi-detached", "Terraced"))}
    for a, r in table("ts054", "Tenure of household").items():
        out[a] |= {"tenure": num(r["Total: All households"]), "owned": num(r["Owned"]) + num(r["Shared ownership"]),
                   "rented": num(r["Social rented"]) + num(r["Private rented"])}
    p, s = "Economically active (excluding full-time students)", "Economically active and a full-time student"
    for a, r in table("ts066", "Economic activity status").items():
        out[a] |= {"adults": num(r["Total: All usual residents aged 16 years and over"]), "at_work": num(r[p + ": In employment"]) + num(r[s + ": In employment"]),
                   "jobless": num(r[p + ": Unemployed"]) + num(r[s + ": Unemployed"])}
    for a, r in table("ts067", "Highest level of qualification").items():
        out[a] |= {"edu": num(r["Total: All usual residents aged 16 years and over"]), "edu_high": num(r["Level 4 qualifications and above"])}
    return out


def age_figures(bands: dict[int, tuple[int, float]]) -> dict:
    n = sum(v for v, _ in bands.values())
    return {"pop": n, "age65": sum(v for k, (v, _) in bands.items() if k >= 65), "mean_age": round(sum(v * m for v, m in bands.values()) / n, 1) if n else None}


def scotland(zone_of: dict[str, str]) -> dict[str, dict]:
    path = CACHE / "reg" / "sc22.zip"
    if not path.exists():
        page = requests.get("https://www.scotlandscensus.gov.uk/documents/2022-output-area-data/", timeout=300)
        page.raise_for_status()
        path.write_bytes(page.content)
    z = zipfile.ZipFile(path)

    def table(code: str, *split: str):
        """{zone: {column: sum}}; `split` picks the columns of a table with two or three header rows."""
        name = next(n for n in z.namelist() if n.startswith(code + " "))
        rows = list(csv.reader(io.TextIOWrapper(z.open(name), "utf-8-sig")))
        first = next(i for i, r in enumerate(rows) if r and r[0].startswith("S00"))
        heads = [r for r in rows[3:first] if len(r) > 1]
        keep = [i for i in range(1, len(heads[0])) if all(h[i] == s for h, s in zip(heads[len(heads) - len(split):], split))] if split else range(1, len(heads[0]))
        label = {i: heads[1][i] if code == "UV102b" else heads[0][i] for i in keep if heads[0][i] or i}
        out: dict[str, Counter] = defaultdict(Counter)
        seen = 0
        for r in rows[first:]:
            if r and r[0].startswith("S00"):
                seen += 1
                for i, k in label.items():
                    out[zone_of[r[0]]][(heads[0][i], k) if code == "UV102b" else k] += num(r[i])
        if seen != 46363:
            raise SystemExit(f"{code}: {seen} output areas")
        return out

    out: dict[str, dict] = defaultdict(dict)
    for a, r in table("UV102b").items():
        bands = {}
        for (who, k), v in r.items():
            if who == "All people" and k != "All people":
                lo = int(re.search(r"\d+", k)[0])
                hi = 95 if "over" in k else int(re.findall(r"\d+", k)[-1]) + 1
                bands[lo] = (v, (lo + hi) / 2)
        out[a] |= age_figures(bands) | {"women": r["Female", "All people"], "men": r["Male", "All people"]}
    for a, r in table("UV204b", "All people", "Total").items():
        uk = r["Europe: United Kingdom: Total"]
        out[a] |= {"born": r["All people"], "born_uk": uk, "born_europe": r["Europe: Total"] - uk, "born_africa": r["Africa"], "born_asia": r["Middle East and Asia"]}
    for a, r in table("UV113").items():
        lone = sum(v for k, v in r.items() if "Lone parent family" in k and k.endswith(("One dependent child", "Two or more dependent children")))
        out[a] |= {"hh": r["All households"], "hh_single": r["One person household: Total"], "hh_lone": lone,
                   "hh_children": sum(v for k, v in r.items() if k.endswith(("One dependent child", "Two or more dependent children")))}
    size = ["One person", "Two people", "Three people", "Four people", "Five people", "Six people", "Seven people", "Eight or more people"]
    for a, r in table("UV406").items():
        out[a] |= {"hh_people": sum(n * r[k] for n, k in enumerate(size, 1)), "hh_sized": sum(r[k] for k in size)}
    for a, r in table("UV402").items():
        out[a] |= {"homes": r["All occupied households"], "houses": r["Whole house or bungalow: Total"]}
    for a, r in table("UV404").items():
        out[a] |= {"tenure": r["All occupied households"], "owned": r["Owned: Total"],
                   "rented": r["Social Rented: Council (LA) or Housing Association/ Registered Social Landlord"] + r["Private rented: Total"]}
    for a, r in table("UV601").items():
        out[a] |= {"adults": r["All people aged 16 and over"], "jobless": sum(v for k, v in r.items() if "Unemployed" in k),
                   "at_work": sum(v for k, v in r.items() if re.search(r"(Employee|employees) - Total$", k))}
    for a, r in table("UV501").items():
        out[a] |= {"edu": r["All people aged 16 and over"], "edu_high": r["Degree level qualifications or above"]}
    return out


def northern_ireland() -> dict[str, dict]:
    def table(kind: str, variable: str) -> dict[str, dict[str, int]]:
        out: dict[str, dict[str, int]] = defaultdict(dict)
        for r in csv.reader(io.StringIO(reg(NI.format(kind, variable), f"ni_{variable}.csv").read_text("utf-8-sig"))):
            if r[0].startswith("N21"):
                out[r[0]][r[3]] = int(r[4])
        if len(out) != 850:
            raise SystemExit(f"{variable}: {len(out)} areas")
        return out

    out: dict[str, dict] = defaultdict(dict)
    for a, r in table("PEOPLE", "AGE_BAND_5YR").items():
        out[a] |= age_figures({int(re.match(r"\d+", k)[0]): (v, 93.0 if "+" in k else int(re.match(r"\d+", k)[0]) + 2.5) for k, v in r.items()})
    for a, r in table("PEOPLE", "UR_SEX").items():
        out[a] |= {"women": r["Female"], "men": r["Male"]}
    for a, r in table("PEOPLE", "COB_BASIC").items():
        uk = sum(v for k, v in r.items() if "United Kingdom" in k)
        out[a] |= {"born": sum(r.values()), "born_uk": uk, "born_europe": sum(v for k, v in r.items() if k.startswith("Europe")) - uk,
                   "born_africa": r["Africa"], "born_asia": r["Middle East and Asia"]}
    for a, r in table("HOUSEHOLD", "HH_FAMILY_COMPOSITION_AGG23").items():
        young = {k: v for k, v in r.items() if k.endswith(("One dependent child", "Two or more dependent children"))}
        out[a] |= {"hh": sum(r.values()), "hh_single": sum(v for k, v in r.items() if k.startswith("One person")),
                   "hh_children": sum(young.values()), "hh_lone": sum(v for k, v in young.items() if "Lone parent" in k)}
    for a, r in table("HOUSEHOLD", "HH_SIZE_TC6").items():
        n = {int(re.search(r"\d", k)[0]): v for k, v in r.items()}
        out[a] |= {"hh_people": sum(k * v for k, v in n.items()), "hh_sized": sum(n.values())}
    for a, r in table("HOUSEHOLD", "ACCOMMODATION_TYPE").items():
        out[a] |= {"homes": sum(r.values()), "houses": sum(v for k, v in r.items() if k.startswith("Whole house"))}
    for a, r in table("HOUSEHOLD", "HH_TENURE").items():
        out[a] |= {"tenure": sum(r.values()), "owned": sum(v for k, v in r.items() if k.startswith(("Owner", "Shared"))),
                   "rented": sum(v for k, v in r.items() if "rented:" in k)}
    for a, r in table("PEOPLE", "ECONOMIC_ACTIVITY_AGG12").items():
        out[a] |= {"adults": sum(v for k, v in r.items() if k.startswith("Economically")), "jobless": sum(v for k, v in r.items() if "Unemployed" in k),
                   "at_work": sum(v for k, v in r.items() if k.startswith("Economically active") and "Unemployed" not in k)}
    for a, r in table("PEOPLE", "HIGHEST_QUALIFICATION").items():
        out[a] |= {"edu": sum(v for k, v in r.items() if k != "No code required"), "edu_high": next(v for k, v in r.items() if k.startswith("Level 4"))}
    return out


class Places:
    """Which area, or which polygon of another division, the residents live in."""

    def __init__(self):
        areas = gpd.read_file(CACHE / "uk_raw.geojson").to_crs(27700)
        self.codes, self.tree, self.geoms = areas["deso"].tolist(), shapely.STRtree(areas.geometry.values), areas.geometry.values
        people = np.array(json.loads((CACHE / "residents.json").read_text()), dtype=float)
        self.points, self.n = shapely.points(people[:, :2]), people[:, 2]
        self.area = self.holder(self.tree, self.points)

    @staticmethod
    def holder(tree, points, limit=None) -> np.ndarray:
        who = np.full(len(points), -1)
        pi, gi = tree.query(points, predicate="within")
        who[pi] = gi
        off = np.nonzero(who < 0)[0]
        if len(off):
            pi, gi = tree.query_nearest(points[off], max_distance=limit, all_matches=False)
            who[off[pi]] = gi
        return who

    def shares(self, geoms, nation: str) -> dict[int, Counter]:
        """{polygon: {area: residents}} for one nation's residents."""
        mine = np.array([self.codes[a][0] == nation for a in self.area])
        inside = self.holder(shapely.STRtree(geoms), self.points[mine])
        out: dict[int, Counter] = defaultdict(Counter)
        for g, a, n in zip(inside.tolist(), self.area[mine].tolist(), self.n[mine].tolist()):
            out[g][self.codes[a]] += n
        return out


def spread(values: dict[str, float], shares: dict[str, Counter]) -> Counter:
    """Totals of one division handed to the areas by where its residents live."""
    out: Counter = Counter()
    for code, v in values.items():
        n = sum(shares[code].values())
        for a, k in shares[code].items():
            out[a] += v * k / n
    return out


def income(at: Places, zones: dict[str, str]) -> dict[str, float]:
    book = openpyxl.load_workbook(CACHE / "reg" / "gdhi.xlsx", read_only=True)
    totals: dict[str, float] = {}
    for sheet in ("Table 1", "Table 2", "Table 3", "Table 4"):
        rows = book[sheet].iter_rows(values_only=True)
        next(rows)
        head = next(rows)
        if head[-1] not in (2023, "2023"):
            raise SystemExit(f"{sheet}: last year is {head[-1]}")
        for r in rows:
            if r[7] and r[7].strip().lower().startswith("gross disposable household income"):
                totals[r[0]] = float(r[-1]) * 1e6
    print("income totals", Counter(k[0] for k in totals), f"{sum(totals.values()) / 1e9:.0f} bn", file=sys.stderr)

    small = {r["geography code"]: int(r["Residence type: Total; measures: Value"]) for r in census("ts001", "lsoa")}
    up = {}
    for f in layer(f"{ONS}/OA_LSOA_MSOA_EW_DEC_2021_LU_v3/FeatureServer/0", "ew_lsoa", "LSOA21CD,MSOA21CD", "ObjectId", geometry=False):
        up[f["p"]["LSOA21CD"]] = f["p"]["MSOA21CD"]
    shares: dict[str, Counter] = defaultdict(Counter)
    for f in layer(f"{ONS}/LSOA11_LSOA21_LAD22_EW_LU_v5/FeatureServer/0", "ew_lsoa11", "LSOA11CD,LSOA21CD", "ObjectId", geometry=False):
        shares[f["p"]["LSOA11CD"]][up[f["p"]["LSOA21CD"]]] += small[f["p"]["LSOA21CD"]]
    dz = layer(f"{SCOT}/ScotGov/StatisticalUnits/MapServer/2", "s_dz11", "datazone", "objectid", step=200)
    for g, c in at.shares(shapely.make_valid([shapely.geometry.shape(f["g"]) for f in dz]), "S").items():
        shares[dz[g]["p"]["datazone"]] = c
    soa = gpd.read_file(f"zip://{reg(SOA, 'ni_soa.zip')}").to_crs(27700)
    for g, c in at.shares(soa.geometry.values, "N").items():
        shares[soa["SOA_CODE"][g]] = c
    lost = sum(v for k, v in totals.items() if not shares.get(k))
    print(f"income without an area: {lost / 1e6:.0f} m, {[k for k in totals if not shares.get(k)][:8]}", file=sys.stderr)
    if lost > .001 * sum(totals.values()):
        raise SystemExit("too much income without an area")
    return spread({k: v for k, v in totals.items() if shares.get(k)}, shares)


def history() -> dict[str, list]:
    """Residents by year, England and Wales (ONS mid-year estimates on the 2021 areas)."""
    out: dict[str, list] = defaultdict(list)
    for year in range(2019, 2025):
        rows = csv.DictReader(io.StringIO(reg(
            f"https://www.nomisweb.co.uk/api/v01/dataset/NM_2014_1.data.csv?geography=TYPE152&date={year}&gender=0&c_age=200&measures=20100"
            "&select=geography_code,obs_value", f"pop_{year}.csv").read_text("utf-8-sig")))
        n = 0
        for r in rows:
            out[r["GEOGRAPHY_CODE"]].append([year, int(r["OBS_VALUE"])])
            n += 1
        if n != 7264:
            raise SystemExit(f"population {year}: {n} areas")
    return out


def postcodes() -> dict[str, tuple[int, int]]:
    out = {}
    with zipfile.ZipFile(reg(POSTCODES, "codepo.zip")) as z:
        for n in z.namelist():
            if re.search(r"CSV/\w+\.csv$", n):
                for r in csv.reader(io.TextIOWrapper(z.open(n), "utf-8")):
                    if int(r[1]) < 90:
                        out[r[0].replace(" ", "")] = (int(r[2]), int(r[3]))
    return out


def prices(at: Places) -> tuple[dict, dict]:
    where, sales, points = postcodes(), [], []
    lost = 0
    with open(reg(PRICE_PAID, "pp-2023.csv"), newline="", encoding="utf-8") as f:
        for r in csv.reader(f):
            if r[14] == "A" and r[4] != "O":  # full market value, a home
                p = where.get(r[3].replace(" ", ""))
                if p:
                    sales.append(int(r[1]))
                    points.append(p)
                else:
                    lost += 1
    print(f"{len(sales):,} sales of 2023, {lost} without a place", file=sys.stderr)
    if len(sales) < 500_000 or lost > .01 * len(sales):
        raise SystemExit("not a year of sales")
    by: dict[str, list[int]] = defaultdict(list)
    for a, v in zip(at.holder(at.tree, shapely.points(np.array(points, dtype=float))).tolist(), sales):
        by[at.codes[a]].append(v)
    out = {a: round(statistics.median(v)) for a, v in by.items() if len(v) >= MIN_SALES and a[0] in "EW"}
    old = {}
    with open(reg(SCOT_DATA + "house_prices___residential_properties_sales_and_price/resource/3d9a31a5-4b62-436a-a537-7d9bbeba1723/download", "s_price.csv"), newline="", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            if r["GeographyType"] == "2011 Intermediate Zones" and r["DateCode"] == "2023" and r["Measurement"] == "Median":
                old[r["GeographyCode"]] = float(r["Value"])
    iz = layer(f"{SCOT}/ScotGov/StatisticalUnits/MapServer/6", "s_iz11", "interzone", "objectid", step=100)
    top, bottom, whole = Counter(), Counter(), Counter()
    for g, c in at.shares(shapely.make_valid([shapely.geometry.shape(f["g"]) for f in iz]), "S").items():
        v = old.get(iz[g]["p"]["interzone"])
        for a, n in c.items():
            whole[a] += n
            if v:
                top[a] += v * n
                bottom[a] += n
    out |= {a: round(top[a] / bottom[a]) for a in top if bottom[a] >= .8 * whole[a]}
    return out, {"sales": len(sales)}


def built() -> dict[str, int]:
    out = {}
    with zipfile.ZipFile(reg(STOCK, "ctsop4.zip")) as z:
        rows = csv.DictReader(io.TextIOWrapper(z.open(next(n for n in z.namelist() if n.endswith(".csv"))), "utf-8-sig"))
        for r in rows:
            if r["geography"] == "MSOA" and r["band"] == "All":
                n = {ERA.get(k[3:]) or int(k[3:]): num(v) for k, v in r.items() if k.startswith("bp_") and k != "bp_unkw"}
                if sum(n.values()) >= 100:
                    out[r["ecode"]] = round(sum(k * v for k, v in n.items()) / sum(n.values()))
    return out


def crime(at: Places, pop: dict[str, int], area_la: dict[str, str]) -> dict[str, dict]:
    up = {f["p"]["LSOA21CD"]: f["p"]["MSOA21CD"] for f in json.loads((CACHE / "ew_lsoa.json").read_text())}
    n: dict[str, Counter] = defaultdict(Counter)
    ni, unplaced, forces = [], 0, defaultdict(set)
    with zipfile.ZipFile(reg("https://data.police.uk/data/archive/latest.zip", "police.zip")) as z:
        for name in z.namelist():
            m = re.search(r"(\d{4}-\d\d)-(.+)-street\.csv$", name)
            # Transport police crimes are counted at stations; the official area figures leave them out.
            if not m or m[1] not in CRIME_MONTHS or m[2] in ("btp", "greater-manchester"):
                continue
            forces[m[2]].add(m[1])
            for r in csv.DictReader(io.TextIOWrapper(z.open(name), "utf-8")):
                kind = r["Crime type"]
                if kind == "Anti-social behaviour":
                    continue
                keys = ["all"] + ["violent"] * (kind in VIOLENT) + ["property"] * (kind in PROPERTY)
                if m[2] == "northern-ireland":
                    if r["Longitude"]:
                        ni.append((float(r["Longitude"]), float(r["Latitude"]), keys))
                    else:
                        unplaced += 1
                elif r["LSOA code"] in up:
                    for k in keys:
                        n[up[r["LSOA code"]]][k] += 1
                else:
                    unplaced += 1
    short = {f: len(m) for f, m in forces.items() if len(m) != len(CRIME_MONTHS)}
    if short or len(forces) != 43:  # 42 of the 43 territorial forces of England and Wales, and Northern Ireland's
        raise SystemExit(f"{len(forces)} forces, months missing: {short}")
    pts = gpd.GeoSeries(gpd.points_from_xy([c[0] for c in ni], [c[1] for c in ni]), crs=4326).to_crs(27700).values
    for a, (_, _, keys) in zip(at.holder(at.tree, pts).tolist(), ni):
        for k in keys:
            n[at.codes[a]][k] += 1
    print(f"crimes {sum(c['all'] for c in n.values()):,}, {unplaced:,} without a place", file=sys.stderr)
    years = len(CRIME_MONTHS) / 12
    out = {a: {k: round(n[a][k] / years / pop[a] * 1000, 3) for k in ("violent", "property", "all")} for a in pop if a[0] in "EWN" and area_la[a] not in MANCHESTER}

    residents = Counter()
    for a, p in pop.items():
        residents[area_la[a]] += p
    rate = {}
    rows = list(openpyxl.load_workbook(reg(CSP, "csp.xlsx"), read_only=True)["Table C3"].iter_rows(values_only=True))
    head = [re.sub(r"\s+", " ", str(c or "")).strip() for c in next(r for r in rows if r[0] and str(r[0]).startswith("Police Force"))]
    col = {k: next(i for i, c in enumerate(head) if c.startswith(k)) for k in ("Total recorded", "Violence against the person", "Sexual offences", "Robbery", "Theft offences", "Criminal damage")}
    for r in rows:
        if r[4] in MANCHESTER:
            c = {k: float(r[i]) for k, i in col.items()}
            rate[r[4]] = {"all": c["Total recorded"], "violent": c["Violence against the person"] + c["Sexual offences"] + c["Robbery"],
                          "property": c["Theft offences"] + c["Criminal damage"]}
    scot: dict[str, Counter] = defaultdict(Counter)
    with open(reg(SCOT_DATA + "recorded_crimes_and_offences", "s_crime.csv"), newline="", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            if r["GeographyCode"][:3] == "S12" and r["Measurement"] == "Count" and r["DateCode"] in ("2024/2025", "2025/2026"):
                scot[r["GeographyCode"]][r["Crime Or Offence"]] += float(r["Value"]) / 2
    for la, c in scot.items():
        group = lambda i: next(v for k, v in c.items() if k.startswith(f"All Group {i}:"))  # noqa: B023, E731
        fraud = c["Crimes: Group 3: Fraud"]
        rate[la] = {"all": c["All Crimes"] - fraud + group(6), "violent": group(1) + group(2), "property": group(3) - fraud + group(4)}
    if len(rate) != 42:
        raise SystemExit(f"crime for {len(rate)} of 42 authorities")
    for a in pop:
        if a not in out:
            la = area_la[a]
            out[a] = {k: round(v / residents[la] * 1000, 3) for k, v in rate[la].items()}
    return out


def authorities(pop: dict[str, int], area_la: dict[str, str]) -> dict[str, dict]:
    residents = Counter()
    for a, p in pop.items():
        residents[area_la[a]] += p
    index: dict[str, dict[str, list]] = defaultdict(lambda: defaultdict(list))
    with open(reg(HPI, "hpi.csv"), newline="", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            if r["Date"][-4:] in ("2020", "2025") and r["AveragePrice"]:
                index[RECODED.get(r["AreaCode"], r["AreaCode"])][r["Date"][-4:]].append(float(r["AveragePrice"]))
    hurt, years = Counter(), Counter()
    with open(reg(CRASHES, "stats19.csv"), newline="", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            years[r["collision_year"]] += 1
            if r["collision_year"] in ("2023", "2024", "2025"):
                hurt[RECODED.get(r["local_authority_ons_district"], r["local_authority_ons_district"])] += 1
    print("collisions", dict(years), file=sys.stderr)
    if min(years[y] for y in ("2023", "2024", "2025")) < 90_000:
        raise SystemExit("not three whole years of collisions")
    homes = {}
    for r in openpyxl.load_workbook(reg(BUILT, "build.xlsx"), read_only=True)["UK_Completions"].iter_rows(values_only=True):
        if r[2] and re.fullmatch(r"[EWSN]\d{8}", str(r[2])):
            homes[RECODED.get(r[2], r[2])] = r[-5:]
    out = {}
    for la in residents:
        h, built_ = index.get(la, {}), homes.get(la)
        ok = built_ and all(isinstance(v, (int, float)) for v in built_)
        out[la] = {
            "price_change": round((statistics.mean(h["2025"]) / statistics.mean(h["2020"]) - 1) * 100, 1) if h.get("2020") and h.get("2025") else None,
            "accidents": round(hurt[la] / 3 / residents[la] * 1000, 3) if hurt[la] else None,
            "completed": round(sum(built_) / residents[la] * 1000, 2) if ok else None,
        }
    for k in ("price_change", "accidents", "completed"):
        print("no", k, [la for la, v in out.items() if v[k] is None], file=sys.stderr)
    return out


def main() -> None:
    areas = json.loads((HERE / "areas.json").read_text())
    core = england_wales() | scotland(json.loads((CACHE / "output_areas.json").read_text())) | northern_ireland()
    if set(core) != set(areas):
        raise SystemExit(f"{len(core)} areas in the census tables, {len(areas)} on the map")
    print({n: sum(c["pop"] for a, c in core.items() if a[0] == n) for n in "EWSN"}, file=sys.stderr)
    at = Places()
    pop, area_la = {a: c["pop"] for a, c in core.items()}, {a: d["la"] for a, d in areas.items()}
    years, money, (price, about) = history(), income(at, areas), prices(at)
    era, crimes = built(), crime(at, pop, area_la)
    for a, c in core.items():
        people = dict(years.get(a, [])).get(2023) or c["pop"]
        c |= {"income": round(money[a] / people), "price": price.get(a), "built": era.get(a), "crime": crimes[a], "history": years.get(a)}
    local = authorities(pop, area_la)
    (HERE / "stats.json").write_text(json.dumps({
        "source": "ONS, NISRA, NRS, HM Land Registry, Registers of Scotland, VOA, DfT, police.uk (OGL v3.0)",
        "crime_months": [CRIME_MONTHS[0], CRIME_MONTHS[-1]], "sales": about["sales"], "core": core, "authorities": local,
    }, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n")
    q = lambda v: [v[round(p * (len(v) - 1))] for p in (0, .02, .1, .5, .9, .98, 1)]  # noqa: E731
    for nation in "EWSN":
        for k in ("income", "price", "built", "mean_age"):
            v = sorted(c[k] for a, c in core.items() if a[0] == nation and c[k] is not None)
            print(nation, k, len(v), q(v) if v else "", file=sys.stderr)
        for k in ("violent", "property", "all"):
            print(nation, k, q(sorted(c["crime"][k] for a, c in core.items() if a[0] == nation)), file=sys.stderr)


if __name__ == "__main__":
    main()
