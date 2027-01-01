#!/usr/bin/env python3
"""France's statistics per area -> scripts/fr/stats.json.

Every area is a sum of IRIS or of whole communes, so the census figures are INSEE's counts added up.

  census     residents, ages, immigrants, households, education, work, homes: census of 1 January 2023
             by IRIS (INSEE). Immigrants are people born abroad as foreigners. Work is for ages 15-64,
             education for everyone aged 15 or over
  built      mean year of building, from the census' six building periods (the middle of each; main
             homes finished before 2021)
  income     mean standard of living in 2021 (INSEE, Filosofi on 200 m squares): a household's income
             after tax and transfers over its size on the modified OECD scale, per person, with the
             extremes INSEE pulls in. A square with under 11 households has INSEE's estimate
  price      median price per m² of homes sold in 2023-2025 (DGFiP, Demandes de valeurs foncières,
             geocoded by Etalab): sales of exactly one house or flat, 20 or more. The same source
             leaves out Alsace, Moselle and Mayotte, which keep a land register of their own
  change     the change of that median from 2021 to 2024-2025, 50 or more sales in both
  rent       advertised rent per m² of a typical flat, charges included, 2025: the Ministry of
             Housing's model per commune ("carte des loyers"), weighted by residents
  crime      crimes recorded in 2025 per commune (Ministry of the Interior, SSMSI). Where a commune had
             too few to be published, the service's own mean for its unpublished communes stands in,
             as its guide says to when communes are added up
  accidents  road accidents with injuries 2023-2025 by their coordinates (ONISR)
  election   first round of the general election, 30 June 2024, per commune (Ministry of the Interior)

Left out, with the reason, in docs/FRANCE_EXPANSION.md.

Usage: python scripts/fr/fetch_fr_stats.py
"""

from __future__ import annotations

import csv
import json
import math
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

import duckdb
import numpy as np
import pandas as pd
import shapely
from fetch_fr_boundaries import CACHE, HERE, census, download, grid, resource
from pyproj import Transformer

DATA = "https://www.data.gouv.fr/api/1/datasets/"
DVF = "https://files.data.gouv.fr/geo-dvf/latest/csv/{}/full.csv.gz"
CRIME = DATA + "bases-statistiques-communale-departementale-et-regionale-de-la-delinquance-enregistree-par-la-police-et-la-gendarmerie-nationales/"
ACCIDENTS = DATA + "bases-de-donnees-annuelles-des-accidents-corporels-de-la-circulation-routiere-annees-de-2005-a-2025/"
RENT = DATA + "carte-des-loyers-indicateurs-de-loyers-dannonce-par-commune-en-2025/"
VOTES = DATA + "elections-legislatives-des-30-juin-et-7-juillet-2024-resultats-definitifs-du-1er-tour/"
VIOLENT = {"Violences physiques intrafamiliales", "Violences physiques hors cadre familial", "Violences sexuelles", "Vols avec armes", "Vols violents sans arme"}
PROPERTY = {"Cambriolages de logement", "Vols sans violence contre des personnes", "Vols de véhicule", "Vols dans les véhicules", "Vols d'accessoires sur véhicules"}
OTHER = {"Destructions et dégradations volontaires", "Escroqueries et fraudes aux moyens de paiement", "Trafic de stupéfiants"}
PERIOD = {"Y_LT1919": 1900, "Y1919T1945": 1932, "Y1946T1970": 1958, "Y1971T1990": 1981, "Y1991T2005": 1998, "Y2006TAAAA": 2013}
CRIME_YEAR, SALES, BEFORE = 2025, (2023, 2024, 2025), 2021


class Places:
    """Which area a point, an IRIS or a commune belongs to."""

    def __init__(self) -> None:
        self.unit = json.loads((CACHE / "units.json").read_text())
        a = pd.read_pickle(CACHE / "areas.pkl")
        self.ids, self.shapes = a["id"].tolist(), a.geometry.values
        self.tree = shapely.STRtree(self.shapes)
        self.to_3035 = Transformer.from_crs(4326, 3035, always_xy=True).transform
        people = census("POPULATION_PRINC", "AGE='_T' and SEX='_T' and IMMI='_T' and NATIONALITY_TYPE='_T' and HAR='_T'")
        self.pop: Counter = Counter()
        self.commune: dict[str, Counter] = defaultdict(Counter)  # area -> residents by commune
        self.town: Counter = Counter()
        for k, n in zip(people.GEO, people.OBS_VALUE):
            self.pop[self.unit[k]] += n
            self.commune[self.unit[k]][k[:5]] += n
            self.town[k[:5]] += n

    def at(self, lon, lat, limit: float = 200) -> np.ndarray:
        """Index of the area of each point, -1 when none is within `limit` metres."""
        return self.on_grid(*self.to_3035(np.asarray(lon, float), np.asarray(lat, float)), limit)

    def on_grid(self, x, y, limit: float) -> np.ndarray:
        """The same for EPSG:3035. Which points a polygon holds is asked first: a prepared polygon
        answers that for millions of points in seconds, where the nearest one takes minutes."""
        p = shapely.points(x, y)
        out = np.full(len(p), -1)
        ai, pi = shapely.STRtree(p).query(self.shapes, predicate="contains")
        out[pi] = ai
        rest = np.flatnonzero(out < 0)
        pi, ai = self.tree.query_nearest(p[rest], max_distance=limit, all_matches=False)
        out[rest[pi]] = ai
        return out

    def sums(self, d: pd.DataFrame) -> Counter:
        c: Counter = Counter()
        for k, n in zip(d.GEO, d.OBS_VALUE):
            c[self.unit[k]] += n
        return c

    def of_communes(self, value: dict[str, float]) -> dict[str, float]:
        """A commune-level rate on areas: the residents' mean, when the source knows 90 % of them."""
        out = {}
        for a, towns in self.commune.items():
            known = {t: n for t, n in towns.items() if t in value and n}
            if known and sum(known.values()) >= .9 * sum(towns.values()):
                out[a] = sum(n * value[t] for t, n in known.items()) / sum(known.values())
        return out


def counts(at: Places) -> dict[str, dict]:
    pop = "AGE='{}' and SEX='{}' and IMMI='{}' and NATIONALITY_TYPE='_T' and HAR='_T'".format
    work = "AGE='Y15T64' and SEX='_T' and EDUC='_T' and EMPSTA_ENQ='{}'".format
    home = ("RP_MEASURE='DWELLINGS' and OCS='DW_MAIN' and TDW='{}' and TSH='{}' and BUILD_END='{}' and L_STAY='_T' and NRG_SRC='_T' and CARPARK='_T' "
            "and NOR='_T' and CARS='_T' and UFS='_T'").format
    family = "RP_MEASURE='NBFAM' and {}".format
    house = "RP_MEASURE='{}' and TPH='{}' and PCS='_T'".format
    ask = {
        "pop": ("POPULATION_PRINC", pop("_T", "_T", "_T")), "women": ("POPULATION_PRINC", pop("_T", "F", "_T")), "men": ("POPULATION_PRINC", pop("_T", "M", "_T")),
        "age65": ("POPULATION_PRINC", pop("Y_GE65", "_T", "_T")), "immigrants": ("POPULATION_PRINC", pop("_T", "_T", "1")),
        "edu": ("DIPLOMES_PRINC", "SEX='_T' and EDUC='_T'"), "edu_high": ("DIPLOMES_PRINC", "SEX='_T' and EDUC in ('500_RP','600_RP','700_RP')"),
        "adults": ("EMPLOI_LR_PRINC", work("_T")), "at_work": ("EMPLOI_LR_PRINC", work("1")), "jobless": ("EMPLOI_LR_PRINC", work("2")),
        "hh": ("MENAGES_COMP", house("DWELLINGS", "_T")), "hh_people": ("MENAGES_COMP", house("DWELLINGS_POPSIZE", "_T")), "hh_single": ("MENAGES_COMP", house("DWELLINGS", "11")),
        "hh_lone": ("MENAGES_COMP", house("DWELLINGS", "MF21")),
        "fam_children": ("FAMILLE_COMP", family("TFN='_T' and NCH in ('CH1_Y_LT25','CH2_Y_LT25','CH3_Y_LT25','CH_GE4_Y_LT25')")),
        "homes": ("LOGEMENT_PRINC", home("_T", "_T", "_T")), "houses": ("LOGEMENT_PRINC", home("1", "_T", "_T")),
        "owned": ("LOGEMENT_PRINC", home("_T", "100", "_T")), "rented": ("LOGEMENT_PRINC", home("_T", "200", "_T")),
    } | {p: ("LOGEMENT_PRINC", home("_T", "_T", p)) for p in PERIOD}
    got = {k: at.sums(census(*q)) for k, q in ask.items()}
    for k, n in got.items():
        print(f"{k}: {sum(n.values()):,.0f}", file=sys.stderr)
    out = {}
    for a in at.ids:
        c = {k: round(n[a], 1) for k, n in got.items()}
        periods = {p: c.pop(p) for p in PERIOD}
        total = sum(periods.values())
        c["built"] = round(sum(PERIOD[p] * n for p, n in periods.items()) / total) if total >= 50 else None
        out[a] = c
    return out


def income(at: Places) -> dict[str, int]:
    d = duckdb.sql(f"select idcar_200m i, ind, ind_snv from '{grid()}'").df()
    xy = d.i.str.extract(r"N(\d+)E(\d+)$").astype(int)
    d["a"] = at.on_grid(xy[1] + 100, xy[0] + 100, 300)
    d = d[d.a >= 0]
    n, s = (np.bincount(d.a, d[k], len(at.ids)) for k in ("ind", "ind_snv"))
    print(f"income: {n.sum():,.0f} residents, mean {s.sum() / n.sum():,.0f} €", file=sys.stderr)
    return {a: round(s[i] / n[i]) for i, a in enumerate(at.ids) if n[i] >= 50}


def sales(at: Places) -> tuple[dict[str, int], dict[str, float]]:
    """A deed is several rows. Taken: an ordinary sale whose built part is one house or one flat (a
    garage or cellar beside it is fine), so the price is that home's."""
    per: dict[int, list] = {}
    for y in (BEFORE, *SALES):
        d = duckdb.sql(f"""
            with r as (select id_mutation m, try_cast(valeur_fonciere as double) v, code_type_local t, try_cast(surface_reelle_bati as double) s, id_parcelle,
                              try_cast(longitude as double) x, try_cast(latitude as double) y, numero_disposition
                       from read_csv('{download(DVF.format(y), f"dvf{y}.csv.gz")}', all_varchar=true, header=true, delim=',', quote='"', escape='"')
                       where nature_mutation = 'Vente' and code_departement not like '97%')
            select any_value(v) v, max(s) filter (t in ('1','2')) s, any_value(x) filter (t in ('1','2')) x, any_value(y) filter (t in ('1','2')) y
            from r group by m
            having count(distinct numero_disposition) = 1 and count(distinct v) = 1 and count(*) filter (t = '4') = 0
               and count(distinct (id_parcelle, s, t)) filter (t in ('1','2')) = 1""").df().dropna()
        d["p"] = d.v / d.s
        # Outside these a deed is a token price, a share, or a typing error.
        d = d[(d.s >= 9) & (d.s <= 1000) & (d.p >= 200) & (d.p <= 30_000)]
        d["a"] = at.at(d.x, d.y)
        per[y] = d[d.a >= 0]
        print(f"sales {y}: {len(per[y]):,}, median {per[y].p.median():,.0f} €/m²", file=sys.stderr)
        if len(per[y]) < 400_000:
            raise SystemExit("not the whole year")

    def median(years, least: int) -> dict[str, float]:
        d = pd.concat([per[y] for y in years]).groupby("a").p.agg(["median", "size"])
        return {at.ids[i]: m for i, m, n in zip(d.index, d["median"], d["size"]) if n >= least}
    price, old, new = median(SALES, 20), median((BEFORE,), 50), median(SALES[1:], 50)
    return {a: round(v) for a, v in price.items()}, {a: round((new[a] / old[a] - 1) * 100, 1) for a in new if a in old}


def rents(at: Places) -> dict[str, float]:
    with open(download(resource(RENT, "Indicateurs de loyer appartement"), "rent_app.csv"), newline="", encoding="latin-1") as f:
        per = {r["INSEE_C"].zfill(5): float(r["loypredm2"].replace(",", ".")) for r in csv.DictReader(f, delimiter=";")}
    return {a: round(v, 2) for a, v in at.of_communes(per).items()}


def crime(at: Places) -> dict[str, dict]:
    path = CACHE / "crime.parquet"
    if not path.exists():
        import requests
        rs = requests.get(CRIME, timeout=60).json()["resources"]
        download(next(r["url"] for r in rs if r["url"].endswith("parquet") and r["title"].startswith("COM")), "crime.parquet")
    d = duckdb.sql(f"""select CODGEO_2026 c, indicateur i, coalesce(nombre, complement_info_nombre) n, nombre is null guessed, insee_pop p
                       from '{path}' where annee = {CRIME_YEAR} and CODGEO_2026 not like '97%'""").df()
    kinds = set(d.i)
    if not VIOLENT | PROPERTY | OTHER <= kinds:
        raise SystemExit(f"headings changed: {VIOLENT | PROPERTY | OTHER - kinds}")
    per: dict[str, Counter] = defaultdict(Counter)
    guessed: Counter = Counter()
    for c, i, n, g in zip(d.c, d.i, d.n, d.guessed):
        if math.isnan(n):
            continue
        group = "violent" if i in VIOLENT else "property" if i in PROPERTY else "other" if i in OTHER else None
        if group:
            per[c][group] += n
            guessed[group, bool(g)] += n
    print("crime, share from unpublished communes' means:", {g: round(guessed[g, True] / (guessed[g, True] + guessed[g, False]), 3) for g in ("violent", "property", "other")}, file=sys.stderr)
    rate = {}
    for t, n in at.town.items():
        if t in per and n:
            rate[t] = {k: per[t][k] / n * 1000 for k in ("violent", "property")} | {"all": sum(per[t].values()) / n * 1000}
    got = {k: at.of_communes({t: r[k] for t, r in rate.items()}) for k in ("violent", "property", "all")}
    return {a: {k: round(got[k][a], 3) for k in got} for a in got["all"]}


def accidents(at: Places) -> Counter:
    n: Counter = Counter()
    for y in SALES:
        with open(download(resource(ACCIDENTS, f"aract_{y}" if y > 2023 else f"aract-{y}"), f"caract{y}.csv"), newline="", encoding="utf-8-sig") as f:
            rows = [r for r in csv.DictReader(f, delimiter=";") if r["dep"][:2] != "97" and r["dep"] not in ("975", "977", "978", "986", "987", "988")]
        xy = [(float(r["long"].replace(",", ".")), float(r["lat"].replace(",", "."))) for r in rows if r["long"] and r["lat"]]
        xy = [p for p in xy if 41 < p[1] < 52 and -6 < p[0] < 10]
        who = at.at([p[0] for p in xy], [p[1] for p in xy], 500)
        n.update(at.ids[i] for i in who.tolist() if i >= 0)
        print(f"accidents {y}: {len(rows):,}, {len(rows) - int((who >= 0).sum()):,} without a place", file=sys.stderr)
        if (who >= 0).sum() < .97 * len(rows) or len(rows) < 45_000:
            raise SystemExit("too many accidents without a place")
    return n


def election(at: Places) -> dict[str, dict]:
    num = lambda s: int(re.sub(r"\D", "", s) or 0)  # noqa: E731
    town: dict[str, tuple] = {}
    with open(download(resource(VOTES, "par-communes.csv"), "el24.csv"), newline="", encoding="utf-8-sig") as f:
        read = csv.reader(f, delimiter=";")
        head = next(read)
        lists = [i for i, h in enumerate(head) if h.startswith("Nuance candidat")]
        for r in read:
            votes = Counter()
            for i in lists:
                if i < len(r) and r[i]:
                    votes[r[i]] += num(r[i + 4])
            code = r[2].zfill(5)
            if abs(sum(votes.values()) - num(r[9])) > 2:  # four communes are a vote or two out in the ministry's own file
                raise SystemExit(f"{r[3]}: {sum(votes.values())} votes, not {num(r[9])}")
            town[code] = (num(r[4]), num(r[5]), votes)
    part = lambda c: "75056" if c[:3] == "751" else "13055" if c[:3] == "132" else "69123" if c[:4] == "6938" else c  # noqa: E731
    roll, cast = (sum(t[i] for c, t in town.items() if c[:2] not in ("97", "98") and c[:1] != "Z") for i in (0, 1))
    print(f"election: {len(town)} communes, turnout {cast / roll:.2%}", file=sys.stderr)
    out = {}
    for a, towns in at.commune.items():
        # Paris, Lyon and Marseille are one commune each unless the file has their arrondissements.
        known = {c if c in town else part(c) for c in towns if (c if c in town else part(c)) in town}
        if len(known) == 0 or sum(n for c, n in towns.items() if (c if c in town else part(c)) in town) < .9 * sum(towns.values()):
            continue
        r, v = sum(town[c][0] for c in known), sum(town[c][1] for c in known)
        votes = [n for n in sum((town[c][2] for c in known), Counter()).values() if n]
        s = sum(votes)
        if r and len(votes) > 1:
            out[a] = {"turnout": round(v / r * 100, 1), "diversity": round(-sum(n / s * math.log(n / s) for n in votes) / math.log(len(votes)), 3)}
    return out


def main() -> None:
    at = Places()
    core = counts(at)
    price, change = sales(at)
    parts = {"income": income(at), "price": price, "price_change": change, "rent": rents(at), "crime": crime(at), "election": election(at)}
    hurt = accidents(at)
    for a, c in core.items():
        c |= {k: v.get(a) for k, v in parts.items()} | {"accidents": hurt[a]}
    (HERE / "stats.json").write_text(json.dumps({
        "source": "INSEE, DGFiP / Etalab, Ministries of Housing and the Interior, ONISR (Licence Ouverte 2.0)",
        "years": {"census": 2023, "income": 2021, "sales": [SALES[0], SALES[-1]], "rent": 2025, "crime": CRIME_YEAR, "accidents": [SALES[0], SALES[-1]], "election": 2024},
        "core": core}, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n")
    pop = sum(at.pop.values())
    for k in parts:
        v = [a for a, c in core.items() if c[k] is not None]
        print(f"{k}: {len(v)} areas, {sum(at.pop[a] for a in v) / pop:.1%} of residents", file=sys.stderr)


if __name__ == "__main__":
    main()
