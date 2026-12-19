#!/usr/bin/env python3
"""Fetch comprehensive-school catchment areas (oppilaaksiottoalueet) for the four
cities that publish them as open geodata: Helsinki, Espoo, Turku and Tampere.

Each city publishes a different thing, and the output keeps the difference
instead of pretending they are the same:

* Helsinki and Espoo, via the Pääkaupunkiseudun palvelukartta API
  (api.hel.fi/servicemap, CC BY 4.0), administrative division types
  ``{lower,upper}_comprehensive_school_district_{fi,sv}``. Helsinki publishes one
  district per school (the school itself is the division's ``units``). Espoo's
  Finnish-language districts are its six large *oppilasalueet*: Espoo assigns a
  school within the oppilasalue, so the honest answer is the area, not a school.
  Espoo's Swedish districts are per school. Every division carries the school
  year it applies to (``start``/``end``); the service publishes the current and
  the next year side by side, and both are kept — the app picks by date.
* Turku, via its Tekla WFS (turku.asiointi.fi, ``GIS:Oppilasalueet_suomi`` and
  ``GIS:Oppilasalueet_ruotsi_1-9``). Each Finnish area is described as
  "<lower schools> - <upper school>", e.g. "Aunela-Pansio - Topelius"; that
  description is the published assignment and is split on the " - ".
  The polygon labelled "KAARINAN KAUPUNKI" is Kaarina's territory on the map,
  not a Turku catchment, and is dropped (as is its Swedish counterpart).
* Tampere, via geodata.tampere.fi (``tietojohtamispalvelut:Koulupolkualueet``).
  Tampere publishes *koulupolut* — a chain of schools a pupil moves through —
  not per-school catchments. The schools of a koulupolku are the city's own
  school register (``KOULUT_GSVIEW``) points that fall inside it.

School locations (for "how far is it") come from the same publishers: the
palvelukartta unit API for Helsinki/Espoo, the city register for Tampere.
Turku's areas name schools but carry no school points, so Turku has no
distances.

Output: scripts/school_catchments_raw.json — normalised districts in WGS84 with
the fetch date stamped in (``fetched``), so the network-free build step
(build_school_catchments.mjs, part of build:data) is deterministic.

Usage:
    python scripts/fetch_school_catchments.py
"""
from __future__ import annotations

import datetime as dt
import json
import logging
import re
import xml.etree.ElementTree as ET
from pathlib import Path

import requests

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s",
                    datefmt="%Y-%m-%d %H:%M:%S")
logger = logging.getLogger(__name__)

SCRIPT_DIR = Path(__file__).parent
OUT_FILE = SCRIPT_DIR / "school_catchments_raw.json"

SERVICEMAP = "https://api.hel.fi/servicemap/v2"
TURKU_WFS = "https://turku.asiointi.fi/TeklaOGCWeb/WFS.ashx"
TAMPERE_WFS = "https://geodata.tampere.fi/geoserver/wfs"

SM_TYPES = {
    "lower_comprehensive_school_district_fi": ("lower", "fi"),
    "upper_comprehensive_school_district_fi": ("upper", "fi"),
    "lower_comprehensive_school_district_sv": ("lower", "sv"),
    "upper_comprehensive_school_district_sv": ("upper", "sv"),
}

SESSION = requests.Session()
SESSION.headers["User-Agent"] = "naapurustot-data-pipeline"


def get(url: str, **params) -> requests.Response:
    r = SESSION.get(url, params=params, timeout=120)
    r.raise_for_status()
    return r


def rnd(coords):
    """Round nested coordinate arrays to 6 decimals (~0.1 m)."""
    if isinstance(coords[0], (int, float)):
        return [round(coords[0], 6), round(coords[1], 6)]
    return [rnd(c) for c in coords]


def as_multipolygon(geom: dict) -> list:
    if geom["type"] == "Polygon":
        return [rnd(geom["coordinates"])]
    if geom["type"] == "MultiPolygon":
        return rnd(geom["coordinates"])
    raise ValueError(f"unexpected geometry {geom['type']}")


def strip_year(name: str) -> str:
    """'Vuoniityn peruskoulu 2026-2027' -> 'Vuoniityn peruskoulu'."""
    return re.sub(r"\s*\d{4}\s*[-–]\s*\d{4}\s*$", "", name).strip()


# ── Helsinki & Espoo ────────────────────────────────────────────────────────

def fetch_servicemap() -> tuple[list[dict], dict]:
    districts: list[dict] = []
    unit_ids: set[int] = set()
    for sm_type, (level, lang) in SM_TYPES.items():
        url = f"{SERVICEMAP}/administrative_division/"
        params = {"type": sm_type, "page_size": 500, "geometry": "true", "srid": 4326}
        rows: list[dict] = []
        expected = None
        while url:
            data = get(url, **params).json()
            expected = data["count"] if expected is None else expected
            rows.extend(data["results"])
            url, params = data.get("next"), {}
        if len(rows) != expected:
            raise RuntimeError(f"{sm_type}: got {len(rows)} of {expected} divisions")
        for r in rows:
            if r["municipality"] not in ("helsinki", "espoo"):
                continue
            if not r.get("boundary"):
                raise RuntimeError(f"{sm_type} {r['id']} has no boundary")
            names = r.get("name") or {}
            name = strip_year(names.get(lang) or names.get("fi") or names.get("sv") or "")
            units = [int(u) for u in r.get("units") or []]
            unit_ids.update(units)
            districts.append({
                "id": f"{r['municipality'][:3]}-{level}-{lang}-{r['origin_id']}-{r['start'][:4]}",
                "city": r["municipality"],
                # Espoo's Swedish districts name their school but carry no unit link;
                # its Finnish ones are oppilasalueet (areas assigning within).
                "kind": "school" if units or "oppilasalue" not in name.lower() else "area",
                "level": level,
                "lang": lang,
                "name": name,
                "units": units,
                "start": r["start"],
                "end": r["end"],
                "geom": as_multipolygon(r["boundary"]),
            })
        logger.info("%s: %d divisions", sm_type, len(rows))

    schools: dict[str, dict] = {}
    for uid in sorted(unit_ids):
        u = get(f"{SERVICEMAP}/unit/{uid}/", srid=4326, only="name,location").json()
        names = u.get("name") or {}
        loc = (u.get("location") or {}).get("coordinates")
        schools[f"sm{uid}"] = {
            "name_fi": names.get("fi"),
            "name_sv": names.get("sv"),
            "lonlat": [round(loc[0], 6), round(loc[1], 6)] if loc else None,
        }
    for d in districts:
        d["schools"] = [f"sm{u}" for u in d.pop("units")]
    logger.info("servicemap: %d districts, %d schools", len(districts), len(schools))
    return districts, schools


# ── Turku ──────────────────────────────────────────────────────────────────

GML = "{http://www.opengis.net/gml}"
TEKLA = "{http://www.tekla.com/schemas/GIS}"


def _ring(pos_list: str) -> list:
    v = [float(x) for x in pos_list.split()]
    return [[round(v[i], 6), round(v[i + 1], 6)] for i in range(0, len(v), 2)]


def _gml_polygons(el) -> list:
    polys = []
    for poly in el.iter(f"{GML}Polygon"):
        ext = poly.find(f"{GML}exterior//{GML}posList")
        rings = [_ring(ext.text)]
        for hole in poly.findall(f"{GML}interior"):
            rings.append(_ring(hole.find(f".//{GML}posList").text))
        polys.append(rings)
    return polys


def _turku_layer(layer: str) -> list[tuple[str, list]]:
    r = get(TURKU_WFS, service="WFS", version="1.1.0", request="GetFeature",
            typeName=layer, srsName="EPSG:4326")
    root = ET.fromstring(r.content)
    expected = int(root.get("numberOfFeatures", "-1"))
    out = []
    for member in root.iter(f"{GML}featureMember"):
        feat = member[0]
        desc = (feat.findtext(f"{TEKLA}Oppilasalueen_kuvaus") or feat.findtext(f"{TEKLA}Opaskartan_teksti") or "").strip()
        polys = _gml_polygons(feat)
        if not polys:
            raise RuntimeError(f"{layer}: feature without polygon ({desc})")
        # Tekla answers lon,lat for EPSG:4326; guard against an axis flip.
        lon, lat = polys[0][0][0]
        if not (19 < lon < 32 and 59 < lat < 71):
            raise RuntimeError(f"{layer}: coordinates not lon/lat in Finland: {lon},{lat}")
        out.append((desc, polys))
    if expected >= 0 and len(out) != expected:
        raise RuntimeError(f"{layer}: parsed {len(out)} of {expected} features")
    return out


def fetch_turku(fetched: str) -> list[dict]:
    districts = []
    for layer, lang in (("GIS:Oppilasalueet_suomi", "fi"), ("GIS:Oppilasalueet_ruotsi_1-9", "sv")):
        for desc, polys in _turku_layer(layer):
            if "kaarina" in desc.lower() or "karins" in desc.lower():
                continue
            lower, _, upper = desc.partition(" - ") if " - " in desc else desc.partition("/")
            lower, upper = lower.strip(), upper.strip()
            slug = re.sub(r"[^a-z0-9]+", "-", desc.lower()).strip("-")
            districts.append({
                "id": f"tku-{lang}-{slug}",
                "city": "turku",
                "kind": "area",
                "level": "both",
                "lang": lang,
                "name": desc,
                "lower_name": lower or None,
                "upper_name": upper or None,
                "schools": [],
                "start": None,
                "end": None,
                "geom": polys,
            })
    logger.info("turku: %d areas", len(districts))
    return districts


# ── Tampere ────────────────────────────────────────────────────────────────

def _tampere_layer(layer: str) -> list[dict]:
    data = get(TAMPERE_WFS, service="WFS", version="2.0.0", request="GetFeature", typeNames=layer,
               outputFormat="application/json", srsName="EPSG:4326", count=5000).json()
    feats = data["features"]
    matched = data.get("numberMatched")
    if isinstance(matched, int) and matched != len(feats):
        raise RuntimeError(f"{layer}: got {len(feats)} of {matched}")
    return feats


def _point_in_ring(x: float, y: float, ring: list) -> bool:
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def _point_in_mp(x: float, y: float, mp: list) -> bool:
    for poly in mp:
        if _point_in_ring(x, y, poly[0]) and not any(_point_in_ring(x, y, h) for h in poly[1:]):
            return True
    return False


def fetch_tampere() -> tuple[list[dict], dict]:
    schools: dict[str, dict] = {}
    for f in _tampere_layer("yleishyodylliset_ja_muut_julkiset_palvelut:KOULUT_GSVIEW"):
        p = f["properties"]
        # Only the city's own schools assign by koulupolku; private and state
        # schools (Normaalikoulu, Steiner, FISTA, Svenska samskolan …) sit in the
        # register too but admit on application.
        if p.get("PALVELU") != "Perusopetus" or not f.get("geometry"):
            continue
        if (p.get("TUOTTAJA") or "").strip() != "Tampereen kaupunki":
            continue
        lon, lat = f["geometry"]["coordinates"][:2]
        schools[f"tre{p['ID']}"] = {
            "name_fi": (p.get("NIMI") or "").strip(),
            "name_sv": None,
            "grades": p.get("LUOKAT"),
            "lonlat": [round(lon, 6), round(lat, 6)],
        }
    districts = []
    for f in _tampere_layer("tietojohtamispalvelut:Koulupolkualueet"):
        p = f["properties"]
        mp = as_multipolygon(f["geometry"])
        inside = sorted(sid for sid, s in schools.items() if _point_in_mp(*s["lonlat"], mp))
        districts.append({
            "id": f"tre-path-{p['id']}",
            "city": "tampere",
            "kind": "path",
            "level": "both",
            "lang": "fi",
            "name": p["nimi"],
            "schools": inside,
            "start": None,
            "end": None,
            "geom": mp,
        })
    logger.info("tampere: %d koulupolut, %d schools", len(districts), len(schools))
    return districts, schools


def main():
    fetched = dt.date.today().isoformat()
    sm_districts, sm_schools = fetch_servicemap()
    tku = fetch_turku(fetched)
    tre, tre_schools = fetch_tampere()
    out = {
        "fetched": fetched,
        "sources": {
            "helsinki": "Pääkaupunkiseudun palvelukartta (Helsingin kaupunki), CC BY 4.0",
            "espoo": "Pääkaupunkiseudun palvelukartta (Espoon kaupunki), CC BY 4.0",
            "turku": "Turun kaupunki, oppilasalueet (avoin paikkatieto)",
            "tampere": "Tampereen kaupunki, koulupolkualueet ja koulut (avoin paikkatieto), CC BY 4.0",
        },
        "schools": {**sm_schools, **tre_schools},
        "districts": sm_districts + tku + tre,
    }
    OUT_FILE.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    logger.info("Wrote %s (%d districts, %.0f kB)", OUT_FILE.name, len(out["districts"]),
                OUT_FILE.stat().st_size / 1024)


if __name__ == "__main__":
    main()
