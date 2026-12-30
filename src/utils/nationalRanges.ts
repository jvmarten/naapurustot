/**
 * National reference ranges for Quality Index normalization (CF-1 phase C).
 *
 * The map lazy-loads one seutukunta at a time, so the client never holds all
 * ~3018 postal codes and cannot derive a nation-wide min/max at runtime. This
 * module exposes the pre-computed national distribution (built by
 * scripts/build_national_ranges.mjs from region_properties.json) as a
 * `Map<string, MinMax>` that `computeQualityIndices` can normalize against, so a
 * score means the same thing in every region by default.
 *
 * Bounds are winsorized to the 2nd/98th percentile (see the build script) so a
 * single extreme postal code can't compress the rest of the country.
 */
import rangesData from '../data/national_ranges.json';
import { centreScore, type MinMax } from './qualityIndex';
import type { CountryId } from './areaId';
import { COUNTRY_IDS, HOME_COUNTRY } from './countries.ts';
import { decodeColumnar, type ColumnarPayload } from './columnar';
import { HOME_SCALE } from './site';
import { countrySets, type CountryRangeSet, type RangesFile } from './countryRanges.ts';
// CF-2: the 101-point national percentile ladders are a SEPARATE ?url asset (URL string
// only — the JSON stays out of every JS chunk, exactly like adjacency.json). Do NOT static-
// import it the way national_ranges.json is imported above, or it charges the full payload.
import nationalPercentilesUrl from '../data/national_percentiles.json?url';

// Built once: the artifact is static for the lifetime of the bundle.
const sets = countrySets(rangesData as unknown as RangesFile);

/**
 * A country's own per-metric ranges keyed by property name: `{ min, max, avg }`, where
 * `min`/`max` are the winsorized (p2/p98) normalization bounds and `avg` is the true national
 * mean. (National-scope scoring imputes a neutral 50 for missing values rather than this mean
 * — see `neutralizeMissing` in getFactorScore.) Other countries' carry only the quality
 * index's properties (scripts/build_national_ranges.mjs).
 */
export const getNationalRanges = (country: CountryId = HOME_COUNTRY): Map<string, MinMax> => sets.own[country] ?? new Map();

/** Every country's ranges, for computeQualityIndices: one scale for all of them, or with
 *  `own` each country against itself (countryRanges.ts), as naapurustot.fi always has it. */
export const getCountryRanges = (own = false): CountryRangeSet => (own || HOME_SCALE ? sets.own : sets.shared);

let referenceLoad: Promise<void> | null = null;

/**
 * The areas custom weights are centred on (CountryRanges.reference), fetched when the weights
 * are first changed. Until then, or if it fails, those scores stand on the default's centre.
 */
export function loadScoreReference(): Promise<void> {
  referenceLoad ??= Promise.all((HOME_SCALE ? [HOME_COUNTRY] : COUNTRY_IDS).map(async (c) => {
    const res = await fetch(`/data/score_reference/${c}.json`);
    if (!res.ok) throw new Error(`Failed to load score reference: ${res.status}`);
    const rows = decodeColumnar<Record<string, unknown>>(await res.json() as ColumnarPayload);
    return [c, rows.map((properties) => ({ type: 'Feature', properties, geometry: null }))] as const;
  })).then((all) => {
    sets.own.reference = sets.shared.reference = Object.fromEntries(all) as unknown as CountryRangeSet['reference'];
  }).catch(() => { referenceLoad = null; });
  return referenceLoad;
}

/** One metric's national quantile ladder: 101 ascending breakpoints + the finite count. */
export interface NationalLadder {
  /** 101-point p0..p100 quantile curve, ascending — a valid input to percentileRankSorted. */
  ladder: number[];
  /** National count of finite values behind this ladder (for the coverage floor). */
  n: number;
}

// Every other country's ladders, one ?url asset each (build_national_ranges.mjs).
const COUNTRY_PERCENTILE_URLS = import.meta.glob<string>('../data/percentiles_*.json', { query: '?url', import: 'default', eager: true });

const laddersCache: Partial<Record<CountryId, Promise<Record<string, NationalLadder>>>> = {};

/**
 * CF-2: lazily fetch + cache the national percentile ladders (a ?url asset, so it never
 * weighs on the initial bundle). Gives the panel a true national "top X%" standing without
 * the ~12 MB national property set. Mirrors loadAdjacencyGraph: memoized promise, evicted on
 * failure so a later call retries.
 */
export function loadNationalPercentiles(country: CountryId = HOME_COUNTRY): Promise<Record<string, NationalLadder>> {
  const hit = laddersCache[country];
  if (hit) return hit;
  const url = country === HOME_COUNTRY ? nationalPercentilesUrl : COUNTRY_PERCENTILE_URLS[`../data/percentiles_${country}.json`];
  if (!url) return Promise.reject(new Error(`No percentile ladders for ${country}`));
  const p = fetch(url)
    .then((res) => {
      if (!res.ok) throw new Error(`Failed to load national percentiles: ${res.status}`);
      return res.json() as Promise<{ metrics: Record<string, NationalLadder> }>;
    })
    .then(({ metrics }) => {
      // Finland's ladder is on its own scale; the other countries' are on the shared one.
      const qi = metrics.quality_index;
      const centre = getCountryRanges().centre;
      return country === HOME_COUNTRY && qi && centre
        ? { ...metrics, quality_index: { ...qi, ladder: qi.ladder.map((v) => centreScore(v, centre.median)) } } : metrics;
    })
    .catch((err) => {
      delete laddersCache[country]; // evict so a later call can retry
      throw err;
    });
  laddersCache[country] = p;
  return p;
}
