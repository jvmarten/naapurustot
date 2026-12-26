# Norway

Norway is the third country (December 2026): 1,547 areas in 85 regions. It follows the plan
that Sweden set (`docs/SWEDEN_EXPANSION.md`); this file records what is different and why.

## Areas and regions

- **The unit is SSB's delområde**, a statistical tract of about 3,600 residents. Its id is eight
  digits ending in `00` (`03010100`: kommune 0301, tract 01), disjoint from Finland's five
  digits and Sweden's DeSO codes. SSB's finer grunnkrets (14,155 of them) was not used: SSB
  publishes population there but not income, and most cells would be suppressed.
- **Region: SSB's 85 economic regions** (KLASS 108), ids `no_<slug>`.
- **Svalbard is left out.** Its one tract has no polygon, kommune or economic region.
- Tract polygons are Kartverket's grunnkretser dissolved to tracts and cut at the shore with
  OSM land polygons, as Sweden's are. Only display geometry: land area is SSB's own figure.

## What is the tract's own, and what is not

SSB publishes much less below the kommune than SCB does. This is the biggest difference from
Sweden, and the reason so many Norwegian layers carry the estimate badge.

| Level | Metrics |
|---|---|
| Tract | residents, age 67+, sex, density, household income, household types and size |
| Measured on the tract | services, schools, kindergartens, EV charging, air, canopy, noise, light, water |
| City district (bydel) in Oslo, Bergen, Trondheim and Stavanger, else kommune | education, tenure, house type |
| City district in Oslo, else kommune | foreign background, origin by world region |
| Kommune | employment, unemployment, jobs, prices, building age, new homes, projection, mean age, crime, accidents, election |

Every row below the second is `is_proxy: true` in `src/data/data_sources.json` →
`countries.no`. A tract that straddles two city districts takes their mean weighted by the
residents of its grunnkretser in each.

## Definitions that differ

- **Elderly is 67+**, not 65+: SSB's tract table has the class 60–66, and 67 is Norway's pension
  age. Own colour scale, own label (`layer.elderly_67`), and a legend note.
- **Employment and unemployment cover ages 20–66** (Finland and Sweden 20–64), so they have their
  own scales and are never pooled with the other two in a mixed selection. Unemployment is the
  registered unemployed over the labour force. SSB rounds counts of 1–2 people, so the seven
  smallest kommuner have no figure rather than a zero.
- **Income is the median household's income after tax**, in NOK, per household and not per
  consumption unit. It is a layer of its own (`household_income_no`) and the income factor of
  the Norwegian quality index. Kroner are never converted.
- **Home prices** are the kommune's mean price per m², NOK (`house_price_no`).
- **Owner share** is all households minus tenants. SSB suppresses the co-owner cell in 77
  regions; in the other 318 the four cells add up exactly, so this is the published figure.
- **Small houses** are detached, semi-detached and row houses or houses of up to four
  dwellings, counted in residents.
- **Foreign background** is immigrants and people born in Norway to two immigrant parents.
- **Crime** is SSB's reported offences per 1,000 residents, two-year mean, in SSB's own classes.
- **Noise** is Miljødirektoratet's 2022 END contours (the national originals of what the EEA
  publishes; the EEA service used for Sweden refused the requests). 55 dB and up.

## Left out

Rent, broadband coverage, transit reachability, school grades, party shares and lean, crime and
price change, sickness, low-income share: either not published below the county, or not checked
yet. No time series. No Norwegian interface language: the pages are in Finnish, English and
Swedish like the rest of the site.

## Pipeline

```bash
python scripts/no/fetch_no_boundaries.py <land_polygons.shp>   # Kartverket, KLASS
python scripts/no/fetch_ssb.py                                 # SSB PxWebApi → ssb.json
python scripts/no/build_no_geojson.py --base                   # polygons for the fetchers
python scripts/no/fetch_no_layers.py osm      <norway.osm.pbf>
python scripts/no/fetch_no_layers.py water    <norway.osm.pbf> # ~10 min, 5 GB of memory
python scripts/no/fetch_no_layers.py register                  # Udir's NSR and NBR
python scripts/no/fetch_no_layers.py air|canopy|light|noise    # canopy needs CDSE_S3_* keys
python scripts/no/build_no_geojson.py                          # → public/data/no_tracts.geojson
npm run build:data
```

`fetch_no_layers.py` runs Sweden's fetchers with Norway's extent and files, so both countries are
measured by one method. Raw downloads go to `scripts/no/cache/` (not committed).

A school or kindergarten without coordinates in Udir's register is placed through Kartverket's
address register: by its exact house number, else by its street or postal code when every
address there lies in one tract. The run fails when under 97 % could be placed, and
`register_no.json` says how many were left out.

Kommune names are the Norwegian ones from Kartverket: SSB lists eleven Sámi-area kommuner
under their Sámi name first. SSB's education table (09434) also lists Oslo's 1988-2003 city
districts under today's codes, with zeros for today; the current ones end in `a`.

## Pages

1,547 profile pages, 85 region hubs, the kommuner of multi-kommun regions and the "best areas"
pages, each in three languages, at the same routes as the other countries
(`scripts/prerender-countries.mjs`, `scripts/prerender-hubs-countries.mjs`). A fourth country is
one entry in each of `PAGES`, `HUBS` and `BEST_COUNTRY`, plus its file in
`scripts/lib/country-files.mjs`.

Area slugs spell `ø` as `o` and `æ` as `ae` (`src/utils/slug.ts` and its copies in `scripts/`).

## Measured on landing (2026-12-25)

Map JS 350,290 → 357,816 B gzipped (budget 359,300). Page tree 66,622 → 73,248 files, 1,161 MB
before the card PNGs. Schools: 3,235 active, 19 not placed; kindergartens: 5,495, 68 not placed.
