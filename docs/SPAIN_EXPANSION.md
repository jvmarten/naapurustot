# Spain

Spain is the seventh country (January 2027): 10,054 areas in 52 regions, 49.6 million residents.
It follows the other countries; this file records what is different and why.

## Areas and regions

- **Area:** the municipality. The 413 municipalities with 20,000 residents or more, where two
  Spaniards in three live, are divided into parts built from INE's census sections of 2021.
- **A part** is the town's own neighbourhood or district where OpenStreetMap has them for at least
  90 % of the residents and the sections follow them, else a postal code. A part under 500 residents
  joins the neighbour it shares the longest border with.
- **Id:** `ES` and INE's municipality code (`ES27014`); a part adds the district and number of its
  first section (`ES2807901001`). A name several towns use is written "Town – name".
- **Gaps on the map**, most in Navarre and La Rioja, are common lands that belong to no municipality.
- **Region:** the 50 provinces, Ceuta and Melilla. Ids `es_<name>`.

INE redraws its sections every year. A later year's section is placed by a point inside it, and
never leaves its municipality. The areas' residents add up to INE's own total.

## What is the area's own, and what is not

| Level | Metrics |
|---|---|
| Area | residents, sex, age, country of birth, households, income, rent, tenure, education, work, population change, election |
| Measured on the area | services, stops, schools, air, canopy, water, weather |
| Municipality over 20,000, or the rest of its province (`is_proxy: true`) | crime |

Income, education, work and tenure are not published for the smallest municipalities and stay empty.

## Definitions that differ

Each has a panel or legend note (`note.es_*`).

- **Income** is mean net income per consumption unit (INE's income atlas, 2024, tax records). It
  shares the key `household_income_eur` with the Netherlands, Ireland and France, on its own stops.
- **Rent** is the median of leases in force in 2024 from tax returns (SERPAVI), so it reads below
  what a new tenant is asked. A part's figure is the median of its sections' medians, weighted by leases.
- **Education, work and tenure** are from the census of 1 January 2021. Work is out of everyone
  aged 16 and over, pensioners included, and the pandemic was under way.
- **Foreign background** is residents born abroad.
- **Election** is 23 July 2023, by section, without votes from abroad. Turnout adds up to 70.42 %
  against the official 70.40 %.
- **Schools and stops** are OpenStreetMap's. Spain has no open national file of either that could
  be downloaded, so a zero means "none mapped".

## The index

Income, unemployment, education and safety are put at Eurostat's level for Spain, as in every country
(`docs/CROSS_COUNTRY_SCORE.md`). Road accidents have no Spanish figure and drop out of the safety factor.

## Neighbour estimates

Areas with no published rent get the neighbours' estimate (`rental_price_sqm_est`, hatched).
Leave-one-out on every fourth area: it misses by 16.8 % on average, the province's mean by 31.6 %.

## Weather score

The constants are the other countries', nothing refitted. Checked against 49 Spanish stations (GHCN,
April–October 2021–2025): highs 0.1 °C too warm on average, −1.4 to +1.6 °C at most and +3.2 °C at La
Palma's airport. Rainy days are 38 a season against 33 measured; at the national agency's stations
about right, at many of Catalonia's own a third to a half too many. **Sunshine was not checked:** no free daily source for Spain was
found. It held in southern France (0.92–0.98 at Marseille and Nice).

## Left out

- **Sale prices:** the ministry's appraisal table (municipalities over 25,000) answered 503 on every try.
- **Road accidents:** the traffic directorate's site served a maintenance page on every try.
- **House type, building year, families with children, lone parents:** not in the census file by section.
- **Election results from infoelectoral.interior.gob.es:** behind a bot check, which we do not go
  around. mapaelectoral.es publishes the same results by section under CC BY 4.0. Confirmed results of
  November 2026 were not available yet.
- **Canary Islands:** the air model and the canopy product do not reach them.
- **Asia, Africa and Europe as origins, noise, transit journey times, jobs:** not checked closely enough.
- **Light pollution:** NASA's download token had expired. With a new one in the environment, run
  `python scripts/es/fetch_es_layers.py light`, rebuild, and put the layer back in `ES_LAYERS` and the registry.

## Pipeline

```bash
python scripts/es/fetch_es_boundaries.py <spain.osm.pbf>   # sections, streets, names → areas.json
python scripts/es/fetch_es_stats.py                        # register, income, census, rent, crime → stats.json
python scripts/es/build_es_geojson.py --base               # polygons for the fetchers
python scripts/es/fetch_es_layers.py osm|water|schools <spain.osm.pbf>
python scripts/es/fetch_es_layers.py election
python scripts/es/fetch_es_layers.py air|canopy|light      # canopy and light need keys
python scripts/es/build_es_geojson.py                      # → public/data/es_areas.geojson
npm run build:data
```

Raw downloads go to `scripts/es/cache/` (not committed).

## Measured on landing (2027-01-01)

With France: see `docs/FRANCE_EXPANSION.md`.
