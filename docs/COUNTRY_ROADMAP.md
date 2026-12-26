# Country roadmap

Which countries come after Finland, Sweden, Norway, the Netherlands and Ireland, in what order, and what has been checked.
Written 2026-12-26. Only the countries under "Source checks" have been checked; the units
and counts of the others are from general knowledge and need the same check before any work.

A country ranks high when it publishes good figures below the municipality. Norway is the
warning: many of its layers are kommune figures with the estimate badge. Audience size and
how much of the existing pipeline carries over come after that.

**Only free data is used** (owner's decision, 2026-12-26). A figure that is sold counts as not
available.

## Order

| # | Country | Likely unit | Note |
|---|---|---|---|
| 1 | Netherlands | wijk, ~3,400 | **Done 2026-12-26** (`docs/NETHERLANDS_EXPANSION.md`) |
| 2 | Denmark | parish | **Checked in part: education and work free by parish, income per kommune only; StatBank does not answer** |
| 3 | Estonia | municipality, city district, town: ~127 | **Checked: very coarse; see below** |
| 4 | United Kingdom | MSOA and equivalents, ~8,000–9,000 | **Next. Check begun; see below** |
| 5 | Ireland | electoral division | **Done 2026-12-26** (`docs/IRELAND_EXPANSION.md`) |
| 6 | Belgium | statistical sector, probably grouped | **Check begun: the good data sits behind a bot check** |
| 7 | France | IRIS and communes | Good income and sale prices; very large |
| 8 | Spain | census section, probably grouped | Income by section |
| 9 | Switzerland | municipality | Less within cities |
| 10 | Germany | municipality, city district | Little local income data, scattered city sources |
| 11 | Austria | municipality | Finest data often paid |
| 12 | Portugal | parish (freguesia) | Prices mostly in larger places |
| 13 | Italy | municipality, census area | Income mainly by municipality |
| 14 | Luxembourg | municipality | Tiny |
| 15 | Iceland | small statistical area | Tiny; completes the Nordics |
| 16–28 | Latvia, Lithuania, Czechia, Slovenia, Poland, Slovakia, Hungary, Croatia, Romania, Bulgaria, Greece, Cyprus, Malta | mostly municipality | Mostly census data |
| 29–32 | New Zealand, Australia, Canada, United States | census areas | Strong data and audience; the Europe-wide layers need other sources |
| 33–42 | Japan, South Korea, Taiwan, Singapore, Israel, Chile, Brazil, Mexico, Uruguay, South Africa | varies | Not looked at |

If audience matters more than data, the UK goes first and the US, Canada and Australia follow it.

## Platform work first

- **Map JavaScript: done (2026-12-26).** Region files and region tables of other countries are
  fetched by plain path, so a new region costs none. A new country still costs its registry entry,
  colour stops and labels. 1,407 bytes of `BUDGET` are free after Ireland, which cost
  2,627: colour stops, labels and its entry in `data_sources.json`, which ships in the bundle. The next
  country has to make room first.
- **Area ids must stay disjoint** (`src/utils/countries.ts`). Dutch codes already are
  (`WK168000`). Estonian codes are four digits and many other countries' are plain digits, so
  those need a prefix.
- **Weather score.** Its source covers the world, so a new country needs only a line in
  `scripts/fetch_weather.py`, its population grid and a check against its own weather stations
  (CLAUDE.md → Weather score). The southern hemisphere needs its own season first.
- **Page files.** Norway's 1,547 areas added 6,626 files, about 4.3 per area. The
  Netherlands' 3,352 added about 12,000, Ireland's 3,420 about 10,500 (100,822 in all, budget 111,000).
- **Area properties: done (2026-12-26).** One file per country (`public/data/region_properties/`).
  A one-country view reads that country's and Finland's; only World reads them all. For a large
  country (UK, France, US), consider area pages for larger areas only.

## The run under way (from 2026-12-26)

The owner asked for the United Kingdom, Ireland and Belgium, one at a time and nothing after
them. Rules: free data only; skip a country whose income or education has no free data below
the municipality; page budgets may rise to 10 % over the measured tree; the map JavaScript
budget may not; Finnish scores must not change.

1. **Groundwork:** done and live (region tables and area properties per country).
2. **Ireland:** built; live once its commit is in `main` and deployed.
3. **United Kingdom:** next.
4. **Belgium:** only if its data can be had without the bot check.

## Source checks (2026-12-26)

### Ireland: done

`docs/IRELAND_EXPANSION.md`. The CSO's PxStat API answers without a key, and has income,
education, work and housing per Electoral Division.

### United Kingdom: passes the check so far

- **Income:** ONS disposable income (GDHI) for small areas, 2010–2023, published May 2026: every LSOA in
  England and Wales, Data Zone in Scotland and Super Output Area in Northern Ireland, one method.
  Modelled, and a total per area, so it has to be divided by residents.
- **Education and the rest of the census:** 2021 for England and Wales per MSOA (Nomis, no key), 2021 for
  Northern Ireland (NISRA zips; the household tables have Super Data Zones, the others are unopened), 2022 for
  Scotland per output area (one zip).
- **Units:** MSOA (7,264), Intermediate Zone in Scotland, Super Data Zone in Northern Ireland.
- **Eurostat may have no recent UK figures** (not looked up), so the index's country level may need
  another harmonised source.

### Belgium: begun

- Statbel has income, education, residents, tenure and dwellings per statistical sector, but its
  site answers scripted downloads with a JavaScript bot check, which is not worked around.
  It needs an official copy elsewhere, or the files downloaded by a person.

### Netherlands: done

The check as it was before the work; what was built is in `docs/NETHERLANDS_EXPANSION.md`.

Read from CBS's OData API, the CBS / PDOK map service and the police tables CBS hosts. All
answered without a key.

- **Unit: wijk.** 3,352 in the 2023 table (3,324 with residents), 3,423 in 2025. The finer buurt
  has 14,668 polygons in the 2024 map service; more cells would be suppressed there.
- **Boundaries:** PDOK `cbs/wijkenbuurten/<year>` WFS, CC0. COROP regions, the natural region
  level, are in `cbs/gebiedsindelingen/<year>`.
- **Main table:** *Kerncijfers wijken en buurten*. Share of populated wijken with a value in
  2023 (`85618NED`):

| Figure | Filled |
|---|---|
| Residents, age, sex, origin, households, density | 100 % |
| Distance to GP, supermarket, daycare, school | 100 % |
| Owner / rental / social housing, house type, vacancy, built before or after 2000 | 98 % |
| Average assessed home value (WOZ) | 97 % |
| Income per resident | 96 % |
| Low-income households, median wealth | 91–92 % |
| Standardised household income, comparable in kind to Sweden's ekonomisk standard | 91 % |
| Labour participation | 93 % |
| Education, three levels | 90 % |

- **Use 2023 for income.** In the 2024 table (`85984NED`) standardised income is filled for 34 %
  and the 2025 table has no income, work or education yet.
- **Crime:** `47018NED`, police-recorded crime by type, wijk and buurt, to 2025. All 3,444
  wijken have a value.
- **Watch out:** wijk codes change with the year, so each table must be joined to its own year's
  division or matched explicitly. WOZ is an assessed value, not a sale price, and is per home,
  not per m²; sale prices are per municipality (`83625NED`).
- **Not checked:** unemployment by the definition used elsewhere, rent, school results, elections,
  accidents, and the licence of the CBS and police tables (the CC0 above is the map service's).

### Denmark: education and work free by parish, income not

- **StatBank does not answer.** `api.statbank.dk`, `dst.dk` and `rkr.statistikbank.dk` reset the
  connection from the cloud container, twice on 2026-12-26, and did not load for the owner. The
  tables below were read as descriptions in the national data catalogue (datavejviser.dk; its CKAN
  API is `datavejviser-ckan.digst.govcloud.dk/api/3/action/package_search`), **not as figures**:
  suppression and the exact classes are unknown.
- **Free below the kommune, CC BY 4.0:**

| Data | Level | Table | Latest |
|---|---|---|---|
| Education, 15+ | parish | `KMST007A` | 2025 |
| Socio-economic status, 15+ | parish | `KMSTA005` | 2025 |
| Commuting, 15+ | parish | `KMSTA009` | 2025 |
| Origin | parish | `KMSTA001` | 2026 |
| Age and sex | parish; postal code | `SOGN1`; `POSTNR1`, `POSTNR2` | 2026 |
| General election 2026 | polling area | `FV26TOTA` | 2026 |

- **Most of the parish tables are also split by church membership**, so sum over it.
- **Sold, so not used:** income and households by parish (*Nøgletal på sogne*). Free income is per
  kommune (98).
- **Home prices by postal code:** Finans Danmark's m² prices, hidden under five sales. Quoting with
  the source named is allowed; full reuse terms were not found.
- **Without StatBank:** Eurostat's 2021 census grid (GISCO, `Eurostat_Census-GRID_2021_V2.2.zip`)
  downloads and has residents, three age groups, employed persons and birthplace (Denmark, other
  EU, elsewhere) for 38,842 populated 1 km cells in Denmark.
- **Boundaries:** parishes, postal codes and polling areas are listed as CC BY 4.0, not
  downloaded. `api.dataforsyningen.dk` answers 401 without a token.
- **Looked at, no use:** opendata.dk (single cities, nothing national by parish), danmarkstat.dk
  (98 kommuner, mostly from StatBank), openlanddata.com (farmland and lakes).
- **So:** feasible, like Norway but with education and work by parish. Next: read the tables when
  StatBank answers, and download the parish boundaries.

### Estonia: open data, but about 127 areas

Read from Statistics Estonia's API (2,143 tables; six folders did not open) and the Land Board's
boundary file.

- **Boundaries exist down to 4,715 settlement units**, free, but the tables found with
  resident figures stop at municipalities, Tallinn's eight districts and some
  towns listed on their own: **about 127 separate areas**. The table with residents by age is
  from 2026.
- **At that level:** residents, education (2026), and from the 2021 census tenure, house type,
  building age and household structure.
- **Income is per municipality only** (79; `UA08`–`UA16`, 2024). Tallinn is one figure, so its
  districts could not be compared on income.
- **Residents on a 1 km grid**, 2025, as SHP and CSV. Population only.
- **Sale prices:** the Land Board opened a new statistics site with an API
  (`statistika.kataster.ee/kinnisvara/`), refreshed every two weeks. Its form goes down to
  village, city sub-district (asum) and town, and hides total value and area under five
  sales. The API's address and terms were not found.
- **Crime:** no general table by area was found in the statistics API. Police data was not checked.
- **So:** cheap to add but coarser than the postal-code minimum in `CLAUDE.md`. It needs either a
  decision to accept that, or free settlement-level figures that this check did not find.

### The "Stat" sites (danmarkstat.dk and its sisters)

One publisher's sites for 14 countries, at municipality level or similar (Ireland 166 electoral
areas, UK 361 local authorities): too coarse to use, but each has a `/sources/` page that names the
national tables. Leads from them for the countries already on the map, none of them a layer today:

- Netherlands: home energy use, from CBS's wijk and buurt table (`86165NED`, 2025).
- Finland: cars (`11ic`) and debtors (`137z`), used there per municipality.

### What this means for the order

The Netherlands and Ireland are done. The United Kingdom is next, then Belgium if its files can
be had. Denmark follows once StatBank answers; Estonia is coarse.
