#!/usr/bin/env python3
"""Statistics Sweden's own figures for the RegSOs made of several DeSOs (regso.py).

Writes
  scripts/se/scb_regso.json      the tables of fetch_scb_deso.py, read at RegSO 2025 level,
                                 plus `new_buildings`: residential buildings built 2021-2030
                                 as a share of those with a known decade, as fetch_se_extra.py
  scripts/se/history_regso.json  the yearly series of fetch_se_history.py

SCB publishes every table at both levels, so nothing here is averaged from DeSOs: a median
cannot be, and counts would add up the noise SCB puts in each cell. The history follows
fetch_se_history.py's rule: years before 2025 come from the RegSO 2020 codes, and only for
an area whose code is the same in both versions and whose ground differs by under 1 %.

Source: SCB Statistikdatabasen (PxWeb API v2) and SCB geodata, CC0 ("Källa: SCB").
Usage: python scripts/se/fetch_se_regso.py   (downloads ~120 MB of boundaries to cache/)
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from fetch_scb_deso import API, TABLES, _get, fetch_table  # noqa: E402
from fetch_se_history import CONTINUITY_MAX, HISTORY_POINTS, SERIES, boundaries, read, value  # noqa: E402
from regso import regso_members  # noqa: E402

SUFFIX = "_RegSO2025"
OUT = HERE / "scb_regso.json"
OUT_HISTORY = HERE / "history_regso.json"


def tables(codes: list[str]) -> dict:
    def codes_of(meta: dict) -> list[str]:
        known = set(meta["dimension"]["Region"]["category"]["index"])
        missing = [c for c in codes if c + SUFFIX not in known]
        if missing:
            raise SystemExit(f"table lacks RegSOs {missing[:5]}")
        return [c + SUFFIX for c in codes]

    out = {}
    # The years scb_deso.json holds, not the newest: the map mixes the two levels (a RegSO
    # of one DeSO is that DeSO's record), so they must describe the same year. Refresh
    # fetch_scb_deso.py first, then this.
    years = json.loads((HERE / "scb_deso.json").read_text())["tables"]
    for key, (table, dims) in TABLES.items():
        year, data = fetch_table(table, dims, codes_of, SUFFIX, str(years[key]["year"]))
        out[key] = {"table": table, "year": int(year), "data": data}
    return out


def new_buildings(built: dict) -> dict:
    """fetch_se_extra.new_buildings' share: ".." is no building of the decade."""
    out = {}
    for code, row in built.items():
        total, unknown = row["Totalt|0000080B"], row["Okänt|0000080B"] or 0
        known = None if total is None else total - unknown
        out[code] = None if not known or known <= 0 else round(100 * (row["2021-2030|0000080B"] or 0) / known, 1)
    return out


def history(codes: list[str]) -> dict:
    old, new = boundaries("RegSO_2020", "regsokod"), boundaries("RegSO_2025", "regsokod")
    keep = [c for c in codes if c in old
            and old[c].symmetric_difference(new[c]).area < CONTINUITY_MAX * new[c].area]
    print(f"continuity: {len(keep)} of {len(codes)} RegSOs", file=sys.stderr)
    # Which year each table switches to the 2025 boundaries is a property of the table.
    # Its last year is the DeSO series' too, for the reason given in tables().
    switches = json.loads((HERE / "history_deso.json").read_text())["tables"]
    series: dict[str, dict[str, list]] = {c: {} for c in keep}
    for key, (table, dims) in SERIES.items():
        meta = _get(f"{API}/tables/{table}/metadata", params={"lang": "sv"}).json()
        last = str(switches[key]["years"][1])
        years = sorted(y for y in meta["dimension"]["Tid"]["category"]["index"] if y <= last)
        switch = str(switches[key]["deso_2025_from"])
        before, after = [y for y in years if y < switch], [y for y in years if y >= switch]
        a = read(table, dims, keep, before) if before else {}
        b = read(table, dims, [c + SUFFIX for c in keep], after)
        for c in keep:
            points = []
            for y in years:
                v = value(key, (a.get((c, y)) if y < switch else b.get((c + SUFFIX, y))) or {})
                if v is not None:
                    points.append([int(y), v])
            points = points[-HISTORY_POINTS:]
            if len(points) >= 2 and points[-1][0] - points[0][0] == len(points) - 1:
                series[c][key] = points
        print(f"{key}: {sum(key in s for s in series.values())} areas", file=sys.stderr)
    return {"source": "SCB Statistikdatabasen (PxWeb API v2) and SCB geodata (RegSO 2020/2025), CC0",
            "series": {c: s for c, s in series.items() if s}}


def main() -> None:
    codes = list(regso_members())
    scb = tables(codes)
    dump = lambda d: json.dumps(d, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n"  # noqa: E731
    OUT.write_text(dump({"source": "SCB Statistikdatabasen (PxWeb API v2), CC0", "tables": scb,
                         "new_buildings": new_buildings(scb["building_age"]["data"])}))
    OUT_HISTORY.write_text(dump(history(codes)))
    print(f"wrote {OUT} and {OUT_HISTORY}", file=sys.stderr)


if __name__ == "__main__":
    main()
