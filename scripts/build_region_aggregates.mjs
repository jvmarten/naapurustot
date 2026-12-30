#!/usr/bin/env node
/**
 * CF-8: build src/data/region_aggregates.json — the small per-region aggregate
 * artifact that drives the all-Finland first paint.
 *
 * The default landing (`?city=all`) renders 69 seutukunta aggregates that
 * `buildMetroAreaFeatures` computes client-side from the full ~10.6 MB
 * region_properties.json. This script precomputes those aggregates at build time so
 * the landing fetches a few KB instead, deferring the full national set to the events
 * that genuinely need per-postal data (custom weights, deep-linked `?pno=`, search).
 *
 * Parity is the whole point: the records here are produced by the SAME
 * `buildRegionAggregates` the runtime uses, fed the SAME inputs as the runtime
 * all-cities path (`processProperties`): the national properties array, with
 * quality_index normalized against the SAME national_ranges.json the client reads via
 * getNationalRanges(). So when a trigger later loads the full set, the view upgrades
 * in place without the region colours shifting.
 *
 * Runs AFTER build_national_ranges.mjs in the build:data chain (it needs the ranges).
 * Deterministic output (sorted region keys, no timestamp) so the auto-merge
 * idempotency gate (`git diff --exit-code src/data`) passes on an unchanged rebuild.
 *
 * Usage: node scripts/build_region_aggregates.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
// Node's TypeScript stripping (22.18+/24) loads these — same path prerender.mjs uses.
// All three transitively import only Node-safe modules (no Vite `?url` specifiers).
import { computeQualityIndices } from '../src/utils/qualityIndex.ts';
import { computeChangeMetrics, computeQuickWinMetrics } from '../src/utils/metrics.ts';
import '../src/utils/regionTablesAll.ts'; // before anything that reads regions.ts
import { buildRegionAggregates } from '../src/utils/metroAggregation.ts';
import { countryOfId } from '../src/utils/areaId.ts';
import { HOME_COUNTRY } from '../src/utils/countries.ts';
import { loadRegionProperties } from './lib/region-properties.mjs';
import { loadCountryRanges } from './lib/countryRanges.mjs';

const rootDir = resolve(import.meta.dirname, '..');
const outputPath = resolve(rootDir, 'src', 'data', 'region_aggregates.json');

console.log('Building region_aggregates.json (all-cities first-paint artifact)...');

// The geometry-stripped national properties array (written by build_region_data.mjs), every country.
const propsArray = loadRegionProperties(rootDir);

// Wrap into features and process EXACTLY as the runtime processProperties does
// (geometry: null; quality against national ranges; change + quick-win metrics).
const features = propsArray.map((properties) => ({ type: 'Feature', properties, geometry: null }));
computeQualityIndices(features, undefined, loadCountryRanges(rootDir));
computeChangeMetrics(features);
computeQuickWinMetrics(features);

const { national, regions, countries } = buildRegionAggregates(features);

// Each record also carries its score within its own country: naapurustot.fi's scores, and
// the other site's when that comparison is picked.
const ownRanges = loadCountryRanges(rootDir, true);
const own = features.map((f) => ({ ...f, properties: { ...f.properties } }));
computeQualityIndices(own, undefined, ownRanges);
const ownAggregates = buildRegionAggregates(own);
for (const [id, r] of Object.entries(ownAggregates.regions)) regions[id].quality_index_own = r.quality_index;
for (const [id, r] of Object.entries(ownAggregates.countries)) countries[id].quality_index_own = r.quality_index;

// The national postal composite distribution, as ascending [value, count] pairs.
//
// The all-Finland landing paints the 69 regional means and never downloads the postal
// areas they were aggregated from, so it has no cohort to derive the selected quality
// display scale (stretch / winsorized / percentile) from — every non-raw mode silently
// showed the raw composite there. The composite carries one decimal, so the 3,018 areas
// compress to a few hundred pairs; that is still cheap enough to ship and reproduces the
// exact same transform applyQualityScale derives from the full set.
//
// Two cohorts, one per scale. `qualityCohort` is Finland's areas on their own scale, which the
// calibration also puts every other country's on. `qualityCohortAll` is the shared scale's:
// the residents of the countries it is centred on, five thousand to a count, so that a verdict
// holds a fifth of the people and 50 sits in the middle one.
const cohortOf = (rows, countries, weight) => {
  const counts = new Map();
  for (const f of rows) {
    const v = f.properties.quality_index;
    if (!countries.includes(countryOfId(f.properties.pno)) || !Number.isFinite(v)) continue;
    counts.set(v, (counts.get(v) ?? 0) + weight(f.properties));
  }
  return [...counts.entries()].map(([v, n]) => [v, Math.round(n)]).filter(([, n]) => n > 0).sort((a, b) => a[0] - b[0]);
};
const qualityCohort = cohortOf(own, [HOME_COUNTRY], () => 1);
const qualityCohortAll = cohortOf(features, loadCountryRanges(rootDir).centre?.countries ?? [], (p) => (p.he_vakiy ?? 0) / 5000);

// Deterministic serialization: sort region keys so the committed artifact is a
// stable diff and the idempotency gate passes on an unchanged rebuild.
const sortedRegions = {};
for (const cityId of Object.keys(regions).sort()) sortedRegions[cityId] = regions[cityId];

const artifact = { national, regions: sortedRegions, countries, qualityCohort, qualityCohortAll };
writeFileSync(outputPath, JSON.stringify(artifact));

// Finland's averages alone, for the area panel's "vs. Finland" figures (the price
// card and the who-lives-here sentence). A separate ?url asset of ~2 KB, so the
// panel does not fetch the 330 KB aggregate file for a handful of numbers.
// quality_index is left out: the panel recomputes it from live weights.
const { quality_index: _qi, ...nationalAverages } = national;
writeFileSync(resolve(rootDir, 'src', 'data', 'national_averages.json'), JSON.stringify(nationalAverages) + '\n');

const regionCount = Object.keys(sortedRegions).length;
const cohortTotal = qualityCohort.reduce((sum, [, n]) => sum + n, 0);
const bytes = readFileSync(outputPath).length;
console.log(`  → region_aggregates.json (${regionCount} regions, ${qualityCohort.length} distinct composites over ${cohortTotal} areas, ${bytes} bytes)`);
console.log('Done!');
