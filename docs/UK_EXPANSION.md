# United Kingdom

The United Kingdom is the sixth country (December 2026): 9,448 areas in 98 regions, 66.9 million
residents. It follows the Netherlands and Ireland; this file records what is different and why.

## Areas and regions

| Nation | Unit | Areas | Census |
|---|---|---|---|
| England | MSOA 2021 | 6,856 | March 2021 |
| Wales | MSOA 2021 | 408 | March 2021 |
| Scotland | Intermediate Zone 2022 | 1,334 | March 2022 |
| Northern Ireland | Super Data Zone | 850 | March 2021 |

- The id is the official code (`E02000977`). Names are the House of Commons Library's for MSOAs.
- **Region:** the ceremonial counties of England, the preserved counties of Wales, and the
  council areas of Scotland and Northern Ireland. Ids `uk_<name>`.
- Areas are cut at the shore, tidal rivers included, so the Thames is a gap in London.

## What is the area's own, and what is not

| Level | Metrics |
|---|---|
| Area | residents, age, country of birth, households, income, education, work, tenure, house type, crime in England, Wales and Northern Ireland |
| Area, part of the UK | sale price (not Northern Ireland), building age and population change (England and Wales) |
| Measured on the area | services, stops, schools, air, canopy, light, water, weather |
| Local authority (`is_proxy: true`) | sale-price change, new homes, road collisions; crime in Scotland and Greater Manchester |
| Constituency (`is_proxy: true`) | election of 2024 |

Greater Manchester's police send nothing to data.police.uk, and Scotland publishes per council
area only. Crime carries the estimate badge everywhere for their sake.

## Definitions that differ

Each has a panel or legend note (`note.uk_*`).

- **Income is disposable income per resident, children included** (ONS, 2023). It is a modelled
  estimate, published as a total for the 2011 areas. A 2011 area is split by where its residents live.
- **Home price is the median of every sale in 2023,** the last year of the Scottish table.
- **Education** is level 4 or above; in Scotland degrees only, so Scotland reads a little low.
- **Employment is out of everyone aged 16 and over,** pensioners included.
- **Country of birth** follows the census's own groups: Türkiye is in Europe.
- **Crime** covers two years. Fraud and anti-social behaviour are left out.

## The index evens out the three police systems

England and Wales record 37 violent crimes per 1,000 residents a year, Northern Ireland 23 and
Scotland 16. Homicide, which all count alike, is about as common in each (1.17, 1.16 and 1.11 per
100,000, 2016–2018). On the raw figures the ten best areas in the UK were all in Edinburgh.

So the safety factor reads `violent_crime_balanced`: each system's average resident is put at its
homicide level, the same way countries are (`docs/CROSS_COUNTRY_SCORE.md`). It feeds the index
only. The map and panel show the police's own figure.

## The country level is Finland's times an old ratio

Eurostat's figures for the UK end in 2018–2019. The UK's level is Finland's current one times how
the two compared in the last common years. A change since then is not seen. Details in
`docs/CROSS_COUNTRY_SCORE.md`.

## Weather score

The constants are the other countries', nothing refitted. Checked against 18 Met Office stations
(April–October 2021–2025): highs −0.9 to +1.0 °C. Rainy days at 38 stations (GHCN) are right on average.
**Sunshine is too high:** 1.01 to 1.15 times the glass-ball recorders and 1.12 to 1.38 times the electronic
ones. If all of it is real the UK's scores are about 4 points too high, most in Scotland's islands.

## Left out

- **Northern Ireland:** home prices, stops, schools and collisions. The official tables refuse programs, or the source covers
  Great Britain only. OpenStreetMap has a fifth of its stops.
- **Noise:** four nations' maps of different years. **Transit journey times:** the rail timetable
  needs an account.
- **Rent, jobs, daycare, low income, projection, broadband, party shares:** not published at this
  level for the whole country, or not checked closely enough.

## Pipeline

```bash
python scripts/uk/fetch_uk_boundaries.py                # maps, residents, names → areas.json
python scripts/uk/fetch_uk_stats.py                     # censuses, income, prices, crime → stats.json
python scripts/uk/build_uk_geojson.py --base            # polygons for the fetchers
python scripts/uk/fetch_uk_layers.py osm|water <united_kingdom.osm.pbf>
python scripts/uk/fetch_uk_layers.py stops|register|election
python scripts/uk/fetch_uk_layers.py air|canopy|light   # canopy and light need keys
python scripts/uk/build_uk_geojson.py                   # → public/data/uk_areas.geojson
npm run build:data
```

Raw downloads go to `scripts/uk/cache/` (not committed).

## Measured on landing (2026-12-26)

Map JS 355,852 B gzipped (budget 360,700, not raised). Page tree 100,822 → 131,683 files,
2,391 MB before the card PNGs.
