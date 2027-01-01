# One quality index for every country

Status: in the app since 2026-12-26, centred on 50 since 2026-12-30. The area score and a country's score are the same index: a
country's figure is the resident-weighted average of its areas.

## What a score is compared with

| Comparison (`scope` in the URL) | Ranges | A score means |
|---|---|---|
| All countries (`all`, the default) | `getCountryRanges()` | The same in every country; 50 is the area of their typical resident |
| Own country (`country`; always on naapurustot.fi) | `getCountryRanges(true)` + calibration curves | Standing within the country, whose median area is 50, so it says nothing across a border |
| These regions (`region`) | the loaded areas' own spread | Standing among what is on the map, whose median area is 50 |

The World view is always on the shared scale and opens with each country as one area, scored as the resident-weighted average of its areas (its regions are one click away), and naapurustot.fi has no such choice.

## Method

**Finland is the yardstick, not the middle.** Each factor is measured with Finland's range; the
composite is then centred (next section). On naapurustot.fi no score depends on another country.
The index scores a value by where it falls between the ends of Finland's range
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

| Factor (weight) | Eurostat table | FI | SE | NO | NL | IE | UK* | ES | FR |
|---|---|---|---|---|---|---|---|---|---|
| Income (10) | `ilc_di03`, median equivalised, PPS, 2025 | 24,091 | 24,826 | 33,801 | 29,714 | 25,449 | 22,138 | 22,408 | 23,792 |
| Employment (12) | `une_rt_a`, unemployed 20–64, 2025, % | 9.0 | 7.6 | 3.4 | 3.3 | 4.2 | 5.0 | 10.3 | 7.2 |
| Education (4) | `edat_lfse_03`, tertiary, 25–64, 2025, % | 42.7 | 50.8 | 50.2 | 46.1 | 58.7 | 41.5 | 42.4 | 44.8 |
| Traffic safety (8) | `tran_sf_roadus`, killed per million, mean 2022–24 | 33.3 | 21.3 | 19.0 | 34.3 | 31.7 | 21.1 | 37.3 | 46.7 |
| Safety (15) | `hlth_cd_asdr2`, deaths by assault per 100,000, mean 2021–23 | 1.08 | 1.08 | 0.58 | 0.67 | 0.25 | 0.78 | 0.61 | 0.81 |

\* Eurostat has no UK figures after 2018–2019. The UK's level is Finland's current one times how the
two compared then: income 0.919 (2018), unemployment 0.557 (2019, `une_rt_a_h`), education 0.972
(2019), road deaths 0.632 (2016–18), safety 0.725 (2016–18). Safety uses homicides recorded by
the police (`crim_off_cat`), because a British death by assault is registered as an open verdict
until its inquest. Within the UK the same homicide figures even out its three police systems
(`docs/UK_EXPANSION.md`).

`python scripts/fetch_eurostat.py` (network, no key; NOT in `build:data`) refreshes
`scripts/eurostat_levels.json`. A new country needs its column there and its list in
`COUNTED_DIFFERENTLY`; `crossCountryRanges.test.ts` checks both.

## 50 is the middle

Measured with Finland's ranges alone, the typical resident of the six countries scored 63, and a
weighting such as "student" put Finland's median at 30. So every comparison's middle is moved to
50 (`centreScore` in `qualityIndex.ts`): the part below the middle is stretched or squeezed to
0–50 and the part above to 50–100. Scores stay within 0–100 and in the same order.

- **All countries:** the middle is the median *resident*, because counting areas would favour
  countries cut into small ones (the UK has 39 % of them). It is **frozen** in
  `scripts/score_reference.json`: a composite of 63.1 becomes 50. Verdicts hold a fifth of those
  residents each (`qualityCohortAll`). In every comparison they are worded by position ("Below
  average"), never by judgement: a good Finnish area can be in the lowest fifth of all countries.
- **Changed weights** move the middle, and the map holds only some of the areas. The app then
  fetches a sample of 400 areas per country (`public/data/score_reference/`) and centres on it;
  against all areas it is within about half a point for the ready-made weightings. The
  verdicts are cut among the same sample.
- **A new country** needs its sample: `npm run build:score-reference`, then `build:data`. Existing
  scores stay. `-- --refresh` takes the middle over every country again and **moves every score on
  kindofplace.com**: do it on purpose and say so. `scoreCentre.test.ts` fails when the data has
  drifted two points from the reference.
- Before adding a very large country, decide whether its residents should set the middle alone.

## Result

Resident-weighted averages, default weights: Finland 41.9, Spain 43.2, Sweden 45.9, France 47.1, the
United Kingdom 50.8, Ireland 55.4, the Netherlands 56.3, Norway 59.2. Within its own country each
averages 49–53.

## Known weaknesses

- **Safety is the weakest level.** Deaths by assault are counted alike everywhere, but are few
  (hence three years) and are not everyday violence. Eurostat's survey of crime in one's area
  (`ilc_mddw06`) ranks Sweden and Finland differently from round to round, and police-recorded
  offences are not comparable. Without this level Norway would average about six points less.
  Ireland's figure is about a third of the homicides its police record, so Ireland scores some
  1.7 points too high.
- **The UK's level is years old** (see the table's note).
- **Spain's safety lacks road accidents,** and its work figures are from the census of January 2021.
- **Norway tops out on income.** Its incomes lie so far above Finland's that 72 % of Norwegians
  live in areas with full income points. A wider range would change Finnish scores. The
  own-country comparison still tells those areas apart.
- **Densities depend on area size.** The same ground measured as DeSO instead of RegSO gives
  1.1–1.3 times the services per km². Shifting them by 25 % moves a country's average by about a
  point. Measuring services within a distance of each populated grid cell would remove this.
- Norway's income is per household, not per consumption unit; its unemployment, education and
  crime are per kommune. Finland's capital region has a finer air model than anywhere else, and
  the lowest mapped noise zone differs (40–45 dB in Finland, 55 dB elsewhere).
