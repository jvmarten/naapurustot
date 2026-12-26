# Comparing countries, and areas between countries

Status: planned; sources checked and a prototype measured on 2026-12-26. Nothing here is in the
app yet.

## Why today's index cannot do it

`computeQualityIndices` scores each area against its own country, then maps Sweden's and
Norway's scores onto Finland's distribution. The median area is 50 in all three by construction.
A 60 means "good for its country". Country averages of it (52.8 / 50.3 / 50.0) are not a finding.

So comparing needs a **second score on one shared scale**. The present index stays as the
"within the country" score.

## Method

For a factor whose local figures are defined differently per country, keep the area's standing
from the national source and take the level from one harmonised source:

    shared value = area's local value ÷ its country's local figure × the country's Eurostat figure

Then every factor is ranged (p2–p98) over all countries' areas together. No calibration follows.

This is a derived figure. It feeds the shared score only: never write it to a measured key, and
never show it as an area's income or unemployment. The panel must say how it was made.

| Factor (weight) | Level from Eurostat | FI | SE | NO |
|---|---|---|---|---|
| Income (10) | `ilc_di03`, median equivalised, PPS, 2025 | 24,091 | 24,826 | 33,801 |
| Employment (12) | `une_rt_a`, unemployed 20–64, 2025, % | 9.0 | 7.6 | 3.4 |
| Education (4) | `edat_lfse_03`, tertiary, 25–64, 2025, % | 42.7 | 50.8 | 50.2 |
| Traffic safety (8) | `tran_sf_roadus`, killed per million, mean 2022–24 | 33.3 | 21.3 | 19.0 |
| Safety (15) | `hlth_cd_asdr2`, deaths by assault per 100,000, mean 2021–23 | 1.08 | 1.08 | 0.58 |

The API is free, needs no key and was read from
`ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/<table>`.

Same source and method in every country already: tree canopy (8) and water (4). Usable on one
scale with a note: air (9; one model hour in SE and NO, and Finland's capital region has a finer
model) and noise (7; the lowest mapped zone differs, 40–45 dB in Finland and 55 dB elsewhere).

## Not usable yet: 23 of 100 points

- **Walkability (7)** is a percentile within each country, so it says nothing across a border.
- **Transit (7), services (6), cycling (3)** are counts per km², and that depends on how large the
  areas are drawn. Sweden measured at both its sizes, same ground, resident-weighted mean of
  DeSO ÷ RegSO: groceries 1.26, healthcare 1.20, transit 1.14, cycling 1.14, schools 1.11. Tree
  canopy is 0.94; noise, water and air are 1.00.

The fix is to measure from where people live, not per area: services within a fixed distance of
each populated grid cell, resident-weighted to the area. The water-distance layer already works
like this, from the three countries' population grids.

## Prototype result

Nine usable factors (77 points), present weights, resident-weighted:

| | Mean | Middle 90 % of residents |
|---|---|---|
| Finland | 52.9 | 37–67 |
| Sweden | 58.1 | 36–75 |
| Norway | 73.6 | 55–85 |

The order holds when any one factor is left out. Norway's lead comes mostly from income, jobs and
safety. It is a prototype: do not publish these numbers.

Open questions:

- **Safety is the weakest anchor.** Deaths by assault are counted alike everywhere, but are few
  (hence three years) and are not the same thing as everyday violence. Eurostat's survey of crime
  and vandalism in one's area (`ilc_mddw06`) ranks Sweden and Finland differently from one round
  to the next (2020: SE 13.8 %, FI 7.0 %; 2023: 9.4 % and 11.5 %). Police-recorded offences are
  not comparable at all.
- Norway's income is per household, not per consumption unit, so household size still moves an
  area's standing inside Norway. Its unemployment, education and crime are per kommune.

## Steps

1. `scripts/fetch_eurostat.py`: the five tables to a committed JSON, sources in `data_sources.json`.
2. Reach-based services, transit, cycling and walkability for all three countries.
3. The shared score at build time, with a test that a new country cannot be added without
   its anchors.
4. "Compare across countries" as a scope beside today's within-country score.
5. World view: Countries / Regions switch. Countries become the default once the shared score is in.
   A layer that is not comparable shows no country ranking and says why.

A new country then needs one Eurostat row. A country Eurostat does not cover needs another
harmonised source; the United Kingdom's coverage has not been checked.
