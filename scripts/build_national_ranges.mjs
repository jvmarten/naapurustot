#!/usr/bin/env node
/**
 * Compute national reference ranges for Quality Index normalization (CF-1 phase C).
 *
 * The map lazy-loads one seutukunta's postal codes at a time, so the client can
 * never see all ~3018 postal codes at once and therefore cannot compute a
 * nation-wide min/max on the fly. This script pre-computes, for every numeric
 * property, the national distribution across all postal codes and writes it to
 * src/data/national_ranges.json. `computeQualityIndices` reads it so a score of
 * "72" means the same thing in Helsinki and Oulu — the default normalization
 * scope — while the "within region" toggle still recomputes locally.
 *
 * Source of truth is src/data/region_properties.json (the geometry-stripped
 * national properties array already produced by build_region_data.mjs), so this
 * needs no network access and stays in lockstep with the shipped data.
 *
 * Normalization bounds are winsorized to the 2nd/98th percentile: a single
 * extreme postal code (e.g. a CBD property price far above everywhere else)
 * must not compress the entire rest of the country into a narrow band. The raw
 * min/max are kept alongside for transparency. The mean is the missing-data
 * fallback used by getFactorScore.
 *
 * Usage: node scripts/build_national_ranges.mjs
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
// CF-2: reuse the app's summary/percentile metric sets so the national ladder set stays
// in lockstep, and computeQualityIndices to derive the (unpersisted) quality_index ladder.
// Node v24 strips TS types natively; build_region_aggregates.mjs already imports these .ts.
import { computeQualityIndices, QUALITY_FACTORS } from '../src/utils/qualityIndex.ts';
import { SUMMARY_METRICS } from '../src/utils/areaSummary.ts';
import { PERCENTILE_METRICS } from '../src/utils/percentileRanks.ts';
import { FIT_RANGE_KEYS, RADAR_METRICS } from '../src/utils/rangeKeys.ts';
import { loadRegionProperties } from './lib/region-properties.mjs';
import { countrySets } from '../src/utils/countryRanges.ts';
import { sharedRanges } from './lib/shared-ranges.mjs';
import { HOME_COUNTRY, PREFIXED_COUNTRIES, areaCountry } from '../src/utils/countries.ts';

const rootDir = resolve(import.meta.dirname, '..');
const outputPath = resolve(rootDir, 'src', 'data', 'national_ranges.json');
// CF-2: national percentile ladder asset (a ?url static asset, zero bundle bytes).
const percentilesPath = resolve(rootDir, 'src', 'data', 'national_percentiles.json');

// Winsorization tails. p2/p98 trims the most extreme 2% on each side so a lone
// outlier postal code cannot dominate the scale. Mirror this constant in any
// documentation that explains the methodology.
const LOWER_PCT = 0.02;
const UPPER_PCT = 0.98;

// Identifier / non-metric fields that must never be normalized. quality_index is
// derived (not present in the source), but guard it anyway so a future change
// that persists it can't make the index normalize against itself.
const ID_FIELDS = new Set([
  'id', 'pno', 'postinumeroalue', 'nimi', 'namn', 'kunta', 'city',
  'vuosi', 'euref_x', 'euref_y', 'quality_index',
]);

/** Percentile (linear interpolation) over an already-sorted ascending array. */
function percentile(sorted, p) {
  if (sorted.length === 0) return NaN;
  if (sorted.length === 1) return sorted[0];
  const idx = p * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const frac = idx - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

console.log('Reading region_properties.json...');
// Finland's ranges only. The other countries' areas are read too, but their
// metrics are defined differently (docs/SWEDEN_EXPANSION.md) and must not move the
// scale every Finnish score is normalized against.
const allProps = loadRegionProperties(rootDir);
const props = allProps.filter((p) => areaCountry(String(p.pno)) === HOME_COUNTRY);
// Every other country's areas, ranged on their own: the quality index scores each area
// against its own country (see computeQualityIndices), so these never mix with Finland's.
const OTHERS = PREFIXED_COUNTRIES.map((c) => c.id);
const rowsOf = Object.fromEntries(OTHERS.map((c) => [c, allProps.filter((p) => areaCountry(String(p.pno)) === c)]));
console.log(`  ${props.length} postal codes`);

// Collect every finite numeric value per property, mirroring collectRange in
// src/utils/qualityIndex.ts exactly (including the hr_mtu <= 0 exclusion, which
// drops sentinel/suppressed income values).
const valuesByProp = new Map();
for (const p of props) {
  if (!p) continue;
  for (const key of Object.keys(p)) {
    if (ID_FIELDS.has(key)) continue;
    if (key.startsWith('_')) continue;
    if (key.endsWith('_est')) continue; // neighbour estimates (spatialEstimate.ts) are not data
    const v = p[key];
    if (typeof v !== 'number' || !isFinite(v)) continue;
    if (key === 'hr_mtu' && v <= 0) continue;
    let arr = valuesByProp.get(key);
    if (!arr) { arr = []; valuesByProp.set(key, arr); }
    arr.push(v);
  }
}

// The artifact is statically imported into the JS bundle, so it carries only the
// three fields the client normalizes with (min/max/avg). Raw bounds and counts
// are logged below for audit but kept out of the file to spare bundle bytes.
const ranges = {};
const debug = {};
let count = 0;
for (const [key, values] of valuesByProp) {
  if (values.length === 0) continue;
  values.sort((a, b) => a - b);
  const p2 = percentile(values, LOWER_PCT);
  const p98 = percentile(values, UPPER_PCT);
  const avg = values.reduce((s, v) => s + v, 0) / values.length;
  // `min`/`max` are the normalization bounds the client uses (winsorized p2/p98).
  ranges[key] = { min: p2, max: p98, avg };
  debug[key] = { rawMin: values[0], rawMax: values[values.length - 1], n: values.length };
  count++;
}

// Only the properties the quality index reads: this file is bundled, and the rest of
// Sweden's metrics have no client-side use for a range.
const qiProps = new Set(QUALITY_FACTORS.flatMap((f) => [...f.properties, ...Object.values(f.byCountry ?? {}).flat()]));
// Income figures where 0 is a placeholder, not a measurement (collectRange drops them too).
const POSITIVE_ONLY = new Set(['hr_mtu', 'economic_standard_median', 'household_income_nok', 'household_income_eur', 'disposable_income_gbp']);
const rangesOf = (rows) => {
  const out = {};
  for (const key of [...qiProps].sort()) {
    const values = [];
    for (const p of rows) {
      const v = p[key];
      if (typeof v === 'number' && isFinite(v) && !(POSITIVE_ONLY.has(key) && v <= 0)) values.push(v);
    }
    if (values.length === 0) continue;
    values.sort((a, b) => a - b);
    const avg = values.reduce((s, v) => s + v, 0) / values.length;
    // Four significant figures: the file is bundled, and a normalisation bound needs no more.
    const sig = (v) => Number(v.toPrecision(4));
    out[key] = { min: sig(percentile(values, LOWER_PCT)), max: sig(percentile(values, UPPER_PCT)), avg: sig(avg) };
  }
  return out;
};
const countryRanges = Object.fromEntries(OTHERS.map((c) => [c, rangesOf(rowsOf[c])]));

// The bundled file carries only what client code normalizes against: the quality index's
// factors, the radar axes and the fit scorer. Everything else here had no reader and cost
// ~3 kB of the map's gzipped budget. The ladders below still use every property.
const clientProps = new Set([...qiProps, ...FIT_RANGE_KEYS, ...Object.values(RADAR_METRICS).flat()]);
const shippedRanges = Object.fromEntries(Object.entries(ranges).filter(([k]) => clientProps.has(k)));

// Finland's scale in each other country's units: what the index scores with by default, so
// that a score means the same in every country (scripts/lib/shared-ranges.mjs).
const { levels } = JSON.parse(readFileSync(resolve(rootDir, 'scripts', 'eurostat_levels.json'), 'utf-8'));
const shared = Object.fromEntries(OTHERS.map((c) => [c, sharedRanges({
  country: c, factors: QUALITY_FACTORS, homeRows: props, rows: rowsOf[c], ranges: shippedRanges, own: countryRanges[c], levels,
})]));

// Quantile curves of each country's composite under the default weights, which
// computeQualityIndices uses in the "own country" comparison, where a score is a standing
// inside one country (see QualityCalibration). Computed from uncalibrated scores against the ranges shipped here.
const CALIBRATION_POINTS = 21;
const toRangeMap = (raw) => new Map(Object.entries(raw).map(([k, r]) => [k, { min: r.min, max: r.max, avg: r.avg }]));
const rangeMaps = {
  [HOME_COUNTRY]: toRangeMap(shippedRanges),
  ...Object.fromEntries(OTHERS.map((c) => [c, toRangeMap(countryRanges[c])])),
};
const rawComposite = (rows) => {
  const feats = rows.map((p) => ({ properties: { ...p } }));
  computeQualityIndices(feats, undefined, rangeMaps);
  const v = feats.map((f) => f.properties.quality_index).filter((x) => typeof x === 'number').sort((a, b) => a - b);
  return Array.from({ length: CALIBRATION_POINTS }, (_, i) => Math.round(percentile(v, i / (CALIBRATION_POINTS - 1)) * 10) / 10);
};
const calibration = {
  [HOME_COUNTRY]: rawComposite(props),
  ...Object.fromEntries(OTHERS.map((c) => [c, rawComposite(rowsOf[c])])),
};

// The composite that reads 50 on the shared scale. Frozen: build_score_reference.mjs.
const referencePath = resolve(rootDir, 'scripts', 'score_reference.json');
const reference = existsSync(referencePath) ? JSON.parse(readFileSync(referencePath, 'utf-8')) : null;

const artifact = {
  // Document how the bounds were derived so the file is self-explaining.
  method: 'winsorized-minmax',
  lowerPercentile: LOWER_PCT,
  upperPercentile: UPPER_PCT,
  postalCodeCount: props.length,
  rangeCount: Object.keys(shippedRanges).length,
  ranges: shippedRanges,
  countries: Object.fromEntries(OTHERS.map((c) => [c, { areaCount: rowsOf[c].length, ranges: countryRanges[c], shared: shared[c] }])),
  calibration,
  ...(reference && { centre: { median: reference.median, countries: reference.countries } }),
};

writeFileSync(outputPath, JSON.stringify(artifact, null, 2) + '\n');
console.log(`  → national_ranges.json (${Object.keys(shippedRanges).length} of ${count} properties over ${props.length} postal codes; `
  + OTHERS.map((c) => `${c}: ${Object.keys(countryRanges[c]).length} quality-index properties over ${rowsOf[c].length} areas`).join('; ') + ')');

// CF-2: national percentile LADDERS. national_ranges.json carries only winsorized
// min/max/avg (for QI normalization); it cannot answer "top X% nationally". This second
// artifact carries a 101-point quantile curve per summary/percentile metric, read via
// percentileRankSorted, so the panel can state a true national standing WITHOUT fetching
// the ~12 MB national property set. Shipped as a ?url asset → zero bundle bytes. Idempotent:
// derives only from the committed region_properties.json + deterministic computeQualityIndices.
const ladderProps = new Set([
  ...SUMMARY_METRICS.map((m) => m.prop),
  ...Object.values(PERCENTILE_METRICS).map((d) => d.prop),
]);
// quality_index is derived, not persisted in region_properties (it is an ID_FIELD here), so
// compute it with DEFAULT weights against the just-built national ranges — the exact
// derivation build_region_aggregates.mjs uses, keeping the ladder byte-idempotent.
const nationalRangesMap = new Map(
  Object.entries(ranges).map(([k, r]) => [k, { min: r.min, max: r.max, avg: r.avg }]),
);
const featuresForQi = props.map((p) => ({ properties: p }));
computeQualityIndices(featuresForQi, undefined, nationalRangesMap);
// Metrics that drop non-positive placeholders (income), matching areaSummary/collectRange.
const requirePositiveProps = new Set([
  'hr_mtu',
  ...SUMMARY_METRICS.filter((m) => m.requirePositive).map((m) => m.prop),
]);
const laddersOf = (rows) => {
  const out = {};
  for (const key of ladderProps) {
    const requirePositive = requirePositiveProps.has(key);
    const values = [];
    for (const p of rows) {
      if (!p) continue;
      const v = p[key];
      if (typeof v !== 'number' || !isFinite(v)) continue;
      if (requirePositive && v <= 0) continue;
      values.push(v);
    }
    if (values.length === 0) continue;
    values.sort((a, b) => a - b);
    // 101 quantiles p0..p100; percentileRankSorted binary-searches this ascending ladder.
    const ladder = Array.from({ length: 101 }, (_, i) => percentile(values, i / 100));
    out[key] = { ladder, n: values.length };
  }
  return out;
};
const percentileMetrics = laddersOf(props);
// Every other country's own ladders, so an area there is ranked against its own country.
// Its quality_index is the one the map shows, on the scale every country shares.
const countryLadders = Object.fromEntries(OTHERS.map((c) => {
  const feats = rowsOf[c].map((p) => ({ properties: { ...p } }));
  computeQualityIndices(feats, undefined, countrySets(artifact).shared);
  return [c, { areaCount: feats.length, metrics: laddersOf(feats.map((f) => f.properties)) }];
}));
const percentilesArtifact = {
  method: 'quantile-ladder',
  breakpoints: 101,
  postalCodeCount: props.length,
  metrics: percentileMetrics,
};
writeFileSync(percentilesPath, JSON.stringify(percentilesArtifact, null, 2) + '\n');
console.log(`  → national_percentiles.json (${Object.keys(percentileMetrics).length} metric ladders)`);
// One file per other country, so a Finnish panel never downloads Sweden's (and vice versa).
for (const [c, { areaCount, metrics }] of Object.entries(countryLadders)) {
  const out = { method: 'quantile-ladder', breakpoints: 101, areaCount, metrics };
  writeFileSync(resolve(rootDir, 'src', 'data', `percentiles_${c}.json`), JSON.stringify(out, null, 2) + '\n');
  console.log(`  → percentiles_${c}.json (${Object.keys(metrics).length} metric ladders over ${areaCount} areas)`);
}
// Surface a couple of headline metrics so the build log is auditable.
for (const key of ['crime_index', 'hr_mtu', 'unemployment_rate', 'air_quality_index']) {
  const r = ranges[key];
  const d = debug[key];
  if (r) console.log(`    ${key}: min(p2)=${r.min.toFixed(2)} max(p98)=${r.max.toFixed(2)} avg=${r.avg.toFixed(2)} [raw ${d.rawMin}..${d.rawMax}, n=${d.n}]`);
}
console.log('Done!');
