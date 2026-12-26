#!/usr/bin/env python3
"""Fetch where residents come from -> scripts/origin.json (world regions, for the map) and
src/data/origin_countries.json (the most common single countries, for the profile page).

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

Single countries: Finland (StatFin vaerak 11rv) and Norway (SSB 09817) only, per municipality.
A country with under MIN_PEOPLE people there is left out, and so are the unknown ones. A
former state (Soviet Union, Yugoslavia) stays itself, as published: it is never split
between, or renamed to, today's countries.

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
COUNTRIES_OUT = HERE.parent / "src" / "data" / "origin_countries.json"
TOP, MIN_PEOPLE = 8, 10
# The publishers' country codes -> ISO alpha-2, from which the browser names the country.
# SU, YU and CS are former states, named in the locale files. A country new to some
# municipality's list stops the run until it is added here.
FI_ISO = dict(p.split(":") for p in (
    "578:NO 752:SE 208:DK 233:EE 428:LV 440:LT 616:PL 276:DE 250:FR 826:GB 372:IE 528:NL 056:BE "
    "442:LU 756:CH 040:AT 380:IT 724:ES 620:PT 300:GR 642:RO 100:BG 348:HU 203:CZ 703:SK 705:SI "
    "191:HR 070:BA 688:RS 499:ME 807:MK 008:AL 498:MD 804:UA 112:BY 643:RU 792:TR 196:CY 352:IS "
    "810:SU 890:YU 891:CS 012:DZ 818:EG 504:MA 788:TN 434:LY 729:SD 728:SS 232:ER 231:ET 706:SO "
    "404:KE 834:TZ 800:UG 646:RW 108:BI 180:CD 178:CG 120:CM 288:GH 566:NG 270:GM 686:SN 694:SL "
    "430:LR 324:GN 384:CI 894:ZM 716:ZW 024:AO 710:ZA 508:MZ 516:NA 840:US 124:CA 484:MX 192:CU "
    "214:DO 076:BR 032:AR 152:CL 170:CO 604:PE 862:VE 218:EC 068:BO 004:AF 050:BD 356:IN 586:PK "
    "524:NP 144:LK 104:MM 764:TH 704:VN 608:PH 360:ID 458:MY 418:LA 116:KH 156:CN 392:JP 410:KR "
    "496:MN 368:IQ 364:IR 760:SY 422:LB 400:JO 275:PS 376:IL 887:YE 682:SA 784:AE 051:AM 031:AZ "
    "268:GE 398:KZ 860:UZ 417:KG 762:TJ 795:TM 036:AU 554:NZ "
).split())
NO_ISO = dict(p.split(":") for p in (
    "101:DK 103:FI 104:FO 105:IS 106:SE 111:AL 112:BE 113:BG 115:EE 117:FR 119:GR 120:BY 121:IE "
    "122:HR 123:IT 124:LV 125:CS 127:NL 131:PL 132:PT 133:RO 136:LT 137:ES 138:MD 139:GB 140:RU "
    "141:CH 143:TR 144:DE 146:SI 148:UA 152:HU 153:AT 155:BA 156:MK 157:SK 158:CZ 159:RS 160:ME "
    "161:XK 203:DZ 204:AO 216:BI 241:ER 246:ET 249:EG 256:GM 260:GH 264:GN 270:CM 276:KE 279:CD "
    "278:CG 283:LR 286:LY 303:MA 313:NG 329:RW 336:SN 339:SL 346:SO 356:SD 355:SS 359:ZA 369:TZ "
    "379:TN 386:UG 389:ZM 326:ZW 404:AF 406:AM 407:AZ 410:BD 412:BT 420:MM 424:LK 426:AE 428:PH "
    "430:GE 436:HK 444:IN 448:ID 452:IQ 456:IR 460:IL 464:JP 476:JO 478:KH 480:KZ 484:CN 492:KR "
    "502:KG 504:LA 508:LB 512:MY 516:MN 524:PS 528:NP 534:PK 544:SA 554:UZ 564:SY 568:TH 575:VN "
    "578:YE 612:CA 620:CU 624:DO 652:MX 684:US 705:AR 710:BO 715:BR 725:CL 730:CO 735:EC 760:PE "
    "775:VE 805:AU 820:NZ "
).split())
NOT_COUNTRIES = {"SSS", "246", "ULK", "EUR", "AFR", "AME", "AAS", "OSE", "MUU", "X",
                 "999", "VES", "IVE", "980", "990"}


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


def most_common(row: dict[str, float | None], pop: float, iso: dict[str, str], names: dict[str, str]) -> dict:
    """{"pop": residents, "top": [[ISO code, people], ...]}, largest first."""
    top = sorted(((-n, c) for c, n in row.items() if c not in NOT_COUNTRIES and (n or 0) >= MIN_PEOPLE))[:TOP]
    if new := [(c, names[c]) for _, c in top if c not in iso]:
        raise SystemExit(f"no ISO code for {new}")
    return {"pop": int(pop), "top": [[iso[c], int(-n)] for n, c in top]}


def names_of(var: dict) -> dict[str, str]:
    return dict(zip(var["values"], var["valueTexts"]))


def finland_countries(year: str) -> dict:
    url = STATFIN.replace("11ru", "11rv")
    meta = call(url)
    area, land, sex = (variable(meta, p) for p in ("alue", "valtio", "sukupuoli"))
    got = table(call(url, [item(area["code"], [c for c in area["values"] if c.startswith("KU")]),
                           item(land["code"], land["values"]), item(sex["code"], ["SSS"]),
                           item("timeperiod_y", [year])]), area["code"], land["code"])
    return {c[2:]: most_common(r, r["SSS"], FI_ISO, names_of(land)) for c, r in sorted(got.items())}


def finland() -> dict:
    meta = call(STATFIN)
    area, land, birth, sex = (variable(meta, p)["code"] for p in ("alue", "valtio", "syntypera", "sukupuoli"))
    codes = [c for c in variable(meta, "alue")["values"] if c.startswith("KU")]
    year = max(variable(meta, "timeperiod")["values"])
    got = table(call(STATFIN, [item(area, codes), item(birth, ["SSS"]), item(sex, ["SSS"]),
                               item(land, ["SSS", "ULK", "EUR", "AFR", "AAS"]), item("timeperiod_y", [year])]), area, land)
    if any(v is None for r in got.values() for v in r.values()):
        raise SystemExit("Finland: empty cells")
    return {"year": int(year), "countries": finland_countries(year), "areas": {c[2:]: {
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
    meta = meta_land = call(SSB + "09817")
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
    names = names_of(variable(meta_land, "Landbakgrunn"))
    countries = {k: most_common(row, pop[k][year], NO_ISO, names) for k, row in got.items()}
    return {"year": int(year), "countries": countries, "areas": dict(sorted(areas.items()))}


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
    countries = {k: {"year": c["year"], "areas": c.pop("countries")} for k, c in out.items() if "countries" in c}
    COUNTRIES_OUT.write_text(json.dumps(countries, sort_keys=True, separators=(",", ":")) + "\n")
    OUT.write_text(json.dumps(out, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n")
    for k, c in out.items():
        print(f"{k} {c['year']}: {len(c['areas'])} areas", file=sys.stderr)


if __name__ == "__main__":
    main()
