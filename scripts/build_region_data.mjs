#!/usr/bin/env node
/**
 * Split the monolithic metro_neighborhoods.geojson into per-region TopoJSON files.
 *
 * Reads the main GeoJSON, groups features by their `city` property (which maps
 * to region IDs), and writes a separate TopoJSON file for each region into
 * src/data/regions/ (Finland) and public/data/regions/ (the other countries). Also writes the geometry-stripped
 * properties per country (lib/region-properties.mjs), the all-cities aggregation input, and the
 * other countries' region tables (src/utils/regionTables.ts).
 *
 * Also computes per-region metric coverage into src/data/region_coverage.json.
 *
 * The "all cities" view geometry comes from src/data/seutukunnat.topojson
 * (all 69 official seutukunta boundaries) — see scripts/build_seutukunta_boundaries.mjs.
 *
 * Usage: node scripts/build_region_data.mjs
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { topology as toTopology } from 'topojson-server';
import { dirname, resolve } from 'node:path';
import { buildAdjacency } from './lib/adjacency.mjs';
import { computeDataUpdateEvents, mergeDataUpdates } from './lib/data-updates.mjs';
import { encodeColumnar } from './lib/columnar.mjs';
import { propertiesFile } from './lib/region-properties.mjs';
import { REGION_TABLES } from '../src/utils/regionTablesAll.ts';
// Node's TypeScript stripping loads it (same path build_region_aggregates.mjs uses).
import { addNeighbourEstimates, isEstimateKey } from '../src/utils/spatialEstimate.ts';
import { splitRegistry } from './lib/split-registry.mjs';
import { COUNTRY_IDS, HOME_COUNTRY, regionCountry } from '../src/utils/countries.ts';
import { ABROAD, loadCountryLevels, readCountryFiles } from './lib/country-files.mjs';

const rootDir = resolve(import.meta.dirname, '..');
const geojsonPath = resolve(rootDir, 'public', 'data', 'metro_neighborhoods.geojson');
const regionsDir = resolve(rootDir, 'src', 'data', 'regions');
const payloadManifestPath = resolve(rootDir, 'src', 'data', 'region_payload_manifest.json');

// Ensure regions output directory exists
mkdirSync(regionsDir, { recursive: true });
// The other countries' region files, fetched by plain path (dataLoader.ts).
const abroadDir = resolve(rootDir, 'public', 'data', 'regions');
mkdirSync(abroadDir, { recursive: true });

if (!existsSync(geojsonPath)) {
  console.error(`Source GeoJSON not found: ${geojsonPath}`);
  process.exit(1);
}

console.log('Reading source GeoJSON...');
const geojsonRaw = readFileSync(geojsonPath, 'utf-8');
const geojson = JSON.parse(geojsonRaw);
const fiFeatures = geojson.features;
// The other countries' areas: build inputs like the Finnish file, never shipped. Their
// regions carry the country's id prefix (countries.ts).
const abroad = ABROAD.map((id) => {
  const { main, fine, fineOnly } = loadCountryLevels(rootDir, id);
  return { id, raw: readCountryFiles(rootDir, id), features: main, fine, fineOnly };
});
// The finer level a reader can switch to (Sweden's DeSO). It gets region files, a search
// entry and neighbours, and nothing else: averages, rankings, ranges and coverage are the
// main level's. A copy, because the areas that are both levels must not be edited twice.
const fineFeatures = structuredClone(abroad.flatMap((c) => c.fine));
const fineOnly = abroad.flatMap((c) => c.fineOnly);
const features = [...fiFeatures, ...abroad.flatMap((c) => c.features)];
console.log(`  ${features.length} features total (${fiFeatures.length} fi, ${abroad.map((c) => `${c.features.length} ${c.id}`).join(', ')})`);

// Neighbour estimates (src/utils/spatialEstimate.ts): areas a price/rent layer has no
// measured value for get `<property>_est` from the nearest measured areas. Written
// beside the measured key, never into it, so nothing that aggregates or ranks the
// measured data can see them. Deterministic: inputs are the committed GeoJSON only.
{
  const counts = addNeighbourEstimates(features.map((f) => f.properties ?? (f.properties = {})));
  if (fineFeatures.length) addNeighbourEstimates(fineFeatures.map((f) => f.properties));
  console.log(`  neighbour estimates: ${Object.entries(counts).map(([k, n]) => `${k} ${n}`).join(', ')}`);
}

// CF-4: municipality name + WGS84 centroid (lat/lon) are baked into the GeoJSON
// properties by the pipeline (prepare_data.py / scripts on refresh), so they flow
// through to region_properties.json and the per-region TopoJSON automatically here,
// and the prerenderer (which reads the GeoJSON directly) inherits them too — the
// "next steps" outbound links need no municipality table or reprojection in the
// JS bundle.

// Group features by city (region) property. Features without a known region
// are grouped under "other" (e.g., postal codes outside configured metro areas
// when running with --all-finland).
const byRegion = new Map();
for (const feature of features) {
  const city = feature.properties?.city || 'other';
  const key = city === 'unknown' ? 'other' : city;
  if (!byRegion.has(key)) byRegion.set(key, []);
  byRegion.get(key).push(feature);
}

console.log(`  ${byRegion.size} region(s) found: ${[...byRegion.keys()].join(', ')}`);

// IN-6: per-region payload sizes for a committed, diffable manifest. For each
// emitted TopoJSON we record its raw byte length and its gzipped byte length
// (fixed level 9 so the value is reproducible across machines/runs), plus the
// feature count. Shipping both raw + gzip means a regression in either the
// on-disk artifact or what the CDN actually serves over the wire shows up in
// the diff. The CI "Region geodata payload report" step prints live dist sizes;
// this manifest is the committed baseline those numbers can be checked against.
const payloadByRegion = {};

// Write per-region GeoJSON and convert to TopoJSON
function writeRegionFile(dir, regionId, regionFeatures) {
  const regionGeojson = {
    type: 'FeatureCollection',
    features: regionFeatures,
  };

  const topoPath = resolve(dir, `${regionId}.topojson`);

  // Convert to TopoJSON.
  console.log(`  ${regionId}: ${regionFeatures.length} features → ${regionId}.topojson`);
  // IN-6b: quantize coordinates with -q 1e5 (same lever as build_seutukunta_boundaries.mjs).
  // Quantization snaps coordinates to an integer grid within each region's own bbox,
  // which lets TopoJSON delta-encode them — a large payload win on the map hot path.
  // At 1e5 over a single region's extent the grid step is sub-metre to a few metres,
  // far finer than the rendered border needs, so no visible boundary change. We do NOT
  // run toposimplify here: removing points would visibly alter small/intricate postal
  // polygons, and quantization alone captures most of the saving losslessly-in-practice.
  // topology() edits its input, so it gets a copy.
  const topology = toTopology({ neighborhoods: JSON.parse(JSON.stringify(regionGeojson)) }, 1e5);

  // Columnar properties: topology() copies the full ~198-key property object onto
  // every geometry in the region, so the key names alone dominate the file.
  // Store them once per region under `propertiesColumnar` and leave each
  // geometry holding only its row index. helsinki_metro: 350,718 -> 234,111 B gz
  // (-33 %). Consumers: dataLoader.processTopology rehydrates after decoding,
  // and lib/adjacency.mjs resolves the postal code through the same block.
  {
    const objectName = Object.keys(topology.objects)[0];
    const geometries = topology.objects[objectName]?.geometries ?? [];
    topology.propertiesColumnar = encodeColumnar(
      geometries.map((g) => g.properties || {}),
    );
    geometries.forEach((g, i) => { g.properties = { i }; });
    writeFileSync(topoPath, JSON.stringify(topology));
  }

  // IN-6: measure the emitted TopoJSON. Read the bytes just written
  // so the recorded raw size is exactly the
  // committed artifact, then gzip at a fixed level for a reproducible figure.
  const topoBuffer = readFileSync(topoPath);
  return {
    topojson_bytes: topoBuffer.length,
    gzip_bytes: gzipSync(topoBuffer, { level: 9 }).length,
    feature_count: regionFeatures.length,
  };
}
const jobs = [...byRegion].map(([regionId, regionFeatures]) => () => {
  payloadByRegion[regionId] = writeRegionFile(regionCountry(regionId) === 'fi' ? regionsDir : abroadDir, regionId, regionFeatures);
});

// The finer level's region files, fetched by plain path (dataLoader.ts): importing 71 more
// hashed URLs would cost the map's JS budget ~2.5 kB that only this switch's users need.
const fineDir = resolve(rootDir, 'public', 'data', 'fine');
mkdirSync(fineDir, { recursive: true });
for (const [regionId, regionFeatures] of Map.groupBy(fineFeatures, (f) => f.properties.city)) {
  jobs.push(() => writeRegionFile(fineDir, regionId, regionFeatures));
}
for (const job of jobs) job();

// IN-6: write the payload manifest with deterministically sorted region keys
// and a top-level total, matching the stable-diff convention used for
// grid_manifest.json / region_coverage.json (sorted keys, 2-space indent,
// trailing newline).
const sortedPayload = {};
let totalTopojsonBytes = 0;
let totalGzipBytes = 0;
let totalFeatureCount = 0;
for (const regionId of Object.keys(payloadByRegion).sort()) {
  sortedPayload[regionId] = payloadByRegion[regionId];
  totalTopojsonBytes += payloadByRegion[regionId].topojson_bytes;
  totalGzipBytes += payloadByRegion[regionId].gzip_bytes;
  totalFeatureCount += payloadByRegion[regionId].feature_count;
}
const payloadManifest = {
  total: {
    regions: Object.keys(sortedPayload).length,
    topojson_bytes: totalTopojsonBytes,
    gzip_bytes: totalGzipBytes,
    feature_count: totalFeatureCount,
  },
  regions: sortedPayload,
};
writeFileSync(payloadManifestPath, JSON.stringify(payloadManifest, null, 2) + '\n');
console.log(
  `  → region_payload_manifest.json (${payloadManifest.total.regions} regions, ` +
    `${totalTopojsonBytes} raw / ${totalGzipBytes} gzip bytes)`,
);

// CF-12: postal-code adjacency graph (pno -> [neighbor pnos]) derived from the
// just-written region TopoJSON arc-sharing. Shared arcs encode shared borders,
// so this is exact and free of geometry math. Within-region only (we never ship
// a combined topology), keyed by the globally-unique postal code. Emitted both
// as a bundleable source JSON and a static /data asset for the lazy fetch path.
console.log('Building postal-code adjacency graph from TopoJSON arc-sharing...');
const adjacency = buildAdjacency(rootDir);
const adjacencyJson = JSON.stringify(adjacency);
writeFileSync(resolve(rootDir, 'src', 'data', 'adjacency.json'), adjacencyJson + '\n');
const adjKeys = Object.keys(adjacency).length;
console.log(
  `  → adjacency.json (${adjKeys} postal codes, ` +
    `${adjacencyJson.length} raw / ${gzipSync(adjacencyJson, { level: 9 }).length} gzip bytes)`,
);

// CF-5: properties-only dataset for the "all cities" view. That view
// aggregates per-region stats and takes its geometry from seutukunnat.topojson,
// so it never needs the ~3000 postal-code polygons — shipping them as a
// combined TopoJSON was ~35 MB of dead weight. The properties array is a
// fraction of that.
// One file per country: a reader of one country does not download the others.
console.log('Writing region properties per country (all-cities aggregation input)...');
// Columnar: the 198 key names were 71.4 % of this file when repeated once per
// record. See scripts/lib/columnar.mjs — 2,088,611 B gz -> 1,005,079 B gz.
for (const c of [{ id: HOME_COUNTRY, features: fiFeatures }, ...abroad]) {
  const out = propertiesFile(rootDir, c.id);
  mkdirSync(dirname(out), { recursive: true });
  // weather_detail is the profile card's alone, which reads the region file.
  writeFileSync(out, JSON.stringify(encodeColumnar(c.features.map(({ properties: { weather_detail: _, ...p } }) => p))));
}

// The other countries' region tables, fetched before the map starts (src/utils/regionTables.ts).
const tablesDir = resolve(rootDir, 'public', 'data', 'region_tables');
mkdirSync(tablesDir, { recursive: true });
for (const id of ABROAD) writeFileSync(resolve(tablesDir, `${id}.json`), JSON.stringify(REGION_TABLES[id]) + '\n');

// CF-8: a tiny eager search index. The all-Finland landing no longer loads the
// ~10.6 MB region_properties.json (CF-8 paints from region_aggregates.json), so the
// cross-area search needs its own lightweight source: just the fields search reads —
// pno + names (display/filter) + city (so handleSearch can resolve a result's owning
// region and switch to it). ~30 KB gz, loaded on mount so search is instant in every
// view without pulling the full national set. Same feature order as region_properties.
//
// `muni` is the municipality NAME (so "Espoo" / "Nurmijärvi" find areas whose own
// name is a generic "Keskus"/"Kirkonkylä"). The pipeline bakes the human-readable
// municipality name into the `municipality` property (the numeric `kunta` is just a
// code and must never be a search target). Only include it when present and when it
// differs from the area name, so the payload stays minimal and we don't duplicate the
// name a result already shows.
const searchIndexOutput = resolve(rootDir, 'src', 'data', 'region_search_index.json');
writeFileSync(
  searchIndexOutput,
  JSON.stringify([...features, ...fineOnly].map((f, i) => {
    const p = f.properties || {};
    const muni = p.municipality && p.municipality !== p.nimi ? p.municipality : undefined;
    // `namn` only when it differs: Swedish areas carry one name in both fields, and the
    // search falls back to `nimi` (SearchBar), so the copy would be pure payload.
    const namn = p.namn && p.namn !== p.nimi ? p.namn : undefined;
    // `fine`: an area of the finer level only, which search offers once that level is on
    // and a link or favourite naming it switches to.
    return { pno: p.pno, nimi: p.nimi, namn, city: p.city, muni, fine: i >= features.length ? 1 : undefined };
  })),
);
console.log(`  → region_search_index.json (${features.length} areas + ${fineOnly.length} finer)`);

// CF-5 Phase C: pre-compute per-region metric coverage so the CitySelector can
// surface honest data-density expectations before users click in. A metric is
// considered "present" for a region when >= COVERAGE_THRESHOLD of the region's
// features have a non-null, non-empty value for that property. Identifier and
// derived fields are excluded. The "total" denominator is the union of metrics
// that meet the threshold in at least one region.
console.log('Computing per-region metric coverage...');
const COVERAGE_THRESHOLD = 0.5;
const EXCLUDED_PROPS = new Set([
  // Arithmetic on price and rent, which are both counted already.
  'gross_rental_yield_pct',
  'pno', 'postinumeroalue', 'nimi', 'namn', 'kunta', 'city',
  'quality_index', 'quality_breakdown',
  'income_change', 'population_change', 'unemployment_change',
  'population_history', 'income_history', 'unemployment_history',
  // CF-7: property-price & crime time-series arrays are trend data, not a
  // coverage metric — exclude from the per-region density count.
  'property_price_history', 'crime_index_history', 'tree_canopy_history',
  // €/m² by dwelling type and sales count break property_price_sqm down; they
  // are not metrics of their own (and are sparser, by StatFin's suppression).
  'price_sqm_studio', 'price_sqm_two_room', 'price_sqm_three_room', 'price_sqm_rowhouse',
  'property_sales_count',
  'price_sqm_studio_history', 'price_sqm_two_room_history', 'price_sqm_three_room_history',
  'price_sqm_rowhouse_history', 'property_sales_count_history',
  // Foreign-language estimate time series — trend data, not a coverage metric.
  'foreign_language_history',
  // The weather card's figures behind weather_score.
  'weather_detail',
  // The noise layer's display bound for areas no mapped zone reaches, not a metric.
  'noise_floor_db',
]);

function isMeaningful(value) {
  if (value == null) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (typeof value === 'number') return Number.isFinite(value);
  return true;
}

const presentByRegion = new Map();
// The metric universe is per country: Sweden publishes a different set, and a shared
// denominator would quietly lower every Finnish region's "present/total" figure.
const allMetricKeys = Object.fromEntries(COUNTRY_IDS.map((c) => [c, new Set()]));

for (const [regionId, regionFeatures] of byRegion) {
  if (regionId === 'other' || regionId === 'unknown') continue;

  const propCounts = new Map();
  for (const f of regionFeatures) {
    const props = f.properties || {};
    for (const key of Object.keys(props)) {
      if (EXCLUDED_PROPS.has(key)) continue;
      if (key.startsWith('_')) continue;
      if (isEstimateKey(key)) continue; // derived, not a metric
      if (isMeaningful(props[key])) {
        propCounts.set(key, (propCounts.get(key) || 0) + 1);
      }
    }
  }

  const total = regionFeatures.length;
  const present = new Set();
  for (const [key, count] of propCounts) {
    if (count / total >= COVERAGE_THRESHOLD) {
      present.add(key);
      allMetricKeys[regionCountry(regionId)].add(key);
    }
  }
  presentByRegion.set(regionId, present);
}

const totalMetrics = allMetricKeys.fi.size;
const coverageManifest = {};
for (const [regionId, present] of presentByRegion) {
  coverageManifest[regionId] = {
    present: present.size,
    total: allMetricKeys[regionCountry(regionId)].size,
  };
}

const coveragePath = resolve(rootDir, 'src', 'data', 'region_coverage.json');
writeFileSync(coveragePath, JSON.stringify(coverageManifest, null, 2));
console.log(`  → region_coverage.json (${Object.keys(coverageManifest).length} regions, ${totalMetrics} metric universe)`);
for (const [regionId, { present, total }] of Object.entries(coverageManifest)) {
  console.log(`    ${regionId}: ${present}/${total} metrics`);
}

// QW-1: build-derived data-freshness timestamp. Written once per build:data run
// and committed alongside the other data artifacts (region_coverage.json etc.),
// so the SettingsDropdown "Data last updated" label reflects the real last data
// build instead of a hand-edited, drift-prone string. `npm run build` (the deploy
// build) does not run build:data, so this value stays pinned to the data refresh.
// IN-3b: build-time provenance manifest. For every registry metric actually
// stored in the GeoJSON, record its source/vintage/granularity/proxy flag (from
// data_sources.json) alongside the real row count and coverage % computed from the
// features here. This gives every shipped metric a dated, machine-readable
// provenance record — a defensible audit trail and the input for the per-layer
// freshness panel — without re-running the (network-bound) Python pipeline.
const registryPath = resolve(rootDir, 'src', 'data', 'data_sources.json');
const registry = JSON.parse(readFileSync(registryPath, 'utf-8'));
// The other countries' part, fetched with their region tables (src/utils/regionTables.ts).
writeFileSync(resolve(rootDir, 'public', 'data', 'country_sources.json'), JSON.stringify(splitRegistry(registry).abroad) + '\n');
// Top-level `metrics` are Finland's (counted over Finnish areas only); each other
// country's registry section is counted over its own areas.
function provenanceFor(registryMetrics, rows) {
  const out = {};
  for (const [metric, meta] of Object.entries(registryMetrics ?? {})) {
    if (meta.stored === false) continue; // client-derived (e.g. quality index): no stored column
    let count = 0;
    for (const f of rows) {
      if (isMeaningful((f.properties ?? {})[metric])) count += 1;
    }
    out[metric] = {
      source: meta.source,
      vintage: meta.vintage,
      granularity: meta.granularity,
      is_proxy: Boolean(meta.is_proxy),
      row_count: count,
      coverage_pct: rows.length ? Math.round((count / rows.length) * 1000) / 10 : 0,
    };
  }
  const sorted = {};
  for (const k of Object.keys(out).sort()) sorted[k] = out[k];
  return sorted;
}
const sortedProvenanceMetrics = provenanceFor(registry.metrics, fiFeatures);

const metadataPath = resolve(rootDir, 'src', 'data', 'build_metadata.json');
// IN-5: derive `generated` from a hash of the source GeoJSON content instead of
// Date.now(). This makes build:data idempotent — re-running it against unchanged
// data reproduces a byte-identical build_metadata.json, which is what the
// auto-merge idempotency gate (`git diff --exit-code src/data`) checks, and it
// mechanically enforces the CLAUDE.md "never skip build:data" rule. It is also the
// correct semantics for the "Data last updated" label: the timestamp only advances
// when the underlying data actually changes. The timestamp is captured the first
// time a given dataset is built (during the data refresh) and then preserved across
// rebuilds of the same data.
const hash = createHash('sha256').update(geojsonRaw);
for (const c of abroad) hash.update(c.raw);
const sourceHash = hash.digest('hex').slice(0, 16);
let prevMetadata = {};
try { prevMetadata = JSON.parse(readFileSync(metadataPath, 'utf-8')); } catch { /* first build */ }
const generated =
  prevMetadata.source_hash === sourceHash && typeof prevMetadata.generated === 'string'
    ? prevMetadata.generated
    : new Date().toISOString();
const buildMetadata = {
  generated,
  source_hash: sourceHash,
  rows_total: fiFeatures.length,
  metrics: sortedProvenanceMetrics,
  countries: Object.fromEntries(abroad.map((c) => [c.id, {
    rows_total: c.features.length,
    metrics: provenanceFor(registry.countries?.[c.id]?.metrics, c.features),
  }])),
};
// PO-5: append real data-change events (vintage/coverage shifts vs the PREVIOUS
// build_metadata, read before we overwrite it) to the committed data_updates.json,
// which drives the indexable "Data updated" changelog and the Atom feed. Real build
// events only — no fabricated dates. On an unchanged rebuild this is a no-op.
const dataUpdatesPath = resolve(rootDir, 'src', 'data', 'data_updates.json');
const prevMetrics = prevMetadata.metrics ?? {};
let dataUpdates = [];
try { dataUpdates = JSON.parse(readFileSync(dataUpdatesPath, 'utf-8')); } catch { /* none yet */ }
const updateEvents = computeDataUpdateEvents(prevMetrics, sortedProvenanceMetrics, buildMetadata.generated.slice(0, 10));
const mergedUpdates = mergeDataUpdates(dataUpdates, updateEvents);
writeFileSync(dataUpdatesPath, JSON.stringify(mergedUpdates, null, 2) + '\n');
if (updateEvents.length > 0) console.log(`  → data_updates.json (+${updateEvents.length} change events)`);

const metadataJson = JSON.stringify(buildMetadata, null, 2) + '\n';
writeFileSync(metadataPath, metadataJson);
// IN-4: also expose it as a static asset (public/data → /data/build_metadata.json)
// so the health-check workflow can read the deployed data-freshness timestamp.
writeFileSync(resolve(rootDir, 'public', 'data', 'build_metadata.json'), metadataJson);
console.log(`  → build_metadata.json (generated ${buildMetadata.generated})`);

console.log('Done! Per-region TopoJSON files written to src/data/regions/ and public/data/regions/, coverage to src/data/region_coverage.json');
