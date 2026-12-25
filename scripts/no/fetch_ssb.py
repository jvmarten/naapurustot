#!/usr/bin/env python3
"""Fetch Statistics Norway (SSB) tables -> scripts/no/ssb.json.

Raw published cells only; build_no_geojson.py derives the metrics. PxWebApi v2, CC BY 4.0
("Kilde: SSB"), https://data.ssb.no/api/pxwebapi/v2/.

Levels, finest that SSB publishes openly:
  grunnkrets (04362, 06198)  residents by age and sex, land area; summed to delområde by
                             the code's first six digits. SSB rounds a cell of 1 or 2
                             persons to 0 or 3, so a sum can be a few persons off; the
                             tracts add up to 99.8 % of the country, the rest being
                             residents SSB cannot place.
  delområde  (06944)         median household income after tax, households by type.
  bydel      (09434, 12610, 14891, 14916)  education, immigrants (Oslo only), tenure and
                             house type in Oslo, Bergen, Trondheim and Stavanger.
  kommune    everything else.
A cell SSB leaves out or marks as suppressed is None here and stays None: never zero.

Usage: python scripts/no/fetch_ssb.py
"""

from __future__ import annotations

import itertools
import json
import math
import sys
import time
from collections import defaultdict
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent
OUT = HERE / "ssb.json"
API = "https://data.ssb.no/api/pxwebapi/v2/tables"
MAX_CELLS = 300_000

tracts = json.loads((HERE / "tracts.json").read_text())
KOMMUNER = sorted(json.loads((HERE / "kommuner.json").read_text()))
AGES = ["00-05", "06-15", "16-19", "20-24", "25-29", "30-49", "50-59", "60-66", "67-69", "70-79", "080+"]


def call(method: str, url: str, **kw) -> dict:
    for attempt in range(5):
        r = requests.request(method, url, timeout=180, **kw)
        if r.status_code == 429 or r.status_code >= 500:
            time.sleep(2 ** attempt * 3)
            continue
        if r.status_code >= 400:
            raise SystemExit(f"{url}: {r.status_code} {r.text[:400]}")
        return r.json()
    raise SystemExit(f"{url}: no answer")


_meta: dict[str, dict] = {}


def meta(table: str) -> dict:
    if table not in _meta:
        _meta[table] = call("GET", f"{API}/{table}/metadata", params={"lang": "en"})
    return _meta[table]


def codes(table: str, var: str) -> list[str]:
    return list(meta(table)["dimension"][var]["category"]["index"])


def fetch(table: str, regions: list[str], dims: dict[str, list[str]], years: list[str]) -> dict[str, dict[str, float | None]]:
    """{region: {"<dim code>|…|<year>": value}}; the region variable is the table's first."""
    m = meta(table)
    region_var = m["id"][0]
    size = math.prod(len(v) for v in dims.values()) * len(years)
    step = max(1, MAX_CELLS // size)
    out: dict[str, dict[str, float | None]] = defaultdict(dict)
    for i in range(0, len(regions), step):
        sel = [{"variableCode": region_var, "valueCodes": regions[i:i + step]}, {"variableCode": "Tid", "valueCodes": years}]
        sel += [{"variableCode": k, "valueCodes": v} for k, v in dims.items()]
        d = call("POST", f"{API}/{table}/data", params={"lang": "en", "outputFormat": "json-stat2"}, json={"selection": sel})
        ids, cats = d["id"], [list(d["dimension"][k]["category"]["index"]) for k in d["id"]]
        values = d["value"]
        if isinstance(values, dict):
            values = [values.get(str(j)) for j in range(math.prod(d["size"]))]
        for combo, v in zip(itertools.product(*cats), values):
            c = dict(zip(ids, combo))
            out[c[region_var]]["|".join([*(c[k] for k in dims), c["Tid"]])] = v
    print(f"  {table}: {len(out)} regions, {sum(v is None for r in out.values() for v in r.values())} empty cells",
          file=sys.stderr)
    return dict(out)


def bydel_codes(table: str) -> dict[str, str]:
    """Our bydel code (KLASS 103) -> the table's. Oslo's current districts carry an 'a'
    suffix; where a table also lists the bare codes, those are the districts of 1988-2003,
    other places under the same numbers with zeros for today."""
    have = set(codes(table, meta(table)["id"][0]))
    want = sorted({b for t in tracts.values() for b in (t["bydeler"] or {}).values()})
    out = {b: c for b in want for c in (b, b + "a") if c in have}
    return out


def with_bydel(table: str, dims: dict, years: list[str], *, oslo_only=False) -> dict:
    m = {b: c for b, c in bydel_codes(table).items() if not oslo_only or b.startswith("0301")}
    got = fetch(table, sorted(m.values()), dims, years)
    return {b: got[c] for b, c in m.items() if c in got}


def latest(table: str, n: int = 1) -> list[str]:
    return sorted(codes(table, "Tid"))[-n:]


def main() -> None:
    out: dict = {"source": "Statistisk sentralbyrå (SSB), PxWebApi v2, CC BY 4.0", "tables": {}}

    def put(key: str, table: str, years: list[str], data: dict) -> None:
        out["tables"][key] = {"table": table, "years": years, "data": data}

    prefix = {t[:6] for t in tracts}
    y = latest("04362")
    # The list also holds every abolished grunnkrets; those have no residents this year.
    gk = [c for c in codes("04362", "Region") if c[:6] in prefix]
    pop = fetch("04362", gk, {"Kjonn": ["1", "2"], "Alder": AGES, "ContentsCode": ["Personer"]}, y)
    tract_pop: dict[str, dict[str, float]] = {t: defaultdict(int) for t in tracts}
    for code, row in pop.items():
        for k, v in row.items():
            if v is None:
                raise SystemExit(f"04362 {code} {k} is empty: a tract sum would be short")
            sex, age = k.split("|")[:2]
            tract_pop[code[:6] + "00"][f"{sex}|{age}"] += v
    total = sum(sum(r.values()) for r in tract_pop.values())
    national = call("GET", f"{API}/06913/metadata") and fetch("06913", ["0"], {"ContentsCode": ["Folkemengde"]}, y)["0"]
    nat = next(iter(national.values()))
    print(f"  residents in tracts {total:,} of {nat:,} ({total / nat:.2%}); the rest have no known tract", file=sys.stderr)
    if not 0.985 < total / nat <= 1:
        raise SystemExit("tract sums do not add up to the country")
    # Share of a tract's residents in each city district, for tracts that straddle two.
    shares = {}
    for t, rec in tracts.items():
        if not rec["bydeler"]:
            continue
        n: dict[str, float] = defaultdict(float)
        for g, b in rec["bydeler"].items():
            n[b] += sum(pop.get(g, {}).values())
        whole = sum(n.values())
        shares[t] = ({b: round(v / whole, 4) for b, v in sorted(n.items()) if v} if whole
                     else {sorted(n)[0]: 1.0})
    out["bydel_share"] = shares
    put("population", "04362", y, {t: dict(sorted(r.items())) for t, r in tract_pop.items()})

    y = latest("06198")
    ar = fetch("06198", [c for c in codes("06198", "Region") if c[:6] in prefix], {"Arealtype": ["1", "2"], "ContentsCode": ["Areal"]}, y)
    area: dict[str, dict[str, float]] = {t: {"land": 0.0, "water": 0.0} for t in tracts}
    for code, row in ar.items():
        for k, v in row.items():
            area[code[:6] + "00"]["land" if k[0] == "1" else "water"] += v or 0
    put("area", "06198", y, {t: {k: round(v, 3) for k, v in a.items()} for t, a in area.items()})

    y = latest("06944")
    put("income", "06944", y, fetch("06944", sorted(tracts), {
        "HusholdType": ["0000", "0001", "0002", "0003", "0004"], "ContentsCode": ["InntSkatt", "AntallHushold"]}, y))

    def kommune(key: str, table: str, dims: dict, years: list[str]) -> None:
        put(key, table, years, fetch(table, KOMMUNER, dims, years))

    def kommune_bydel(key: str, table: str, dims: dict, years: list[str]) -> None:
        put(key, table, years, {**fetch(table, KOMMUNER, dims, years), **with_bydel(table, dims, years)})

    kommune_bydel("tenure", "14891", {"EierStatus": ["0", "1", "2", "3"], "ContentsCode": ["Husholdning"]}, latest("14891"))
    kommune_bydel("house_type", "14916", {"BygnType": ["1b", "11", "12", "13", "14b", "19", "UOPP"], "ContentsCode": ["Personer"]}, latest("14916"))
    kommune("education", "09429", {"Nivaa": codes("09429", "Nivaa"), "Kjonn": ["0"], "ContentsCode": ["Personer"]}, latest("09429"))
    put("education_bydel", "09434", latest("09434"), with_bydel("09434", {"UtdNivaa": codes("09434", "UtdNivaa"), "Kjonn": ["0"], "ContentsCode": ["Personer"]}, latest("09434")))
    kommune("immigrants", "09817", {"InnvandrKat": ["B-C"], "Landbakgrunn": ["999"], "ContentsCode": ["AndelBefolkning"]}, latest("09817"))
    put("immigrants_oslo", "12610", latest("12610"), with_bydel("12610", {"InnvandrKat": ["B-C"], "Lanbakgrunn": ["SumAlle"], "ContentsCode": ["AndelBefolkning"]}, latest("12610"), oslo_only=True))
    kommune("labour", "13563", {"HovArbStyrkStatus": ["TOT", "A", "A.01", "A.09"], "Alder": ["20-66"], "InnvandrKat": ["A-G"], "ContentsCode": ["Bosatte"]}, latest("13563"))
    kommune("employed", "11618", {"Kjonn": ["0"], "Alder": ["15-74"], "ContentsCode": ["SysselBosted", "SysselArbsted"]}, latest("11618"))
    kommune("price", "14545", {"Boligtype": ["00", "01", "02", "03"], "ContentsCode": ["KvPris", "Omsetninger"]}, latest("14545"))
    kommune("crime", "08487", {"LovbruddKrim": ["1AAAAA-9ZZZZz", "1AAAAA-1ZZZZz", "4AAAAA-4ZZZZz"], "ContentsCode": ["AnmLovbrPer1000"]}, latest("08487"))
    kommune("accidents", "12044", {"ContentsCode": ["Ulykker"]}, latest("12044", 3))
    kommune("completed", "05940", {"Byggeareal": codes("05940", "Byggeareal"), "ContentsCode": ["Fullforte"]}, [str(v) for v in range(2020, 2026)])
    kommune("projection", "14746", {"Kjonn": ["1", "2"], "Alder": codes("14746", "Alder"), "ContentsCode": ["Personer"]}, ["2026", "2040"])
    kommune("built", "06266", {"BygnType": codes("06266", "BygnType"), "BygnAr": codes("06266", "BygnAr"), "ContentsCode": ["Boliger"]}, latest("06266"))
    kommune("mean_age", "13536", {"ContentsCode": ["Gjennomsnittsalder"]}, latest("13536"))
    kommune("turnout", "08243", {"ContentsCode": ["ValgSProsent"]}, latest("08243"))
    kommune("votes", "08092", {"PolitParti": codes("08092", "PolitParti"), "ContentsCode": ["Godkjente1"]}, latest("08092"))

    # Projections and party votes arrive as hundreds of cells per kommune; keep their sums.
    p = out["tables"]["projection"]["data"]
    out["tables"]["projection"]["data"] = {k: {yr: None if any(v is None for c, v in r.items() if c.endswith(yr))
                                               else sum(v for c, v in r.items() if c.endswith(yr)) for yr in ("2026", "2040")}
                                           for k, r in p.items()}
    v = out["tables"]["votes"]["data"]
    out["tables"]["votes"]["data"] = {k: {c.split("|")[0]: n for c, n in r.items() if n} for k, r in v.items()}
    OUT.write_text(json.dumps(out, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n")
    print(f"wrote {OUT} ({OUT.stat().st_size / 1e6:.1f} MB)", file=sys.stderr)


if __name__ == "__main__":
    main()
