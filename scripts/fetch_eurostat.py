#!/usr/bin/env python3
"""Country levels from Eurostat -> scripts/eurostat_levels.json (network; not in build:data).

Five of the quality index's default factors are counted differently by each country's own
statistics. Within a country the local figures rank the areas; between countries the level
comes from one harmonised source, which is this one. build_national_ranges.mjs combines the
two (docs/CROSS_COUNTRY_SCORE.md). Nothing here is ever shown as an area's own figure.

Keys are the HOME property each level belongs to. Counts that are few in a small country
(road deaths, deaths by assault) are three-year means.

Nothing is written unless every country has every figure for the same years.

The United Kingdom is the exception: Eurostat's figures for it end in 2018-2019. Its level is
Finland's current one times how the two compared in the last years both have, so a change since
is not seen. Two of its tables differ:
  unemployment  the discontinued series une_rt_a_h, the only one with the UK
  safety        intentional homicides recorded by the police (crim_off_cat), not deaths by
                assault: a British death waits for its inquest and is registered as an open
                verdict meanwhile, which leaves out six homicides of seven (0.14 against 1.17
                per 100,000)
"""
import json
import sys
import urllib.parse
import urllib.request
from pathlib import Path

OUT = Path(__file__).parent / "eurostat_levels.json"
API = "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data"
# Every country in src/utils/countries.ts, by Eurostat's code.
COUNTRIES = {"fi": "FI", "se": "SE", "no": "NO", "nl": "NL", "ie": "IE", "es": "ES", "fr": "FR"}

LEVELS = {
    "hr_mtu": ("ilc_di03", 1, {"age": "TOTAL", "sex": "T", "statinfo": "MED_EI", "unit": "PPS"},
               "Median equivalised income, purchasing power standard"),
    "unemployment_rate": ("une_rt_a", 1, {"age": "Y20-64", "sex": "T", "unit": "PC_ACT"},
                          "Unemployed, % of the labour force aged 20-64"),
    "higher_education_rate": ("edat_lfse_03", 1, {"age": "Y25-64", "sex": "T", "isced11": "ED5-8", "unit": "PC"},
                              "Tertiary education, % of people aged 25-64"),
    "traffic_accident_rate": ("tran_sf_roadus", 3, {"age": "TOTAL", "sex": "T", "unit": "P_MHAB"},
                              "Killed in road accidents per million inhabitants"),
    "violent_crime_rate": ("hlth_cd_asdr2", 3, {"age": "TOTAL", "sex": "T", "unit": "RT", "icd10": "X85-Y09_Y871"},
                           "Deaths by assault per 100,000, age-standardised"),
}

# {key: (table, query)} where the UK's comes from another table than the rest.
UK_OTHER = {
    "unemployment_rate": ("une_rt_a_h", LEVELS["unemployment_rate"][2]),
    "violent_crime_rate": ("crim_off_cat", {"iccs": "ICCS0101", "unit": "P_HTHAB"}),
}
# Eurostat has the three police jurisdictions apart; weighted by residents of 2018 (millions).
UK_POLICE = {"UKC-L": 59.1, "UKM": 5.4, "UKN": 1.9}


def fetch(table: str, query: dict, geos=tuple(COUNTRIES.values()), periods: int = 6) -> tuple[dict, str]:
    """{(geo, year): value} for a query that leaves only geo and time open."""
    params = [(k, v) for k, v in query.items()] + [("geo", g) for g in geos]
    url = f"{API}/{table}?{urllib.parse.urlencode(params + [('lastTimePeriod', periods), ('format', 'JSON')])}"
    with urllib.request.urlopen(url, timeout=60) as r:
        d = json.load(r)
    names = [sorted(c, key=c.get) for c in (d["dimension"][i]["category"]["index"] for i in d["id"])]
    for dim, codes in zip(d["id"], names):
        if dim not in ("geo", "time") and len(codes) != 1 and "TOTAL" not in codes:
            raise SystemExit(f"{table}: {dim} is still open ({codes}); narrow the query")
    out = {}
    for pos, value in d["value"].items():
        n, at = int(pos), {}
        for dim, size, codes in reversed(list(zip(d["id"], d["size"], names))):
            at[dim] = codes[n % size]
            n //= size
        if all(len(codes) == 1 or at[dim] == "TOTAL" for dim, codes in zip(d["id"], names) if dim not in ("geo", "time")):
            out[at["geo"], at["time"]] = value
    return out, d["updated"][:10]


def united_kingdom(prop: str) -> tuple[float, str, str, dict]:
    """(the UK's figure ÷ Finland's, years, table) in the last years Eurostat has both, and each
    police jurisdiction's own figure for them (build_uk_geojson.py evens the three out with it)."""
    table, n_years, query, _ = LEVELS[prop]
    table, query = UK_OTHER.get(prop, (table, query))
    police = table == "crim_off_cat"
    values, _ = fetch(table, query, ("FI", *(UK_POLICE if police else ("UK",))), 16)
    if police:
        for y in {y for _, y in values}:
            if all((g, y) in values for g in UK_POLICE):
                values["UK", y] = sum(values[g, y] * n for g, n in UK_POLICE.items()) / sum(UK_POLICE.values())
    years = [y for y in sorted({y for _, y in values}) if ("UK", y) in values and ("FI", y) in values][-n_years:]
    ratio = sum(values["UK", y] for y in years) / sum(values["FI", y] for y in years)
    by_police = {g: round(sum(values[g, y] for y in years) / n_years, 3) for g in UK_POLICE} if police else {}
    return ratio, years[0] if n_years == 1 else f"{years[0]}–{years[-1]}", table, by_police


def main() -> None:
    levels = {}
    for prop, (table, n_years, query, what) in LEVELS.items():
        values, updated = fetch(table, query)
        years = [y for y in sorted({y for _, y in values}) if all((g, y) in values for g in COUNTRIES.values())][-n_years:]
        if len(years) < n_years:
            raise SystemExit(f"{prop}: {table} has only {years} for every country")
        levels[prop] = {
            "table": table, "what": what, "years": years[0] if n_years == 1 else f"{years[0]}–{years[-1]}", "updated": updated,
            "values": {c: round(sum(values[g, y] for y in years) / n_years, 3) for c, g in COUNTRIES.items()},
        }
        ratio, when, uk_table, by_police = united_kingdom(prop)
        levels[prop]["values"]["uk"] = round(levels[prop]["values"]["fi"] * ratio, 3)
        levels[prop]["uk"] = {"table": uk_table, "years": when, "of_finland": round(ratio, 3)} | ({"police": by_police} if by_police else {})
    OUT.write_text(json.dumps({"source": "Eurostat", "levels": levels}, ensure_ascii=False, indent=1) + "\n")
    print(json.dumps({k: (v["years"], v["values"]) for k, v in levels.items()}, ensure_ascii=False, indent=1), file=sys.stderr)


if __name__ == "__main__":
    main()
