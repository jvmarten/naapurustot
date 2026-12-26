#!/usr/bin/env python3
"""Country levels from Eurostat -> scripts/eurostat_levels.json (network; not in build:data).

Five of the quality index's default factors are counted differently by each country's own
statistics. Within a country the local figures rank the areas; between countries the level
comes from one harmonised source, which is this one. build_national_ranges.mjs combines the
two (docs/CROSS_COUNTRY_SCORE.md). Nothing here is ever shown as an area's own figure.

Keys are the HOME property each level belongs to. Counts that are few in a small country
(road deaths, deaths by assault) are three-year means.

Nothing is written unless every country has every figure for the same years.
"""
import json
import sys
import urllib.parse
import urllib.request
from pathlib import Path

OUT = Path(__file__).parent / "eurostat_levels.json"
API = "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data"
# Every country in src/utils/countries.ts, by Eurostat's code.
COUNTRIES = {"fi": "FI", "se": "SE", "no": "NO", "nl": "NL", "ie": "IE"}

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


def fetch(table: str, query: dict) -> tuple[dict, str]:
    """{(geo, year): value} for a query that leaves only geo and time open."""
    params = [(k, v) for k, v in query.items()] + [("geo", g) for g in COUNTRIES.values()]
    url = f"{API}/{table}?{urllib.parse.urlencode(params + [('lastTimePeriod', 6), ('format', 'JSON')])}"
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
    OUT.write_text(json.dumps({"source": "Eurostat", "levels": levels}, ensure_ascii=False, indent=1) + "\n")
    print(json.dumps({k: (v["years"], v["values"]) for k, v in levels.items()}, ensure_ascii=False, indent=1), file=sys.stderr)


if __name__ == "__main__":
    main()
