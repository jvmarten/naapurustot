# Ireland

Ireland is the fifth country (December 2026): 3,420 areas in 26 counties and 31 local authorities.
It follows the Netherlands (`docs/NETHERLANDS_EXPANSION.md`); this file records what is
different and why. Northern Ireland belongs to the United Kingdom's statistics and is not here.

## Areas and regions

- **The unit is the CSO's Electoral Division** of the 2022 census. Its id is `ED` and the CSO's
  own code, with `A` or `B` for the halves of four divisions that an electoral area cuts in two
  (`ED017001`, `ED147008A`). The finer small area (18,900 of them) has no income or crime.
- **Region: the 26 counties,** ids `ie_<county>`. The four Dublin authorities are one region, and
  so are Cork's and Galway's city and county.
- The median division has 675 residents, a rural one often under 300. The smallest has 71.

## What is the division's own, and what is not

| Level | Metrics |
|---|---|
| Division | residents, age, sex, country of birth, households, income, education, work, tenure, house type, building age, population change |
| Measured on the division | services, schools, stops, transit, air, canopy, noise, light, water, weather |
| Local electoral area, 166 (`is_proxy: true`) | sale price, new homes |
| Garda station area, 563 (`is_proxy: true`) | crime |
| Constituency, 43 (`is_proxy: true`) | election |
| County (`is_proxy: true`) | sale-price change, road collisions |

## Definitions that differ

Each has a panel or legend note (`note.ie_*`).

- **Income is the median net household income of 2022,** not adjusted for household size. It
  shares the Dutch layer's key (`household_income_eur`) and has its own scale and note.
- **Home value is the median sale price of homes**, not an assessed value like the Dutch one.
- **Employment is everyone at work out of everyone aged 15 and over,** pensioners included. The
  census gives no work figures by age at this level.
- **Unemployment is what people said in the census:** higher than the labour force survey's.
- **Foreign background is birth abroad only.** Parents' birthplace is not published. "Europe" and
  "outside Europe" are not split.
- **Crime** is published per Garda station. The only open map of the station areas is from 2013. A
  station area's incidents are divided by the residents living in it, and a division gets the mean
  of the areas its residents live in. Names were paired by hand (`ALIAS` in `fetch_cso.py`). Ten
  divisions have no figure. Fraud and traffic offences are left out.
- **Stops come from the national timetable,** not OpenStreetMap, which lacks a third of them.
- **Transit reachability is 0 in 71 % of the divisions:** the journey to the county's main town
  takes 90 minutes or more, or there is none on a weekday morning.
- **Noise** is the EPA's 2022 map: major roads and the Dublin, Cork and Limerick areas.

- **Weather score** uses the constants of the other countries, nothing refitted. Highs at six
  stations (GHCN): −0.3 to +0.9 °C. Days of 1 mm or more at nine: right on average, up to 14 a
  season off. Sunshine at four stations, 2021–22 (CSO `MTM03`): 0.98 to 1.08 of the measured hours, but
  1.19 at Dublin airport, so Dublin's coast may score a little too high. Met Éireann's own daily files
  did not answer from the container.

## Left out

- **Daycare, rent, jobs, low income, projection, crime change, broadband, party shares:** no free
  source below the county was found, or none was checked closely enough to publish.
- **The profile page's tabs that ask Finnish sources,** as in the other countries.

## The index's safety level is too kind

The level between countries comes from Eurostat's deaths by assault. Ireland's figure there
(0.25 per 100,000) is about a third of the homicides its police record (0.71); in the other countries
the two agree better. With the police's figures instead Ireland's average would be 64.9, not 66.6.
The method was kept the same for every country (`docs/CROSS_COUNTRY_SCORE.md`).

## Pipeline

```bash
python scripts/ie/fetch_ie_boundaries.py               # CSO map, small areas, residents
python scripts/ie/fetch_cso.py                         # CSO tables → cso.json
python scripts/ie/build_ie_geojson.py --base           # polygons for the fetchers
python scripts/ie/fetch_ie_layers.py osm|water <ireland.osm.pbf>
python scripts/ie/fetch_ie_layers.py transit|stops <gtfs-ie.zip>
python scripts/ie/fetch_ie_layers.py register|election|noise
python scripts/ie/fetch_ie_layers.py air|canopy|light  # canopy and light need keys
python scripts/ie/build_ie_geojson.py                  # → public/data/ie_eds.geojson
npm run build:data
```

Raw downloads go to `scripts/ie/cache/` (not committed).

## Measured on landing (2026-12-26)

Map JS 356,187 → 358,814 B gzipped (budget 360,700, not raised). Page tree 90,294 → 100,822 files,
1,743 MB before the card PNGs.
