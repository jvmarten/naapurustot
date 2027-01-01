# France

France is the eighth country (January 2027): 9,488 areas in 96 regions, 66.2 million residents on
the mainland and Corsica. Overseas France is not covered. It follows the other countries; this file
records what is different and why.

## Areas and regions

- **The 1,800-odd communes INSEE divides:** its districts (*grands quartiers*, sets of IRIS). Outside
  Paris one above 30,000 residents is split further (TRIRIS). Ids `FR7510101`, `FR290190101`.
- **Elsewhere:** the communes that share a postal code, because France has 35,000 communes, most under
  500 residents. The id is the code of the largest one (`FR14170`; Corsica has a letter, `FR2A004`).
- **Region:** the 96 departments. Ids `fr_<name>`.

## What is the area's own, and what is not

| Level | Metrics |
|---|---|
| Area | residents, sex, age groups, immigrants, households, tenure, house type, building year, education, work, income, sale price and its change, road accidents |
| Measured on the area | services, stops, schools, air, canopy, water, weather |
| Commune (`is_proxy: true`) | crime, rent, election |

Paris, Lyon and Marseille have one election figure each; their rents and crime are by arrondissement.

## Definitions that differ

Each has a panel or legend note (`note.fr_*`).

- **Income** is the mean standard of living per consumption unit in INSEE's 200 m squares (Filosofi,
  2021). INSEE caps the extremes and estimates squares with few households.
- **Sale price** is the median per m² of houses and flats together, 2023–2025 (DVF, 20 sales or
  more). Finland's key is flats in housing companies, hence own stops. Alsace and Moselle keep a land
  register of their own and are not in DVF.
- **Price change** compares the median of 2021 with 2024–2025, 50 sales or more in each.
- **Rent** is the ministry's model of advertised rents, charges included, 2025.
- **Crime** is the ministry's commune file, 2025. Where a commune had too few cases to publish, the
  ministry gives the mean of such communes, and we use it; that is 11–18 % of the residents' total by heading.
- **Unemployment** is the census's own, higher than the official rate. Work is ages 15–64.
- **Foreign background** is immigrants: born abroad as foreign citizens.
- **Election** is the first round of 30 June 2024, because many seats had no second round.
- **Road accidents** are by where they happened, 2023–2025, and empty under 500 residents.
- **Stops** come from about 400 networks' timetables; stops at nearly the same spot count once.

## The index

Income, unemployment, education and safety are put at Eurostat's level for France, as in every country
(`docs/CROSS_COUNTRY_SCORE.md`).

## Neighbour estimates

Areas without a sale price get the neighbours' estimate (`property_price_sqm_est`, hatched).
Leave-one-out on every fourth area: it misses by 12.2 % on average, the department's mean by 26.2 %.
That test is on areas that have sales: in Alsace and Moselle the neighbours are over the border of the
register, so only its edge gets an estimate. Price to rent and rental yield are not derived abroad:
France's rents are asking rents with charges, per commune.

## Weather score

The constants are the other countries', nothing refitted. Checked against Météo-France's stations in 15
departments, April–October 2021–2024: highs at 249 of them 0.6 °C too cool (most in the Alps), rainy
days 66 against 63, sunshine at 27 stations 1.02 times the measured (0.92–1.20). Scores come out 1.9 points too
high on average. Belle-Île has none: it lies too far from the model's land.

## Left out

- **Mean age:** the census file by IRIS has age groups only.
- **Population change, new homes, jobs, noise, transit journey times, origin by continent:** not checked closely enough.
- **Light pollution:** NASA's download token had expired. With a new one in the environment, run
  `python scripts/fr/fetch_fr_layers.py light`, rebuild, and put the layer back in `FR_LAYERS` and the registry.

## Pipeline

```bash
python scripts/fr/fetch_fr_boundaries.py                # IRIS, communes, postal codes → areas.json
python scripts/fr/fetch_fr_stats.py                     # census, income, prices, crime, election → stats.json
python scripts/fr/build_fr_geojson.py --base            # polygons for the fetchers
python scripts/fr/fetch_fr_layers.py osm|water <france.osm.pbf>
python scripts/fr/fetch_fr_layers.py stops|schools
python scripts/fr/fetch_fr_layers.py air|canopy|light   # canopy and light need keys
python scripts/fr/build_fr_geojson.py                   # → public/data/fr_areas.geojson
npm run build:data
```

Raw downloads go to `scripts/fr/cache/` (not committed).

## Measured on landing (2027-01-01, with Spain)

Map JS 357,233 → about 360,100 B gzipped (budget 360,700, not raised). Page tree 131,683 → 194,531
files, 2,391 → 3,636 MB before the card PNGs.
