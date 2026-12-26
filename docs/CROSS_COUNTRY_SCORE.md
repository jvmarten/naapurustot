# One quality index for every country

Status: in the app since 2026-12-26. The area score and a country's score are the same index: a
country's figure is the resident-weighted average of its areas.

## What a score is compared with

| Comparison (`scope` in the URL) | Ranges | A score means |
|---|---|---|
| All countries (`all`, the default) | `getCountryRanges()` | The same in every country |
| Own country (`country`) | `getCountryRanges(true)` + calibration curves | Standing within the country; the median area reads the same in each, so it says nothing across a border |
| These regions (`region`) | the loaded areas' own spread | Standing among what is on the map |

`country` is offered where it differs from `all`: another country than Finland on the map, or regions of two
countries. The World view is always on the shared scale and opens with each country as one area, scored as the resident-weighted average of its areas (its regions are one click away), and naapurustot.fi has no such choice.

## Method

**Finland is the scale.** No Finnish score depends on the other countries, so adding a country
never moves one. The index scores a value by where it falls between the ends of Finland's range
(p2–p98), so another country's figures are not converted: Finland's range is converted into that
country's units (`scripts/lib/shared-ranges.mjs`, written to `national_ranges.json` →
`countries.<id>.shared`) and the area's own published figure is scored against it.

    factor = (Finland's local figure ÷ the country's local figure)
             × (the country's Eurostat figure ÷ Finland's)
    range abroad = Finland's range ÷ factor

- **Counted alike** (canopy, water, air, noise, services, transit, cycling): Finland's range as is.
- **Counted differently, default weight above zero**: the country's own statistics rank its areas,
  Eurostat sets the country's level (table below). The build stops if a country has no level.
- **Counted differently, opt-in factors** (tenure, house type, families, party diversity, low
  income, …): no level is used; the country's average counts as Finland's.
- **Walkability** was a percentile within each country. Other countries' areas are now ranked
  among Finland's postal areas (`finnish_areas()` in `scripts/se/build_se_geojson.py`;
  `scripts/apply_walkability.py` rewrites it in the committed GeoJSONs).

The converted ranges feed the index only. Never write a balanced figure to a measured key or show
it as an area's income or crime rate.

| Factor (weight) | Eurostat table | FI | SE | NO | NL | IE |
|---|---|---|---|---|---|---|
| Income (10) | `ilc_di03`, median equivalised, PPS, 2025 | 24,091 | 24,826 | 33,801 | 29,714 | 25,449 |
| Employment (12) | `une_rt_a`, unemployed 20–64, 2025, % | 9.0 | 7.6 | 3.4 | 3.3 | 4.2 |
| Education (4) | `edat_lfse_03`, tertiary, 25–64, 2025, % | 42.7 | 50.8 | 50.2 | 46.1 | 58.7 |
| Traffic safety (8) | `tran_sf_roadus`, killed per million, mean 2022–24 | 33.3 | 21.3 | 19.0 | 34.3 | 31.7 |
| Safety (15) | `hlth_cd_asdr2`, deaths by assault per 100,000, mean 2021–23 | 1.08 | 1.08 | 0.58 | 0.67 | 0.25 |

`python scripts/fetch_eurostat.py` (network, no key; NOT in `build:data`) refreshes
`scripts/eurostat_levels.json`. A new country needs its column there and its list in
`COUNTED_DIFFERENTLY`; `crossCountryRanges.test.ts` checks both.

## Result

Resident-weighted averages, default weights: Finland 52.8, Sweden 57.1, Ireland 66.6, the
Netherlands 67.3, Norway 69.9.

## Known weaknesses

- **Safety is the weakest level.** Deaths by assault are counted alike everywhere, but are few
  (hence three years) and are not everyday violence. Eurostat's survey of crime in one's area
  (`ilc_mddw06`) ranks Sweden and Finland differently from round to round, and police-recorded
  offences are not comparable. Without this level Norway would average about six points less.
  Ireland's figure is about a third of the homicides its police record, so Ireland scores some
  1.7 points too high.
- **Norway tops out on income.** Its incomes lie so far above Finland's that 72 % of Norwegians
  live in areas with full income points. A wider range would change Finnish scores. The
  own-country comparison still tells those areas apart.
- **Densities depend on area size.** The same ground measured as DeSO instead of RegSO gives
  1.1–1.3 times the services per km². Shifting them by 25 % moves a country's average by about a
  point. Measuring services within a distance of each populated grid cell would remove this.
- Norway's income is per household, not per consumption unit; its unemployment, education and
  crime are per kommune. Finland's capital region has a finer air model than anywhere else, and
  the lowest mapped noise zone differs (40–45 dB in Finland, 55 dB elsewhere).
