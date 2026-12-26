#!/usr/bin/env node
/**
 * Single source of truth for the gzipped app-JS bundle budget (IN-1).
 *
 * Called by BOTH `.github/workflows/ci.yml` and `.github/workflows/auto-merge.yml`
 * so the budget constant and the measurement logic live in exactly one place —
 * before this, the two workflows carried independent copies of the 280,000-byte
 * check that could silently drift apart.
 *
 * It sums the gzipped size of every app JS chunk in dist/assets EXCEPT maplibre-*
 * (the irreducible third-party map renderer, the only excluded chunk). Lazy
 * chunks are included — lazy-loading does NOT exempt code from the budget.
 *
 * Side effects:
 *   - Writes `bundle-size.json` ({ js, css, total }) for baseline caching and
 *     cross-job forwarding (auto-merge saves it as the new main baseline).
 *   - If GITHUB_STEP_SUMMARY is set, appends a per-chunk table plus, when a
 *     `base-bundle-size.json` (restored from the main cache) is present, the
 *     exact gzip delta of this branch vs main.
 *   - Exits non-zero (with a ::error:: annotation) when the budget is exceeded.
 */
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';

// Budget history: 160KB → 210KB (react-router-dom + @turf/union + auth/profile)
// → 235KB (first FEATURE_ROADMAP batch) → 256000 B (second) → 280000 B (third
// batch: 36-item roadmap completion + UX-review batch) → 282000 B (2026-06-11:
// the 2026-06-10 roadmap added three new map layers — radon, morbidity, flood —
// plus the transit-reachability grid and next-steps links, exhausting the 280 KB
// budget; raised to land the last roadmap items, mirroring 256→280) → 287000 B
// (2026-06-11: implemented all 44 remaining docs/UX_REVIEW.md findings — focus
// traps, ARIA names, a non-blocking region-switch progress bar, address-search
// region resolution, a signed-out favorites surface, a unified toast stack,
// language auto-detection, a touch peek bar, reduced-motion sheets, and more —
// adding ~4.4 KB of genuine UI logic + the bundled fi.json strings; data stays
// out of JS, so the heavy assets are unaffected) → 291000 B (2026-06-15: roadmap
// Batch 2 centerpiece — the kaavat & hankkeet map overlay (CF-2: usePlanningData
// + Map overlay/popup + PlanningControls + URL flag), the in-panel planning list
// (CF-3), and the expanded similarity picker (QW-3), ~3.2 KB of UI + bundled
// fi.json labels. Batch 1 first freed ~2 KB via the fi-extra split + orphan
// prune; this raise covers the remaining overflow. All planning DATA stays a
// lazy static shard — zero bundle bytes.
// → 295000 B (2026-06-16: implemented the 2026-06-13 docs/UX_REVIEW.md — 55 of 56
// findings, all but the lone Manual-Setup payment item DX-3. Adds ~3.4 KB of genuine
// UI logic + bundled fi.json strings: the all-Finland favorites/shortlist/filter/wizard
// scope fixes (ES-1, DT-1/DT-2, LP-1), search Enter/recents/address-error handling
// (SN-1/SN-3/ER-1/LP-4), shared-device logout reset (AC-2), responsive split view +
// touch readout (MO-1), an auth show-password toggle, a shortcuts on/off toggle, an
// embed attribution line, ARIA/role corrections, and ~25 trilingual copy/key edits.
// A few stale findings (AY-6 skip link, ON-4 dead key) were already shipped.
//
// Measurement basis: this sums Node `zlib.gzipSync` lengths — the honest gzip
// payload, with no embedded filename/mtime header. The previous inline shell
// gate used `find … -exec gzip -c`, whose per-file FNAME+MTIME headers inflated
// the total by ~2 KB across the ~108 chunks. So the number printed here reads
// ~2 KB BELOW the old gate at the same real bundle; the 280000 B budget is
// unchanged, which means ~2 KB more genuine headroom than the old method showed.
// → 297000 B (2026-06-25: top-3 impact batch. (1) National filtering on the default
// ?city=all view — App opt-in national load on first filter + FilterPanel ranks the
// full 3,018-area set with national-aware banner copy; (3) accent-insensitive +
// municipality-aware search — a shared fold() factored out of slug.ts applied to a
// pre-folded index plus a `muni` predicate. ~0.3 KB of genuine UI/predicate logic over
// the prior ~0.3 KB headroom. The SEO half of the batch (municipality hub pages,
// keyword-rich profile titles) is all build-time HTML — zero bundle bytes.
// → 300000 B (2026-06-26: "Fit for you" persistent match score + bare ?pno= deep-link
// region routing. The score reuses the wizard's per-area scorer, extracted into a
// shared, pure utils/fitScore.ts (region ranges for the wizard, stable national ranges
// for the badge), surfaced as a small FitForYouBadge on the panel header, the profile
// page hero, and a comparison row. ~2.5 KB of genuine UI/scoring logic + 4 bundled
// fi.json `fit.*` strings. The deep-link routing is pure App.tsx control flow (no
// payload) and is itself a perf win — bare ?pno= now loads a ~355 KB region file
// instead of the 10.6 MB national set.
// → 301500 B (2026-06-27: profile→app conversion + layer-honesty batch. (1) Profile-page
// mobile sticky CTA bar (Explore-on-map + Fit finder deep-links) + one-tap local Save
// (reuses useFavorites; merges to the cloud on next sign-in); (2) pre-click coverage /
// proxy / staleness signals on every LayerSelector row (reuses getCoveragePct / isProxy /
// vintageFreshness — 4 bundled fi.json `layer_signal.*` strings). ~1.5 KB of genuine UI
// over the prior ~2.4 KB headroom. The third feature — a cross-region "similar areas
// elsewhere" link mesh + isSimilarTo JSON-LD on the 9k profile pages — is computed in
// prerender.mjs at build time, so it adds ZERO bundle bytes.
// → 303000 B (2026-06-29: funnel-impact batch. Item 2 "Finder front door" is the
// designated bumper: a standing header CTA opening the wizard, one-tap intent presets
// in the wizard's first step, an onboarding terminus that drops the user into the finder
// (new OnboardingTour finder step + onLaunchFinder), and ~10 bundled fi.json strings.
// Also +~0.1 KB from the requestIdleCallback search-index defer (cold-load HM). The SEO
// prerender mesh (muni rankings + X-vs-Y) and the topojson shrink / mobile-attribution
// fixes are all build-time / data / CSS → ZERO bundle bytes.)
// → 313000 B (2026-07-07: code-split the App shell off the entry chunk (src/main.tsx
// makes App a lazy import; a vite.config injectHomePreloads plugin re-adds the home-route
// App + maplibre preloads, which prerender.mjs strips from the ~9,000 cloned profile /
// sources / privacy pages). This drops the entry from ~85 KB to ~20 KB gzipped and removes
// maplibre's modulepreload + render-blocking CSS from every profile page — a large win on
// the primary organic-landing surface. It is NOT new code: the App shell + its ~15 formerly
// entry-inlined dependencies simply relocate into an App chunk plus shared chunks. That
// finer-grained splitting costs ~7.2 KB of gzip fragmentation overhead (many small chunks
// compress worse than one large one; Rolldown exposes no minChunkSize knob to reclaim it),
// which the summed-all-chunks budget counts. The trade — +7 KB to the total (borne mostly
// by map-route users, who load it lazily anyway) for -65 KB on the profile critical path —
// is strongly net-positive for the SEO surface. Headroom set to ~2.7 KB.
// CF-3 (this batch's designated bumper): +1 KB for the multi-series comparison
// radar + mobile chart parity + winner synthesis, plus the batch's UX-review
// fixes (search municipality labels, filterable region list, sync/session
// recovery, tour keyboard handling). Headroom restored to ~1.2 KB.
// Payload batch (2026-07-27, this batch's designated bumper): +2 KB for the
// columnar decoder (src/utils/columnar.ts, used by both the all-Finland
// properties fetch and every region TopoJSON) and the DPR-aware basemap URL
// helper. Both BUY payload far larger than they cost: region_properties.json
// drops 1,095,405 B gzipped (-52.4 %), the 69 region TopoJSONs drop 935,444 B
// gzipped (-23.2 %, and -33 % on helsinki_metro), and a DPR-1 screen fetches
// 776,271 B fewer basemap tiles on the landing view. Those are ?url assets and
// tiles, so none of it shows up here — this gate only ever sees the cost side
// of a payload optimisation, which is worth remembering before refusing a bump.
// Password reset (2026-08-04): +4 KB for a feature that did not exist at all —
// the /uusi-salasana page chunk, the forgot-password branch of AuthModal, the
// recovery-email editor in UserMenu, and their fi.json strings. The page chunk is
// lazy but still counted (this gate deliberately includes lazy chunks), and it
// cannot be avoided: the link needs a real route rather than a query param on `/`,
// and the page is prerendered so it answers 200 + noindex instead of the SPA
// fallback's 404 + `index, follow` (see scripts/prerender.mjs).
// Services honesty (2026-08-05): +1 KB. The polarity merge landed at 324,801 —
// 199 B of headroom, which is below the noise floor for an unrelated change and
// would have made the next branch fail the gate for no reason of its own. This
// batch itself costs ~100 B (a two-significant-figure number format for service
// densities, which now span 0.0001-237/km² instead of being rounded to one
// decimal); the rest restores headroom to ~1.2 KB.
// Supporter tier (2026-08-19): +4 KB for a feature that did not exist at all — the
// Stripe supporter subscription. SupporterModal (the pitch / manage / activating
// states + Checkout+portal redirect), the supporter row and badge in UserMenu, the
// two api.ts billing calls, useAuth.refresh, App's return-from-Checkout handling, and
// their 22 fi.json strings in the always-loaded i18n chunk. The modal is lazy but,
// like the password-reset page chunk above, still counted — and cannot be exempted:
// it is reached from the map app's header, not from /live/. It pushed the measured
// total past the old 321,000 budget (a few hundred bytes of headroom) to 323,482 — so
// ~2.5-3 KB of genuine feature; headroom set to ~1.5 KB (above the noise floor, per the
// Services-honesty note) rather than to a hair.
// → 326000 B (2026-08-22: the Bitcoin/Lightning half of the supporter tier reaches the
// UI. SupporterModal gains a prepaid-plan block (the getLightningPlans fetch + a redirect
// button per configured plan) and an honest "PRO until" vs "Renews" split driven by the
// server's new supporterRenews flag; api.ts gets ApiUser.supporterRenews + the two ln
// calls; plus 5 fi.json strings in the always-loaded i18n chunk. Measured 323,967 →
// 324,470 — only ~503 B, since the redirect-to-hosted-invoice model needs no QR/BOLT11
// library in the bundle (the server hands back a hosted URL, exactly like Stripe). Bumped
// 1 KB to restore headroom to ~1.5 KB, per the Services-honesty note — 530 B is a hair.)
// → 329500 B (2026-08-27: AI housing assistant (AS-1) — a feature that did not exist at
// all. The lazy AssistantPanel chunk (free-text box → filter proposal + explanation), the
// assistCatalog builder, the api.ts `assist` call + its types + error keys, the "Ask AI"
// item in ToolsDropdown, App's open/apply wiring, and 19 fi.json strings in the
// always-loaded i18n chunk. The panel is lazy but still counted (this gate deliberately
// includes lazy chunks) and cannot be exempted — it is reached from the map header, not
// from /live/. Measured baseline 324,490 → 327,749, i.e. ~3.26 KB of genuine feature;
// headroom set to ~1.75 KB, per the Services-honesty note.)
// → 331500 B (2026-09-24: region switching + multi-region postal view — a feature that
// did not exist at all. A tap on a neighbouring seutukunta in a region view offers
// "switch / show both"; several regions' postal areas can share one map (`city=a,b`).
// utils/regionSet.ts (selection reducer, URL list codec, union viewport, merge +
// per-region averages), utils/regionHit.ts (the outline loader moved out of Map.tsx
// plus a synchronous point-in-region test — chosen over a hit-test fill layer so the
// map style is untouched), the RegionSwitch prompt + chips, a per-row "+" in the mobile
// region list, App's wiring (load-before-commit add, remove, per-region "vs. seutu"
// baselines, Escape/Back, bottom-slot placement) and 7 fi.json strings. Measured
// 327,203 → 329,961, i.e. ~2.8 KB of genuine feature (incl. its review fixes: the
// desktop keyboard add path, concurrent adds, prompt lifetime, focus handling);
// headroom restored to ~1.5 KB, per the Services-honesty note.)
// → 333000 B (2026-10-27: owner's call after the headroom had run down to 121 B on
// toolchain codegen alone (vite 8.1.6 / rolldown 1.1.5, react-router 7.18.4 — no app
// change). This batch: the onboarding card sits beside a tall anchor instead of under
// the fold (+42), the footer drops its spelled-out source list (−9), and the basemap
// credit comes from one shared helper that matches OpenFreeMap's TileJSON string (so
// MapLibre shows it once) and folds the compact control to its (i) after five seconds
// (+114). Measured 331,379 → 331,526; headroom restored to ~1.5 KB, per the
// Services-honesty note. The site moving from GitHub Pages to the droplet changes
// nothing here: this caps what a visitor's device downloads and parses, not hosting.)
// (Same day, no bump: country-generic area ids for the Sweden expansion — utils/areaId.ts
// replaces the 5-digit postal-code checks in the URL codec, slugs, shortlist, notes,
// home reference and search. Measured 331,526 → 331,640, headroom 1,360.)
// → 341500 B (2026-10-27: all of Sweden — a second country on the map, owner's call to
// raise the budget for it (docs/SWEDEN_EXPANSION.md, Q3). The 71 FA25 regions as compact
// tuples (utils/regionsSe.ts, 1.9 KB gz — centres, zooms and municipality codes left out,
// -1.4 KB), their names and SCB's definition notes in the bundled fi.json (~1.9 KB), 71 more
// hashed region-file URLs in dataLoader's eager glob (~1.5 KB), the registry's countries.se
// block, and the per-country plumbing (layerInCountry / stopsSe, the Swedish panel rows,
// the Swedish branch of computeMetroAverages). Measured 331,640 → 339,928; headroom
// restored to ~1.5 KB, per the Services-honesty note.)
// → 343000 B (2026-10-28: Sweden's next four layers, by Q3's rule — tree canopy
// (Copernicus TCD 2018, same product as Finland's), EV charging (OSM), single-person
// households and building age (SCB): four more ids in the Swedish layer set and panel
// rows, two stopsSe ladders, and the building-age definition note in the bundled fi.json.
// Measured 341,358 → 341,605; headroom restored to ~1.4 KB.)
// → 344300 B (2026-10-29: Sweden's election layers, by Q3's rule — turnout, party
// diversity and political lean on the shared keys, plus eight Riksdag-party layers
// (a `seParty` factory over single-hue ramps now shared with Finland's party layers),
// their labels and three definition notes in the bundled fi.json, the panel/profile
// voting rows, and the legend reading the shown country's source entry. Measured
// 341,598 → 342,799; headroom restored to ~1.5 KB.)
// → 345500 B (2026-10-29: the rest of Sweden's missing-layer list, by Q3's rule — rent and
// detached-house prices as Sweden-only SEK layers, broadband / accidents / noise on the
// shared keys (two stopsSe ladders), their five definition notes in the bundled fi.json,
// the panel/profile rows. Measured 342,799 → 343,969; headroom restored to ~1.5 KB.)
// → 346700 B (2026-10-29: seven more Swedish layers, by Q3's rule — new buildings, school
// grade points, ohälsotal, pensioners 65-74 and planning reserve as Sweden-only layers,
// job self-sufficiency and mean age on the shared keys (two stopsSe ladders), seven notes
// in the bundled fi.json, the panel/profile rows. Measured 343,969 → 345,162; headroom
// restored to ~1.5 KB.)
// → 350500 B (2026-10-30: the "Send feedback" form, by the owner's call — a lazy
// FeedbackModal chunk (1.7 kB), Turnstile split out of AuthModal into a chunk the two
// share, and the form's strings in the bundled fi.json. Measured 346,474 → 349,002;
// headroom restored to ~1.5 KB.)
// (2026-11-03, budget unchanged: the bundled fi.json's note.* and metric_explanation.*
// prose — 144 keys, the "definition notes in the bundled fi.json" several entries above
// paid for — moved to fi-detail.json, a ?url asset fetched at startup. Measured
// 349,371 → 342,551, headroom 1,129 → 7,949. Put new notes there, not in fi.json.)
// (2026-11-03, budget unchanged: the country registry, src/utils/countries.ts — per-country
// tables in place of stopsSe / labelKeySe / propertiesSe. Measured 342,551 → 342,982.)
// → 351000 B (2026-12-20: the profile page's six-tab area explorer. Its own code is on
// EXPLORER_BUDGET, but it reuses the area panel's school-catchment card and the planning
// hooks rather than duplicating them, and a module shared with the map is split into a
// chunk of its own that stays here: SchoolCatchmentCard became a 1.8 kB chunk while the
// panel chunk shrank 1.2 kB, and usePlanningData's chunk took the manifest. Measured
// 349,592 → ~350,600; map visitors already downloaded every one of those modules, the
// extra is the chunk boundary.)
// → 359300 B (2026-12-25: Norway, by Q3's rule — 85 regions' names, bounds and data-file URLs,
// a third column in the per-country tables (stops, labels, quality-factor properties, source
// registry, ranges) and its two money layers in kroner. Measured 350,290 → 357,816, +7,526;
// Sweden's same step cost 8,288. Norwegian area data stays out of JS.)
// → 360700 B (2026-12-26: one quality scale for every country and the own-country
// comparison: a second set of ranges per country, the three-way switch, its strings).
// (2026-12-26, budget unchanged: the other countries' region tables left the bundle for
// public/data/region_tables/, fetched before the map starts (src/utils/regionTables.ts).
// Measured 360,334 → 356,078.)
const BUDGET = 360_700;
const ASSETS_DIR = 'dist/assets';

// Second budget: the /live/ realtime sub-app.
//
// Matched by the `LivePage-` chunk prefix, which is Rolldown's NATURAL name for
// the route's lazy chunk — deliberately not a manualChunks group. Grouping
// src/live/* explicitly was tried first and backfired twice: the named group
// swallowed the `maplibre` chunk (LivePage statically imported it, so the whole
// ~1 MB renderer moved inside and the map route began importing /live/ to get
// it), and it then acted as a magnet for shared modules, understating the map
// budget by ~21 KB. Left alone, Rolldown folds every module that ONLY the live
// route reaches — sun, shadows, feeds, the sidebar — into this one chunk, which
// is exactly the set this budget should cover.
//
// If a future live-only module gets split into its own chunk it will be named
// after itself and counted against the map budget instead. That is the safe
// direction: it over-reports the map surface and fails loudly, rather than
// quietly exempting code from every budget.
//
// Why a separate number rather than one raised total. The budget above exists to
// protect the MAP's critical path, and its governing rule — "lazy chunks are
// included; lazy-loading does not exempt code" — was written when every chunk was
// map-adjacent, so any new chunk really did threaten the map's load. /live/ breaks
// that assumption: it is a different route with its own entry, and the map never
// imports it, so a kilobyte there costs a map visitor nothing.
//
// The two honest alternatives were to keep bumping a total that no longer means
// "what the map loads", or to emit the live chunks somewhere this gate does not
// look (`readdirSync` is non-recursive, so `dist/live/assets/` would sail past
// unmeasured) — which is not a budget, it is an evasion. Measuring both surfaces
// separately keeps every byte counted while letting each number mean something.
//
// The split is enforced by reachability, not by naming: Rolldown only folds a
// module in here when the live route is its ONLY importer. Anything /live/ shares
// with the map — i18n, utils, react, maplibre — stays in the shared chunks and
// keeps counting against BUDGET, so this cannot be used to smuggle map code out
// of the main allowance.
//
// Measured at 5,661 B on introduction (sun engine, shadow geometry, feed registry,
// sidebar, page). Set with room for the feeds the registry already lists.
// → 28,000 B (2026-08-12: the page's clock became the PAGE'S rather than the
// sun's. Adds the shademap-style bottom bar (a twilight ribbon sampled from the
// real solar altitude, a draggable role=slider playhead, date stepping,
// playback), time travel for every feed that can honestly follow it (FMI's
// archive behind an `endtime`, a session-recorded train buffer, validity-window
// filtering for road announcements), and a click-through detail panel with the
// per-train timetable and measured track. Measured 16,428 → 22,976 B, ~6.5 kB
// of genuine feature. The remaining 1 kB of headroom is below the noise floor
// for an unrelated change — the same reason the map budget was moved off 199 B
// — and the registry still lists two unwired feeds this budget exists to hold,
// so headroom is restored to ~5 kB rather than to a hair. Every byte here is
// reached only by /live/; the map route never imports it.
// → 34,000 B (2026-08-17: located lightning, the page's fifth measured feed and
// the first whose data is EVENTS rather than the state of a station — FMI's
// national detection network read from the coverage encoding, held as a day and
// drawn as a trailing half-hour window, with a clickable per-flash panel. Plus a
// batch of /live/ corrections: `sunTimes` asked for the day rather than for the
// instant, day-failure split from poll-failure across all three measured feeds,
// announcements culled on their whole extent rather than on their first vertex,
// the recorded-train span reported as contiguous runs, the ARIA slider's missing
// vertical arrows, a focus ring on the date control, and the mobile layout —
// `h-dvh` and a sidebar that overlays rather than eating two thirds of a phone.
//
// Measured 26,975 → 29,103 B, ~2.1 kB, of which the whole lightning feed is
// ~1.7 kB. Headroom is set to ~4.9 kB for exactly the reason the previous bump
// gives: the registry still lists two unwired feeds this budget exists to hold,
// and a hair's headroom fails the next branch for no reason of its own.
// → 40,000 B (2026-08-19: live vessel positions, the page's sixth measured feed
// and its first at sea — Fintraffic's national AIS network read as ~1,000 hulls,
// drawn as bow triangles pointed along each vessel's own course over ground,
// with a recorded-history buffer for the time slider and a clickable per-vessel
// panel joined to the ship register (name, type, destination, draught). The
// snapshot ring that trains and ships now share was lifted into positionBuffer.ts.
//
// Measured 33,306 → 34,904 B, ~1.6 kB, the whole of it the ships feed. Headroom
// restored to ~5.1 kB on the same principle as every bump above: the registry
// still lists two unwired feeds this budget exists to hold, and a hair's headroom
// fails the next branch for no reason of its own.
// → 42,000 B (2026-10-09: theoretical clear-sky UV — a computed wash of the
// UV index the sun's geometry alone delivers, sampled on the twilight lattice,
// plus a worldwide city search (Open-Meteo geocoder) whose readout gives the
// chosen place's index now, its solar-noon peak and the whole-day dose; see
// uvTheory.ts / UvTheoryRow.tsx. Measured 38,216 → 39,714 B, ~1.5 kB, the whole
// of it this feature. Headroom restored to ~2.3 kB on the same principle.)
// → 46,500 B (2026-10-09: /live/uv/, the theoretical-UV year view — a second
// route on the /live/ surface: band map, day-of-year slider + date picker, ozone
// slider and a city comparison table. Its own chunk (`UvPage-`, ~4.4 kB) plus the
// sun/uvTheory chunk it shares with /live/ (~1.8 kB, previously folded into
// LivePage-). This sum now spans two routes that never load together, so it
// overstates either page's cost; measured 39,714 → ~44,500 B, headroom ~2 kB.)
// → 49,000 B (2026-10-09: /live/uv/ redesign — card layout, headline stats,
// WHO band labels and UV pills in the table, month ruler under the slider, an
// FI/EN/SV switch, a Today button, and click-a-map-point-to-add with an
// OpenStreetMap Nominatim reverse lookup for the point's name. Measured
// 44,596 → ~46,800 B, all of it in the UvPage- chunk /live/ never loads.)
// → 51,500 B (2026-11-03: beach water temperature — Forum Virium's Uiras
// sensors, a recorded live layer (watertemp.ts) plus the panel's SVG history
// chart with 7-day / 30-day / 2-year spans, hover and arrow-key readout and the
// page clock drawn on it (WaterChart.tsx). Measured 46,929 → 49,623 B, ~2.7 kB,
// the whole of it this feed. Headroom restored to ~1.9 kB. Sensoripaja's Espoo
// beaches then joined the same feed: 49,623 → 50,434 B, headroom ~1.1 kB.)
const LIVE_BUDGET = 51_500;

// The profile page's area explorer (src/components/profile/AreaExplorer.tsx): a lazy
// chunk only a profile visitor downloads, so like /live/ it has a surface of its own
// rather than spending the map's critical-path budget. Same reachability rule: a module
// it shares with the map is split into a shared chunk and stays on BUDGET. Created
// 2026-12-20 at 3,384 B (noise + coming-projects layers, 2D / 3D, neighbour links),
// sized to hold the next two layers it is planned to take (services, sun) without
// re-litigating the budget for each — the principle the /live/ budget runs on.
// → 20,000 B (2026-12-20: all six tabs — Alue, Palvelut, Tulossa (Ryhti permits + plans),
// Ympäristö (noise + flood at the point), Reitti (Digitransit), Aurinko (sun path and
// building shadows): 13,211 B of its own. The /live/ modules it now shares — `sun-`
// (src/utils/sun.ts) and `buildingShards-` (buildingShards.ts + shadows.ts) — split out of
// the /live/ chunks into chunks of their own; they are counted HERE, once, because the
// explorer is what split them, which keeps the /live/ budget's headroom for its next feed.
// If either is renamed it falls to the map budget, which fails loudly.)
// → 24,000 B (2026-12-21: 22,978 measured after the header search — areas, postal codes,
// addresses — the school catchment on the map, the nearby-area comparison and the
// switchable, cheaper shadow redraw; only a profile visitor downloads any of it.)
// → 28,000 B (2026-12-22: the homes-for-sale pilot, a lazy tab. `ListingsTab-`
// loads in Kallio alone, when the tab is opened; `listings-` is what it and the explorer
// share — the API calls and the explorer's own helpers (shared.tsx, geo.ts, mapUtil.ts),
// bytes that were in `AreaExplorer-` before. The map imports neither. Measured 26,293.)
// → 38,000 B (2026-12-22: the Aurinko tab's shadows moved to the GPU and take every
// building, tree and hill in. `shadeWorker-` (7,468 B) is its web worker, which carries its
// own vector-tile reader and starts only when shadows are switched on.
// `buildingShards-` folded back into /live/, its only user again. The changeable radius is ~0.4 kB of it. Measured 36,154.)
// → 44,000 B (2026-12-22: the shadow layer draws the buildings too, walls and roofs that take
// shade, in 2D and 3D: their shaders, and earcut in the worker to cut roofs into triangles.
// Measured 42,185, with the homes tab's filters and photo card.)
// → 46,500 B (2026-12-22: the rental-yield calculator and the area reviews, two cards in the
// Alue tab. Measured 45,201.)
// → 54,000 B (2026-12-26: seven Helsinki-only cards from kartta.hel.fi. They are a lazy chunk,
// `HelsinkiCards-` (6,465 B), that only a profile in Helsinki downloads; sharing the explorer's
// helpers with it split those into `mapUtil-` and `env-`, which nothing outside the explorer
// imports, so all three are counted here. Measured 52,573; the map's BUDGET did not move.)
// → 55,000 B (2026-12-26: half-star area reviews. Measured 54,015.)
const EXPLORER_BUDGET = 55_000;
const EXPLORER_SHARED = ['sun-', 'shadeWorker-', 'ListingsTab-', 'listings-', 'HelsinkiCards-', 'mapUtil-', 'env-'];
const isExplorer = (f) => f.startsWith('AreaExplorer-') || EXPLORER_SHARED.some((p) => f.startsWith(p));

// /visa/, Naapurustovisa (src/quiz/): a route of its own that the map never imports, so
// it gets a surface of its own like /live/ and the explorer. `QuizPage-` is the page and
// question generator, `QuizMap-` its little map (maplibre itself stays excluded, as
// everywhere). Same reachability rule: what it shares with the map — basemap, theme,
// router — is split into shared chunks and stays on BUDGET. Created 2026-12-20 at
// 14,461 B (page, generator, 35 hand-checked facts, map), with room for the next batch of
// facts and question types — most of this chunk is Finnish question text. The data
// itself is two ?url JSON assets (quiz_areas / quiz_shapes), outside every JS budget.
// (Raised from 18,000 on 2026-12-22, measured 18,697 B: questions about whole seutukunnat
// and all of Finland. Only a quiz player downloads it; the words are in the locale files.)
// (Raised from 19,500 on 2026-12-22, measured 20,169 B: frozen daily games, a daily that
// survives a reload, a friend's score to beat, how others answered, reopening the answers.)
// (Raised from 21,000 on 2026-12-22, measured 21,629 B: answers set beside the region's and
// Finland's figures, the slider's points hill, earlier daily quizzes, your-own-region game.)
const QUIZ_BUDGET = 22_500;
const isQuiz = (f) => f.startsWith('QuizPage-') || f.startsWith('QuizMap-');

const fmtKB = (b) => (b / 1024).toFixed(2);

const allFiles = readdirSync(ASSETS_DIR);
// `UvPage-` is /live/uv/, the theoretical-UV year view: a route of its own that
// only its own URL reaches, so it belongs to the /live/ surface, not the map's.
// `uvTheory-` is the chunk Rolldown splits out for what those two routes share
// (src/utils/sun.ts + src/live/uvTheory.ts) — reached by nothing on the map. If it
// is ever renamed it falls back to the map budget, which fails loudly.
const LIVE_PREFIXES = ['LivePage-', 'UvPage-', 'uvTheory-'];
const isLive = (f) => LIVE_PREFIXES.some((p) => f.startsWith(p));
const jsFiles = allFiles.filter((f) => f.endsWith('.js') && !f.startsWith('maplibre-'));

let jsTotal = 0;
let liveTotal = 0;
let explorerTotal = 0;
const explorerRows = [];
let quizTotal = 0;
const quizRows = [];
const rows = [];
const liveRows = [];
for (const f of jsFiles) {
  const gz = gzipSync(readFileSync(join(ASSETS_DIR, f))).length;
  if (isQuiz(f)) {
    quizTotal += gz;
    quizRows.push({ name: f, gz });
  } else if (isExplorer(f)) {
    explorerTotal += gz;
    explorerRows.push({ name: f, gz });
  } else if (isLive(f)) {
    liveTotal += gz;
    liveRows.push({ name: f, gz });
  } else {
    jsTotal += gz;
    rows.push({ name: f, gz });
  }
}
rows.sort((a, b) => b.gz - a.gz);
liveRows.sort((a, b) => b.gz - a.gz);

let cssTotal = 0;
for (const f of allFiles.filter((f) => f.endsWith('.css'))) {
  cssTotal += gzipSync(readFileSync(join(ASSETS_DIR, f))).length;
}

const headroom = BUDGET - jsTotal;
const liveHeadroom = LIVE_BUDGET - liveTotal;
const explorerHeadroom = EXPLORER_BUDGET - explorerTotal;
const quizHeadroom = QUIZ_BUDGET - quizTotal;
console.log(
  `Map-route JS excluding maplibre and live (gzipped): ${jsTotal} bytes ` +
    `(budget ${BUDGET}, headroom ${headroom})`,
);
console.log(
  `/live/ sub-app JS (gzipped): ${liveTotal} bytes ` +
    `(budget ${LIVE_BUDGET}, headroom ${liveHeadroom})`,
);
console.log(
  `Profile area explorer JS (gzipped): ${explorerTotal} bytes ` +
    `(budget ${EXPLORER_BUDGET}, headroom ${explorerHeadroom})`,
);
console.log(
  `Quiz (/visa/) JS (gzipped): ${quizTotal} bytes ` +
    `(budget ${QUIZ_BUDGET}, headroom ${quizHeadroom})`,
);

writeFileSync(
  'bundle-size.json',
  JSON.stringify({ js: jsTotal, live: liveTotal, explorer: explorerTotal, quiz: quizTotal, css: cssTotal, total: jsTotal + liveTotal + explorerTotal + quizTotal + cssTotal }) + '\n',
);

const summaryPath = process.env.GITHUB_STEP_SUMMARY;
if (summaryPath) {
  let base = null;
  if (existsSync('base-bundle-size.json')) {
    try {
      base = JSON.parse(readFileSync('base-bundle-size.json', 'utf8'));
    } catch {
      /* malformed cache — fall through to no-baseline path */
    }
  }
  const lines = ['### 📦 Bundle Size Report', ''];
  if (base && typeof base.js === 'number') {
    const diff = jsTotal - base.js;
    const sign = diff > 0 ? '+' : '';
    const pct = base.js > 0 ? ` (${sign}${((diff / base.js) * 100).toFixed(1)}%)` : '';
    lines.push('| App JS (excl. maplibre) | This branch | main | Delta |');
    lines.push('|---|---|---|---|');
    lines.push(
      `| Gzipped | ${fmtKB(jsTotal)} KB | ${fmtKB(base.js)} KB | ${sign}${fmtKB(diff)} KB${pct} |`,
    );
  } else {
    lines.push(`**App JS (excl. maplibre), gzipped:** ${fmtKB(jsTotal)} KB`);
    lines.push('');
    lines.push('> _No baseline from main yet — delta will appear once a main build is cached._');
  }
  lines.push('');
  lines.push(`**Map-route budget:** ${fmtKB(BUDGET)} KB · **Headroom:** ${fmtKB(headroom)} KB`);
  lines.push('');
  lines.push(
    `**/live/ budget:** ${fmtKB(LIVE_BUDGET)} KB · ` +
      `**Used:** ${fmtKB(liveTotal)} KB · **Headroom:** ${fmtKB(liveHeadroom)} KB`,
  );
  lines.push('');
  lines.push(
    `**Profile explorer budget:** ${fmtKB(EXPLORER_BUDGET)} KB · ` +
      `**Used:** ${fmtKB(explorerTotal)} KB · **Headroom:** ${fmtKB(explorerHeadroom)} KB`,
  );
  lines.push('');
  lines.push(
    `**Quiz budget:** ${fmtKB(QUIZ_BUDGET)} KB · ` +
      `**Used:** ${fmtKB(quizTotal)} KB · **Headroom:** ${fmtKB(quizHeadroom)} KB`,
  );
  lines.push('');
  lines.push('<details><summary>Per-chunk breakdown</summary>', '');
  lines.push('| Chunk | Gzipped |', '|---|---|');
  for (const r of rows) lines.push(`| ${r.name} | ${fmtKB(r.gz)} KB |`);
  for (const r of liveRows) lines.push(`| ${r.name} _(live)_ | ${fmtKB(r.gz)} KB |`);
  for (const r of explorerRows) lines.push(`| ${r.name} _(explorer)_ | ${fmtKB(r.gz)} KB |`);
  for (const r of quizRows) lines.push(`| ${r.name} _(quiz)_ | ${fmtKB(r.gz)} KB |`);
  lines.push('', '</details>');
  writeFileSync(summaryPath, lines.join('\n') + '\n', { flag: 'a' });
}

let failed = false;
// A BUDGET THAT MEASURED NOTHING IS NOT A BUDGET THAT PASSED. `isLive` matches
// on a chunk NAME, and the name is Rolldown's, so a rename of LivePage.tsx, a
// change to the lazy-import shape in main.tsx, or a Rolldown naming change all
// produce zero matches — and this script would then report "0 bytes, headroom
// 34000" and exit 0, having checked nothing at all, in the direction that never
// gets noticed. The map budget cannot fail this way (an empty assets dir is not
// a state the build reaches), which is exactly why only this one needs saying.
if (liveRows.length === 0) {
  console.error(
    '::error::no LivePage-* chunk found — the /live/ budget measured nothing. ' +
      'Check the chunk name against `isLive` in this script.',
  );
  failed = true;
}
// Same failure mode as /live/: a renamed chunk would measure nothing and pass.
if (explorerRows.length === 0) {
  console.error(
    '::error::no AreaExplorer-* chunk found — the profile explorer budget measured nothing. ' +
      'Check the chunk name against `isExplorer` in this script.',
  );
  failed = true;
}
if (!quizRows.some((r) => r.name.startsWith('QuizPage-'))) {
  console.error(
    '::error::no QuizPage-* chunk found — the quiz budget measured nothing. ' +
      'Check the chunk name against `isQuiz` in this script.',
  );
  failed = true;
}
if (quizTotal > QUIZ_BUDGET) {
  console.error(
    `::error::Quiz JS exceeds ${fmtKB(QUIZ_BUDGET)} KB gzipped budget (${quizTotal} bytes)`,
  );
  failed = true;
}
if (explorerTotal > EXPLORER_BUDGET) {
  console.error(
    `::error::Profile area explorer JS exceeds ${fmtKB(EXPLORER_BUDGET)} KB gzipped budget (${explorerTotal} bytes)`,
  );
  failed = true;
}
if (jsTotal > BUDGET) {
  console.error(
    `::error::Map-route JS exceeds ${fmtKB(BUDGET)} KB gzipped budget (${jsTotal} bytes)`,
  );
  failed = true;
}
// Reported independently of the map budget so a breach names the surface that
// actually overspent — a single combined failure would send someone hunting
// through map chunks for bytes that are all in /live/.
if (liveTotal > LIVE_BUDGET) {
  console.error(
    `::error::/live/ sub-app JS exceeds ${fmtKB(LIVE_BUDGET)} KB gzipped budget (${liveTotal} bytes)`,
  );
  failed = true;
}
if (failed) process.exit(1);
