#!/usr/bin/env python3
"""Statistics per Electoral Division -> scripts/ie/cso.json.

CSO PxStat (CC BY 4.0, no key). Tables, all on the 2022 divisions:

  SAP2022T1T1ED  residents by age and sex        SAP2022T5T1ED/T5T2ED  households by type, size
  SAP2022T2T1ED  country of birth                SAP2022T6T1ED/T6T2ED/T6T3ED  home type, year built, tenure
  SAP2022T8T1ED  principal economic status       SAP2022T10T4ED  highest education completed
  GPIIA01        median net household income 2022 (tax and welfare registers)
  IPEADS18       mean age and residents 2020-2023 (administrative data)
Per local electoral area (166):
  CRP15   median price of homes bought by households, 2024
  NDA05   homes completed, 2021-2025
Per county (26):
  HPA02   median price, market sales to households, 2020 and 2025
  ROA27   collisions with injuries or deaths, 2022-2024
Per Garda station (564):
  CJA07   recorded crime incidents by offence group, 2024 and 2025

Crime reaches the divisions through where people live. Each station's sub-district is the
polygon An Garda Síochána published with the 2011 census (CSO, November 2013; no newer map
is open). A sub-district's incidents are divided by the residents living in it, and a
division's rate is the mean of the sub-districts its residents live in. The station names
differ between the two files, so ALIAS pairs them; a station without a polygon is listed and
left out, and a polygon without a station gives no figure.

A cell the CSO leaves empty is null here.

Usage: python scripts/ie/fetch_cso.py   (after fetch_ie_boundaries.py)
"""

from __future__ import annotations

import json
import re
import sys
from collections import defaultdict
from pathlib import Path

from fetch_ie_boundaries import AUTHORITIES, CACHE, COUNTY, HERE, Table, fold

EDUCATED = ["HC", "OD", "HD", "PD", "D"]
WITH_CHILDREN = ["MCC", "CCC", "OPFC", "OPMC", "CCO", "OPFCO", "OPMCO"]
LONE_PARENT = ["OPFC", "OPMC", "OPFCO", "OPMCO"]
BUILT = {"PRE19": 1900, "19_45": 1932, "46_60": 1953, "61_70": 1965, "71_80": 1975, "81_90": 1985,
         "91_00": 1995, "01_10": 2005, "11_15": 2013, "16L": 2019}
COMPLETED = ["2021", "2022", "2023", "2024", "2025"]
CRIME_YEARS = ["2024", "2025"]
# Offence groups. Road and traffic offences (04 dangerous driving, 14) measure patrols on
# main roads more than an area, so they are left out of the total too. Fraud (09) has no
# figures by station after 2022.
VIOLENT, PROPERTY = ["03", "05", "06"], ["07", "08", "12"]
NOT_COUNTED = ["04", "09", "14"]
# Laytown is policed from Drogheda since January 2024: one area with one figure.
MERGED = {"laytown": "drogheda"}
# Sub-district on the map -> station in the table, where the spelling or the language differs.
ALIAS = {
    "killybegs": "naceallabeaga", "mayorstone": "mayorstonepark", "borrisinossery": "borrisinossory",
    "bridewell|corkcity": "bridewellcork", "bridewell|dmrnorthcentral": "bridewelldublin", "creesloughss": "ancraoslach",
    "carrick": "ancharraig", "cloughjordon": "cloughjordan", "spiddle": "anspideal", "ballyferriterss": "baileanfheirtearaigh",
    "kinnity": "kinnitty", "glantane": "glantaine", "ballyduff|kerry": "ballyduffcokerry", "bunbeg": "anbunbeag",
    "drumshanbo": "drumshambo", "stradbally|laoisoffaly": "stradballycolaois", "glenamoy": "gleannnamuaidhe", "caher": "cahir",
    "ballyvourney": "bailebhuirne", "tobercurry": "tubbercurry", "belmullet": "bealanmhuirthead", "ballylynan": "ballylinan",
    "achillsound": "gobanchoire", "dungloe": "anclochainliath", "knockgoshel": "knocknagoshel", "millstreet": "millstreetcocork",
    "burtonport": "ailtanchorraiin", "airport": "dublinairport", "kiltamagh": "kiltimagh", "ring": "anrinn",
    "hospital": "hospitalcolimerick", "rosscarberry": "rosscarbery", "blackrock|corkcity": "blackrockcocork",
    "blackrock|dmreast": "blackrockcodublin", "blackrock|louth": "blackrockcolouth", "dunfanaghy": "dunfionnachaid",
    "anascaulss": "annascaul", "scarriff": "scariff", "castlefinn": "castlefin", "carrowkeel": "kerrykeel",
    "bennetsbridge": "bennettsbridge", "recessss": "sraithsalach", "rathmore": "rathmorecokerry",
    "ballaghaderreen": "ballaghderreen", "waterville": "ancoirean", "donegal": "donegaltown", "galway": "gaillimh",
    "rathcormack": "rathcormaccocork", "kill|waterford": "killcowaterford", "falcarragh": "anfailcarrach", "arvagh": "arva",
    "kells": "kellsceanannusmor", "carraroe": "ancheathrurua", "inverin": "indreabhain", "skull": "schull",
    "milford|corknorth": "milfordcocork", "milford|donegal": "milfordcodonegal", "salthill": "botharnatra", "maum": "anmaim",
    "athboy": "baileathabui", "castlebellinham": "castlebellingham", "pilltown": "piltown", "rooskey": "roosky",
    "kilronan": "cillronain", "rathgormack": "rathgormackcowaterford", "killcullen": "kilcullen",
    "graiguenmanagh": "graiguenamanagh", "ardara": "ardanraitha", "taghmaconnelss": "taughmaconnell",
    "castleblaney": "castleblayney", "roundstone": "clochnaron", "ballingeary": "bealathaanghaorthaidh",
    "shilleagh": "shillelagh", "cloghan|laoisoffaly": "cloghancooffaly", "oranmore": "aranmore", "ballybunnion": "ballybunion",
    "clogheen|tipperary": "clogheencotipperary", "moycullenss": "maighcuilinn", "corofin|galway": "corofincogalway",
    "corofin|clare": "corofincoclare", "dromcollogher": "drumcollogher", "killadysert": "kildysart", "glenties": "nagleannta",
    "carrigart": "carraigairt", "loughgeorge": "leachseoirse", "keenagh": "kenagh", "newport|mayo": "newportcomayo",
    "newport|tipperary": "newportcotipperary", "buttervant": "buttevant", "glassan": "glasson",
}


def letters(s: str) -> str:
    return re.sub(r"[^a-z]", "", fold(s))


def number(v):
    return None if v is None else int(v)


def crime(divisions: dict) -> tuple[dict, dict]:
    import geopandas as gpd
    import numpy as np
    import shapely

    t = Table("CJA07")
    stations = {}
    for code, label in t.labels[2].items():
        stations[letters(re.fullmatch(r"\d+ (.*), .* Division", label)[1])] = code
    areas = gpd.read_file(CACHE / "garda" / "Census2011_Garda_Subdistricts_Nov2013.shp").to_crs(2157)
    code_of = []
    for name, division in zip(areas["SUB_DIST"], areas["DIVISION"]):
        n = letters(name)
        key = ALIAS.get(f"{n}|{letters(division)}") or ALIAS.get(n)
        code_of.append(stations.get(key or n) or (stations.get(n[:-2]) if n.endswith("ss") else None))
    used = [c for c in code_of if c]
    if len(used) != len(set(used)):
        raise SystemExit(f"two sub-districts got the same station: {sorted({c for c in used if used.count(c) > 1})}")
    left = [t.labels[2][c] for c in stations.values() if c not in set(used)]
    print("no station for", [n for n, c in zip(areas["SUB_DIST"], code_of) if not c], file=sys.stderr)
    print("no polygon for", left, file=sys.stderr)

    people = np.array(json.loads((CACHE / "residents.json").read_text()), dtype=float)
    points = shapely.points(people[:, :2])
    sub = np.full(len(people), -1)
    tree = shapely.STRtree(areas.geometry.values)
    pi, gi = tree.query(points, predicate="within")
    sub[pi] = gi
    out = np.nonzero(sub < 0)[0]
    sub[out] = tree.nearest(points[out])  # a point just off the older map's shoreline
    codes = sorted(divisions)
    raw = {f["properties"]["deso"]: f["geometry"] for f in json.loads((CACHE / "ie_raw.geojson").read_text())["features"]}
    from pyproj import Transformer
    from shapely.geometry import shape
    to_itm = Transformer.from_crs(4326, 2157, always_xy=True).transform
    geoms = [shapely.transform(shape(raw[c]), to_itm, interleaved=False) for c in codes]
    ed = np.full(len(people), -1)
    etree = shapely.STRtree(geoms)
    pi, gi = etree.query(points, predicate="within")
    ed[pi] = gi
    out = np.nonzero(ed < 0)[0]
    ed[out] = etree.nearest(points[out])

    n = people[:, 2]
    name_at = [letters(x) for x in areas["SUB_DIST"]]
    joined = {name_at.index(a): name_at.index(b) for a, b in MERGED.items()}
    for a, b in joined.items():
        sub[sub == a] = b
    residents = np.bincount(sub, weights=n, minlength=len(areas))
    offences = list(t.labels[3])
    kinds = {"all": [o for o in offences if o not in NOT_COUNTED], "violent": VIOLENT, "property": PROPERTY}
    values: dict[str, dict] = {c: {} for c in codes}
    for kind, group in kinds.items():
        rate = np.full(len(areas), np.nan)
        for i, code in enumerate(code_of):
            if code and residents[i]:
                here = [code] + [code_of[a] for a, b in joined.items() if b == i]
                cells = [t("CJA07", y, c, o) for y in CRIME_YEARS for c in here for o in group]
                if None not in cells:
                    rate[i] = sum(cells) / len(CRIME_YEARS) / residents[i] * 1000
        known = ~np.isnan(rate[sub])
        top = np.bincount(ed[known], weights=(n * rate[sub])[known], minlength=len(codes))
        bottom = np.bincount(ed[known], weights=n[known], minlength=len(codes))
        whole = np.bincount(ed, weights=n, minlength=len(codes))
        for i, c in enumerate(codes):
            # Most of the division's residents must live where a figure exists.
            values[c][kind] = round(float(top[i] / bottom[i]), 3) if whole[i] and bottom[i] >= .8 * whole[i] else None
    return values, {"years": CRIME_YEARS, "sub_districts": len(areas), "stations_left_out": left}


def main() -> None:
    divisions = json.loads((HERE / "divisions.json").read_text())
    T = {k: Table(k) for k in ("SAP2022T1T1ED", "SAP2022T2T1ED", "SAP2022T5T1ED", "SAP2022T5T2ED", "SAP2022T6T1ED",
                               "SAP2022T6T2ED", "SAP2022T6T3ED", "SAP2022T8T1ED", "SAP2022T10T4ED", "GPIIA01", "IPEADS18")}
    ages = list(T["SAP2022T1T1ED"].labels[2])
    old = [a for a in ages if re.search(r"6[5-9]|7\d|8\d", a)]
    print("65 and over:", old, file=sys.stderr)

    core = {}
    for area, d in divisions.items():
        g = d["guid"]

        def cell(table, *codes, stat="C01"):
            return number(T[table](table.replace("ED", "") + stat, "2022", *codes, g))
        age = lambda a, sex="B": cell("SAP2022T1T1ED", a, sex)  # noqa: B023, E731
        hh = lambda k: cell("SAP2022T5T1ED", k)  # noqa: B023, E731
        home = lambda k: cell("SAP2022T6T1ED", k)  # noqa: B023, E731
        own = lambda k: cell("SAP2022T6T3ED", k)  # noqa: B023, E731
        built = {k: cell("SAP2022T6T2ED", k) for k in BUILT}
        work = lambda k: cell("SAP2022T8T1ED", "B", k)  # noqa: B023, E731
        edu = lambda k: cell("SAP2022T10T4ED", "B", k)  # noqa: B023, E731
        c = {
            "pop": age("AGET"), "women": age("AGET", "F"), "men": age("AGET", "M"), "age65": sum(age(a) for a in old),
            "usual": cell("SAP2022T2T1ED", "T"), "born_here": cell("SAP2022T2T1ED", "IE"),
            "hh": hh("T"), "hh_people": cell("SAP2022T5T2ED", "T", stat="C02"), "hh_single": hh("OP"),
            "hh_children": sum(hh(k) for k in WITH_CHILDREN), "hh_lone": sum(hh(k) for k in LONE_PARENT),
            "homes": home("T"), "houses": home("HB"),
            "tenure": own("T") - own("NS"), "owned": own("OML") + own("OO"), "rented": own("RPL") + own("RLA") + own("RVC"),
            "built": round(sum(BUILT[k] * n for k, n in built.items()) / sum(built.values())) if sum(built.values()) >= 10 else None,
            "adults": work("T"), "at_work": work("W"), "jobless": work("LFFJ") + work("STUM") + work("LTUM"),
            "edu": edu("T") - edu("NS"), "edu_high": sum(edu(k) for k in EDUCATED),
            "income": number(T["GPIIA01"]("GPIIA01C03", "2022", g)),
            "mean_age": T["IPEADS18"]("IPEADS18C01", "2023", g),
            "history": [[int(y), number(T["IPEADS18"]("IPEADS18C02", y, g))] for y in ("2020", "2021", "2022", "2023")],
        }
        core[area] = c
    total = sum(c["pop"] for c in core.values())
    if total != 5_149_139:
        raise SystemExit(f"residents add up to {total:,}, not the census's 5,149,139")

    # Local electoral areas, by name and local authority.
    def lea_key(name: str) -> str:
        return letters(name.replace("LEA", ""))
    price, done = Table("CRP15"), Table("NDA05")
    # The two tables name the areas alike but code 27 redrawn ones differently.
    done_code = {label: code for code, label in done.labels[-1].items()}
    names: dict[tuple[str, str], str] = {}
    for guid, label in price.labels[-1].items():
        lea, place = label.rsplit(", ", 1) if ", " in label else (label, "")
        names[lea_key(lea), letters(place)] = guid
    pop_of, lea_of = defaultdict(int), {}
    for area, d in divisions.items():
        la = AUTHORITIES[d["la"]]
        hits = {g for (n, place), g in names.items() if n == lea_key(d["lea"]) and (letters(COUNTY.get(la, la)) in place or place in letters(la))}
        if len(hits) != 1:
            hits = {g for (n, _), g in names.items() if n == lea_key(d["lea"])}
        if len(hits) != 1:
            raise SystemExit(f"{area}: no single local electoral area for {d['lea']} / {la}: {hits}")
        lea_of[area] = next(iter(hits))
        pop_of[lea_of[area]] += core[area]["pop"]
    if len(pop_of) != 166:
        raise SystemExit(f"{len(pop_of)} local electoral areas")
    leas = {g: {"price": number(price("CRP15C02", "2024", "02", "-", "-", g)),
                "completed": round(sum(done("NDA05C01", y, done_code[price.labels[-1][g]]) for y in COMPLETED) / pop_of[g] * 1000, 2)} for g in pop_of}

    sales, roads = Table("HPA02"), Table("ROA27")
    counties = {}
    residents = defaultdict(int)
    for area, d in divisions.items():
        la = AUTHORITIES[d["la"]]
        residents[COUNTY.get(la, la)] += core[area]["pop"]
    for code, county in sales.labels[2].items():
        if code == "-":
            continue
        # Market sales to households, by the date the sale was signed.
        a, b = (sales("HPA02C04", y, code, "-", "02", "01", "01") for y in ("2020", "2025"))
        hurt = sum(roads("ROA27C03", y, next(k for k, n in roads.labels[2].items() if n == county)) for y in ("2022", "2023", "2024"))
        counties[county] = {"price_change": round((b / a - 1) * 100, 1), "accidents": round(hurt / 3 / residents[county] * 1000, 3)}
    if set(counties) != set(residents):
        raise SystemExit("the counties of the price table are not the 26")

    values, about = crime(divisions)
    for area in core:
        core[area] |= {"lea": lea_of[area], "crime": values[area]}
    (HERE / "cso.json").write_text(json.dumps({
        "source": "CSO PxStat (CC BY 4.0)", "updated": {k: t.updated for k, t in (T | {"CRP15": price, "NDA05": done, "HPA02": sales, "ROA27": roads}).items()},
        "crime": about, "core": core, "leas": leas, "counties": counties,
    }, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n")
    print(f"{len(core)} divisions, {total:,} residents", file=sys.stderr)
    for k in ("violent", "property", "all"):
        v = sorted(c["crime"][k] for c in core.values() if c["crime"][k] is not None)
        print(k, len(v), [v[round(p * (len(v) - 1))] for p in (0, .1, .5, .9, .98, 1)], file=sys.stderr)
    print(counties, file=sys.stderr)


if __name__ == "__main__":
    main()
