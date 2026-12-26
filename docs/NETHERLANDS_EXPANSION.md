# The Netherlands

The Netherlands is the fourth country (December 2026): 3,352 areas in 40 regions and 342
gemeenten. It follows the plan that Sweden set (`docs/SWEDEN_EXPANSION.md`); this file records
what is different and why.

## Areas and regions

- **The unit is CBS's wijk, 2023 division.** Its id is CBS's own code: `WK`, the gemeente's four
  digits and two characters, letters in Amsterdam (`WK036300`, `WK0363AB`). The finer buurt
  (14,000 of them) was not used: CBS suppresses much more there.
- **2023, not the newest division,** because it is the last year whose table has income,
  education and work filled in. Later figures are read into it (below).
- **Region: CBS's 40 COROP regions** (NUTS 3), ids `nl_<slug>`.
- CBS draws water as areas of its own, so the land areas are already cut at the shore.
- 28 wijken have no residents and about 500 have fewer than 500 (ports, estates, nature); much of
  what CBS publishes is suppressed there and stays empty.

## What is the wijk's own, and what is not

Much more than in Norway, and about as much as in Sweden.

| Level | Metrics |
|---|---|
| Wijk | residents, age, sex, origin, households, income, low income, education, employment, tenure, house type, assessed home value, building age, crime, accidents |
| Measured on the wijk | services, schools, daycare, EV charging, transit, air, canopy, noise, light, water |
| Gemeente (`is_proxy: true`) | unemployment, jobs, mean age, single parents, sale-price change, crime change, new homes, projection, election |

## Definitions that differ

Each has a legend or panel note (`note.nl_*`).

- **Income is the mean standardised household income** (CBS adjusts for household size), in
  euros: a layer of its own (`household_income_nl`) and the index's income factor. It is a mean,
  not a median, so a few very rich households lift a small wijk.
- **Home value is the assessed WOZ value of the average home** (`home_value_nl`), not a price
  per m². Neither is on Finland's scale.
- **Education covers ages 15–75, employment 15–74** unlike in the other countries, so both
  have their own colour scales. CBS leaves income, education and work out in 250–350 small wijken.
- **Foreign background** counts a person with one parent born abroad.
- **Origin by world region** (`scripts/fetch_origin.py`): Europe and outside Europe per wijk, blank
  under 100 residents, where CBS's rounding to 5 swamps the share. Türkiye counts as Asia.
- **Owner, rental and detached homes are shares of homes,** not of households.
- **Children in a family can be any age.**
- **Crime** is the police's recorded offences per 1,000 residents, mean of 2024 and 2025. The
  table uses the 2026 division: a wijk has a figure only when today's buurten cover at least 95 %
  of it. Property crime is theft and burglary. Sexual offences are not published at this level.
- **Crime and accident rates are left out under 500 residents,** where they mean nothing.
- **Accidents** are those with injuries or deaths, 2023–2025.
- **Noise** is RIVM's 2022 map of all roads, read in the END bands the other countries use.
- **House-price change** is the mean sale price of all homes sold, 2020–2025. Sweden's layer of the
  same key counts detached houses, so the label differs. Missing for five merged gemeenten.
- **Building age** is the mean over 8.3 million homes in the register (BAG); a home from before
  1900 counts as 1900.
- **Population change** is missing where the wijk's boundary moved.
- **Transit reachability** is door to door to the region's centre on the national timetable.

A cell CBS suppresses is null, and so is any figure built on it.

## Left out

- **Party shares and the left–right average.** The election layers are turnout and party diversity.
  The expert ratings (CHES 2024) lack some of the parties, and rate GroenLinks and PvdA apart
  although they ran together.
- **Rent, price per m², broadband, school grades, sickness, radon, municipal tax, flood risk:** no
  free source below the gemeente was found, or none was checked closely enough to publish.
- **Time series** and an income change.
- **The profile page's Services, Coming, Environment and Route tabs,** which ask Finnish sources. Abroad
  the page shows only Area and Sun (`TABS_ABROAD` in `AreaExplorer.tsx`).
- **The islands in the Caribbean** and a Dutch interface language: the pages are in Finnish, English
  and Swedish like the rest of the site.
- **Turnout in four island gemeenten** (Vlieland and others): people from elsewhere vote there with a voter's
  pass, so votes over voters says nothing about the residents.

## Pipeline

```bash
python scripts/nl/fetch_nl_boundaries.py               # CBS map and COROP table
python scripts/nl/fetch_cbs.py                         # CBS and police tables → cbs.json
python scripts/nl/build_nl_geojson.py --base           # polygons for the fetchers
python scripts/nl/fetch_nl_layers.py osm|water <netherlands.osm.pbf>
python scripts/nl/fetch_nl_layers.py transit <gtfs-nl.zip>
python scripts/nl/fetch_nl_layers.py register|accidents|election|noise
python scripts/nl/fetch_nl_layers.py buildings         # BAG, a 7.8 GB download
python scripts/nl/fetch_nl_layers.py air|canopy|light  # canopy and light need keys
python scripts/nl/build_nl_geojson.py                  # → public/data/nl_wijken.geojson
npm run build:data
```

Raw downloads go to `scripts/nl/cache/` (not committed).

## The basemap's border

OpenStreetMap maps the Kingdom apart from the country, so the tiles mark the Dutch land border
as disputed and "claimed by NL" and name neither side. The light style leaves such lines out.
`src/utils/countryBorders.ts` lets claimed lines of our own countries through and counts the
claimant as a side.

## Measured on landing (2026-12-26)

Map JS 358,934 → 358,857 B gzipped (budget 359,300). Page tree 78,302 → 90,294 files, 1,513 MB
before the card PNGs.

## Region files

Other countries' region files moved from `src/data/regions/` to `public/data/regions/` and are
fetched by plain path. Each file in `src/` cost a hashed URL in the map's JavaScript, and 40 more did
not fit. The saving paid for this country.
