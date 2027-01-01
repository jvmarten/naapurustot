# CLAUDE.md

## Project overview

naapurustot is a static React + TypeScript map application for exploring postal-code-level statistics across all of Finland — 3,018 postal-code areas in 69 sub-regions (seutukunnat) — all of Sweden: 3,363 SCB RegSO areas, with the 6,160 smaller DeSO areas one switch away, in 71 FA25 regions (`docs/SWEDEN_EXPANSION.md`) — mainland Norway: 1,547 SSB delområder in 85 economic regions (`docs/NORWAY_EXPANSION.md`) — the Netherlands: 3,352 CBS wijken in 40 COROP regions (`docs/NETHERLANDS_EXPANSION.md`) — Ireland: 3,420 CSO Electoral Divisions in 26 counties (`docs/IRELAND_EXPANSION.md`) — the United Kingdom: 9,448 small census areas in 98 counties and council areas (`docs/UK_EXPANSION.md`) — Spain: 10,054 municipalities and parts of towns in 52 provinces (`docs/SPAIN_EXPANSION.md`) — and mainland France: 9,488 postal codes and city districts in 96 departments (`docs/FRANCE_EXPANSION.md`). Live at naapurustot.fi, served from the DigitalOcean droplet by Caddy (see "Where the site is served"). The frontend runs entirely in the browser from pre-built TopoJSON/JSON assets; an optional Express + PostgreSQL backend (`server/`) adds accounts and sync of favorites/shortlist/notes/preferences. The app works fully without it.

## Commands

```bash
npm run dev            # Start dev server (Vite, port 5173)
npm run build          # TypeScript check + production build → dist/
npm run test           # Run tests (Vitest, jsdom)
npm run test:watch     # Vitest in watch mode
npm run test:coverage  # Tests with v8 coverage
npm run coverage:check # Coverage ratchet vs coverage-baseline.json (CI gate)
npm run test:e2e       # Playwright end-to-end tests (build first)
npm run test:visual    # Playwright visual screenshots (baselines not committed)
npm run lint           # ESLint
npm run preview        # Serve production build locally (port 4173)
npm run build:data     # Rebuild src/data/ artifacts from the GeoJSON
npm run build:pages    # Pre-render profile/hub pages + sitemap (Node 22.18+)
npm run build:quiz-daily -- --refresh  # Re-deal the quiz's future days (after quiz content changes)
npm run quiz:review    # Which daily quiz questions were too easy or too hard (network)
```

## Further docs

- `README.md` — setup, env vars, deployment, data sources
- `docs/ARCHITECTURE.md` — system architecture, data flow, map layers, CI/CD
- `docs/QUALITY_INDEX.md` — quality index methodology and weights
- `docs/FEATURE_ROADMAP.md` — feature history and planning
- `docs/COUNTRY_ROADMAP.md` — which countries come next, in what order, and which sources have been checked
- `docs/CROSS_COUNTRY_SCORE.md` — how one quality index compares areas between countries, and what the three comparisons mean
- `docs/TWO_DOMAINS.md` — naapurustot.fi is Finland, kindofplace.com every country; both in every language, English on kindofplace.com without `/en/` and Finnish there under `/fi/`. In the app a page's address comes from `PATHS` / `pageUrl`, the site's own from `SITE_ORIGIN`, its name from `BRAND`, and `HOME_ONLY` says the map stops at Finland (`src/utils/site.ts`); never literals. Generators write naapurustot.fi's addresses for every country; `scripts/split_sites.mjs` ends `build:pages` by making the two sites out of one `dist/`
- `scripts/social-video/README.md` — the countdown videos for Instagram and TikTok: how to make the next one and what the owner has settled about their look, sound and captions
- `docs/SERVER_MIGRATION.md` — DigitalOcean → Hetzner backend migration runbook, written to be run by Claude on the new server

## Architecture

- **Framework:** React 19, TypeScript 5.9, Vite 8
- **Map:** MapLibre GL JS with lazy-loaded Turf.js modules for geospatial calculations
- **Styling:** Tailwind CSS 3
- **State:** React hooks + Context (theme). No external state library. Tooltips use an external store (`tooltipStore.ts`) to avoid 60 Hz re-renders.
- **i18n:** Finnish (default), English, and Swedish. Translations live in `src/locales/{fi,en,sv}.json` (flat keys, parity enforced by a test). Use `t('key')` from `src/utils/i18n.ts`; `React.memo` components calling `t()` must also call `useI18nVersion()`. en/sv are lazy-fetched assets — never import them statically (bundle budget). Finnish `note.*`, `metric_explanation.*`, `city.se_*`, `city.no_*`, `city.nl_*`, `city.ie_*`, `city.uk_*`, `city.es_*` and `city.fr_*` keys live in `fi-detail.json` (fetched at startup; `t()` answers `''` for them until it lands, so render them conditionally on the string), page-only strings in `fi-extra.json`.

### Key directories

- `src/components/` — React components (Map, NeighborhoodPanel, LayerSelector, Legend, SearchBar, panels, dropdowns; `profile/` for profile-page parts)
- `src/hooks/` — 25 custom hooks (data loading, localStorage+server-synced user state, URL state codec, gestures)
- `src/utils/` — Data layers (`colorScales.ts`, 100+ layers), metric definitions (`metrics.ts`), quality index, regions (69 Finnish + 71 Swedish `se_*` + 85 Norwegian `no_*` + 40 Dutch `nl_*` + 26 Irish `ie_*` + 98 British `uk_*` + 52 Spanish `es_*` + 96 French `fr_*`, all but Finland's generated into `regionsSe.ts`, `regionsNo.ts`, `regionsNl.ts`, `regionsIe.ts`, `regionsUk.ts`, `regionsEs.ts` and `regionsFr.ts`, which the app never imports: it fetches `public/data/region_tables/<id>.json` before `regions.ts` is evaluated (`regionTables.ts`), while scripts and tests import `regionTablesAll.ts`), area ids (`areaId.ts`), similarity, filtering, formatting, i18n
- `src/locales/` — Translation JSON files (fi.json, en.json, sv.json)
- `src/__tests__/` — 170+ Vitest test files (jsdom)
- `src/data/` — **What the app actually loads** (generated by `npm run build:data`): `regions/*.topojson` (Finland's 69; other countries' are in `public/data/regions/`, fetched by plain path because a hashed URL per file costs `BUDGET`), `region_outlines.topojson` (every country's region outlines; built from `seutukunnat.topojson` + `scripts/se/fa25_outlines.geojson` + `scripts/no/region_outlines.geojson` + `scripts/nl/region_outlines.geojson` + `scripts/ie/region_outlines.geojson` + `region_outlines.geojson` in `scripts/uk/`, `scripts/es/` and `scripts/fr/`), `region_properties.json` (Finland's 3,018 areas, geometry-stripped; each other country's in `public/data/region_properties/<id>.json`, read them all with `scripts/lib/region-properties.mjs`), `national_ranges.json`, plus adjacency/coverage/grid manifests
- `public/data/metro_neighborhoods.geojson` — Pipeline output (~39 MB), source of truth for `build:data`; **build input only** — it is stripped from `dist/` at build time and never fetched by the app
- `scripts/prepare_data.py` — Python data pipeline that rebuilds the GeoJSON
- `scripts/se/` — Sweden's pipeline: `fetch_se_boundaries.py` (SCB DeSO/RegSO, Tillväxtverket FA25), `fetch_scb_deso.py` (SCB tables), `build_se_geojson.py` → `public/data/se_deso.geojson` and, from SCB's own RegSO tables, `fetch_se_regso.py` + `build_se_regso.py` → `public/data/se_regso.geojson` (Sweden's build inputs, stripped from dist like the Finnish file), `src/utils/regionsSe.ts` and `scripts/se/fa25_outlines.geojson`
- `scripts/no/` — Norway's pipeline: `fetch_no_boundaries.py` (Kartverket, SSB KLASS), `fetch_ssb.py` (SSB tables), `fetch_no_layers.py` (Sweden's layer fetchers run on Norway), `build_no_geojson.py` → `public/data/no_tracts.geojson`, `src/utils/regionsNo.ts`, `scripts/no/region_outlines.geojson`
- `scripts/nl/` — the Netherlands' pipeline: `fetch_nl_boundaries.py` (CBS), `fetch_cbs.py` (CBS and police tables), `fetch_nl_layers.py` (Sweden's layer fetchers plus the Dutch registers), `build_nl_geojson.py` → `public/data/nl_wijken.geojson`, `src/utils/regionsNl.ts`, `scripts/nl/region_outlines.geojson`
- `scripts/ie/` — Ireland's pipeline: `fetch_ie_boundaries.py`, `fetch_cso.py` (CSO tables, Garda crime), `fetch_ie_layers.py`, `build_ie_geojson.py` → `public/data/ie_eds.geojson`, `src/utils/regionsIe.ts`, `scripts/ie/region_outlines.geojson`
- `scripts/uk/` — the United Kingdom's pipeline: `fetch_uk_boundaries.py`, `fetch_uk_stats.py` (censuses, income, prices, crime), `fetch_uk_layers.py`, `build_uk_geojson.py` → `public/data/uk_areas.geojson`, `src/utils/regionsUk.ts`, `scripts/uk/region_outlines.geojson`
- `scripts/es/` — Spain's pipeline: `fetch_es_boundaries.py` (INE's census sections, OpenStreetMap's neighbourhoods), `fetch_es_stats.py` (register, income atlas, census, rents, crime), `fetch_es_layers.py`, `build_es_geojson.py` → `public/data/es_areas.geojson`, `src/utils/regionsEs.ts`, `scripts/es/region_outlines.geojson`
- `scripts/fr/` — France's pipeline: `fetch_fr_boundaries.py` (IRIS, postal codes), `fetch_fr_stats.py` (INSEE, DVF sales, crime, accidents, election), `fetch_fr_layers.py`, `build_fr_geojson.py` → `public/data/fr_areas.geojson`, `src/utils/regionsFr.ts`, `scripts/fr/region_outlines.geojson`

## Data integrity

**All data must come from real, verifiable sources.** Never generate, fabricate, or use placeholder/fake data — not in the GeoJSON dataset, not in the data pipeline, and not as temporary stand-ins. If real data is not yet available for a metric or area, leave it out entirely rather than filling in synthetic values. Every value shown on the map must trace back to an actual data source (e.g., Statistics Finland, HSL, Helsinki Region Infoshare, OpenStreetMap).

**Always propagate data into the GeoJSON.** When adding or updating any data layer, verify that the values are written into `public/data/metro_neighborhoods.geojson` — the file `build:data` reads — not just the intermediate JSON in `scripts/`. After updating data, confirm the GeoJSON property values match the new data, then run `npm run build:data` so the change reaches the `src/data/` artifacts the app loads. This step must never be skipped.

**Neighbour estimates are the one sanctioned gap-filler, and they never touch a measured key.** For sale price, rent and price-to-rent (`ESTIMATED_PROPERTIES` in `src/utils/spatialEstimate.ts`), `build_region_data.mjs` writes `<property>_est` for areas with no measured value: an inverse-distance-weighted mean of the ≤6 nearest *measured* areas within 25 km, same country, never for an area with no residents. Averages, rankings, filters, ranges, the quality index and region aggregates read only the measured key, so an estimate cannot move a region's figure; the map hatches estimated areas, the panel and tooltip badge them. Do not extend this to a layer whose gaps mean "zero" (noise, accidents), "suppressed because nearly empty" (Paavo), or that is not spatially smooth (school scores) — and measure it first (leave-one-out vs the region average, as in the module's header).

## Data granularity

We want the lowest-level data possible. The minimum acceptable granularity is **postal code level**, but whenever a data source offers finer resolution (e.g., 250 m × 250 m grid cells, building-level, block-level, or coordinate-level data), prefer and integrate that instead (see the grid overlays: air quality ~250 m, light pollution ~500 m). When evaluating new data sources or extending existing ones, always check whether a sub-postal-code breakdown is available. Municipality-level values distributed to postal codes must be flagged `is_proxy` in `src/data/data_sources.json` (validation enforces this).

## Git workflow

**Do not create pull requests.** Push your changes to a `claude/*` branch and let the auto-merge workflow (`.github/workflows/auto-merge.yml`) handle merging to main after CI passes. Never open a PR manually or via API. Note: pushing a second `claude/*` branch cancels an in-flight auto-merge run (shared concurrency group) — serialize or stack branches.

### Another session may be working in this directory right now

More than one Claude session is often open on this repo, and they share one working
directory, one git HEAD and one `node_modules`. Assume you are not alone:

1. **`git status` before `git checkout`, `git pull` or `npm install`.** If the tree holds
   work you did not create, it belongs to another session. Checking out moves HEAD under
   it; `npm install` empties `node_modules` under whatever it is running.
2. **Push with an explicit refspec: `git push origin HEAD:claude/your-branch`.** Bare
   `git push` has pushed the *other* session's branch.
3. **Stage by explicit path**, never `git add -A` / `git commit -a`, or you will sweep up
   files that are not yours.
4. **If the directory is occupied, work in a worktree** — create it for the task, remove
   it when done. Do not maintain a permanent one; sessions outlive nothing.
   ```bash
   git worktree add C:/code/naapurustot-<task> -b claude/<task>
   # only if you need to build/test there:
   cmd //c mklink /J node_modules C:\code\naapurustot\node_modules   # or npm install
   ...
   git worktree remove C:/code/naapurustot-<task>
   git worktree prune          # clears worktrees left by sessions that died
   ```
   The junction re-shares `node_modules`, so it does not protect against a concurrent
   `npm install` — use a real install when you care.
5. **Serialize pushes — check the queue first.** A worktree does not help here: the
   auto-merge concurrency group is shared, so a second `claude/*` push cancels the first
   branch's in-flight run. Land one, wait for green, then push the next. Do not guess
   whether the coast is clear; ask:
   ```bash
   npm run queue:check            # exit 0 clear · 1 auto-merge in flight · 2 wedged deploy
   npm run queue:check -- --wait  # block until the in-flight auto-merge finishes
   ```
   Run it immediately **before** every `git push`. Exit 1 means a push right now silently
   cancels somebody else's merge.
6. **Verify the merge landed — a green run is not proof.** Check
   `git merge-base --is-ancestor <your-sha> origin/main`. An auto-merge run has reported
   `completed success` while its branch was cancelled and deleted without merging.

After any interruption (a crashed build, a wiped `node_modules`), **re-run
`npm run build:data` before committing.** A run killed while writing can leave a truncated or
**0-byte** `<region>.topojson`. That has shipped. Verify *all* artifacts,
not a sample:

```bash
find src/data public/data -type f \( -name "*.json" -o -name "*.topojson" \) \
  | sort | xargs md5sum > /tmp/a.txt
npm run build:data && find src/data public/data -type f \( -name "*.json" -o -name "*.topojson" \) \
  | sort | xargs md5sum | diff /tmp/a.txt -
```

### Post-push: verify the auto-merge run (do this every push)

Pushing is not "done" — the merge only lands if all auto-merge jobs (`security`, `checks`, `e2e`, `lighthouse`, `server`) pass. There is no PR and no webhook for branch-push CI, so you must check the run yourself and drive it to green:

1. **Poll the run.** `mcp__github__actions_list` → `list_workflow_runs` for `auto-merge.yml`, `workflow_runs_filter.branch = <your claude/* branch>`. Read `status`/`conclusion` of the newest run (re-poll until `status: "completed"`).
   The GitHub MCP is **not always present** — fall back to `gh`, which is always available:
   ```bash
   gh run list --workflow=auto-merge.yml --branch=<branch> --limit 3 \
     --json databaseId,status,conclusion,headSha
   gh run view <run-id> --json status,conclusion,jobs      # per-job breakdown
   gh run view <run-id> --log-failed                       # logs of the failed job
   ```
   Do **not** use `gh run list --template` — it mangles run IDs. Use `--json` and parse.
2. **`conclusion: "success"`** → normally the merge landed and the branch was auto-deleted.
   Confirm it rather than assuming: `git fetch -q && git merge-base --is-ancestor <sha> origin/main`.
   A run has reported success while its branch was cancelled and deleted *without* merging.
3. **`conclusion: "failure"`** → `mcp__github__get_job_logs` with `run_id`, `failed_only: true`, `return_content: true` (or `gh run view <id> --log-failed`). Diagnose, fix on the same branch, re-push, and repeat from step 1 until green (re-pushing the *same* branch is safe; pushing a *different* `claude/*` branch cancels the in-flight run). If a failure is genuinely out of scope or you're stuck after a couple of rounds, stop and report the diagnosis instead of looping.

If you watch the run with a `Monitor`, make the filter emit on **failure states too**, not
just job successes — a monitor that only greps for green stays silent through a failed run
and its silence is indistinguishable from "still going". Two such monitors timed out at an
hour here while the run had already failed.

**`jq` is not installed on this machine.** Use `gh`'s built-in `--jq` instead; a monitor
that pipes to standalone `jq` emits nothing *and* never sees its own exit condition, so it
runs until timeout looking exactly like a job that is still going. Three monitors were lost
to this in one session.

```bash
gh run view <id> --json status,conclusion,jobs \
  --jq '"RUN: \(.status) \(.conclusion)", (.jobs[] | "  \(.name): \(.conclusion)")'
```

The container is ephemeral, so verify within the session that produced the push. **Known recurring failure modes:**

- **`security` — `node scripts/check-audit.mjs` / `… server/api`** (`npm run audit:check` locally; run for both trees): a transitive high-severity advisory. Fix by pinning the offending package in that tree's `package.json` `overrides` to the first patched version *within its parent's compatible major* (e.g. `"undici": "^7.28.0"` to satisfy jsdom's `^7.x`), then `npm install` and re-run the gate. Don't jump a major (it can break the parent) — and when the patch exists only in a later major, verify the parents can load it before forcing it: `brace-expansion@5` needed `"minimatch": "^10.2.5"` alongside it, because `minimatch@3` does `require('brace-expansion')` as a callable and v5 exports a namespace. Moderate-only advisories don't fail the gate. If a high advisory genuinely cannot apply to this codebase and its only fix is a major bump, add a reviewed entry to `ALLOWLIST` in `scripts/check-audit.mjs` with the reason, the `scope` (`.` or `server/api`) and an `until` date — the gate fails once an exemption expires, so it can't become permanent.
- **`checks` — build:data idempotency gate**: re-running `npm run build:data` must reproduce committed `src/data`/`public/data` byte-for-byte. A diff means a generator is non-deterministic — it must derive any timestamp/vintage from committed source data, never `new Date()`/`Date.now()` (e.g. the planning snapshot is read from `scripts/planning_raw/snapshot.txt`, stamped by the fetch scripts at fetch time). Fix the generator; only commit a regenerated artifact when the source data genuinely changed.

### Where the site is served

`naapurustot.fi` and `www` resolve to the droplet, where Caddy serves
`/srv/naapurustot/current` (`server/caddy/Caddyfile`; `SITE_HOSTS` in the droplet's
`server/.env` picks the address). `deploy.yml` ("Deploy site") is one job: build, prerender,
rasterize cards, then rsync into a new release folder and switch `current`. "Is it live"
means that run succeeded; on failure it opens an issue and the droplet keeps serving the
previous release (the five newest are kept, so a rollback is re-pointing `current`).
`deploy-server.yml` ("Deploy Server") is a different thing — the backend API, run only when
`server/**` changes — so its going quiet says nothing about the site.

**There is no GitHub Pages standby any more** (dropped 2026-10-28, `docs/ARCHITECTURE.md` →
Hosting). Its deploy shared a concurrency group with the droplet's, so a Pages environment
that never started — a job waiting on an environment has not begun, so `timeout-minutes`
never ticks; one sat 1 h 44 m — held every later deploy, live site included. Do not bring
it back as a second publish in the same workflow. `npm run queue:check`'s exit 2 ("wedged
deploy") detects that Pages-era state and should no longer occur.

## Code style

- TypeScript strict mode
- ESLint with typescript-eslint and React Hooks rules
- Functional components with hooks (no class components)
- Tailwind utility classes for styling

## Known pitfalls

### Bundle budget

`scripts/check-bundle-size.mjs` enforces **two** budgets (both in `ci.yml` and `auto-merge.yml`); either one over fails the build.

- **`BUDGET`** (`scripts/check-bundle-size.mjs`, currently 360,700 bytes) — the gzipped sum of all app JS except `maplibre-*` and the `/live/` chunk. This is the map's critical path; measured **360,687 on 2027-01-01 (13 bytes of headroom)** after the national view took any set of countries (+291, two Finnish strings moved to `fi-detail.json` to pay for it: the next map feature needs room made first); 360,396 earlier that day after Spain and France (+3,059: stops, layer sets, labels, their `data_sources.json` entries); 357,337 earlier that day after the AI assistant began answering from our data (+104: its conversation view; its strings moved to `fi-extra.json`); 357,233 earlier that day after the verdicts got words of position (+318: "Below average", never "Bad", in every comparison); 356,915 on 2026-12-30 after 50 became the middle of every comparison (+1,063); 355,852 on 2026-12-26 after the United Kingdom; 359,293 earlier that day after Ireland (+2,627: stops, labels, its `data_sources.json` entry); 356,645 earlier that day after the World view's Countries / Regions switch (+444); 356,187 earlier that day after the other countries' region tables left the bundle (−4,256); 360,410 earlier that day after the weather layer (+76 net: two of the area panel's Finnish quality-index explanations moved to `fi-detail.json` to pay for it); 360,334 earlier that day after the shared quality scale and the three-way comparison switch (+1,095; budget raised from 359,300); 359,239 earlier that day after the four origin layers (+382); 358,857 earlier that day after the Netherlands (−77 net: its region table, stops and strings, paid for by moving other countries' region files to `public/data/regions/`); 358,934 earlier that day after Sweden's larger / smaller areas switch (+872); 357,925 earlier that day after the region panel's link to its overview page (+109); 357,816 on 2026-12-25 after Norway (+7,526: the region table, 85 region-file URLs, per-country stops and registry entries; budget raised from 351,000 under Q3); 350,290 on 2026-12-24 after naapurustot.fi became Finland's alone (`HOME_ONLY`, `openGlobal`, the login handoff), paid for by moving Sweden's 71 region names to `fi-detail.json`; 350,326 earlier that day after English and Swedish moved to kindofplace.com for a few hours, paid for by moving the supporter dialog's Finnish strings to `fi-extra.json`; 350,912 earlier that day after kindofplace.com's addresses dropped `?lang=en` (−21); 350,933 earlier that day after the language picker became a globe opening a list of flags and names (+167; the flags are files, `public/flags/<lang>.svg`); 350,766 earlier that day after kindofplace.com got its own name (`BRAND` / `rebrand()` in `src/utils/site.ts`, `Wordmark`, +385); 350,381 earlier that day after our own bot check replaced Turnstile (`useBotCheck`, `altchaWorker`: a worker fetched only when a signup or feedback form opens); 349,641 earlier that day after the site's addresses moved to `src/utils/site.ts` (+99); 349,542 earlier that day after the radar's distances became weights on one scale and the ready-made profiles folded; 349,391 on 2026-12-22 after the quality index's radar editor (`QualityRadar`, `qualityAxes`), its reset chip and the rental-yield layer; 347,562 earlier that day after buildings stood in the profile map's 2D view (`map3d.ts`, shared); 347,381 earlier that day after layer favourites (a star per row and a group of their own atop the layer list, `naapurustot-layer-favorites`, this device only); 346,921 earlier that day after the profile page's area switching; 346,851 on 2026-12-21 after the profile page lost its header tagline and the quality meter its band ticks, while the school card took a map slot and geocode results their postal code (−297 net); 347,148 earlier that day after the desktop area panel became drag-resizable (`useResizableWidth`, shared with the profile explorer, so Rolldown moved it into the shared school-catchment chunk, which took its name) and the map's "add to map" button became an icon with a hover label (+1,091 over main's 346,057 that day); 345,852 earlier that day (5,148 bytes of headroom) after the phone sheet went slim like the desktop panel (one scrolling column of essentials, the full-profile button in its header; the four-tab swipe carousel, `useSwipeNavigation` and the active-layer jump-to-row removed, −1,853); 347,705 earlier that day (3,295 bytes of headroom) after the profile page's own stat cards, sections and quality block gave way to the map panel's full variant (`NeighborhoodPanel variant="profile"`, the panel's lazy chunk shared with the map) and the map's desktop panel went slim (quality index, strengths and weaknesses, four key figures, the profile chart; "full profile" heads it) — −3,232, mostly the page's duplicated sections; 350,937 earlier that day (63 bytes of headroom) after the quiz's three language routes (+18: one shared element, the page reads its language from the path; `/peli/` is a prerendered redirect, not a route); 350,919 earlier that day after the profile page's figures moved into the explorer's Alue tab (stat sections as sidebar cards, breadcrumb and hub-mesh links to the footer, the duplicate bottom CTA dropped); 350,900 earlier that day after the profile page went app-style (slim header, the explorer full-bleed with the title block in its sidebar; paid for by dropping the sub-line's "Postinumero" label and its two locale keys); 350,797 on 2026-12-20 (merged with the quiz) after the six-tab area explorer, whose reuse of the panel's school-catchment card and the planning hooks split them into chunks of their own (budget raised from 350,500; the modules were already downloaded by map visitors, the extra is the chunk boundary); 349,592 earlier that day after the profile page's mini-map gave way to the area explorer, which went to its own budget (below) — the mini-map's chunk left this budget while the planning loader and the 2D / 3D control it now shares with the map split into shared chunks; 350,486 earlier that day after the map's 2D / 3D switch (+95 net, with the area panel's who-lives-here sentence removed); 350,391 on 2026-12-19 (109 bytes of headroom) after the audit-gate bump to react-router 7.18.8 / vite 8.1.7 / maplibre-gl 5.24.2 (+209, library code); 350,182 earlier that day after the area panel's housing-price card, the school-catchment card (Helsinki, Espoo, Turku, Tampere; its data is a `?url` asset) and the who-lives-here sentence (+2,575 over main's 347,607 that day; the card's long Finnish strings went to `fi-detail.json` as `note.*` keys to fit); 346,037 on 2026-11-11 after the area panel's active-layer card and its jump-to-row on desktop and the phone sheet, with hover kept on while a panel is open; 344,562 on 2026-11-05 after the Finland landing view, the country switch/show-both prompt, the back-to-country chip, the styled planning card and the within-region cross-country calibration (+1,580); 342,982 on 2026-11-03 after the country registry (`src/utils/countries.ts`, +431; the border styling moved to `countryBorders.ts` so the registry stays off the `/live/`-shared basemap chunk); 342,551 earlier that day after the bundled fi.json's `note.*` and `metric_explanation.*` prose moved to the startup-fetched `fi-detail.json` (−6,820; put new notes there, not in fi.json); 349,371 on 2026-10-31 after Finland's unemployment rate moved to a labour-force base (+8); 349,363 earlier that day after per-country colouring of not-comparable layers in the two-country view and eight cross-border legend notes (+361); 349,002 on 2026-10-30 after the "Send feedback" form (+2,528: its lazy chunk, Turnstile split into a chunk shared with AuthModal, its fi.json strings; budget raised from 346,700 by the owner's call); 346,474 earlier that day after the foreign-language layer took Sweden's foreign background with a legend note (+180, mostly that note); 346,294 earlier that day after Finland's employment rate moved to a 20–64 basis (+257, mostly its fi.json note); 346,037 earlier that day after Sweden's transit reachability (+329, mostly its fi.json note); 345,708 earlier that day after Sweden's construction activity and population projection (+184); 345,524 earlier that day after Sweden's crime and house-price change (+227); 345,297 earlier that day after Sweden's light pollution (+135, the SE layer entry, its note and the Swedish-view grid guard); 345,162 on 2026-10-29 after seven more Swedish layers (new buildings, school grades, ohälsotal, pensioners, planning reserve, job self-sufficiency, mean age; +1,193, budget raised from 345,500 under Q3); 343,969 earlier that day after Sweden's rent, house-price, broadband, accident and noise layers (+1,170, budget raised from 344,300 under Q3); 342,799 earlier that day after Sweden's election layers (turnout, diversity, lean and eight Riksdag parties, and a country-aware legend source, +1,201, budget raised from 343,000 under Q3); 341,598 before that; 341,605 on 2026-10-28 after Sweden's canopy, EV charging, single-person-household and building-age layers (+247, budget raised from 341,500 under Q3); 341,358 before that, after the crime notes named the three cities' districts (+104); 341,254 before that, after Sweden's Brå crime layers (three `stopsSe`, their ranges and fi.json notes, +508); 340,746 before that, after drawing only the displayed countries' borders strong (`dataCountries`, low-zoom Natural Earth lines, +472); 340,274 before that, after the restyled country borders above the fills (`styleBaseBorders`, +383); 339,891 before that, after trimming the basemap's borders to countries on land (+282); 339,609 before that, after the one-country national views (`city=fi`/`city=se`, +328); 339,281 before that, after the Swedish quality index, which paid for itself by trimming `national_ranges.json` to the properties client code normalizes against (`src/utils/rangeKeys.ts`: −3 kB; the file had shipped 187 ranges, 114 of them unread); 340,874 before that, after Sweden's service layers; 340,406 earlier that day after the region picker's World / Finland / Sweden top level (+478, mostly locale strings); 339,928 earlier that day after all of Sweden landed (+8,288: the FA25 region table, Swedish names and notes in fi.json, 71 more region-file URLs, the per-country plumbing — budget raised from 333,000 by the owner's call); 331,640 earlier that day after the country-generic area ids (`src/utils/areaId.ts`, +114, first step of `docs/SWEDEN_EXPANSION.md`); 331,526 earlier that day after the onboarding-card placement and the shared basemap-attribution helper (+147), with the budget raised from 331,500 by the owner's call — it caps what a visitor's device downloads and parses, so the move from GitHub Pages to the droplet does not loosen it; 331,379 on 2026-10-26 (121 bytes of headroom) after the audit-gate bump to vite 8.1.6 / rolldown 1.1.5 and react-router 7.18.4 (+121 over 331,258 — toolchain codegen, no app change; the next map feature needs room made first); 331,258 on 2026-10-20 after the area-panel header; 331,240 on 2026-10-19 after the school/daycare register notes (+163, all of it fi.json strings — the statically bundled locale); 331,077 on 2026-10-17 after the ranking-row map highlight (+161 — the store rides the App↔Map shared chunk via a prop; imported straight into `RankingTable` it split into its own chunk and cost +309); 330,916 on 2026-10-12 after the explore-button sweep cue (+129 bytes over the next figure; an SVG comet variant cost +351 and was reverted); 330,787 on 2026-10-10 after the UI-calm phase 1 (header grid, layer-panel fold, hint/legend stacking: +332 bytes); 330,185 on 2026-09-24 after the region-switch / multi-region feature. Lazy-loading does not exempt code from it.
- **`EXPLORER_BUDGET`** (`scripts/check-bundle-size.mjs`, currently 55,000 bytes) — the profile page's area explorer: the `AreaExplorer-` chunk (map + six tabs, `src/components/profile/explorer/`) plus `sun-`, shared with /live/ and counted here once, and `shadeWorker-`, the shadows' web worker. Measured **54,468 bytes on 2026-12-26 (532 of headroom)** after the countries-of-origin card (+369); 54,099 earlier that day after the weather card and the Aurinko tab's UV, which moved `sun.ts` into the `uvTheory-` chunk it shares with /live/ (counted there: 50,484); 54,015 earlier that day (budget raised from 54,000) after the area reviews' half stars; 53,731 earlier that day after the Aurinko sun clock became a dome (`sunDome.ts`); 53,148 earlier that day (budget raised from 46,500) after the Helsinki cards: `HelsinkiCards-` (~6.5 kB) is lazy and only a Helsinki profile downloads it; `mapUtil-` and `env-` are the explorer helpers it shares, split out and counted here; 45,201 on 2026-12-22 (budget raised from 44,000) after the rental-yield calculator and the area reviews; 43,162 earlier that day after the homes tab's hidden homes, hover preview and early tab; 42,185 earlier that day (budget raised from 38,000) after the shadow layer began drawing the buildings themselves (shaders, and `earcut` in the worker for the roofs); 37,604 earlier that day after the homes tab took loading states, rentals, filters and a photo card on the map; 36,154 earlier that day (budget raised from 28,000) after the Aurinko tab's GPU shadows (the worker, ~7.5 kB, starts only when shadows are switched on) and the adjustable radius; 26,293 earlier that day (budget raised from 24,000) after the admin-only homes-for-sale tab (`ListingsTab-`, lazy; `listings-` holds its API call plus the explorer helpers the two chunks share, also counted here); 23,877 earlier that day after map clicks open the clicked area (`areaAt.ts`; the map outlives an area change instead of being rebuilt), the footer hides on any sidebar scroll up and the comparison lists only bordering areas (`adjacency.json`); 22,978 on 2026-12-21 (budget raised from 20,000) after the header search (`ProfileSearch`, portaled from the explorer into the page header's `#profile-search` slot so it rides this chunk, not `BUDGET`: areas from the search index, addresses from Digitransit; an address in another area opens that profile with `?p=lon,lat&osoite=`), the school catchment drawn on the map, the nearby-area comparison and the Aurinko shadows' on/off switch (off by default, nothing fetched before) with a cheaper redraw; 19,010 earlier that day after the Aurinko tab drew shadows over the whole view plus a margin (redrawn on every camera rest, down to z13.5) and its map clock went SunCalc-style (ring, sky-plot sun path, sunrise/sunset bearings, a sun that goes dark after sunset; no hour numbers; +386); 18,624 earlier that day after the sidebar became drag-resizable (+234); 18,390 earlier that day after the comparison and school cards moved inside the full profile (`details` is a render prop handed them); 18,313 earlier that day after the Alue tab's area / region / Finland comparison card (`explorer/Compare.tsx`) and the 3D button's tilt-turn-zoom (2D returns to the whole area); 17,671 earlier that day after the app-style layout (collapsible sidebar, full-colour `bright` basemap in light theme); 17,271 on 2026-12-20 (13,2xx of its own); 3,384 when it first landed with two layers. Only a profile visitor downloads it; anything it shares with the map is split into a shared chunk and stays on `BUDGET`. Its Finnish strings are in `fi-extra.json`, which its lazy import awaits.
- **`QUIZ_BUDGET`** (`scripts/check-bundle-size.mjs`, currently 22,500 bytes) — `/visa/`, `/en/quiz/`, `/sv/fragesport/` (the old `/peli/` is a prerendered meta-refresh redirect, not an app route), Naapurustovisa (`src/quiz/`: `QuizPage-` and `QuizMap-` chunks). Measured **21,824 bytes on 2026-12-22** after `placeSlider` was rebuilt: the answer's place on the track is drawn first and evenly, the scale fitted around it, and a scoring guess reaches at most a quarter of the track, so no spot is a good blind guess (always locking the best one earned ~35 % of the base points, now ~25 %; `quizQuestions.test.ts` → "blind guesses on a slider" pins it, including for a player who reads the scale's ends); 21,629 earlier that day (budget raised from 21,000) after answers set beside the region's and Finland's figures (`besideArea` / `besideRegion`; no randomness there, or the wording would change which game is dealt), the hill over an answered slider showing where a guess earned points (`scoringSpan`), the last seven daily quizzes to go back to (`pastDays`; scored under `quiz-late-`, so they never mend a streak) and the your-own-region game after the daily; 20,431 earlier that day (budget raised from 19,500) after the municipal tax comparison came back (any municipality, at least a percentage point apart, 21+ days between two in the daily); 20,169 earlier that day after the frozen daily games, the daily that survives a reload, the friend's score to beat and the how-others-answered bars; 18,991 earlier that day (budget raised from 18,000) after `optionValues` / `placeSlider` began drawing the answer's place first (it had been one of the two middle options ~85 % of the time, and in the same fifth of a fixed slider scale) and after questions about whole seutukunnat and all of Finland (`wide` slots: which of 2 / 4 regions, a region's or the country's figure, above or below Finland, a municipality's region). Their figures are `quiz_areas.json` → `wide`, read from `region_aggregates.json`; add a figure to `WIDE_FIELDS` only if its aggregate means the same as the area's own (price, household size and canopy do not, and foreign-language speakers use the municipal statistic). 17,095 on 2026-12-21 after the quiz's round 3 (topics and difficulty in free play and in share links, daily streak and records on the device, the anonymous daily "better than N %" line from `server/api/src/quiz.ts`, outline and nearest-area questions, eleven more measured figures, category balancing; 19,525 until the hand-written facts moved out of JS into `src/quiz/facts.json`, a `?url` asset fetched with the area table — add facts there, not in code); 13,972 earlier that day after its words moved out of JS into three `?url` locale assets (`src/quiz/locales/{fi,en,sv}.json`: questions, facts and interface; key parity is tested) with the language switch, shared-game links, the region filter and the not-in-this-municipality question (14,704 before, 14,461 when it landed). New facts and question types now spend the locale files, not this budget. The generator decides everything on Finnish names and only words the result per language, so one seed deals the same game in all three — keep it that way (`quizQuestions.test.ts` pins it). Its data is two `?url` assets built by `scripts/build_quiz_data.mjs` in `build:data` (`quiz_areas.json`, measured figures only — never `*_est`, never an `is_proxy` layer asked per area — plus Swedish names and the region names; and `quiz_shapes.json`, simplified outlines), outside every JS budget. The routes cost the map's `BUDGET` — each `<Route>` in `main.tsx` is map-budget bytes, which is why `/peli/` is not one. Keep `QuizMap.tsx` free of runtime imports from the rest of `src/quiz/`: one shared module split a `quizData-` chunk onto `BUDGET`; and do not import a shared component such as `LanguagePicker` into the quiz — it split into its own chunk and cost `BUDGET` +212.
- **`LIVE_BUDGET`** (`scripts/check-bundle-size.mjs`, currently 51,500 bytes) — the `/live/` surface, matched by the `LIVE_PREFIXES` chunk prefixes (`LivePage-`, `UvPage-` for the `/live/uv/` year view, and `uvTheory-`, the sun/uvTheory chunk those two routes share). Measured **50,434 bytes on 2026-11-03** after Sensoripaja's Espoo beaches joined the water-temperature feed (+811: a second network, raw-reading spans and per-pixel thinning in the chart); 49,623 earlier that day after beach water temperature (Uiras sensors + the panel's history chart, +2,694; budget raised from 49,000). Before that 46,910 bytes on 2026-10-09 (~2.1 kB of headroom) after the `/live/uv/` redesign (language switch, Today, click-to-add; 44,597 when the page first landed); the sum spans two routes that never load together. Just before, 39,714 bytes after the theoretical clear-sky UV wash + worldwide city search (~1.5 kB). Before that, 38,535 bytes on 2026-08-25, after the cloud-cover feed (FMI `n_man` oktas, reuses the temperature layer's `fmi.ts`/scalar-timeline path, so cheap) landed on top of the sea-level feed. Earlier: **34,904 on 2026-08-19** (before sea level), ~5.1 kB of headroom then — 33,306 before the AIS vessel feed (ships + register + recorded buffer, ~1.6 kB), which prompted the bump from 34,000; 30,528, then 32,411 once the radar's frame reel and the MET Norway nowcast (15, 15a) had cost 1,883 between them, then 33,298 once the UV feed (18) cost 873. Unlike the map budget above, this one is deliberately kept loose enough to hold the next feed, but the headroom is now tight — run `node scripts/check-bundle-size.mjs` after a build for the measured figure.

Both figures are quoted here with the line that defines them because both drifted once and drifted in the directions that mislead: this file carried 324,000 / 24,000 against a real 321,000 / 28,000, understating the live allowance by 4 kB (which talks a session out of a feed that fits) and overstating the map's by 3 kB (which is worse — a session budgets bytes it does not have and meets a red gate). Read the constants, and run `node scripts/check-bundle-size.mjs` after a build for the measured headroom rather than trusting either number in prose.

The split is by *reachability*, not naming: Rolldown folds a module into the `LivePage-` chunk only when the live route is its sole importer, so anything `/live/` shares with the map still counts against `BUDGET`. Do **not** try to force this with a `manualChunks` group — that was tried and backfired twice (it swallowed the `maplibre` chunk, then magneted ~21 KB of shared modules, understating the map budget). Let the natural chunking do it.

Keep data out of JS: fetch it as a static asset (`?url` imports) like the locales, region files, and adjacency graph do.

### Density metrics: 4 decimals, never 1

Per-km² metrics are stored at 4 decimals (`prepare_data.POI_DENSITY_DECIMALS`, mirrored in `fetch_lipas.py`, `fetch_ev_charging.py`, `fetch_transit_stops.py` and `METRIC_DEFS`). At 1 decimal anything below 0.05/km² becomes exactly `0.0`, and the median Finnish postal area is 52 km² — so one real facility rounds away across three-quarters of the country (this shipped for months: 3,169 false zeros). The five service layers also carry a raw `*_count`; `validate_data.py` hard-fails on a positive count with a zero density. See `docs/ARCHITECTURE.md` → "Density precision".

A partial national fetch must never be written. `_overpass_query` rejects responses carrying a `remark` (Overpass reports server-side timeouts as HTTP 200), `_overpass_query_all_regions` aborts if any of the 69 bboxes is unfetchable, and `fetch_lipas.py` retries then raises rather than writing a truncated page walk. Every one of these guards exists because the alternative silently shipped as measured zeros.

### Server env vars must be listed in docker-compose.yml

The API reads `process.env` directly (no dotenv), so a variable in the droplet's
`server/.env` reaches the container only if `server/docker-compose.yml` names it under the
`api` service. The Lightning tier and the AI assistant sat silently disabled in production
for exactly this reason. `server/api/src/composeEnv.test.ts` now fails when code reads a
variable compose does not pass; if you add an indirect reader like lightning.ts's
`envInt('NAME')`, add its pattern to that test.

### `tsc -p tsconfig.json` checks nothing

The root `tsconfig.json` is a solution file — `files: []` plus `references` — so
`npx tsc --noEmit -p tsconfig.json` exits **0 in under a second having compiled
zero files**, which is indistinguishable from a clean typecheck and is how a
`TS18047` reached CI and turned a run red. Use what CI uses: `npx tsc -b`
(or `npm run build`, which begins with it). Add `--force` when you want to be
sure the incremental build info is not answering for you.

### The daily quiz is frozen ahead of time

`public/data/quiz_daily/<day>.json` holds each day's nine questions in all three languages
(`src/quiz/daily.ts`), because a seed deals different questions whenever the facts, the
generator, the wording or `quiz_areas.json` changes. **After changing any of those, run
`npm run build:quiz-daily -- --refresh`** and commit the result: it re-deals the days after
tomorrow, never one that has come. It is not in `build:data` (it reads the clock). Without
`--refresh` it only adds missing days, ~200 ahead; the quarterly data refresh runs it. A day
with no file falls back to its seed and sends no answers to the statistics. Read a day's quiz
with `-- --print 2027-01-05`. Free games stay seeded; their share link carries a fingerprint
(`h`), so a friend's score is dropped when the seed no longer deals the same questions.
`npm run quiz:review` lists the played daily questions nearly everybody or nearly nobody got
right, from the anonymous answer counts (20+ answers each): read it before pruning facts.
`build_quiz_og.mjs` draws the quiz's link-preview cards, by hand.

### Prerender head-token regexes

`scripts/prerender.mjs` clones `dist/index.html` using first-match regexes over `<title>`, `<noscript>`, and `</head>`. Never put those tokens in index.html's head — even inside comments — or all ~9,000 prerendered pages silently corrupt. Run `npm run build:pages` to catch it.

### Social-card cache: two invariants, or the deploy dies

`deploy.yml` caches `dist/og` across deploys (rasterizing ~9,261 cards takes minutes) with a
`restore-keys: og-cards-` prefix fallback. That cache **ratchets** unless both hold:

1. `prerender-hubs.mjs` deletes every cache-restored `*.svg` before emitting this build's set.
2. `rasterize-cards.mjs` deletes the SVGs once the PNGs exist (they are inputs — the HTML
   references the `.png`, and nothing in `src/` fetches `/og/*.svg`).

They interlock: the orphan prune in `rasterize-cards.mjs` deletes a PNG only when no SVG of
that content-hashed name remains, so **one surviving stale SVG shields its stale PNG forever**.
With both broken the tree hit 2.4 GB / ~65,000 files (32,538 in `dist/og` against ~9,000 real
cards). It failed silently — the `deploy` dist-size guard was warn-only — until the (then) Pages
sync crossed `actions/deploy-pages`' 10-minute default timeout. The droplet sync has no such
timeout, so a ratcheting tree now shows up only as a slower sync and a fuller disk — the
`check-dist-size.mjs --profile deploy` gate is what catches it; keep the tree small.

A third, separate constraint governs how the cards are *rendered*. Batches run one per core,
and each child costs ~200 MiB fixed plus ~3 MiB per card (a 1200×630 RGBA pixmap
`@resvg/resvg-js` never hands back). The fixed cost does not divide across workers, so the
batch size scales **down** as concurrency scales up, holding the total peak at ~1.4 GB —
**raising concurrency without shrinking the batch re-creates the OOM that made the batching
scheme necessary in the first place.** A cold pass is ~3m50s on the 4-vCPU runner (it was
~14m30s when the batches ran sequentially on one core) against the build job's 30-minute cap.

### All-Finland view: region borders

The national views (`?city=all`, World; `?city=fi`, Finland, the landing view when the URL names no city — `DEFAULT_VIEW` in `src/utils/site.ts`; on kindofplace.com it is World) show region outlines, not individual postal-code borders. This has broken repeatedly — do not re-introduce these issues:

1. **Region outlines are pre-baked** into `src/data/region_outlines.topojson` (`scripts/build_region_outlines.mjs` in `build:data` merges Finland's `seutukunnat.topojson`, built by `scripts/build_seutukunta_boundaries.mjs`, with Sweden's `scripts/se/fa25_outlines.geojson`) and lazy-fetched at runtime by `src/utils/metroAreas.ts`. Runtime no longer uses `@turf/union` (the `package.json` dependency is vestigial). The degraded fallback while outlines load is raw MultiPolygon concatenation, which preserves internal postal borders — `ensureOutlinesLoaded` must keep resetting its promise on fetch failure *and* on an empty parse, or the view locks onto the fallback permanently.
2. **The `metroAreaCache` must invalidate when outlines become available.** The cache records a `usedOutlines` flag — if it was built with the fallback before the outlines fetch resolved, it must be rebuilt once they are ready. Do not remove or simplify this check.
3. **Both `Map.tsx` and `SplitMapView.tsx` must filter out postal-code borders for region features** using the `_isMetroArea` property: `METRO_LINE_LAYER` draws only the outer region boundary; the regular `LINE_LAYER` (and the no-data hatch layer) must exclude `_isMetroArea: true` features.
4. The all-cities dataset (`loadAllData`) has `geometry: null` on every feature — code that assumes geometry there (flyTo, centroids) must guard for it; national-scope features navigate to profile pages instead of flying the map.

### MapLibre

- Never replace a state-dependent paint expression with a constant (`setPaintProperty`) — the next `setFeatureState` throws. Hide layers via `buildFillOpacity(0)`.
- The postal fill's opacity is a zoom curve (close-zoom easing, `src/utils/fillOpacity.ts`), so its buckets hold composite binders: a zoom-less feature-state `case` set on it throws the same way. Build every fill-opacity through `withCloseZoomDamping`. And a zoom `interpolate` nested inside a `case` is rejected by validation — the layer silently keeps its old value (`buildFillOpacityFadeOut` has that shape and never applies).
- Gate post-init layer work on the persistent `mapStyleLoadedRef`, not `map.isStyleLoaded()` (returns false during in-flight `setData` re-parses, silently dropping work).

### /live/ shadows

1. **The map is pinned to `maxPitch: 0`.** The overlay re-projects footprints with an affine Mercator→screen transform calibrated from three `map.project()` calls — four multiply-adds per vertex instead of a projection call, which is what lets a city-zoom view of ~10,000 buildings render and scrub. That transform is exact only at pitch 0. Allowing pitch silently skews every shadow.
2. **Every ring fed to the emitter must wind the same way.** `projectPrepared` normalises orientation *after* simplification, because dropping vertices can flip a near-degenerate ring's sign — and one ring winding the wrong way subtracts itself from the nonzero-fill union, which renders as a hole rather than as an error.
3. **The city model and OSM are combined, never chosen between.** A viewport reaching past a shard's rectangle takes measured heights inside it and queries Overpass only for the strips around it (`bboxSubtract`). Selecting a single source by the viewport centre is what made buildings stop along an invisible straight line. The Overpass budget (`MAX_OSM_AREA_KM2`) is charged against those strips, not the whole viewport.
4. **Sunset is "shade everywhere", not "no data".** Below the horizon the layer fills the whole canvas, ramped to full night at −6°. Drawing nothing says "we have no buildings here" in the same visual language as a failed fetch.
5. **Never call `closePath()` in the shadow emitter.** `fill()` closes subpaths implicitly, and Chromium's `closePath` cost grows with the path already accumulated — one `Path2D` holding tens of thousands of subpaths goes quadratic. A CPU profile of a city-zoom scrub put **96.7 % of all JS time** inside `closePath`. Removing it was byte-identical on canvas (same painted pixels, alpha sum and hash) and took a scrub step from 3,546 ms to 246 ms at z13.5. `paintBuildings` closes only when it will `stroke()` (z ≥ `OUTLINE_ZOOM`), because stroking an open ring leaves a gap. If you need a stroked path, build a separate small one.
6. **Detail is a zoom ladder, not a constant** (`simplifyPxForZoom`). At Finland's latitude ground resolution is ~78,271 / 2^zoom m/px, so a 20 m building is ~2 px at z13 and ~17 px at z16. Below z15 the outline's shape carries no information — only mass and shadow direction — so the tolerance is raised until `projectPrepared` collapses footprints to their bounding box. That ladder is what takes z13.5 from 246 ms to 62 ms; measure before widening it.
7. **Trees are cast too, from HSY canopy** (`scripts/fetch_hsy_canopy.py`). Each polygon carries `korkeus_ka_m`, a measured MEAN canopy height — use that, not the layer's band label: sampling 400 per band showed the mean tracks the bands (5.6 / 10.6 / 13.7 / 18.3 m medians) but sits below them, because the band is the dominant class. Canopy sweeps into the SAME path as the buildings, at the same tone, and is skipped below the single `DETAIL_MIN_ZOOM` of invariant 10 — where a 10 m crown is about one pixel and cost 62 → 106 ms a scrub step for an even wash. (This line named a `CANOPY_MIN_ZOOM = 14` for a while. No such constant exists or should: invariant 10 is the record of what a second, canopy-only threshold did to the map.) Helsinki's `Puurekisteri_piste` (64,533 individual trees) is NOT usable: its size field is trunk diameter, with no height and no crown radius.
8. **The two WFS servers disagree on axis order.** `kartta.hel.fi` (3DCityDB, buildings) wants BBOX as *east,north*; `kartta.hsy.fi` (canopy) wants *north,east*, both in EPSG:3879. Getting it wrong returns HTTP 200 with zero features — indistinguishable from "there is nothing here". The same tile returned 0 one way and 617 the other.
9. Fetches are padded past the viewport (`fetchPadMetres`) so off-screen buildings still cast into view, and the loaded bbox + plan are cached so a zoom-in or short pan reuses them. Padding is paid for on all four sides — a 15 % margin is ~35 % more query area. Note `MAX_SHADOW_PAD_METRES` (2 km, query area) is deliberately NOT `MAX_SHADOW_METRES` (12 km, drawn length) — they answer different questions, and growing the pad to match the clamp makes a low-sun viewport ask for hundreds of km² and be refused, turning "longer shadows" into "no shadows".
10. **Detail is one floor for buildings AND canopy, governing both the fetch and the draw** (`DETAIL_MIN_ZOOM`). Two thresholds is how a viewport ends up holding ~43,000 footprints and crowns that the renderer then sweeps every frame at a zoom where none of them covers a pixel — that shipped, and the map stalled. The sub-pixel cull does **not** bound this: it drops a caster only when the footprint *and* its shadow are sub-pixel, and near sunset a 12 km shadow is tens of pixels long however small the thing casting it. Below the floor, terrain is what draws.
11. **No free DEM tile source sends CORS.** `s3.amazonaws.com/elevation-tiles-prod`, its dualstack and `/v2/` paths all answer 200 with no `Access-Control-Allow-Origin`, so a browser can never read their pixels — the canvas taints and `getImageData` throws, and a bare `fetch` is blocked. That applies whoever issues the request, MapLibre's own `raster-dem` source included. This is why the terrain pyramid is mirrored at build time (`scripts/fetch_terrain_dem.py`) and served same-origin, and why it cannot be "simplified" into a runtime tile URL.
12. **Terrain tiles must stay OUT of the PWA precache.** `globPatterns` in `vite.config.ts` matches by extension, and the pyramid is PNG, so it swept all 265 tiles in and took first-visit cost from 2.3 MB to 11.9 MB — paid by every visitor, not just the ones who open `/live/`. `globIgnores: ['**/data/terrain/**']` holds it back; check `precache N entries` in the build output after touching anything under `public/data`.
13. **Every caster merges into ONE mask before compositing, and ONE TONE comes out.** Filling shade straight onto the canvas per source alpha-composites the overlaps, so ground under both a tree and a building came out at 0.408 against a 0.278 building tone — a 1.465× dark patch, which is not an optical effect (a second occluder behind the first changes nothing). Every caster now goes on the mask **opaque** so they saturate, then one `drawImage` at `shade.day`. Adding a new caster means adding it to that mask, not adding a fill — and adding it at full opacity: a caster drawn at a fraction is the one thing that can still accumulate under a partially-covered neighbour. Canopy used to be that caster, at 0.65 for "a crown dapples, a wall blocks". The union was exact even then (measured in Chromium: overlap alpha 71 = building alpha 71, light theme), but two tones make the *intersection* a visible third shape, which reads as shadows adding up — and simultaneous contrast against the lighter tone makes it read strongest exactly where the casters meet. Buildings and canopy therefore share one `Path2D` and one `fill`, which also drops the mask entirely for a city viewport with no relief or terminator on it.
14. **The sun is a FIELD over the map, not a number.** `sunPosition(when, centre)` describes the centre pixel and nothing else. A camera framing Finland spans ~2,000 km: at 02:18 UTC on 2026-08-12 the real altitude ran from **−12.9° over Denmark to +8.5° over the White Sea**, and shading all of that with the centre's −1.6° drew the entire continent as one flat sheet of night — no terminator, no relief, the exact "zoomed out looks wrong" report. `solarFrame`/`frameAltitude` (`src/utils/sun.ts`) hoist the instant-dependent terms so altitude can be asked at thousands of points for four trig calls each; `twilightLayer` samples it on an 8 px screen lattice and `terrainShadowMask` resamples it per swept cell. **The 8 px lattice is set by the terminator, not by the field** — everything else here would be happy at 64 px, but bilinear interpolation of a step reconstructs the edge *on the lattice*, so a coarse spacing draws the day/night line as a visible staircase. What is still a single value is the shadow BEARING: the O(1) sweep exists because every ray is parallel, so bending them per cell would curve the traversal and start missing cells. The residual (~30° of azimuth across a continental frame) is a soft error in a soft-edged layer — do not "fix" it by making the sweep per-cell.
15. **Sunset is a two-pass wash, because night is darker than a shadow.** Night reaches `shade.night` (0.62) while a daytime shadow is `shade.day` (0.45), and the merged mask composites at ONE alpha — so the wash cannot live on it as a single value. `twilightLayer` returns `shade` (opaque past sunset, joins the mask and *saturates* against relief and walls, holding invariant 13) and `deepen` (the remainder, `(nightAlpha − day)/(1 − day)`, drawn after the mask). `deepen` is zero wherever the sun is up, so it can never darken a daytime shadow. Do not collapse these into one fractional-alpha layer: source-over accumulates, and a fractional caster over relief gives 0.90 where the union wants 0.73.
16. **The DEM pyramid is TIERED, and ground outside it is not "flat" — it is unknown.** `loadHeightField` zero-fills a missing tile, which is indistinguishable from measured sea level to everything downstream: a Finland-only pyramid rendered Norway as a flat, fully-lit plain with a straight-edged seam where coverage stopped. `ZOOM_BBOX` in `fetch_terrain_dem.py` therefore widens as the level coarsens — z3–z6 continental, z7 regional, z8 Finland — because the camera picks the level and a country-wide camera sees Norway while a street-corner one does not. Coarse coverage is nearly free (one z4 tile covers 256 z8 tiles); the whole pyramid is 603 tiles / 20 MB. Re-running the fetch is deterministic (z8 came back byte-identical), and it must stay **out of `build:data`** (it reaches the network) and out of the PWA precache.
17. **`selectTerrainLevel` spends the whole tile budget — and asks about COVERAGE at both ends.** `terrainZoomFor` targets ~2 levels below the camera, which is right for a shadow's soft EDGE and wrong for its CASTER: at a continental camera that picked ~4.6 km cells, and Finnish relief is 50–200 m over a few km, so the hills were averaged flat before the sweep saw them and the sunlit half of the map had no relief on it at all. The sweep's cost is bounded by `MAX_TILES × tileSize²` — by the tile COUNT, not the level — so after stepping *down* to fit the budget it steps back *up* while a finer level still fits. **Both loops must test that the level actually holds the viewport**, because invariant 16 made level choice a coverage question and not only a cost one. Gating only the descent is not enough and shipped broken for one commit: a Trondheim camera descends to z6, which covers it, then climbs 6→7→8 into a Finland-only level holding none of it and blanks the layer over the most mountainous ground in the dataset. `selectTerrainLevel` is exported and unit-tested precisely because `loadHeightField` around it needs a network and a canvas.
18. **A heightfield ROW is a Mercator row, not a latitude.** The field is a slab of Web Mercator tiles, so row index is linear in Mercator y and *nonlinear* in latitude — and Mercator's mid-row sits well poleward of the arithmetic mid (66.5°N vs 60.1°N on a continental field). Two things must come through `rowToLat`, and both shipped wrong: (a) the solar lattice, which placed nodes by interpolating latitude linearly while the sweep read them by a linear scale over rows — handing a row up to 6.5° (~720 km) from where it is, turning a real +1.1° sun into −2.6° and declaring sunlit ground to be night; (b) the descent rate, since a Mercator cell shrinks as cos(lat) and `cellMetres` is one sample at the field centre — over 52°N–72°N the true cell runs 1490 m to 740 m against a nominal 1132 m, so shadow LENGTHS came out 32 % long in the Baltic and 35 % short in Lapland. Both errors are one-signed, so neither averages out. `cellMetres` stays on `HeightField` as the nominal figure; the sweep must use the per-row array.

### /live/ realtime feeds

The sidebar is generated entirely from `FEED_GROUPS` in `src/live/feeds.ts`, so a feed is a registry entry plus three locale keys — never a change to `FeedSidebar.tsx`. **Never flip `status` to `'live'` before the feed actually fetches**: a `planned` row renders as a visibly disabled toggle, which is how the page shows where it is going without implying data exists. `sanitizeEnabled` drops persisted ids that are not `live`, so a feed reverted to `planned` cannot come back from localStorage as a toggle nothing responds to.

1. **Trains fetch the whole country, not the viewport** (`src/live/trains.ts`), even though the endpoint takes a `bbox`. The national set is 111 features / 2.4 kB gzipped, so scoping to the camera saves nothing and costs a request per pan plus a beat of latency after every move. Filter at draw time. Don't copy the buildings' viewport-fetch pattern into a feed this small.
2. **Digitraffic answers 406 without gzip.** `Accept-Encoding: gzip` is mandatory. Browsers always send it and cannot override it, so this only bites when probing with `curl` or a Node fetch — where it looks exactly like a broken API. Use `curl --compressed`.
3. **`Digitraffic-User` costs one preflight a day, not one per poll.** It is a custom header on a cross-origin GET so it triggers CORS preflight, but the endpoint answers with `access-control-max-age: 86400`. Fintraffic asks every client to send it; keep it.
4. **Polling stops while the tab is hidden**, and resumes on `visibilitychange` rather than waiting out the interval. This is a page people leave open — an abandoned tab polling a free public endpoint forever is not shippable.
5. **A failed poll keeps the positions already on screen.** Blanking the layer would make one dropped request look like the feed going down; the readout says it failed while the last known state stays drawn.
6. **Feeds draw on the overlay canvas, above the shade — not as MapLibre layers.** The overlay sits on top of the map, so a GeoJSON source renders *under* the shadow fill and under the full-viewport night wash (0.62 alpha), which is where a realtime feed most needs to be legible. `draw()` has ONE exit for this reason; don't reintroduce early returns that skip the feed passes.
7. **Suppress colliding labels, keep every mark.** Trains stack in a terminus throat and unsuppressed labels overprint into one illegible number. `paintTrains` keeps a per-frame list of placed boxes and drops the text, never the dot.
8. **No interpolation between fixes of a measured quantity.** A dead-reckoned dot draws a position nobody measured — the same category as a fabricated data value, on a page whose whole design is about which numbers are measured. `trains.ts` never smooths between polls and `fixAt` refuses beyond half a minute rather than splitting the difference. What IS allowed is drawing a *publisher's own* prediction, differently and never where a measurement exists — see 10 and 11.

9. **The time slider is not a request.** Every measured feed loads its whole DAY up front (`fmiSeriesUrl`/`fetchFmiSeries`) into `timeline.ts`, and the clock samples it locally — a scrub costs a binary search per station and no network. This is not an optimisation, it is what puts these layers on the same footing as the sun: the previous design quantised the instant, debounced it, and fetched, so you had to *stop* the slider before the temperatures belonged to the time under the playhead. A national day of air temperature at hourly steps is ~20 kB gzipped — less than four of the single-instant requests it replaces, against the 288 a full-day drag could ask for. The debounced request that survives only *sharpens* the sample under a rested playhead; nothing on screen waits for it. The radar is the stated exception (15) because a day of it is a thousand times the bytes — but only for ground it has not already decoded: a *second* scrub over the same window costs it no network either.
   - **Every sample carries its own timestamp**, and the panel and readout print it. `sampleTimeline` never averages, never interpolates, and drops a station whose nearest published value is outside the feed's tolerance — absence, which is this project's answer for missing data everywhere else.
   - **A measurement beats a forecast outright, not merely when it is nearer.** Near the top of the hour the forecast run's next step can sit two minutes away while the last actual reading is eight minutes old; taking the nearer put a model's number on a page called /live/ with a station under it.
   - **Do not clear the timeline when a poll is disabled for a future clock.** `useFeedPoll` calls `onClear` when `enabled` goes false, so gating the poll on `!future` discarded the loaded day — forecast half included — the moment anyone scrubbed into tomorrow. Pass `at: null` instead and leave the feed enabled.

10. **Temperature carries into the future; air quality does not, and the difference is the source's.** `ecmwf::forecast::surface::obsstations::simple` takes a bbox and is evaluated at FMI's own observation stations — 189 of 191 matching coordinate for coordinate, which is what lets one station hold a measured morning and a forecast evening in a single series. `fmi::forecast::edited::…::point::simple` answers a bbox with `numberReturned="0"`, which is why the *point* forecast can never be a map layer. FMI's SILAM air-quality forecast is point-only *and* answers `NaN` for `AQIndex`, so that layer stops at the present and says so. Forecast values are drawn in **italic amber**, labelled in the readout, and labelled again in the panel.

11. **Train positions outside the recorded window come from the published timetable, and are diamonds.** `/api/v1/trains/{date}` gives every train's traffic-control points with scheduled times and *measured* passing times where it has already been there (`trainSchedule.ts` prefers `actualTime` → `liveEstimateTime` → `scheduledTime`). Resolved through the station register that is a route through the day, and a position between two points is interpolation along it — so the mark is never the measured feed's circle in either of its states, the readout names the source, and the panel names the two control points and whether their times are measured. Measured always wins: live poll, then the session's recorded snapshots, then this. Median gap between consecutive points is 1.9 km (p90 11 km, max 44 km), which is why the segment is printed rather than implied. It costs 638 kB gzipped a day, so it is fetched only when the clock lands somewhere nothing measured can answer for, debounced, and cached per date (two at most).

12. **Lightning is EVENTS, so the clock asks it a different question — and the window is part of the feed.** Every other measured layer here is a station with a state, and `sampleTimeline` asks "what were you showing at T". A flash lasts a fraction of a second, so the same question is empty essentially always; `lightning.ts` answers "what struck between T−30 min and T" instead, and the readout states that window in words in *every* arm, because "17 strikes" says nothing until you say over how long. Marks fade with their own measured age, which is what makes half an hour of them read as a cell moving; nothing is interpolated and nothing is drawn outside the window. `cloud_indicator` is 0 for a ground flash and 1 for a cloud flash — FMI's metadata does not say so, and it was established from 39,755 strikes (ci=1 has multiplicity exactly 1 always, median |I| 5 kA, 27 % negative; ci=0 has multiplicity 0–7+, median |I| 12 kA, 89 % negative — the textbook signatures).

13. **`multipointcoverage` beats `simple` for events, which is the opposite of the rule for stations.** `observations.ts` measured the two encodings and chose `simple` because gzip eats the verbose form's repetition. That conclusion is right for a couple of hundred stations and wrong by two decimal orders for tens of thousands of point events, because `simple` emits a full GML element *per parameter per record*: the same 24 h of Finnish strikes is 1.5 MB raw / **387 kB gzipped** as a coverage and 75.6 MB raw / **2.0 MB gzipped** as `simple`. Measure the encoding against the shape of the data, not against the last feed. A day of lightning is ~10 kB on a median day and 554 B in winter; the 477 kB storm day is why the feed is `defaultOn: false`. It is also the one day feed with **no `dayEpoch` refresh** — there is no forecast half to go stale and the measured past does not change, so the tail poll is the whole of what needs refreshing.

14. **A failed POLL is not a failed DAY, and they must not share a state.** The two requests cover different spans — the day is the whole day, the poll is a window — and an archive poll fires **once** and never retries (`useFeedPoll` stops rescheduling when `at` is set). Sharing one tri-state meant a scrub to yesterday 06:20 that loaded ~190 stations successfully and then lost its single refinement request replaced the count with "Could not load temperature observations", permanently, over a map full of correct readings. Each feed carries `day` and `pollFailed` separately: a failed day replaces the layer's sentence, a failed poll appends a note to it. The poll's failure raises the collapsed chip only while the page is following real time, because scrubbed it is a refinement of something already drawn and correct.

15. **The radar is a RASTER, so it fetches per instant — but only per instant it has not already decoded.** Every other measured feed loads its day and samples it locally (9). A day of FMI's `suomi_dbz_eureffin` composite is 288 images and ~25 MB against the ~20 kB a day of stations costs, so `radar.ts` cannot load a day. What it does instead is keep what it has: `RadarReel` is a byte-bounded LRU of decoded frames, and the draw picks the newest one within tolerance of the playhead (`reelPick`), exactly as `sampleTimeline` picks a station's nearest reading. That is what makes a scrub track the pointer. **The single-slot design it replaced could not**, and every part of that is worth keeping written down, because each was individually defensible: the fetch target was a trailing-edge `useDebounced`, which by construction never fires while a value keeps changing, so a drag issued *zero* requests until the pointer had been still for 400 ms — and during playback the wait was `ARCHIVE_PLAYBACK_DEBOUNCE_MS`, a constant deliberately chosen so it would never elapse (right for a request that only refines something already drawn, false for the one that *is* the layer). One frame was held, so a backward drag blanked the map on its first step (`radarInRange` refuses a frame ahead of the playhead) and a forward drag froze the rain for 15 simulated minutes and then blanked. And the state machine tracked *camera* coverage rather than *clock* coverage, so through the whole blank scrub it printed "the newest radar composite has not been published yet" over an archive FMI certainly holds. Bound the reel **by bytes and never by count**: `MAX_RADAR_PX` is 1400, so a frame is up to 1400×1400×4 = 7.8 MB decoded and a twelve-slot cache is anywhere between 23 MB and 94 MB depending on whose viewport it is. The fetch is a **pump, not an effect** — one long-lived loop per camera generation, taking one instant at a time from `reelPlan` against the *live* playhead ref, never aborted by the clock moving (an in-flight frame lands in the reel and covers ground a later scrub wants; aborting it is how a stuttering drag threw away every round trip it started). What is still true and must stay: the instant is quantised to the composite's own **five-minute grid**; the frame carries **its own timestamp**, which the readout prints, because FMI publishes a scan minutes after taking it and saying so is the difference between a lag and a lie; the tolerance applies to the **whole frame** (`radarInRange`, 15 min) since a raster has no value to drop; an instant the mosaic does not hold answers **HTTP 200 with a text/xml ServiceException**, so the content type is tested and the answer is `null` rather than a throw — printing that as "could not load" is a lie about a working service, and the reel now *remembers* it (`absent`) instead of re-probing the same four instants on every camera nudge, re-asking only at the leading edge where the answer still changes. Nothing is ever **blended**: two composites cross-faded would draw a rain field nobody measured, which is invariant 8 applied to pixels. The cells are **500 m** (established by run-length over the same box at 250 and 125 m/px), which caps the requested pixel count, and the grey wash FMI's style paints outside the radars' range is **kept** as the publisher's own "we cannot see". Smoothing is on only when the frame is *shrunk*.

15a. **The rain forecast is MET Norway's, because FMI publishes none a browser can read.** Enumerated, twice, so it is not re-investigated: all three `openwms.fmi.fi` workspaces (`Radar`, `Basemaps`, `silva`) hold 116 time-dimensioned layers and **none** reaches past the present minute; the string "nowcast" appears in **0** of the 160 WFS stored query ids; and the forecast *grid* queries resolve to `opendata.fmi.fi/download`, whose actual GET carries **no `Access-Control-Allow-Origin` at all** (the OPTIONS preflight does answer — a passing preflight with a bare response still fails the browser). RainViewer's free nowcast array is empty on every poll and it is an aggregator besides. So past "now" the layer is `thredds.met.no`'s `radarnowcasting` ncWMS (`nowcast.ts`): 1 km, 5-minute steps, **+115 minutes** from its own analysis, NLOD + CC BY 4.0, CORS `*`, no key — and its mosaic node list contains **all eleven FMI radars**, so over Finland it is the forward continuation of the very measurement the page already draws. MET's terms forbid using the name "Yr" or its logo; neither appears. What is forbidden here is the obvious shortcut: **never advect FMI's own composite forward.** A model we wrote, drawn as data, is the one thing this project will not ship. Five things this service does that look like success: an unpublished run answers **HTTP 500 with an 11 kB Tomcat HTML page** (not a ServiceException), `…/radarnowcasting/latest.xml` answers **500** so there is no stable alias and the run must be found by walking the 5-minute grid backwards (~7 min publication latency), an instant past a run's horizon answers **HTTP 400** with a proper ServiceException — an answer, not an error — ncWMS **snaps** a requested time to its nearest step so 08:01 and 08:02 return byte-identical images, and its `<Dimension>` extent is **pretty-printed onto its own indented line**, where `Date.parse("\n            2026-08-18T07:40:00.000Z")` is `NaN` and not a date (that one shipped for an afternoon: every run in the walk looked unpublished and the forecast reported "could not load" against a service answering 200). Two rendering facts: ncWMS paints **every** value including zero unless told `belowmincolor=transparent`, so the floor is ours at 0.1 mm/h — the conventional threshold for measurable rain — and the palette is MET's own `metnoprecipitation`, which is nothing like FMI's cyan dBZ ramp and is what tells the two halves apart on the map without anything invented here. The seam is the **wall clock**: at or before now, FMI; after it, MET. The run's window opens at its own analysis, a few minutes in the past, and that overlap is deliberately never used — "a measurement beats a forecast outright" (9), in raster form. THREDDS asks callers not to open parallel sessions and its GetMap is 1–2 s against FMI's sub-second, hence `RadarReel.forecastInflight`, which holds the forecast to one request at a time while the measured half runs two.

16. **`sunTimes` anchors on the SOLAR day, so ask it at local noon.** `julianCycle` rounds to the nearest solar-noon-centred day at that longitude, and solar midnight at Helsinki is about 01:20 local — so handed the raw playhead instant it answered with *yesterday's* pair for the first eighty minutes of every day. The bar draws sunrise and sunset by position within the day it is showing, so both marks silently vanished off the left end of the track and the readout printed yesterday's day length under today's date. At Utsjoki the previous day can be a different `polar` state entirely. `src/utils/sun.ts` now says so in its own docstring and a test pins it.

17. **Every clock on the page is 24-hour, pinned rather than inherited.** The formatters in `timeControl.ts` take the viewer's locale for month names and field order but pass `hourCycle: 'h23'` — an en-US browser otherwise resolved to h12 and printed "03:30 PM" in the clock chip and "1 AM … 11 PM" along a ruler drawn against a 24-hour track, and `SunStat` reserves sunrise/sunset at 5ch for "00:00", which "05:24 AM" overflows. `hourCycle` and not `hour12: false`: the latter resolves to h24 in some locales (midnight as "24:00"), and passing it alongside would take precedence and undo the fix. `hourLabel` is the one clock that is NOT an `Intl` formatter — asking Intl for a lone hour is exactly where `hour: '2-digit'` is ignored, so the ruler is `String(getHours()).padStart(2,'0')`, which also keeps it right on the two DST days.

18. **The UV index is the page's one MODELLED feed, and the registry has a word for that.** FMI publishes no UV index a browser can ask for — 0 of its 320 stored queries, and `fmi::observations::radiation::*` carries `UVB_U`, a UV-B irradiance in mW/m² at eight stations, which becomes an index only via a conversion *we* would be inventing on top of a measurement of something else. So `uv.ts` takes Copernicus CAMS through Open-Meteo's air-quality API (CC BY 4.0, no key, CORS `*`, 11 km European domain, 92 days back to ~5 days ahead). Its "past" is an earlier run of the same model, so unlike `forecast` there is no measured half to prefer and no join to draw: the `modelled` time model exists to say that, and the readout says model over the whole window. Three things that bite: past the run's horizon the API answers **HTTP 200 with `null`s**, and a null read as 0 draws "the sun is not up" over a day nobody has run — `parseUv` drops them so the strip can say the model does not reach that instant; the request rounds the coordinate to the model's own 0.1° cell (`uvCell`), or the `moveend` camera sync issues a request per pan for a value that cannot have changed; and the tolerance is exactly half the publishing step (30 min), which covers every instant of the day once and never prints an hour under a time nearer the next one. `timeformat=unixtime` keeps a day of both variables under half a kilobyte.

### Profile area explorer (`src/components/profile/AreaExplorer.tsx`)

Six tabs measure from one point (the area's centre until the map is clicked); abroad only Alue and
Aurinko are shown (`TABS_ABROAD`), because the others ask Finnish sources and would answer "0 schools"
and "no flood hazard" there. On Alue,
Palvelut and Tulossa a click in another area opens that area (`?p=`, the tab kept); on
Ympäristö and Aurinko it only moves the point, on Reitti it sets the destination. The area is
brand blue on the map, the compared neighbour orange. Every value is
asked of its publisher: noise at the point (Väylävirasto WFS, `melu_db` band), flood (Syke
GeoServer raster GetFeatureInfo; 4 / 6 / 8 = 1/20, 1/100, 1/1000 a, 9 = water), building
permits (Syke Ryhti OGC API `open_permit_building`, code lists on koodistot.suomi.fi), routes
(Digitransit `planConnection`, the build's `VITE_DIGITRANSIT_API_KEY`), shadows (own engine, below), services (`scripts/fetch_services.py` grid
shards). A missing noise band is "not mapped", never "quiet"; a missing flood class is "none at
the mapped return periods", never "no risk".

- **The Aurinko tab's shadows are not /live/'s** (`explorer/shade/`). `ShadeLayer` is a MapLibre
  custom WebGL2 layer: the sun is only a uniform, so the time slider and Play redraw without any
  geometry work. `shadeWorker.ts` fetches per z14 tile: every building of the basemap tiles,
  Mapterhorn terrain, tree height. Per building the height is, in order, Helsinki's 3D model
  (`building_heights_helsinki.json`, from `build_buildings_data.mjs`), the OSM tag, the building
  register's storeys × (volume / floor area) (Syke Ryhti; median error ~3 m against 3,661 measured
  Helsinki buildings), else **an assumed 5 m, 3 m under 45 m²**. The owner asked for every building
  to cast; the panel says how many heights are known and that the rest are assumed. That licence is
  this tab's alone: /live/ still never assumes a height, and no assumed height reaches a statistic.
- **That layer also draws the buildings** (walls and roofs into MapLibre's own depth buffer, in 2D
  too, where perspective shows their sides), so shade crosses roofs and climbs walls. The map's
  extrusions (`bld-3d`) are hidden while it does. They stand in 2D on every explorer tab
  (`View3dControl(…, true)`), under `SOFT_LIGHT`: MapLibre's default light blackens far walls, and
  a low light blackens flat roofs. Both go in at `aboveRoadsId`, so no label is cut by a building.
  The offscreen shade is rendered `OVER` times wider than the screen, because a leaning wall's foot
  can be outside it.
- **The sun clock is a dome, drawn as an SVG over the canvas** (`sunDome.ts`): MapLibre's line and
  circle layers lie on the ground, so an empty custom layer hands over each frame's matrix. From
  above the sun is cos(altitude) from the centre. At night it goes on under the ground,
  dashed. The 3D button's −25° sees the path nearly edge-on; the owner prefers that angle.
- **The Aurinko tab's UV is theoretical** (`UvDay.tsx`): `/live/uv/`'s clear-sky formula
  (`src/live/uvTheory.ts`) at the point's sun height, with no request. It knows no clouds,
  shade or season's ozone, and the panel says so. A real-sky figure would be CAMS (`uv.ts`).
- **An `sr-only` input needs a `relative` parent.** Loose, it was laid out past the sidebar's
  scroller, and focusing it (a review star) scrolled the page to blank.
- Trees: in the capital region HSY's measured canopy as prebuilt tiles
  (`python scripts/fetch_canopy_tiles.py`, network, ~12 min, NOT in `build:data`; HSY sends no
  CORS), elsewhere Luke's forest inventory asked live. Luke maps forest land, so yard and street
  trees outside the capital region are missing; Sweden has no tree source a browser can read.
  `canopy_tiles/` stays out of the PWA precache (`globIgnores`) like the terrain pyramid.
- **The radius of Palvelut and Tulossa is the visitor's** (`radius.ts`, 0.5–5 km, default 1.5,
  remembered on the device). Pass it to `pointsAround` / `countWithin`; don't assume 1.5 km.
- **Neighbours reach across water** (`scripts/lib/adjacency.mjs`): `adjacency.json` also joins
  areas facing each other over ≤ 400 m with no third area between, and gives an area still
  alone its three nearest within 5 km. Kulosaari (00570) is the pinned case.
- **Services are static shards, refreshed by hand.** `python scripts/fetch_services.py` (network;
  NOT in `build:data`) writes `public/data/services_shards/<row>_<col>.json` (0.1° × 0.2° cells)
  and `src/data/services_manifest.json`. It queries Overpass per region bbox and LIPAS page by
  page, caches both under `scripts/cache/services/`, and writes nothing unless every region and
  every page arrived. `overpass-api.de` resets connections from the cloud container; run with
  `OVERPASS_URL=https://maps.mail.ru/osm/tools/overpass/api/interpreter` there.
- The shards add ~2,900 files (plus ~1,400 `.gz`) to the deploy tree: keep an eye on
  `check-dist-size.mjs`' file budget before making the cells smaller.

### Weather score (`scripts/fetch_weather.py`)

One method and one source for every country: every day of April to October 2021–2025 scored 0–100 as
warmth × dryness × sunshine, averaged (`weather_score`, a layer; `weather_detail`, the profile
card's figures, left out of `region_properties.json`). Network, so NOT in `build:data`:
`fetch_weather.py` (`<country> --add` for one alone) → `scripts/weather.json` → `apply_weather.py` writes all nine build inputs.

- **The source must cover the world**, because every new country needs the score. It is ECMWF's
  9 km model, read from Open-Meteo's S3 archive. MET Norway's 1 km grid came first and stopped
  short of the Netherlands; don't go back to a source of one region.
- **A new country**: a line in `COUNTRIES` and its population grid in `population_cells()`, its
  build input in `apply_weather.py`, `weather_props` in its builder, the layer in its set in
  `colorScales.ts`, its page row and its two registry entries. Then compare it with that
  country's own stations before publishing: `HIGH_BIAS`, `DRIZZLE` and `SUN_BIAS` fit Finland,
  Sweden, Norway, the Netherlands and Ireland, and hold in France. In Spain sunshine is unchecked.
  In the United Kingdom they give some 10–17 % too much sun (`docs/UK_EXPANSION.md`); nothing was refitted.
- A southern-hemisphere country needs another season than April–October first.
- Read where the residents are, not averaged over the polygon: a fjord village would otherwise
  get the weather of the mountains above it.
- WeatherSpark was asked for and is not used: its data is licensed and its robots.txt shuts
  crawlers out. Only the idea of a daily score is similar; don't call ours theirs.
- Not in the quality index. The climate's differences are regional, so inside one region the
  layer is close to flat.

### Construction tenders in Tulossa (`scripts/fetch_tenders.mjs`, `explorer/tenders.ts`)

Public construction projects put out to tender in the last 18 months, from TED (the EU's tender
journal, keyless), located with Syke's Ryhti address table (keyless). One static list,
`src/data/tenders.json`, refreshed weekly by `refresh-tenders.yml` (through auto-merge) or by
hand; network, so NOT in `build:data`.

- **A pin is never a guess.** About half the notices give no site address and some give a wrong
  one (the buyer's office, or the address of its previous notice). A project needs the exact street, number
  and postal code in the register; an address shared by two of a buyer's projects, or equal to
  the buyer's own, counts only when the notice's text names the street. Don't loosen this.
- Buyers that do not look like organisations are dropped (`isOrganisation`): private people
  publish subsidised building works there too.
- It is a partial list, so never a layer, a count per area or an index input. A tender is not
  proof of building, which the panel says. Hilma (hankintailmoitukset.fi) has the smaller
  national tenders behind an API key; not used yet.

### The explorer's Helsinki cards (`explorer/helsinki.ts`, `HelsinkiCards.tsx`)

Extra cards on profiles in municipality 091 alone, asked live of the city's open WFS / WMS at
kartta.hel.fi (CC BY 4.0, no key, CORS `*`): the building at the point, its protection and any
building ban, and the city's sub-area figures (Alue); parking (Palvelut); street works (Tulossa);
tram, metro and combined noise (Ympäristö); cycling routes (Reitti). Render them through
`helsinkiLazy.tsx`, which holds the municipality gate and the lazy import.

- They are detail at a point, never a layer, an average or an input to the index: no other city
  is measured the same way.
- **Point queries go as `INTERSECTS(geom,SRID=4326;POINT(lon lat))`**, areas as
  `BBOX(geom,…,'EPSG:4326')` in the same `cql_filter`. Street works' geometry is `singlegeom`.
- Building codes follow the city's own code list (its URL is in the module header); a code that is
  not on it is left out. A lift is marked "x" and nothing else, so no mark is "not recorded".
- `Aluesarjat_avainluvut_<year>` holds **every sub-area twice**: dedupe on `kokotun` before
  summing. `tu_med` is the 2023 median disposable income per consumption unit (checked against
  the city's table alu_astul_006f); check it again when `YEAR` moves on.
- A permit for street works has one row per polygon, and amendments are appended to its purpose.
- Noise zones are cut out at buildings, so a point on a roof has none. The card says so.
- Not worth adding: traffic counts (newest 2019), parking fines (2023 only), the tree register
  (no heights).

### Homes for sale and for rent: a public pilot in Kallio (`scripts/import_oikotie.mjs`, `server/api/src/listings.ts`, `explorer/ListingsTab.tsx`)

A seventh explorer tab, *Asunnot* (for sale or for rent, with a few filters), on 00530's profile page alone. Public since 2026-12-24: `GET /listings?pno=` needs no account, and
is asked when the tab is opened. Homes the reader hides are ad urls in `naapurustot-hidden-homes`,
on that device only; "restore all" clears the whole list, whatever the filters.

- **The source is Oikotie's public search pages**, read by `import-listings.yml` once a week. The
  owner reports Oikotie's permission (December 2026: fetch directly, there is no API) and its
  written terms for public display, photos included. They cover this pilot: do not add an area or
  another portal without checking that its permission covers it.
- **Read pages, politely, as a bot.** One page at a time with a pause, a user agent that says bot,
  no internal API calls with the page's token, and no retry or disguise when a page is refused.
- Facts, the link and the first photo's address (`img[alt="Kohdekuva"]`; the card's other images are
  the agency's logo and the seller's portrait). The photo is never copied: the reader's browser loads
  it from Oikotie's CDN, which the privacy page says. Cards also name the selling agent: that is personal data and is dropped.
- Whether a home is for sale or for rent is read from its url (`/myytavat-asunnot/` or
  `/vuokra-asunnot/`), nowhere stored separately; a rental's `price` is the month's rent.
- `PUT /listings` replaces the area's whole list, so **a partial read is never sent**: the run
  aborts when it read under 95 % of the stated total or located under 80 % of the addresses.
- An address the geocoder does not know exactly is looked up in Helsinki's open address register
  (`registerLookup`): accents, spaces, a building's name in front or one slipped letter are corrected
  when a single official street fits and the house number exists. The run's log lists each
  correction. Don't loosen it further: a wrong pin is worse than a missing one.
- A pin needs an exact street and number; Oikotie's "Kallio" also spans 00500 and
  00510, so homes outside 00530's polygon are dropped.
- Off until the repo secret `LISTINGS_IMPORT_TOKEN` is set and Deploy Server has run: the deploy
  writes it to the droplet's `server/.env`. Change it on GitHub only, then deploy again.

### AI assistant (`server/api/src/assist*.ts`, `AssistantPanel.tsx`)

Answers questions about areas from our own data, Finland only. Off until the droplet's
`server/.env` has `ANTHROPIC_API_KEY`; the interface hides it until then.

- **The model never answers from memory.** It reaches the data only through three tools
  (`assistData.ts`) over `server/api/data/assist_areas.json`. A link to an area that no tool
  returned is turned into plain text, and the figures under an answer come from the file.
- The file is written by `scripts/build_assist_data.mjs` in `build:data` and copied into the API's
  image, so changed figures reach the assistant when Deploy Server runs (it does, as the file is
  under `server/`). A new layer reaches it only through a row in that script's `METRICS`.
- Searches and rankings use measured values; `*_est` is shown marked and never matches. A metric
  with one value per municipality (crime, tax) is worked out from the data and the prompt forbids
  ranking a town's areas by it.
- Origin, language, religion, gender and votes are left out of the file and refused in the prompt.
- Limits are in `assistUsage.ts`: 1 a day without an account, 3 with one, 50 (500 a month) with PRO, and
  a monthly spending cap, `ASSIST_MONTHLY_BUDGET_USD`. A question is taken before the model is
  called and given back when we fail. A new model needs its price in `PRICES`, else it is counted
  as the dearest.
- Never store or log a question: the privacy page promises it.
- The system prompt is one cached text for everyone; what varies goes in the question's message.

### Area reviews (`server/api/src/reviews.ts`, `explorer/ReviewsCard.tsx`)

PRO supporters and admins rate an area 0–5 in half stars and may comment; everyone reads them in the
profile's Alue tab. The gate is the server's (`getSupporterStatus` or `ADMIN_USERNAMES`), one
review per account and area. Reviews are opinions: never feed them into the index, a statistic
or the open data. They carry the display name (else the username), which the form states before
publishing; they are in the GDPR export and go with the account. A new comment is emailed to the
site inbox without the writer's name, and an admin can delete any review on the page.

### "Best areas" pages (`scripts/prerender-hubs.mjs`, `scripts/best-areas-text.mjs`)

Ranking pages are titled in searchers' words (`rankHeading`), one phrase per metric and language;
a new ranking metric needs its phrases there. `families` ranks by the family weighting
(`_persona_family`), not by the share of children, and `value` is the lowest price per m² among
areas scoring at least the scope's median. How the score is made has one page of its own
(`/laatuindeksi/`, `/en/quality-index/`, `/sv/kvalitetsindex/`); its weights, sources and years
are read from `qualityIndex.ts` and `data_sources.json`, never typed in. A link that opens the
map on a ready-made weighting is `?qp=<persona>` (`qw` takes a factor list).

### Region overviews (`scripts/region-overview.mjs`, `region-page.mjs`, `region-page.client.js`)

Finland's 69 `/kaupunki/<id>/` pages are overviews of the seutukunta, not a second area profile:
nothing measured from a point (noise, flood, sun, routes) belongs there. Region figures are read
from `region_aggregates.json`, so page and map agree. A metric is compared area by area (`spread`)
only when it is not `is_proxy`. No `<title>` inside the SVG: `assertHeadIntegrity` counts every
one in the page, so tooltips are `xlink:title`. They look like the area profile (sidebar of cards, tabs,
full-height map) but are static pages, not app routes, so they cost no JS budget: `region-page.mjs`
copies the profile's colours and shapes by hand, and the inlined script borrows the app's built
`maplibre-` chunk and the region's topojson from `dist/assets`. Without JavaScript every section and
a drawn SVG map are there; keep it so. Sweden's and Norway's regions keep their own pages.

### Sweden (`scripts/se/`, `docs/SWEDEN_EXPANSION.md`)

**Per-country code goes through `src/utils/countries.ts`.** It holds each country's id, ISO code, area-id pattern and region prefix, with Finland as `HOME_COUNTRY` (bare postal codes, unprefixed regions, the default for anything a per-country table leaves out). Per-country values are `Partial<Record<CountryId, …>>` tables read with `forCountry`: a layer's `byCountry` (own stops = not comparable, own label), a quality factor's `byCountry` properties, `ONLY_LAYERS` / `COUNTRY_LAYERS` for availability, `countries.<id>` in `national_ranges.json` and `build_metadata.json`. Don't write `country === 'se'` to decide what a feature is; a third country should be a registry entry plus data. (The panel's and profile page's Swedish sections and the Swedish prerender are still Sweden-specific.)

1. **Area ids are bare and disjoint**: a Finnish postal code `00100`, a Swedish DeSO `0180C1090` or RegSO `0180R030`. Validate through `src/utils/areaId.ts` (`isAreaId`, `countryOfId`), never a `\d{5}` regex — that silently drops every Swedish id from URLs, notes and favourites. Swedish region ids start `se_`.
2. **One scale only where the two countries measure the same thing.** Shared keys carry SCB's definitions for Swedish areas, documented per metric in `data_sources.json` → `countries.se`. Every shared layer is either *comparable* — Finland's stops for both, with a `crossCountryNoteKey` legend line where a source or base still differs (transit stops: Digiroad vs OpenStreetMap; mean age and jobs per resident: Sweden's per kommun) — or *not comparable* (own `byCountry` stops: unemployment's registers, Brå's counting rules, households vs residents, children under 25 vs 18, …), where each country is coloured on its own scale **including when both are on the map**: `buildFillColorExpression` branches per feature on `city` starting `se_`, and the legend prints both ranges with `note.per_country`. `crossCountryScales.test.ts` pins which layers are which. National ranges and national averages are Finland's alone (filtered by `countryOfId`); `layerInCountry` hides layers a country has no data for.
3. **SCB tables carry both DeSO versions**: only `…_DeSO2025` codes match the 2025 boundaries. From 2025 SCB adds cell noise (a part can exceed its total; shares are capped at 100) and suppresses counts of 1–2 as `..`. A share with a suppressed cell is written only when both bounds round to the same published decimal — never imputed (`build_se_geojson.py`).
4. **Region averages need numerators and denominators**: Swedish features carry `se_*` counts and `computeMetroAverages` sums them per country, so a mixed selection never pads a Finnish denominator with Swedish residents.
5. **Profile pages are lean on purpose** (`scripts/prerender-countries.mjs`): 7,825 areas (3,363 RegSO + the 4,462 DeSO inside the merged ones) × 3 languages = 23,475 pages at ~15 KB, with no social card and no oEmbed, because the published tree's FILE COUNT is what drives deploy time (see the social-card note). `check-dist-size.mjs` budgets were raised to 66,000 files for them; measured 58,936 (66,622 on 2026-12-22 after the service shards and canopy tiles; 73,248 on 2026-12-25 after Norway's pages, budget now 81,000; 78,302 on 2026-12-26 with the RegSO pages; 90,294 later that day with the Netherlands', 100,822 with Ireland's, 131,683 with the United Kingdom's, 194,531 on 2027-01-01 with Spain's and France's, budget 214,000). On the droplet that tree syncs in 2 min 15 s (whole deploy 4 min 44 s, cap 40), so the file budget is a ratchet detector, not a ceiling: raise it ~10 % over the measured tree in the commit that adds a country's pages, from the file count and sync time `deploy.yml` writes to each run's summary. A per-area Swedish card would add 23,475 files and minutes of rasterizing per deploy — don't add one without re-measuring that. Sweden's 71 FA25 regions have hub pages and its 265 kommuner in multi-kommun regions have kommun pages at the `/kunta/` routes (`scripts/prerender-hubs-countries.mjs`, §19; no ranking or comparison pages, no cards). Scripts about Finland alone (open data, the similar-areas mesh) read `region_properties.json`; ranges and aggregates read every country's file.
6. **DeSO polygons are cut at the shore** (`scripts/se/clip_deso_land.py`, OSM land polygons; run after `fetch_se_boundaries.py`, before `build_se_geojson.py`). SCB's own polygons follow municipal borders out to sea, so Sweden drew smooth blobs over the Baltic and its region outlines (also the always-on outline line layer in `Map.tsx`) ran out to the maritime border. Lakes stay, as in Paavo. Only display geometry: every area figure comes from SCB's tables.
7. **Country borders are strong only where they touch a country on the map** (`styleBaseBorders` in `src/utils/countryBorders.ts`, `dataCountries` in App). From zoom 5 the basemap tiles name each side (`adm0_l`/`adm0_r`, ISO alpha-3); **below zoom 5 OpenFreeMap's tiles carry no country codes**, so those zooms draw `src/data/country_borders.geojson` (Natural Earth, `scripts/fetch_country_borders.py`, `maxzoom: 5`) instead. A new country needs its ISO code in `src/utils/countries.ts` (`iso3`) and in that script's `COUNTRIES`.
8. **`city=se` / `city=fi,es` is the national view of one or more countries** (`RegionSelection.countries`, `parseCityParam`): `cityFilter` stays `'all'`, the region features, outline lines, legend scales and layer list are filtered to those countries (`dataCountries`), and `viewCountry` is set only when there is one. Picking a country in the region selector sets it; "show both", the "+" on a country or the add button adds one (`handleScope('fi,es')`), a chip's ✕ removes one; a region pick or World clears it, and so does naming every country.
   The World view (`city=all`) draws the regions; `areas=countries` draws each country whole.
   Without `areas` it opens as last picked on the device (`naapurustot-world-areas`).
   Country records are `region_aggregates.json` → `countries`, their shapes the `countries`
   object of `region_outlines.topojson`; their id is the country id (`isCountryId`), named with
   `placeKey`, and their `city` is the region prefix, which picks the colour scale. A link to a
   region and an embed without `areas` open on the regions, a link to a country on the countries.
9. **50 is the middle of whatever is compared** (`docs/CROSS_COUNTRY_SCORE.md`). Factors are
   measured with Finland's ranges: `getCountryRanges()` gives them in each country's units
   (`countries.<id>.shared`, `scripts/lib/shared-ranges.mjs`), the country's own figures rank its
   areas and Eurostat (`scripts/eurostat_levels.json`) sets its level. The composite is then
   centred on the typical resident of all countries, **frozen** in `scripts/score_reference.json`:
   `npm run build:score-reference` (by hand, not in `build:data`) gives a new country its sample,
   and only `-- --refresh` moves existing scores. `getCountryRanges(true)` is the "own country"
   comparison (`scope=country`, and always naapurustot.fi, `HOME_SCALE`): each country against
   itself, mapped by quantile onto Finland's distribution (`calibration`). So a Finnish area has
   two scores, one per site, and Finland's pages must be built with `loadCountryRanges(root, true)`.
   A factor a country has no source for drops out of its score. Balanced figures feed the index
   only, never a measured key.
   Canopy is the same Copernicus product as Finland's (`scripts/tcd_cdse.py`); crime is Brå's
   (`fetch_se_crime.py` + `fetch_se_districts.py`); accidents and noise are Trafikanalys's and
   EEA's (`fetch_se_kommun_layers.py`, `fetch_se_noise.py`).
10. **Two area sizes, and the larger one is the country.** The map opens on RegSO; DeSO is a switch
   (`areas=small`, `loadRegionData(id, true)`, `public/data/fine/<region>.topojson` fetched by plain
   path because 71 more hashed URLs would cost `BUDGET` ~2.5 kB). A RegSO made of one DeSO *is* that
   DeSO's record under its code, so only the 1,665 made of several have an `…R…` id. Aggregates,
   ranges, rankings, calibration and the index's cohort come from the larger set alone; DeSOs are
   scored against the same ranges. `region_search_index.json` marks DeSO-only rows `fine: 1`: they
   are offered in search only at that size, and a link or favourite naming one switches to it. The
   national views always show the larger areas.
11. **A RegSO figure is SCB's own RegSO figure, never an average of medians** (`build_se_regso.py`:
   what is summed, weighted or left out is in its header). `fetch_se_regso.py` reads the years
   `scb_deso.json` holds, not the newest: the two sizes share the map, and SCB had published a newer
   labour year. Refresh DeSO first, then RegSO, and run both builders.

### Norway (`scripts/no/`, `docs/NORWAY_EXPANSION.md`)

Everything under Sweden applies; what is Norway's own:

1. **Only population, income and households are the tract's own.** Education, tenure and house
   type are per city district in the four largest cities and per kommune elsewhere; work, prices,
   crime, accidents and the election per kommune. All of those are `is_proxy: true`.
2. **No `se_*` count pairs besides `se_land`.** `computeMetroAverages` then weights the rate by
   residents. A pair would also pool Norway's 20–66 employment into the 20–64 one that Finland
   and Sweden share. The elderly share is 67+ with its own scale and label.
3. **Sums are kept per country** (`abroad` in `computeMetroAverages`): a mixed selection shows
   the first country's definition, never a blend.
4. **Page generators take a country entry, not a file**: `PAGES` (`prerender-countries.mjs`),
   `HUBS` (`prerender-hubs-countries.mjs`), `BEST_COUNTRY` (`prerender-hubs.mjs`), and the build
   input's name in `scripts/lib/country-files.mjs`.
5. **Slugs fold `ø` and `æ`** in five copies of `slugify` (NFD leaves both alone, so "Bodø"
   would become `bod`). Change them together.

### The Netherlands (`scripts/nl/`, `docs/NETHERLANDS_EXPANSION.md`)

Everything under Sweden and Norway applies; what is the Netherlands' own:

1. **The division is CBS's of 2023**, the last year with income, education and work filled in. Crime
   comes on the 2026 division and is assigned to the 2023 wijken by area (95 %); a new year of
   crime data keeps that rule rather than matching codes, which are reused.
2. **Crime and accident rates are null under 500 residents** (ports, estates), never a huge rate.
3. **The basemap tiles call the Dutch land border disputed** (`claimed_by: NL`, no side named) and
   the light style drops such lines. `countryBorders.ts` handles it; keep the `claimed_by` case.
4. **`house_price_change_se` is shared by key only**: detached houses in Sweden, every home sold in
   the Netherlands, hence its own label and stops.

### Ireland (`scripts/ie/`, `docs/IRELAND_EXPANSION.md`)

Everything under the other countries applies; what is Ireland's own:

1. **`household_income_eur` and `home_value_eur` are shared with the Netherlands by key only:** a
   median, not size-adjusted, and a sale price. Own stops and notes keep them apart.
2. **Crime reaches a division through where its residents live** in the Garda station areas of 2013;
   the station names are paired by hand in `ALIAS`. Prices and new homes are per local electoral area.
3. **Stops are the timetable's** (`fetch_ie_layers.py stops`), because OpenStreetMap lacks a third.
4. **Ireland's safety level in the index is too kind** (Eurostat's deaths by assault, about a third of
   what the police record): known, documented, and kept for the sake of one method.

### The United Kingdom (`scripts/uk/`, `docs/UK_EXPANSION.md`)

Everything under the other countries applies; what is the United Kingdom's own:

1. **Four nations, three censuses, three police systems.** Before using a source, check that it
   covers Scotland and Northern Ireland; what is missing there stays null, never zero.
2. **The index's safety reads `violent_crime_balanced`,** which evens out how the police systems count
   (England records twice Scotland's violence at the same homicide rate). Never show it.
3. **Eurostat stops at 2018–2019,** so `fetch_eurostat.py` sets the UK's level as Finland's current one
   times the last common ratio. Don't add a UK figure from another year to the table by hand.
4. **Money is `£` before the number** (`fmt: 'gbp'`, `unit: '£'` in the page generators).
5. **Northern Ireland's areas are Super Data Zones,** about a quarter of an MSOA's residents.

### Spain (`scripts/es/`, `docs/SPAIN_EXPANSION.md`)

Everything under the other countries applies; what is Spain's own:

1. **Areas of towns are sums of INE's census sections,** which are redrawn every year: a year's sections
   are placed by that year's own boundaries, and never leave their municipality.
2. **Crime is the municipality's over 20,000 residents, else the rest of its province's.** The rest of
   a province is the province minus those towns; never give a small municipality the province's own figure.
3. **The ministry's election site is behind a bot check,** not worked around; `mapaelectoral.es` is the source.
4. **The Canary Islands have no air or canopy figure** (`mainland()` in `fetch_es_layers.py`), never zero.
5. **No light pollution** in Spain or France until `light` is run with a valid Earthdata token.

### France (`scripts/fr/`, `docs/FRANCE_EXPANSION.md`)

Everything under the other countries applies; what is France's own:

1. **Two units:** INSEE's districts where it divides the commune, postal codes elsewhere. Corsica's codes
   hold a letter (`FR2A004`).
2. **`property_price_sqm` and `rental_price_sqm` are shared with Finland by key only:** houses and flats
   together, and advertised rents with charges per commune. So price to rent and rental yield are
   never estimated abroad (`spatialEstimate.ts`).
3. **Alsace and Moselle have no sale prices** (a land register of their own). Don't fill them.
4. **Municipality pages only from two areas up** (`minMuniAreas` in `HUBS`, Spain too): most communes are
   one area, and its own page says it all.

### Where residents come from (`scripts/fetch_origin.py`, `ORIGIN_LAYERS`)

Four layers: Europe, outside Europe, Asia, Africa. The United Kingdom's come from its censuses
(`scripts/uk/`), birth country, all four, Türkiye in Europe. `fetch_origin.py` (network, NOT in
`build:data`) writes `scripts/origin.json`; `apply_origin.py` patches the five build inputs.

- It is background country (Finland, Norway, the Netherlands) or birth country (Sweden), never ethnicity: no
  country here records that. Don't call it ethnicity in the interface.
- Finland's is the municipality's figure; no city publishes origin by district (Helsinki's
  district tables only split Finnish, Swedish and other languages). Sweden's and the
  Netherlands' (CBS, one parent is enough) are the area's own.
- **Sweden and the Netherlands have no Asia or Africa.** CBS's wijk table stops at outside Europe;
  Sweden's could only be summed from a kommun table that
  hides small countries, up to 3.2 points short (numbers in the script's header).
- Türkiye is Europe in Finland's and Sweden's figures, Asia in Norway's and the Netherlands':
  each publisher's own.
- Never an input to the index, similar areas, the wizard or the assistant.
- The profile's Alue tab lists the most common single countries (`OriginCard.tsx`,
  `src/data/origin_countries.json`, same script): Finland and Norway, the municipality's figures,
  10 people or more. `Intl.DisplayNames` turns `SU` into Russia and `YU` into Serbia, so former
  states take their names from `explorer.land_*`.

### Adding a new data layer

1. Add the `LayerId` and a `LayerConfig` to `LAYERS` in `src/utils/colorScales.ts`
2. Add the layer to a group in `LAYER_GROUPS` (`src/components/LayerSelector.tsx`)
3. Add metric metadata in `src/utils/metrics.ts` (`NeighborhoodProperties`, and `METRIC_DEFS` if it needs weighted averaging)
4. Register the source in `src/data/data_sources.json` **and** its vintage in `scripts/provenance.json` — validation fails if they diverge
5. Add labels to **all three** locale files (`fi.json`, `en.json`, `sv.json`) — the key-parity test fails CI otherwise
6. Include the data in `public/data/metro_neighborhoods.geojson` (via `scripts/prepare_data.py`)
7. Rebuild the app artifacts with `npm run build:data`; re-baseline `validate_data.py` if coverage changed intentionally
