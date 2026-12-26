"""The weather figures an area's record carries, from scripts/weather.json (fetch_weather.py).
One place for them, because four build inputs in three pipelines hold the same two keys."""
from __future__ import annotations

import json
from pathlib import Path

WEATHER_KEYS = ["weather_score", "weather_detail"]
WEATHER_FILE = Path(__file__).resolve().parent / "weather.json"


def load_weather() -> dict:
    return json.loads(WEATHER_FILE.read_text(encoding="utf-8"))["values"]


def weather_props(values: dict, area: str) -> dict:
    """`weather_detail` is the profile card's: fine days, sun hours and rainy days a year
    (April to October), then the score of each of those months."""
    w = values.get(area)
    if not w:
        return dict.fromkeys(WEATHER_KEYS)
    return {"weather_score": w["score"],
            "weather_detail": json.dumps([w["fine"], w["sun"], w["rain"], *w["months"]], separators=(",", ":"))}
