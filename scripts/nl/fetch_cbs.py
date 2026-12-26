#!/usr/bin/env python3
"""CBS and police tables for the Netherlands -> scripts/nl/cbs.json.

Per wijk (2023 division)
  core        85618NED Kerncijfers wijken en buurten 2023: residents, households, income,
              education, work, tenure, house type, assessed home value, land area
  population_history  residents 1 January 2018-2023, for wijken whose boundary held (below)
  crime       47018NED police-recorded offences by type, mean of 2024 and 2025. The table
              uses the 2026 division, so its buurten are assigned to the 2023 wijken (below)
Per gemeente (2023 division; the same 342 gemeenten in every later table)
  unemployment 86271NED, unemployed share of the labour force aged 15-74, 2025
  jobs        85481NED employee jobs by where they are and by where the employee lives,
              December 2025
  mean_age    03759ned residents by single year of age, 1 January 2026
  completed   70072ned new dwellings completed 2020-2025, and residents
  projection  85173NED regional projection 2023 -> 2040 (2021 division; merged gemeenten are
              summed into their successor)
  sale_price  83625NED mean sale price of existing homes, 2020 and 2025
  single_parent 71486ned one-parent households, 1 January 2023
  crime_change  47018NED recorded offences in 2020 and 2025

A cell CBS suppresses or cannot publish is null here and stays null.

Crime: a 2026 buurt belongs to the 2023 wijk that holds at least 95 % of its area. A wijk
gets a figure only when the buurten assigned to it cover at least 95 % of it; otherwise its
boundary moved and it has none. Population history: a wijk with the same code in 2018 and
2023 and under 1 % of its area changed, Sweden's rule (fetch_se_history.py). Sexual offences are not in this table at buurt level.

Usage: python scripts/nl/fetch_cbs.py
"""

from __future__ import annotations

import json
import sys
import time
import zipfile
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import geopandas as gpd
import requests
import shapely

HERE = Path(__file__).resolve().parent
CACHE = HERE / "cache"
CBS = "https://opendata.cbs.nl/ODataFeed/odata"
POLICE = "https://dataderden.cbs.nl/ODataFeed/odata"
MAP_2026 = "https://geodata.cbs.nl/files/Wijkenbuurtkaart/WijkBuurtkaart_2026_v1.zip"
CORE = {
    "pop": "AantalInwoners_5", "men": "Mannen_6", "women": "Vrouwen_7", "age65": "k_65JaarOfOuder_12",
    "origin_nl": "Nederland_17", "hh": "HuishoudensTotaal_29", "hh_single": "Eenpersoonshuishoudens_30",
    "hh_children": "HuishoudensMetKinderen_32", "hh_size": "GemiddeldeHuishoudensgrootte_33",
    "dwellings": "Woningvoorraad_35", "woz": "GemiddeldeWOZWaardeVanWoningen_36",
    "single_family": "PercentageEengezinswoning_37", "owned": "Koopwoningen_41", "rented": "HuurwoningenTotaal_42",
    "edu_low": "BasisonderwijsVmboMbo1_70", "edu_mid": "HavoVwoMbo24_71", "edu_high": "HboWo_72",
    "employed": "Nettoarbeidsparticipatie_74", "income": "GemGestandaardiseerdInkomenVanHuish_84",
    "low_income": "HuishoudensMetEenLaagInkomen_87", "area_ha": "OppervlakteTotaal_120", "land_ha": "OppervlakteLand_121",
}
# The police's own groups: 1.4 violence without sexual offences, and theft and burglary.
VIOLENT = ["1.4.2", "1.4.3", "1.4.4", "1.4.5", "1.4.6", "1.4.7"]
PROPERTY = ["1.1.1", "1.1.2", "1.2.1", "1.2.2", "1.2.3", "1.2.4", "1.2.5", "1.5.2", "1.6.2", "2.5.1", "2.5.2"]
MAP_2018 = "https://geodata.cbs.nl/files/Wijkenbuurtkaart/WijkBuurtkaart_2018_v3.zip"
HISTORY = {2018: "84286NED", 2019: "84583NED", 2020: "84799NED", 2021: "85039NED", 2022: "85318NED", 2023: "85618NED"}
CRIME_YEARS = ["2024JJ00", "2025JJ00"]
# Gemeenten of the projection's 2021 division that merged before 2023 -> successor.
MERGED = {
    "GM0370": "GM0439", "GM0398": "GM1980", "GM0416": "GM1980", "GM1685": "GM1991", "GM0856": "GM1991",
    "GM0756": "GM1982", "GM1684": "GM1982", "GM0786": "GM1982", "GM0815": "GM1982", "GM1702": "GM1982",
    "GM0501": "GM1992", "GM0530": "GM1992", "GM0614": "GM1992", "GM0457": "GM0363",
}


def feed(base: str, table: str, **params) -> list[dict]:
    """Every row of an OData query, following its pages. A page that will not load stops the run."""
    url, query, rows = f"{base}/{table}/TypedDataSet", {f"${k}": v for k, v in params.items()} | {"$format": "json"}, []
    while url:
        for attempt in range(5):
            try:
                r = requests.get(url, params=query, timeout=180)
                if r.status_code == 200:
                    break
            except requests.RequestException:
                if attempt == 4:
                    raise
            time.sleep(2 ** attempt)
        else:
            raise SystemExit(f"{table}: {r.status_code} {r.text[:200]}")
        d = r.json()
        rows += d["value"]
        url, query = d.get("odata.nextLink"), None
        if url and not url.startswith("http"):
            url = f"{base}/{table}/{url}"
    return rows


def core() -> dict:
    rows = feed(CBS, "85618NED", filter="substringof('WK',WijkenEnBuurten)",
                select=",".join(["WijkenEnBuurten", *CORE.values()]))
    return {r["WijkenEnBuurten"].strip(): {k: r[c] for k, c in CORE.items()} for r in rows}


def crime() -> dict:
    # One request per year and offence: the feed pages at 10,000 rows and has 18,609 areas.
    kinds = {"all": ["0.0.0"], "violent": VIOLENT, "property": PROPERTY}
    jobs = [(k, o, y) for k, os in kinds.items() for o in os for y in CRIME_YEARS]

    def one(job):
        k, o, y = job
        return k, feed(POLICE, "47018NED", select="WijkenEnBuurten,GeregistreerdeMisdrijven_1",
                       filter=f"Perioden eq '{y}' and SoortMisdrijf eq '{o:<6}' and substringof('BU',WijkenEnBuurten)")
    counts: dict[str, dict[str, float]] = {k: defaultdict(float) for k in kinds}
    with ThreadPoolExecutor(6) as pool:
        for k, rows in pool.map(one, jobs):
            for r in rows:
                counts[k][r["WijkenEnBuurten"].strip()] += r["GeregistreerdeMisdrijven_1"] or 0
    if len(counts["all"]) < 14000:
        raise SystemExit(f"offences for only {len(counts['all'])} buurten")

    folder = CACHE / "WijkBuurtkaart_2026_v1"
    if not folder.exists():
        path = CACHE / "wb2026.zip"
        path.write_bytes(requests.get(MAP_2026, timeout=900).content)
        with zipfile.ZipFile(path) as z:
            z.extractall(CACHE)
    bu = gpd.read_file(next(folder.glob("*.gpkg")), layer="buurten", columns=["buurtcode", "water"])
    bu = bu[bu["water"] == "NEE"].reset_index(drop=True)
    wk = gpd.read_file(CACHE / "WijkBuurtkaart_2023_v2" / "wijkenbuurten_2023_v2.gpkg", layer="wijken",
                       columns=["wijkcode", "water"], where="water = 'NEE'")
    b_geom, w_geom = shapely.make_valid(bu.geometry.values), shapely.make_valid(wk.geometry.values)
    wi, bi = shapely.STRtree(w_geom).query(b_geom, predicate="intersects")[::-1]
    shared = shapely.area(shapely.intersection(w_geom[wi], b_geom[bi], grid_size=0.01))
    b_area, w_area = shapely.area(b_geom), shapely.area(w_geom)
    members, covered = defaultdict(list), defaultdict(float)
    for w, b, a in zip(wi.tolist(), bi.tolist(), shared.tolist()):
        if a >= 0.95 * b_area[b]:
            members[w].append(bu["buurtcode"][b])
            covered[w] += a
    out = {}
    for w, codes in members.items():
        if covered[w] >= 0.95 * w_area[w]:
            out[wk["wijkcode"][w]] = {k: sum(counts[k].get(c, 0) for c in codes) / len(CRIME_YEARS) for k in kinds}
    print(f"  offences placed for {len(out)} of {len(wk)} wijken", file=sys.stderr)
    national = sum(counts["all"].values()) / len(CRIME_YEARS)
    print(f"  {sum(v['all'] for v in out.values()):,.0f} of {national:,.0f} offences a year", file=sys.stderr)
    return out


def crime_change() -> dict:
    out: dict = defaultdict(dict)
    for y in ("2020", "2025"):
        for r in feed(POLICE, "47018NED", select="WijkenEnBuurten,GeregistreerdeMisdrijven_1",
                      filter=f"Perioden eq '{y}JJ00' and SoortMisdrijf eq '0.0.0 ' and substringof('GM',WijkenEnBuurten)"):
            out[r["WijkenEnBuurten"].strip()][y] = r["GeregistreerdeMisdrijven_1"]
    return out


def population_history() -> dict:
    folder = CACHE / "wb2018"
    if not folder.exists():
        path = CACHE / "wb2018.zip"
        path.write_bytes(requests.get(MAP_2018, timeout=900).content)
        with zipfile.ZipFile(path) as z:
            z.extractall(folder)
    old = gpd.read_file(next(p for p in folder.rglob("*.shp") if p.name.lower().startswith("wijk_2018")))
    old.columns = [c.lower() for c in old.columns]
    # The 2018 map is in the same Dutch grid; its water polygons share the land ones' code.
    old = old[old["h2o"] == "NEE"].dissolve("wk_code").geometry
    new = gpd.read_file(CACHE / "WijkBuurtkaart_2023_v2" / "wijkenbuurten_2023_v2.gpkg", layer="wijken",
                        columns=["wijkcode", "water"], where="water = 'NEE'").set_index("wijkcode").geometry
    same = [c for c in new.index if c in old.index]
    a, b = shapely.make_valid(new.loc[same].values), shapely.make_valid(old.loc[same].values)
    moved = shapely.area(shapely.symmetric_difference(a, b, grid_size=0.01)) / shapely.area(a)
    held = [c for c, m in zip(same, moved) if m < 0.01]
    print(f"  {len(held)} of {len(new)} wijken held their boundary since 2018", file=sys.stderr)
    with ThreadPoolExecutor(6) as pool:
        years = dict(zip(HISTORY, pool.map(lambda t: {
            r["WijkenEnBuurten"].strip(): r["AantalInwoners_5"] for r in
            feed(CBS, t, filter="substringof('WK',WijkenEnBuurten)", select="WijkenEnBuurten,AantalInwoners_5")}, HISTORY.values())))
    return {c: [[y, years[y][c]] for y in HISTORY] for c in held if all(years[y].get(c) is not None for y in HISTORY)}


def by_gemeente(rows: list[dict], region: str, value: str, period: str | None = None) -> dict:
    out: dict = {}
    for r in rows:
        k = r[region].strip()
        if k.startswith("GM"):
            if period:
                out.setdefault(k, {})[r[period][:4]] = r[value]
            else:
                out[k] = r[value]
    return out


def unemployment() -> dict:
    return by_gemeente(feed(CBS, "86271NED", select="RegioS,Werkloosheidspercentage_13",
                            filter="Perioden eq '2025JJ00' and Persoonskenmerken eq 'T009002'"), "RegioS", "Werkloosheidspercentage_13")


def jobs() -> dict:
    total = "NL01  "
    here = by_gemeente(feed(CBS, "85481NED", filter=f"Perioden eq '2025MM12' and WoonregioS eq '{total}'"), "WerkregioS", "BanenVanWerknemers_1")
    home = by_gemeente(feed(CBS, "85481NED", filter=f"Perioden eq '2025MM12' and WerkregioS eq '{total}'"), "WoonregioS", "BanenVanWerknemers_1")
    return {g: {"here": here.get(g), "residents": home.get(g)} for g in sorted(set(here) | set(home))}


def mean_age() -> dict:
    ages = {a["Key"]: a["Title"] for a in requests.get(
        "https://opendata.cbs.nl/ODataApi/odata/03759ned/Leeftijd?$format=json", timeout=120).json()["value"]}
    single = {}
    for k, title in ages.items():
        first = title.split()[0]
        if title.strip() in (f"{first} jaar", "105 jaar of ouder") and first.isdigit():
            single[k] = int(first)
    if sorted(single.values()) != list(range(106)):
        raise SystemExit(f"ages read: {sorted(single.values())}")
    status = next(s["Key"] for s in requests.get(
        "https://opendata.cbs.nl/ODataApi/odata/03759ned/BurgerlijkeStaat?$format=json", timeout=120).json()["value"] if s["Title"].startswith("Totaal"))

    def one(chunk):
        keys = " or ".join(f"Leeftijd eq '{k}'" for k in chunk)
        return feed(CBS, "03759ned", select="RegioS,Leeftijd,BevolkingOp1Januari_1",
                    filter=f"Perioden eq '2026JJ00' and Geslacht eq 'T001038' and BurgerlijkeStaat eq '{status}' "
                           f"and substringof('GM',RegioS) and ({keys})")
    ks = list(single)
    n, total = defaultdict(int), defaultdict(float)
    with ThreadPoolExecutor(5) as pool:
        for rows in pool.map(one, [ks[i:i + 11] for i in range(0, len(ks), 11)]):
            for r in rows:
                if r["BevolkingOp1Januari_1"]:
                    g = r["RegioS"].strip()
                    n[g] += r["BevolkingOp1Januari_1"]
                    # Completed years plus a half: the mean age of people who are "40" is 40.5.
                    total[g] += r["BevolkingOp1Januari_1"] * (single[r["Leeftijd"]] + 0.5)
    return {g: round(total[g] / n[g], 1) for g in sorted(n)}


def completed() -> dict:
    rows = feed(CBS, "70072ned", select="RegioS,Perioden,NieuwbouwWoningen_60,TotaleBevolking_1",
                filter="substringof('GM',RegioS) and Perioden ge '2020JJ00'")
    out: dict = defaultdict(dict)
    for r in rows:
        out[r["RegioS"].strip()][r["Perioden"][:4]] = [r["NieuwbouwWoningen_60"], r["TotaleBevolking_1"]]
    return out


def projection() -> dict:
    out: dict = defaultdict(dict)
    rows = feed(CBS, "85173NED", select="RegioIndeling2021,Perioden,TotaleBevolking_1",
                filter="PrognoseInterval eq 'MW00000' and (Perioden eq '2023JJ00' or Perioden eq '2040JJ00')")
    for r in rows:
        k = r["RegioIndeling2021"].strip()
        if k.startswith("GM") and r["TotaleBevolking_1"] is not None:
            k, y = MERGED.get(k, k), r["Perioden"][:4]
            out[k][y] = round(out[k].get(y, 0) + r["TotaleBevolking_1"], 1)
    return out


def sale_price() -> dict:
    return by_gemeente(feed(CBS, "83625NED", filter="Perioden eq '2020JJ00' or Perioden eq '2025JJ00'"),
                       "RegioS", "GemiddeldeVerkoopprijs_1", "Perioden")


def single_parent() -> dict:
    props = requests.get("https://opendata.cbs.nl/ODataApi/odata/71486ned/DataProperties?$format=json", timeout=120).json()["value"]
    key = next(p["Key"] for p in props if p["Type"] == "Topic" and "enouder" in p["Title"] and p["Title"].startswith("Totaal"))
    ref = next(a["Key"] for a in requests.get("https://opendata.cbs.nl/ODataApi/odata/71486ned/LeeftijdReferentiepersoon?$format=json",
                                              timeout=120).json()["value"] if a["Title"].startswith("Totaal"))
    rows = feed(CBS, "71486ned", select=f"RegioS,TotaalParticuliereHuishoudens_1,{key}",
                filter=f"Perioden eq '2023JJ00' and LeeftijdReferentiepersoon eq '{ref}' and substringof('GM',RegioS)")
    return {r["RegioS"].strip(): [r[key], r["TotaalParticuliereHuishoudens_1"]] for r in rows}


TABLES = (core, crime, unemployment, jobs, mean_age, completed, projection, sale_price, single_parent, crime_change, population_history)


def main() -> None:
    wijken, gemeenten = (json.loads((HERE / f).read_text()) for f in ("wijken.json", "gemeenten.json"))
    with ThreadPoolExecutor(5) as pool:
        got = dict(zip((t.__name__ for t in TABLES), pool.map(lambda t: t(), TABLES)))
    for name, data in got.items():
        want = wijken if name in ("core", "crime", "population_history") else gemeenten
        kept = {k: data[k] for k in sorted(data) if k in want}
        missing = sorted(set(want) - set(kept))
        filled = sum(v is not None and v != {} for v in kept.values())
        print(f"{name:14} {filled} of {len(want)}; missing {missing[:12]}", file=sys.stderr)
        if name not in ("crime", "population_history") and missing:
            raise SystemExit(f"{name}: areas missing from the table")
        got[name] = kept
    (HERE / "cbs.json").write_text(json.dumps(got, separators=(",", ":"), sort_keys=True) + "\n")


if __name__ == "__main__":
    main()
