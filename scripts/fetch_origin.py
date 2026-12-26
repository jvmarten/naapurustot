#!/usr/bin/env python3
"""Fetch where residents come from, by world region -> scripts/origin.json.

Shares of all residents, per area: `europe` (outside the country itself),
`outside_europe` (everything else, unknown and stateless included), `asia` and `africa`.
None of the four countries keeps statistics on ethnicity; this is what they publish.

  Finland  StatFin vaerak 11ru: persons of foreign background (both parents, or the only
           known parent, born abroad) by background country. Municipality at the finest.
  Sweden   SCB FolkmDesoLandKon: country of birth in three groups (Sweden, the rest of
           Europe, the rest of the world), per DeSO and RegSO. No Asia or Africa, see below.
  Norway   SSB 09817 (kommune, by country) and 12610 (Oslo's city districts, by world
           region): immigrants and people born in Norway to two immigrant parents.
  Netherlands  CBS 85618NED: country of origin (herkomst) in the same three groups as
           Sweden's, per wijk. Born abroad, or with at least one parent who was.

Each publisher's own continents are kept: Türkiye is Europe in Statistics Finland's and
SCB's, Asia in SSB's and CBS's (CBS also puts the Caucasus and Central Asia there). (SCB's Europe was checked against its own country table: the total
cannot be reached without Türkiye.)

Why Sweden has no Asia or Africa: they could only be summed per kommun from single birth
countries (FolkmRegFlandK), where SCB moves every country with few people into "other
countries". Checked for 2024 against the three-group table: the sums are complete to half a
percentage point in 68 of 290 kommuner, and up to 3.2 points short in the rest.

CBS rounds counts to the nearest 5, so a wijk of 5 residents can add up to 200 %: under
NL_MIN_RESIDENTS a wijk has no share. SSB replaces every count of 1 or 2 with 0 or 3, so a small kommune's sum can be a few
people off.

Usage: python scripts/fetch_origin.py, then python scripts/apply_origin.py
"""

from __future__ import annotations

import json
import sys
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent
OUT = HERE / "origin.json"
STATFIN = "https://pxdata.stat.fi/PxWeb/api/v1/en/StatFin/vaerak/11ru.px"
SCB = "https://api.scb.se/OV0104/v1/doris/sv/ssd/START/BE/BE0101/"
SSB = "https://data.ssb.no/api/v0/no/table/"
CBS = "https://opendata.cbs.nl/ODataFeed/odata/85618NED"
NL_MIN_RESIDENTS = 100


def item(code: str, values: list[str]) -> dict:
    return {"code": code, "selection": {"filter": "item", "values": values}}


def call(url: str, query: list[dict] | None = None) -> dict:
    for attempt in range(5):
        r = (requests.get(url, timeout=60) if query is None else
             requests.post(url, json={"query": query, "response": {"format": "json-stat2"}}, timeout=120))
        if r.status_code == 429 or r.status_code >= 500:
            time.sleep(2 ** attempt * 2)
            continue
        if not r.ok:
            raise SystemExit(f"{url}: {r.status_code} {r.text[:300]}")
        return r.json()
    raise SystemExit(f"{url}: no answer")


def variable(meta: dict, prefix: str) -> dict:
    return next(v for v in meta["variables"] if v["code"].startswith(prefix))


def table(d: dict, row: str, col: str) -> dict[str, dict[str, float | None]]:
    """{row code: {column code: value}}; every other dimension must have one member."""
    ids, size = d["id"], d["size"]
    if any(n != 1 for i, n in zip(ids, size) if i not in (row, col)):
        raise SystemExit(f"unexpected extra dimension in {list(zip(ids, size))}")
    rows, cols = (list(d["dimension"][x]["category"]["index"]) for x in (row, col))
    if ids.index(row) > ids.index(col):
        raise SystemExit("dimension order changed")
    v = d["value"]
    return {r: {c: v[i * len(cols) + j] for j, c in enumerate(cols)} for i, r in enumerate(rows)}


def share(n: float | None, pop: float | None) -> float | None:
    return None if n is None or not pop else round(100 * n / pop, 1)


def finland() -> dict:
    meta = call(STATFIN)
    area, land, birth, sex = (variable(meta, p)["code"] for p in ("alue", "valtio", "syntypera", "sukupuoli"))
    codes = [c for c in variable(meta, "alue")["values"] if c.startswith("KU")]
    year = max(variable(meta, "timeperiod")["values"])
    got = table(call(STATFIN, [item(area, codes), item(birth, ["SSS"]), item(sex, ["SSS"]),
                               item(land, ["SSS", "ULK", "EUR", "AFR", "AAS"]), item("timeperiod_y", [year])]), area, land)
    if any(v is None for r in got.values() for v in r.values()):
        raise SystemExit("Finland: empty cells")
    return {"year": int(year), "areas": {c[2:]: {
        "europe": share(r["EUR"], r["SSS"]), "outside_europe": share(r["ULK"] - r["EUR"], r["SSS"]),
        "asia": share(r["AAS"], r["SSS"]), "africa": share(r["AFR"], r["SSS"])} for c, r in sorted(got.items())}}


def sweden() -> dict:
    url = SCB + "BE0101Y/FolkmDesoLandKon"
    meta = call(url)
    have = set(variable(meta, "Region")["values"])
    deso = [f["properties"]["pno"] for f in json.loads((HERE.parent / "public/data/se_deso.geojson").read_text())["features"]]
    regso = [f["properties"]["pno"] for f in json.loads((HERE.parent / "public/data/se_regso.geojson").read_text())["features"]]
    year = str(json.loads((HERE / "se" / "scb_deso.json").read_text())["tables"]["background"]["year"])

    want = [c + "_DeSO2025" for c in deso] + [c + "_RegSO2025" for c in regso]
    if missing := [c for c in want if c not in have]:
        raise SystemExit(f"SCB lacks {missing[:5]}")
    areas: dict[str, dict] = {}
    for i in range(0, len(want), 2500):
        got = table(call(url, [item("Region", want[i:i + 2500]), item("Fodelseregion", ["eu", "öv", "tot"]),
                               item("Kon", ["1+2"]), item("ContentsCode", ["000007Y5"]), item("Tid", [year])]),
                    "Region", "Fodelseregion")
        for c, r in got.items():
            areas[c.split("_")[0]] = {"europe": share(r["eu"], r["tot"]), "outside_europe": share(r["öv"], r["tot"])}
        time.sleep(0.5)
    return {"year": int(year), "areas": dict(sorted(areas.items()))}


def norway() -> dict:
    kommuner = sorted(json.loads((HERE / "no" / "kommuner.json").read_text()))
    ssb = json.loads((HERE / "no" / "ssb.json").read_text())
    meta = call(SSB + "09817")
    year = str(ssb["tables"]["immigrants"]["years"][-1])
    lands = variable(meta, "Landbakgrunn")["values"]
    got = table(call(SSB + "09817", [item("Region", kommuner), item("InnvandrKat", ["B-C"]), item("Landbakgrunn", lands),
                                     item("ContentsCode", ["Personer1"]), item("Tid", [year])]), "Region", "Landbakgrunn")
    pop = table(call(SSB + "06913", [item("Region", kommuner), item("ContentsCode", ["Folkemengde"]), item("Tid", [year])]),
                "Region", "Tid")

    # SSB's country codes start with the continent; its own world regions (12610) put
    # Türkiye (143) in Asia.
    def continent(code: str) -> str | None:
        if code == "143":
            return "asia"
        return {"1": "europe", "2": "africa", "3": "africa", "4": "asia", "5": "asia"}.get(code[0])

    rates = {}
    for k, row in got.items():
        n: dict[str, float] = defaultdict(float)
        for c, v in row.items():
            if v is None:
                raise SystemExit(f"Norway: empty cell {k} {c}")
            if c not in ("999", "VES", "IVE") and continent(c):
                n[continent(c)] += v
        p = pop[k][year]
        rates[k] = {"europe": share(n["europe"], p), "outside_europe": share(max(0, row["999"] - n["europe"]), p),
                    "asia": share(n["asia"], p), "africa": share(n["africa"], p)}

    # Oslo by city district, from SSB's published shares.
    meta = call(SSB + "12610")
    bydeler = {c[:6]: c for c in variable(meta, "Region")["values"]}
    lands = variable(meta, "Lanbakgrunn")["values"]
    oslo = table(call(SSB + "12610", [item("Region", list(bydeler.values())), item("InnvandrKat", ["B-C"]),
                                      item("Lanbakgrunn", lands), item("ContentsCode", ["AndelBefolkning"]),
                                      item("Tid", [year])]), "Region", "Lanbakgrunn")
    for b, c in bydeler.items():
        r = oslo[c]
        if any(r[x] is None for x in ("SumAlle", "Eu-Eos", "IkkeEu-Eos", "400t", "200b")):
            continue
        europe = r["Eu-Eos"] + r["IkkeEu-Eos"]
        rates[b] = {"europe": round(europe, 1), "outside_europe": round(max(0, r["SumAlle"] - europe), 1),
                    "asia": r["400t"], "africa": r["200b"]}

    # As build_no_geojson.py's district(): the Oslo tract's district, weighted by residents
    # where it straddles two; the kommune everywhere else.
    areas = {}
    for tract, t in json.loads((HERE / "no" / "tracts.json").read_text()).items():
        parts = ssb["bydel_share"].get(tract) if t["kommune"] == "0301" else None
        if not parts:
            areas[tract] = rates[t["kommune"]]
        elif all(b in rates for b in parts):
            w = sum(parts.values())
            areas[tract] = {key: round(sum(rates[b][key] * x for b, x in parts.items()) / w, 1)
                            for key in ("europe", "outside_europe", "asia", "africa")}
        else:
            areas[tract] = dict.fromkeys(("europe", "outside_europe", "asia", "africa"))
    return {"year": int(year), "areas": dict(sorted(areas.items()))}


def netherlands() -> dict:
    wijken = json.loads((HERE / "nl" / "wijken.json").read_text())
    url, query = CBS + "/TypedDataSet", {
        "$format": "json", "$filter": "substringof('WK',WijkenEnBuurten)",
        "$select": "WijkenEnBuurten,AantalInwoners_5,EuropaExclusiefNederland_18,BuitenEuropa_19"}
    areas = {}
    while url:
        r = requests.get(url, params=query, timeout=60)
        r.raise_for_status()
        d = r.json()
        for row in d["value"]:
            pop = row["AantalInwoners_5"]
            pop = pop if (pop or 0) >= NL_MIN_RESIDENTS else None
            areas[row["WijkenEnBuurten"].strip()] = {"europe": share(row["EuropaExclusiefNederland_18"], pop),
                                                     "outside_europe": share(row["BuitenEuropa_19"], pop)}
        url, query = d.get("odata.nextLink"), None
        if url and not url.startswith("http"):
            url = f"{CBS}/{url}"
    if missing := [w for w in wijken if w not in areas]:
        raise SystemExit(f"CBS lacks {len(missing)} wijken: {missing[:5]}")
    return {"year": 2023, "areas": {w: areas[w] for w in sorted(wijken)}}


def main() -> None:
    with ThreadPoolExecutor(4) as pool:
        jobs = {k: pool.submit(f) for k, f in (("fi", finland), ("se", sweden), ("no", norway), ("nl", netherlands))}
        out = {k: j.result() for k, j in jobs.items()}
    OUT.write_text(json.dumps(out, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n")
    for k, c in out.items():
        print(f"{k} {c['year']}: {len(c['areas'])} areas", file=sys.stderr)


if __name__ == "__main__":
    main()
