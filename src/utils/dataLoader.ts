/**
 * Shared data loading module with per-region lazy loading.
 *
 * Supports two modes:
 * 1. Load a single region's TopoJSON on demand (for city/region views)
 * 2. Load the combined dataset (for "all" view and cross-region search)
 *
 * Each region file is fetched only when needed and cached. Processing
 * (TopoJSON → GeoJSON, quality indices, metro averages) runs once per load.
 */

import type { Feature, FeatureCollection } from 'geojson';
import { feature } from 'topojson-client';
import type { Topology } from 'topojson-specification';
import { computeMetroAverages, computeChangeMetrics, computeQuickWinMetrics, computeTimeSeriesValues } from './metrics';
import { computeQualityIndices } from './qualityIndex';
import { setNationalQualityCohort } from './qualityScale';
import { getCountryRanges } from './nationalRanges';
import { filterSmallIslands } from './geometryFilter';
import type { RegionId } from './regions';
import { countryOfId } from './areaId';
import { COUNTRY_IDS, hasFineAreas, HOME_COUNTRY, regionCountry } from './countries.ts';
import { HOME_ONLY } from './site';

// Vite resolves these glob imports at build time into asset URLs. Finland's 69 files only:
// the other countries' are fetched by plain path from public/data/regions/, because every
// hashed URL here costs the map's JS budget ~30 bytes, a country's worth over 2 kB.
//
// EAGER on purpose. The lazy form emitted 70 standalone chunks, each one line
// (`var e="/assets/tampere-<hash>.topojson";export{e as default}`) — 4,619 raw bytes
// that gzip INFLATES to 6,009, because a ~66-byte file has nothing to compress and
// still pays a ~20-byte header/trailer. Eager inlines the 70 URL strings into this
// module instead, measured at 5,579 gzipped bytes cheaper.
//
// It also removes a request hop: the lazy form was fetch(tiny .js) -> fetch(topojson),
// a waterfall on every region load. The URLs themselves are hashed filenames, so
// nothing is fetched until fetchAndProcess asks for one.
const regionModules = import.meta.glob<string>(
  '../data/regions/*.topojson',
  { query: '?url', import: 'default', eager: true },
);

// Properties-only dataset for the "all cities" view (CF-5). That view
// aggregates per-region stats and never renders the postal-code polygons
// (geometry comes from seutukunnat.topojson), so it loads just the properties
// rather than the ~35 MB combined TopoJSON. One file per country: this one is Finland's, the
// others' are fetched by plain path, like their region files.
import regionPropertiesUrl from '../data/region_properties.json?url';
import { decodeColumnar, type ColumnarPayload } from './columnar';

// CF-8: the small prebuilt per-region aggregate artifact (~69 records, a few KB gz)
// that drives the all-Finland first paint, so the default landing no longer fetches
// the ~10.6 MB region_properties.json before the map is usable. Fetched as a static
// asset (?url), never bundled.
import regionAggregatesUrl from '../data/region_aggregates.json?url';
import type { RegionAggregatesData } from './metroAggregation';

// CF-8: a tiny eager search index — pno + names + owning region + municipality name
// for every area, so cross-area search works in every view (including the slim
// all-Finland landing, where the full national set is NOT loaded) without pulling the
// ~10.6 MB region_properties. The municipality field lets a town name surface its
// neighbourhoods even when their own names are generic ("Keskus", "Kirkonkylä").
import regionSearchIndexUrl from '../data/region_search_index.json?url';

/** Result of loading and processing a TopoJSON dataset. */
export interface ProcessedData {
  /** GeoJSON FeatureCollection with computed properties (quality index, change metrics, etc.) */
  data: FeatureCollection;
  /** Population-weighted averages across all neighborhoods in the dataset. */
  metroAverages: Record<string, number>;
}

// TopoJSON quantization can produce string-typed numeric values (e.g., "12345"
// instead of 12345). Coerce them back to numbers for all properties except
// identifier fields that must remain strings (postal codes, municipality codes).
const ID_FIELDS = new Set(['pno', 'postinumeroalue', 'kunta', 'nimi', 'namn', 'city']);

// TopoJSON quantization can produce string-typed numeric values; coerce them
// back to numbers for every non-identifier property.
function coerceNumericProperties(features: Feature[]): void {
  for (const feat of features) {
    if (!feat.properties) continue;
    for (const key of Object.keys(feat.properties)) {
      if (ID_FIELDS.has(key)) continue;
      const v = feat.properties[key];
      if (typeof v === 'string' && v.trim() !== '') {
        const num = Number(v);
        if (isFinite(num)) feat.properties[key] = num;
      }
    }
  }
}

function processTopology(topo: Topology): ProcessedData {
  const objectName = Object.keys(topo.objects ?? {})[0];
  if (!objectName) throw new Error('Invalid TopoJSON: no objects found');
  const decoded = feature(topo, topo.objects[objectName]);
  // feature() returns Feature | FeatureCollection; our region objects are always
  // GeometryCollections (→ FeatureCollection). Fail loudly if that ever changes,
  // rather than casting and crashing later on `.features`.
  if (decoded.type !== 'FeatureCollection') {
    throw new Error(`Invalid TopoJSON: expected FeatureCollection from "${objectName}", got ${decoded.type}`);
  }
  const geojson = decoded;

  // Region TopoJSONs carry their properties once, column-major, with each
  // geometry holding only its row index — the ~198 key names were the bulk of
  // the file. Rehydrate before anything downstream reads a property.
  const columnar = (topo as unknown as { propertiesColumnar?: ColumnarPayload }).propertiesColumnar;
  if (columnar) {
    const records = decodeColumnar<Record<string, unknown>>(columnar);
    for (const f of geojson.features) {
      const idx = (f.properties as { i?: number } | null)?.i;
      if (typeof idx === 'number' && records[idx]) {
        f.properties = records[idx] as unknown as typeof f.properties;
      }
    }
  }

  coerceNumericProperties(geojson.features);
  geojson.features = filterSmallIslands(geojson.features);
  // Default to national normalization so a region's scores are comparable with
  // every other region (the lazy per-region loader can't see the whole country).
  computeQualityIndices(geojson.features, undefined, getCountryRanges());
  computeChangeMetrics(geojson.features);
  computeQuickWinMetrics(geojson.features);
  // PO-2: flatten history arrays into per-year numeric props for the time slider.
  computeTimeSeriesValues(geojson.features);
  const metroAverages = computeMetroAverages(geojson.features);

  return { data: geojson, metroAverages };
}

/**
 * Process the geometry-stripped region_properties.json (an array of property
 * objects) into the same ProcessedData shape. Used by the all-cities view,
 * which aggregates per-region stats and never renders postal-code geometry —
 * so features carry `geometry: null` and island filtering is skipped.
 */
function processProperties(propsArray: Record<string, unknown>[]): ProcessedData {
  // These features carry geometry: null — the all-cities view aggregates
  // properties only and never renders the postal codes. GeoJSON permits null
  // geometry; the cast bridges it to the non-null default FeatureCollection type.
  const features = propsArray.map((properties) => ({
    type: 'Feature',
    properties,
    geometry: null,
  }));
  const geojson = { type: 'FeatureCollection', features } as unknown as FeatureCollection;

  coerceNumericProperties(geojson.features);
  // The all-cities view holds every postal code, but still normalize against the
  // same national ranges as the per-region views so a postal code's score is
  // identical whether you reach it via its region or the national aggregate.
  computeQualityIndices(geojson.features, undefined, getCountryRanges());
  computeChangeMetrics(geojson.features);
  computeQuickWinMetrics(geojson.features);
  // The national averages are HOME's (see buildRegionAggregates), even though the set
  // also carries the other countries' areas.
  const metroAverages = computeMetroAverages(
    geojson.features.filter((f) => countryOfId(f.properties?.pno) === HOME_COUNTRY),
  );

  return { data: geojson, metroAverages };
}

async function fetchAndProcess(url: string): Promise<ProcessedData> {
  // The region's verdict bands are cut at the NATIONAL cohort, which ships in the
  // few-KB aggregates file (cached; the landing has usually fetched it already). Read
  // it alongside the region so a cold `?city=…` load scores against the same bands as
  // the all-Finland view. If it fails the region still loads, on its own cohort.
  const [res] = await Promise.all([fetch(url), pinNationalCohort()]);
  if (!res.ok) throw new Error(`Failed to load data: ${res.status}`);
  const topo: Topology = await res.json();
  return processTopology(topo);
}

function pinNationalCohort(): Promise<void> {
  return Promise.resolve()
    .then(() => loadAllAggregates())
    .then((agg) => {
      if (agg.qualityCohort?.length) setNationalQualityCohort(agg.qualityCohort);
      if (agg.qualityCohortAll?.length) setNationalQualityCohort(agg.qualityCohortAll, true);
    })
    .catch(() => { /* fall back to the loaded region's own cohort */ });
}

// --- Per-region loading ---

/** Resolve the Vite glob key for a region's data file. */
function getRegionGlobKey(regionId: RegionId): string {
  return `../data/regions/${regionId}.topojson`;
}

const regionCache = new Map<string, Promise<ProcessedData>>();

/**
 * Load a single region's data. Returns cached promise if already loading/loaded.
 *
 * `fine` asks for the country's finer areas (Sweden's DeSO, public/data/fine/), and is
 * ignored where a country has one level. They are scored against the same national ranges.
 */
export function loadRegionData(regionId: RegionId, fine = false): Promise<ProcessedData> {
  const small = fine && hasFineAreas(regionId);
  const cacheKey = small ? `${regionId}~` : regionId;
  const cached = regionCache.get(cacheKey);
  if (cached) return cached;

  const key = getRegionGlobKey(regionId);
  // Eager glob: the value IS the asset URL, not a loader thunk.
  const url = small ? `/data/fine/${regionId}.topojson`
    : regionCountry(regionId) !== HOME_COUNTRY ? `/data/regions/${regionId}.topojson` : regionModules[key];

  let promise: Promise<ProcessedData>;
  if (url) {
    promise = fetchAndProcess(url);
  } else {
    // Fallback: load from combined file and filter
    promise = loadAllData(regionCountry(regionId)).then((all) => ({
      data: {
        ...all.data,
        features: all.data.features.filter(
          (f) => f.properties?.city === regionId,
        ),
      },
      metroAverages: computeMetroAverages(
        all.data.features.filter((f) => f.properties?.city === regionId),
      ),
    }));
  }

  // Evict from cache on failure so the next navigation attempt retries
  // instead of returning the same rejected promise.
  const tracked = promise.catch((err) => {
    regionCache.delete(cacheKey);
    throw err;
  });

  regionCache.set(cacheKey, tracked);
  return tracked;
}

// --- Combined "all" data loading ---

const combinedCache = new Map<string, Promise<ProcessedData>>();

/**
 * Load the all-regions dataset for the "all cities" view and cross-region search.
 *
 * Loads the geometry-stripped region_properties.json, not postal-code geometry:
 * the all-cities view aggregates per-region stats and draws region outlines from
 * seutukunnat.topojson. Fetched on first call so single-region users never
 * download it. `countries` ('se', 'es,fr') loads those countries' areas and Finland's, whose
 * averages are the national ones; without it every country's, which on naapurustot.fi is Finland's.
 */
export function loadAllData(countries: string | null = HOME_ONLY ? HOME_COUNTRY : null): Promise<ProcessedData> {
  const key = countries ?? 'all';
  const cached = combinedCache.get(key);
  if (cached) return cached;

  const loaded = Promise.all(COUNTRY_IDS.filter((c) => !countries || countries.split(',').includes(c) || c === HOME_COUNTRY).map((c) =>
    fetch(c === HOME_COUNTRY ? regionPropertiesUrl : `/data/region_properties/${c}.json`)
    .then(res => {
      if (!res.ok) throw new Error(`Failed to load data: ${res.status}`);
      return res.json();
    })
    // The artifact ships column-major (keys stored once, not repeated 3,018
    // times) — 2.09 MB gz -> 1.01 MB gz. decodeColumnar passes a plain array
    // through untouched, so a stale cached copy of the old shape still loads.
    .then((payload: ColumnarPayload | Record<string, unknown>[]) =>
      decodeColumnar<Record<string, unknown>>(payload))))
    .then((sets) => processProperties(sets.flat()))
    .catch((err) => {
      // Evict from cache on failure so the next call retries
      combinedCache.delete(key);
      throw err;
    });

  combinedCache.set(key, loaded);
  return loaded;
}

// --- CF-8: all-cities aggregate loading ---

let aggregatesCache: Promise<RegionAggregatesData> | null = null;

/**
 * Load the prebuilt per-region aggregate artifact for the all-Finland first paint.
 *
 * This is a few-KB JSON (~69 records + national averages) that lets the all-cities
 * view render its 69 seutukunta choropleth without downloading the full ~10.6 MB
 * national properties set. The full set (`loadAllData`) is deferred to the events
 * that genuinely need per-postal-code data (custom quality weights, deep-linked
 * `?pno=`, search). Fetched on first call and cached for the session.
 */
export function loadAllAggregates(): Promise<RegionAggregatesData> {
  if (aggregatesCache) return aggregatesCache;

  aggregatesCache = fetch(regionAggregatesUrl)
    .then((res) => {
      if (!res.ok) throw new Error(`Failed to load aggregates: ${res.status}`);
      return res.json() as Promise<RegionAggregatesData>;
    })
    .catch((err) => {
      // Evict from cache on failure so the next call retries.
      aggregatesCache = null;
      throw err;
    });

  return aggregatesCache;
}

// CF-8: lightweight search index (pno/nimi/namn/city/muni per area), geometry: null.
let searchIndexCache: Promise<FeatureCollection> | null = null;

/**
 * Load the tiny eager search index for cross-area name/postal-code/municipality search.
 *
 * Returns a FeatureCollection of geometry-null features carrying only the fields search
 * needs (pno, nimi, namn, city, and municipality name `muni`). A fraction of the full
 * national set, so it loads on mount without weighing down the slim all-Finland landing —
 * search resolves a result's owning region from `city` and lets the per-region geometry
 * load on selection.
 */
export function loadSearchIndex(): Promise<FeatureCollection> {
  if (searchIndexCache) return searchIndexCache;

  searchIndexCache = fetch(regionSearchIndexUrl)
    .then((res) => {
      if (!res.ok) throw new Error(`Failed to load search index: ${res.status}`);
      return res.json() as Promise<Record<string, unknown>[]>;
    })
    .then((rows) => ({
      type: 'FeatureCollection',
      // naapurustot.fi finds Finland's areas only (site.ts).
      features: (HOME_ONLY ? rows.filter((r) => countryOfId(r.pno) === HOME_COUNTRY) : rows).map((properties) => ({ type: 'Feature', properties, geometry: null })),
    }) as unknown as FeatureCollection)
    .catch((err) => {
      searchIndexCache = null;
      throw err;
    });

  return searchIndexCache;
}

/** Reset all caches (used for retry logic in useMapData). */
export function resetDataCache(): void {
  combinedCache.clear();
  aggregatesCache = null;
  searchIndexCache = null;
  regionCache.clear();
}
