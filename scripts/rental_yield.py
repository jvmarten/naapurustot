"""Gross rental yield per postal code: a year's rent over the sale price, both per m2.

    gross_rental_yield_pct = 100 x rental_price_sqm x 12 / property_price_sqm

Derived from two values the GeoJSON already carries (StatFin asvu 15fa rents, ashi 13mu
prices), so it needs no network and is written only where both exist. Gross means before the
maintenance charge, empty months, transfer tax and repairs; the profile page's calculator
takes those off. prepare_data.py and the price and rent refresh scripts call gross_yield()
wherever they set price_to_rent_ratio. Run this file to (re)write it into the GeoJSON.
"""
import json
from numbers import Real
from pathlib import Path

GEOJSON_PATH = Path(__file__).resolve().parent.parent / "public" / "data" / "metro_neighborhoods.geojson"


def gross_yield(price, rent):
    """Per cent a year, one decimal; None unless both inputs are positive numbers."""
    if not isinstance(price, Real) or not isinstance(rent, Real):  # numpy's numbers too
        return None
    if not (price > 0 and rent > 0):
        return None
    return round(100 * rent * 12 / price, 1)


def main():
    data = json.loads(GEOJSON_PATH.read_text(encoding="utf-8"))
    n = 0
    for f in data["features"]:
        p = f["properties"]
        p["gross_rental_yield_pct"] = gross_yield(p.get("property_price_sqm"), p.get("rental_price_sqm"))
        n += p["gross_rental_yield_pct"] is not None
    GEOJSON_PATH.write_text(json.dumps(data) + "\n", encoding="utf-8")
    print(f"gross_rental_yield_pct: {n}/{len(data['features'])} postal codes")


if __name__ == "__main__":
    main()
