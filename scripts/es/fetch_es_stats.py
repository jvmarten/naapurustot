#!/usr/bin/env python3
"""Spain's statistics per area -> scripts/es/stats.json.

Every figure of a part of a town is put together from its census sections. Sections change every
year, so a year's sections are placed by that year's own boundaries: a section belongs to the area
a point inside it lies in (2022 and 2023 by their code, which is the one of the year before or after).

  people     residents by sex and by born in Spain or abroad, 1 January 2021-2026 (INE, annual
             population census, table 65031)
  age        mean age and share aged 65 or over, household size and share of one-person households,
             2024 (INE, Atlas de distribución de renta de los hogares, ADRH). A town whole: INE's own
             figure. A part: its sections weighted by residents, and by households for the latter two
  income     mean net income per consumption unit in 2024 (ADRH): what a household has after tax and
             transfers, over its size on the modified OECD scale, averaged over people, so a part's
             mean is exactly its sections' means weighted by residents
  census     education, work and tenure, census of 1 January 2021 (INE, C2021_Indicadores)
  rent       median rent per m² and month of leases in force in 2024, tax returns (Ministry of
             Housing, SERPAVI). A town whole: the ministry's median. A part: the median of its
             sections' medians weighted by leases, which is close to but not the median of leases.
             Flats, or houses where they are the larger group of leases
  crime      crimes recorded in 2025 (Ministry of the Interior, balance de criminalidad) per town of
             over 20,000 residents; the rest of each province together, province minus those towns

Left out, with the reason, in docs/SPAIN_EXPANSION.md.

Usage: python scripts/es/fetch_es_stats.py
"""

from __future__ import annotations

import csv
import json
import sys
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import openpyxl
import pandas as pd
import requests
import shapely
from fetch_es_boundaries import CACHE, HERE, census, download, sections

INE = "https://www.ine.es/jaxiT3/files/t/es/csv_bdsc/{}.csv"
ADRH = "https://servicios.ine.es/wstempus/js/ES/TABLAS_OPERACION/ADRH"
SERPAVI = ("https://cdn.mivau.gob.es/portal-web-mivau/vivienda/serpavi/"
           "2026-03_09_bd_SERPAVI_2011-2024%20-%20DEFINITIVO%20WEB_v2.xlsx")
CRIME = "https://estadisticasdecriminalidad.ses.mir.es/sec/jaxiPx/files/_px/es/csv_bdsc/DatosBalanceAnt/l0/1509012.csv_bdsc?nocab=1"
YEARS = range(2021, 2027)
MONEY_YEAR = "2024"
# Recorded crimes by the ministry's headings. Sub-headings (5.1, 5.2, 7.1) are left out of the sums.
VIOLENT = ("1. ", "2. ", "3. ", "4. ", "5. ", "6. ")
PROPERTY = ("7. ", "8. ", "9. ")


def number(s: str) -> float | None:
    s = (s or "").strip()
    return None if not s or s.strip(".") == "" else float(s.replace(".", "").replace(",", "."))


def rows(path: Path):
    with open(path, newline="", encoding="utf-8-sig") as f:
        yield from csv.DictReader(f, delimiter=";")


def places() -> dict[int, dict[str, str]]:
    """{year: {section: area}}."""
    areas = pd.read_pickle(CACHE / "areas.pkl")
    tree, ids = shapely.STRtree(areas.geometry.values), areas["id"].tolist()
    out = {2021: json.loads((CACHE / "sections.json").read_text())}
    for year in (2024, 2025, 2026):
        g = sections(year)
        at = tree.query_nearest(shapely.point_on_surface(g.geometry.values), all_matches=False)[1]
        # A section never leaves its municipality, whatever a boundary redrawn by metres says.
        out[year] = {}
        for s, mun, i in zip(g.CUSEC, g.CUMUN, at.tolist()):
            a = ids[i]
            if a[2:7] != mun:
                a = f"ES{mun}" if f"ES{mun}" in set_ids(ids) else out[2021].get(s, a)
            out[year][s] = a
    out[2022] = out[2024] | out[2021]
    out[2023] = out[2021] | out[2024]
    return out


_ids: set[str] = set()


def set_ids(ids: list[str]) -> set[str]:
    if not _ids:
        _ids.update(ids)
    return _ids


def people(at: dict[int, dict[str, str]]) -> dict[str, dict]:
    n: dict[str, Counter] = defaultdict(Counter)
    lost: Counter = Counter()
    for r in rows(download(INE.format(65031), "t65031.csv")):
        if not r["Secciones"]:
            continue
        s, year, v = r["Secciones"][:10], int(r["Periodo"]), number(r["Total"])
        if year not in YEARS or not v:
            continue
        a = at[year].get(s)
        if a is None:
            lost[year] += v if r["Sexo"] == "Total" and r["Lugar de nacimiento"] == "Total" else 0
            continue
        n[a][year, r["Sexo"], r["Lugar de nacimiento"]] += int(v)
    print("residents in sections without a place:", dict(lost), file=sys.stderr)
    out = {}
    for a, c in n.items():
        total = {y: c[y, "Total", "Total"] for y in YEARS}
        y = YEARS[-1]
        out[a] = {"pop": total[y], "women": c[y, "Mujeres", "Total"], "men": c[y, "Hombres", "Total"],
                  "born_abroad": c[y, "Total", "Extranjero"], "history": [[k, v] for k, v in total.items()]}
    for y in YEARS:
        t = sum(c[y, "Total", "Total"] for c in n.values())
        print(y, f"{t:,}", file=sys.stderr)
        if not 47_300_000 < t < 49_700_000:
            raise SystemExit("not the whole country")
    return out


def atlas(at: dict[str, str], whole: set[str]) -> dict[str, dict]:
    """The income atlas: a town's own row, or its parts from the sections."""
    tables = json.loads(download(ADRH, "adrh_t.json").read_text())
    want = {"Indicadores de renta media y mediana": "inc", "Indicadores demográficos": "dem"}
    jobs = [(t["Id"], want[t["Nombre"]]) for t in tables if t["Nombre"] in want]
    with ThreadPoolExecutor(4) as pool:
        files = list(pool.map(lambda j: download(INE.format(j[0]), f"adrh/{j[1]}_{j[0]}.csv"), jobs))
    if len(files) != 108:
        raise SystemExit(f"{len(files)} tables of the atlas, not 108")
    names = {"Media de la renta por unidad de consumo": "income", "Edad media de la población": "age", "Porcentaje de población de 65 y más años": "old",
             "Porcentaje de población menor de 18 años": "young", "Tamaño medio del hogar": "size", "Porcentaje de hogares unipersonales": "single", "Población": "pop"}
    town: dict[str, dict] = defaultdict(dict)
    sec: dict[str, dict] = defaultdict(dict)
    for f in files:
        if "Secciones" not in f.open(encoding="utf-8-sig").readline():
            continue  # the country, its regions and islands
        for r in rows(f):
            key = names.get(r.get("Indicadores de renta media") or r.get("Indicadores demográficos"))
            if not key or r["Periodo"] != MONEY_YEAR or (v := number(r["Total"])) is None:
                continue
            if r["Secciones"]:
                sec[r["Secciones"][:10]][key] = v
            elif not r["Distritos"]:
                town[r["Municipios"][:5]][key] = v
    out = {a: town[a[2:]] for a in whole if a[2:] in town}
    members: dict[str, list[str]] = defaultdict(list)
    for s, a in at.items():
        if a not in whole:
            members[a].append(s)
    for a, ss in members.items():
        ds = [sec[s] for s in ss if sec.get(s, {}).get("pop")]
        total = sum(d["pop"] for d in ds)
        r = {"pop": total}
        for k in ("income", "age", "old", "young", "size", "single"):
            # A household average is weighted by households: residents over household size.
            w = (lambda d: d["pop"] / d["size"]) if k in ("size", "single") else (lambda d: d["pop"])
            known = [d for d in ds if k in d and (k not in ("size", "single") or d.get("size"))]
            if known and sum(d["pop"] for d in known) >= .8 * total:
                r[k] = sum(w(d) * d[k] for d in known) / sum(map(w, known))
        out[a] = r
    return {a: {k: round(v, 2) for k, v in d.items()} for a, d in out.items()}


def structure(at: dict[str, str]) -> dict[str, dict]:
    """Counts behind the census shares; a section INE withholds is in neither half of a share."""
    c, out = census(), defaultdict(Counter)
    for s, r in c.iterrows():
        n = out[at[s]]
        n["pop"] += r.t1_1
        if pd.isna(r.t4_1):
            continue
        adults = r.t1_1 * (1 - r.t4_1)
        n["known"] += r.t1_1
        n["adults"] += adults
        n["edu_high"] += adults * r.t9_1
        n["at_work"] += adults * r.t11_1
        n["active"] += adults * r.t12_1
        n["owned"] += r.t20_1
        n["rented"] += r.t20_2
        n["tenure"] += r.t20_1 + r.t20_2 + r.t20_3
    return {a: {k: round(v, 1) for k, v in n.items()} for a, n in out.items() if n["known"] >= .8 * n["pop"] and n["known"]}


def rent(at: dict[str, str], whole: set[str]) -> dict[str, dict]:
    book = openpyxl.load_workbook(download(SERPAVI, "serpavi.xlsx"), read_only=True)
    y = MONEY_YEAR[2:]
    cols = [(f"BI_ALVHEPCO_TVC_{y}", f"ALQM2_LV_M_VC_{y}"), (f"BI_ALVHEPCO_TVU_{y}", f"ALQM2_LV_M_VU_{y}")]

    def read(sheet: str, key: str) -> dict[str, list]:
        it = book[sheet].iter_rows(values_only=True)
        head = next(it)
        i = {h: k for k, h in enumerate(head)}
        return {str(r[i[key]]): [(r[i[n]] or 0, r[i[m]]) for n, m in cols] for r in it if r[i[key]]}
    towns, secs = read("Municipios", "CUMUN"), read("Secciones censales", "CUSEC")
    out = {}
    for a in whole:
        pick = max((p for p in towns.get(a[2:], []) if p[1]), default=None, key=lambda p: p[0])
        if pick:
            out[a] = {"rent": round(pick[1], 2), "leases": pick[0]}
    parts: dict[str, list] = defaultdict(lambda: [[], []])
    for s, kinds in secs.items():
        if (a := at.get(s)) and a not in whole:
            for k, p in enumerate(kinds):
                if p[1] and p[0]:
                    parts[a][k].append(p)
    for a, kinds in parts.items():
        best = sorted(max(kinds, key=lambda ps: sum(n for n, _ in ps)), key=lambda p: p[1])
        total, seen = sum(n for n, _ in best), 0
        for n, m in best:
            seen += n
            if seen * 2 >= total:
                out[a] = {"rent": round(m, 2), "leases": total}
                break
    return out


def crime(pop: dict[str, int]) -> dict[str, dict]:
    """{municipality or 2-digit province: rates per 1,000 residents}, 2025."""
    from fetch_es_boundaries import PROVINCE, slug
    place, n = "", defaultdict(lambda: defaultdict(float))
    alias = {"araba_alava": "01", "alicante_alacant": "03", "castellon_castello": "12", "coruna_a": "15", "a_coruna": "15", "rioja_la": "26", "la_rioja": "26",
             "palmas_las": "35", "las_palmas": "35", "valencia_valencia": "46", "illes_balears": "07", "balears_illes": "07"}
    code = {slug(v): k for k, v in PROVINCE.items()} | alias
    single = {"ASTURIAS": "33", "BALEARS": "07", "CANTABRIA": "39", "MADRID": "28", "MURCIA": "30", "NAVARRA": "31", "RIOJA": "26"}
    for r in rows(download(CRIME, "crime2025.csv")):
        name = r["Geografía"]
        if name != place:
            place, key = name, None
            if name[:5].isdigit():
                key = name[:5]
            elif name.startswith("Provincia de "):
                key = code.get(slug(name[13:]))
                if key is None:
                    raise SystemExit(f"unknown province {name}")
            else:
                key = next((v for k, v in single.items() if k in name.upper()), None)
                key = {"CEUTA": "51", "MELILLA": "52"}.get(name.upper().replace("CIUDAD AUTÓNOMA DE ", "").strip(), key)
        if key and r["Periodos:"] == "enero-diciembre 2025" and (v := number(r["Total"])) is not None:
            n[key][r["Tipología penal"]] = v
    sums = {}
    for k, t in n.items():
        sums[k] = {"violent": sum(v for h, v in t.items() if h.startswith(VIOLENT)),
                   "property": sum(v for h, v in t.items() if h.startswith(PROPERTY)), "all": t["III. TOTAL INFRACCIONES PENALES"],
                   "homicide": t["1. Homicidios dolosos y asesinatos consumados"]}
    towns = [k for k in sums if len(k) == 5 and k in pop]
    gone = [k for k in sums if len(k) == 5 and k not in pop]
    provinces = sorted(k for k in sums if len(k) == 2)
    if len(provinces) != 52:
        raise SystemExit(f"crime for {len(provinces)} of 52 provinces: missing {sorted(set(PROVINCE) - set(provinces))}")
    print(f"crime: {len(towns)} towns, unknown {gone}, {sum(sums[p]['all'] for p in provinces):,.0f} crimes", file=sys.stderr)
    out = {}
    for k in towns:
        out[k] = {c: round(sums[k][c] / pop[k] * 1000, 3) for c in ("violent", "property", "all")}
    for p in provinces:
        listed = [k for k in towns if k[:2] == p]
        rest = sum(v for m, v in pop.items() if m[:2] == p and m not in listed)
        if rest > 1000:
            out[p] = {c: round((sums[p][c] - sum(sums[k][c] for k in listed)) / rest * 1000, 3) for c in ("violent", "property", "all")}
            if min(out[p].values()) < 0:
                raise SystemExit(f"more crimes in the towns than in province {p}")
    return out


def main() -> None:
    at = places()
    ids = set(json.loads((HERE / "areas.json").read_text()))
    whole = {a for a in ids if len(a) == 7}
    who = people(at)
    if set(who) != ids:
        raise SystemExit(f"{len(ids - set(who))} areas without residents' rows")
    town: Counter = Counter()
    for a, d in who.items():
        town[a[2:7]] += d["pop"]
    money, build, lease, crimes = atlas(at[2024], whole), structure(at[2021]), rent(at[2021], whole), crime(town)
    core = {a: d | {"atlas": money.get(a), "census": build.get(a), **lease.get(a, {})} for a, d in who.items()}
    out = {"source": "INE, Ministry of Housing (SERPAVI), Ministry of the Interior", "years": {"people": YEARS[-1], "income": 2024, "census": 2021, "rent": 2024, "crime": 2025},
           "core": core, "crime": crimes}
    (HERE / "stats.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n")
    pop = sum(town.values())
    for k, have in (("income", lambda c: (c["atlas"] or {}).get("income")), ("census", lambda c: c["census"]), ("rent", lambda c: c.get("rent"))):
        v = [c for c in core.values() if have(c)]
        print(f"{k}: {len(v)} areas, {sum(c['pop'] for c in v) / pop:.1%} of residents", file=sys.stderr)


if __name__ == "__main__":
    main()
