# Country roadmap

Which countries come after Finland, Sweden, Norway and the Netherlands, in what order, and what has been checked.
Written 2026-12-26. Only the three countries under "Source checks" have been checked; the units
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
| 2 | Denmark | parish | **Checked in part: income per kommune only with free data; StatBank was down** |
| 3 | Estonia | municipality, city district, town: ~127 | **Checked: very coarse; see below** |
| 4 | United Kingdom | MSOA and equivalents | Three statistics offices |
| 5 | Ireland | electoral division | Good census, weaker income |
| 6 | Belgium | statistical sector, probably grouped | Income at a fine level |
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

- **Map JavaScript.** Region file URLs no longer cost any: other countries' files are fetched by
  plain path from `public/data/regions/` (done with the Netherlands, which paid for itself). The
  region tables and names are still in the bundle, about 2 kB per 40 regions, and only a few
  hundred bytes of `BUDGET` are left: load them per country before the next country lands.
- **Area ids must stay disjoint** (`src/utils/countries.ts`). Dutch codes already are
  (`WK168000`). Estonian codes are four digits and many other countries' are plain digits, so
  those need a prefix.
- **Weather score.** Its source covers the world, so a new country needs only a line in
  `scripts/fetch_weather.py`, its population grid and a check against its own weather stations
  (CLAUDE.md → Weather score). The southern hemisphere needs its own season first.
- **Page files.** Norway's 1,547 areas added 6,626 files, about 4.3 per area. The
  Netherlands' 3,352 added about 12,000 (90,294 in all, budget 99,500).
- **`region_properties.json`** is 2.4 MB gzipped with three countries. Split it per country before
  a large one (UK, France, US), and generate those countries' area pages on request or for
  larger areas only.

## Source checks (2026-12-26)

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

### Denmark: StatBank down, and no free parish income

- **The servers did not answer.** `api.statbank.dk`, `dst.dk` and `rkr.statistikbank.dk` reset
  the connection from the cloud container and gave HTTP 503 to a second fetcher. StatBank did
  not load for the owner either, so it looks like an outage; try again later. The address API `api.dataforsyningen.dk` answered 401: it
  needs a token. What follows comes from search results, not from the tables themselves.
- **Free by parish:** population by sex and age, and church membership (`SOGN1`, `KM1`, `KM5`).
- **Sold, so not used:** households, income, socio-economic status, education and car access by
  parish (*Nøgletal på sogne*).
- **Home prices by postal code** exist (Finans Danmark). An analysis by Bolius had enough sales in
  430 of 603 postal codes. The current table and its terms were not read.
- **So:** income and education would be per kommune (98), as in Norway or worse. When StatBank
  answers, read its table list for anything else free below the kommune before deciding.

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

### What this means for the order

The Netherlands is done. Without paid data Denmark and Estonia are both coarse, so check the
United Kingdom, Ireland and Belgium before either and go on with the best.
