# Country roadmap

Which countries come after Finland, Sweden, Norway, the Netherlands, Ireland, the United Kingdom, Spain and France, in what order, and what has been checked.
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
| 4 | United Kingdom | MSOA and equivalents, 9,448 | **Done 2026-12-26** (`docs/UK_EXPANSION.md`) |
| 5 | Ireland | electoral division | **Done 2026-12-26** (`docs/IRELAND_EXPANSION.md`) |
| 6 | Belgium | statistical sector, probably grouped | **Skipped: its data sits behind a bot check; see below** |
| 7 | France | INSEE districts and postal codes, 9,488 | **Done 2027-01-01** (`docs/FRANCE_EXPANSION.md`) |
| 8 | Spain | municipality, towns in parts, 10,054 | **Done 2027-01-01** (`docs/SPAIN_EXPANSION.md`) |
| 9 | Switzerland | municipality | Less within cities |
| 10 | Germany | municipality, city district | Little local income data, scattered city sources |
| 11 | Austria | municipality | Finest data often paid |
| 12 | Portugal | parish (freguesia), or finer | **Checked: good data, but its servers reset the connection; see below** |
| 13 | Italy | municipality, census area | Income mainly by municipality |
| 14 | Luxembourg | municipality | Tiny |
| 15 | Iceland | small statistical area | Tiny; completes the Nordics |
| 16 | Lithuania | eldership (~550), 500 m grid | **Checked: reachable, no income below the municipality; see below** |
| 17–28 | Latvia, Czechia, Slovenia, Poland, Slovakia, Hungary, Croatia, Romania, Bulgaria, Greece, Cyprus, Malta | mostly municipality | Mostly census data |
| 29–32 | New Zealand, Australia, Canada, United States | census areas | Strong data and audience; the Europe-wide layers need other sources |
| 33–42 | Japan, South Korea, Taiwan, Singapore, Israel, Chile, Brazil, Mexico, Uruguay, South Africa | varies | Not looked at |

If audience matters more than data, the US, Canada and Australia come next.

## Platform work first

- **Map JavaScript: done (2026-12-26).** Region files and region tables of other countries are
  fetched by plain path, so a new region costs none. A new country still costs its registry entry,
  colour stops and labels: Spain and France together took 3,059
  bytes, and 304 of 360,700 are left. The next country has to make room first.
- **Area ids must stay disjoint** (`src/utils/countries.ts`). Dutch codes already are
  (`WK168000`). Estonian codes are four digits and many other countries' are plain digits, so
  those need a prefix.
- **Weather score.** Its source covers the world, so a new country needs only a line in
  `scripts/fetch_weather.py`, its population grid and a check against its own weather stations
  (CLAUDE.md → Weather score). The southern hemisphere needs its own season first.
- **Score sample.** `npm run build:score-reference` after `build:data`, then `build:data` again
  (`docs/CROSS_COUNTRY_SCORE.md` → 50 is the middle). It leaves existing scores alone.
- **Page files.** Norway's 1,547 areas added 6,626 files, about 4.3 per area. The
  Netherlands' 3,352 added about 12,000, Ireland's 3,420 about 10,500, the
  United Kingdom's 9,448 about 30,900, Spain's and France's 19,542 about 62,800 (194,531 in all,
  budget 214,000). The droplet's disk is the next limit: five releases of about 4 GB each, with
  15 GB free before these two.
- **Area properties: done (2026-12-26).** One file per country (`public/data/region_properties/`).
  A one-country view reads that country's and Finland's; only World reads them all. For a large
  country (UK, France, US), consider area pages for larger areas only.

## The run of 2026-12-26

The owner asked for the United Kingdom, Ireland and Belgium, and nothing after them.

1. **Groundwork:** region tables and area properties per country.
2. **Ireland:** done.
3. **United Kingdom:** done.
4. **Belgium:** skipped, see below.

No other country is started without the owner's word.

## Source checks (2026-12-26)

### Ireland: done

`docs/IRELAND_EXPANSION.md`. The CSO's PxStat API answers without a key, and has income,
education, work and housing per Electoral Division.

### United Kingdom: done

`docs/UK_EXPANSION.md`. The hard parts were Northern Ireland's registers, three police systems
and Eurostat, whose UK figures end in 2018–2019.

### Belgium: skipped

The data is there and free, but programs are not let in, and that is not worked around.

- **Statbel** has income, education, residents, tenure and dwellings per statistical sector (about
  20,000). Its site answers every scripted request, the open-data files and `robots.txt`
  included, with a JavaScript bot check. `data.gov.be` does the same.
- **What does answer:** Statbel's table service (`bestat.statbel.fgov.be`), which names no table
  of a smaller area than the municipality, and the EU's data portal, whose entries link back to Statbel's site.
- **What would open it:** a person downloads the files in a browser. They are the statistical sectors'
  map, population, fiscal income and the Census 2021 tables (education, work, tenure, dwellings), and go in
  `scripts/be/cache/`. Asking Statbel for access by program is the other way.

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

### Lithuania and Portugal (checked 2027-01-01)

- **Lithuania:** about 550 elderships and 6,449 squares of 500 m with the Census of 2021, free and
  reachable (ArcGIS services of the statistics office). Small counts are shown as 9, and no income was
  found below the municipality, so it does not pass the income rule.
- **Portugal:** the census map BGRI has 210,170 small areas, the best data of the sites checked. The
  statistics office's servers reset the connection from the cloud container.

### Spain and France: done

Asked for by the owner on 2027-01-01. Left open there: Spain's road accidents and sale prices (both
sites were down) and light pollution in both (an expired token).

### What this means for the order

The Netherlands, Ireland, the United Kingdom, Spain and France are done. Belgium waits for its files, Denmark for
StatBank to answer; Estonia is coarse.
