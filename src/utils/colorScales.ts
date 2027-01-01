import type { ExpressionSpecification } from '@maplibre/maplibre-gl-style-spec';
import { formatYtlGrade, formatYtlGradeFull } from './formatting';

/**
 * Identifier for each data layer available on the map.
 * Maps 1:1 to entries in the LAYERS array and to GeoJSON feature properties.
 */
export type LayerId =
  | 'quality_index'
  | 'median_income'
  | 'economic_standard'
  | 'low_economic_standard'
  | 'foreign_background'
  | 'disposable_income'
  | 'low_income'
  | 'job_self_sufficiency'
  | 'unemployment'
  | 'education'
  | 'foreign_lang'
  | 'foreign_lang_municipal'
  | 'origin_europe'
  | 'origin_outside_europe'
  | 'origin_asia'
  | 'origin_africa'
  | 'avg_age'
  | 'pensioners'
  | 'ownership'
  | 'rental'
  | 'apt_size'
  | 'living_space'
  | 'detached_houses'
  | 'student_share'
  | 'population_density'
  | 'child_ratio'
  | 'property_price'
  | 'transit_access'
  | 'air_quality'
  | 'crime_rate'
  | 'daycare_density'
  | 'school_density'
  | 'healthcare_access'
  | 'single_person_hh'
  | 'cycling_infra'
  | 'restaurant_density'
  | 'grocery_access'
  | 'sports_facilities'
  | 'income_change'
  | 'population_change'
  | 'population_projection'
  | 'net_migration'
  | 'municipal_tax'
  | 'unemployment_change'
  | 'crime_index_change'
  // Crime sub-groups. Siblings under the total, so they never double-count it.
  | 'violent_crime'
  | 'property_crime'
  // Phase 7: New data layers
  | 'voter_turnout'
  | 'party_diversity'
  // Voting preferences — 2023 parliamentary election (eduskuntavaalit)
  | 'political_lean'
  | 'party_kok'
  | 'party_sdp'
  | 'party_ps'
  | 'party_kesk'
  | 'party_vihr'
  | 'party_vas'
  | 'party_rkp'
  | 'party_se_s'
  | 'party_se_m'
  | 'party_se_sd'
  | 'party_se_v'
  | 'party_se_c'
  | 'party_se_kd'
  | 'party_se_mp'
  | 'party_se_l'
  | 'house_price_se'
  | 'household_income_no'
  | 'house_price_no'
  | 'household_income_nl'
  | 'home_value_nl'
  | 'disposable_income_uk'
  | 'home_value_uk'
  | 'house_price_change_se'
  | 'rent_se'
  | 'new_buildings_se'
  | 'school_grades_se'
  | 'sickness_se'
  | 'pensioners_se'
  | 'planned_homes_se'
  | 'broadband_coverage'
  | 'ev_charging_density'
  | 'tree_canopy'
  | 'transit_reachability'
  // Quick wins from existing GeoJSON data
  | 'youth_ratio'
  | 'gender_ratio'
  | 'single_parent_hh'
  | 'families_with_children'
  | 'tech_sector_jobs'
  | 'healthcare_workers'
  // Phase 8: More demographic detail + trends
  | 'employment_rate'
  | 'elderly_ratio'
  | 'avg_household_size'
  | 'manufacturing_jobs'
  | 'public_sector_jobs'
  | 'service_sector_jobs'
  | 'new_construction'
  // Phase 9: Real open data layers
  | 'rental_price'
  | 'price_to_rent'
  | 'rental_yield'
  | 'walkability'
  | 'traffic_accidents'
  | 'property_price_change'
  | 'school_quality'
  | 'light_pollution'
  | 'noise_pollution'
  // Phase 10: Water proximity & building age
  | 'water_proximity'
  | 'weather_score'
  | 'building_age'
  // Roadmap CF-19/CF-21: environment & health
  | 'radon'
  | 'health_index'
  // CF-20: flood-risk exposure
  | 'flood_risk'
  // CF-11: construction activity (municipal new-dwelling flow, per 1,000 res.)
  | 'construction_activity'
  // CF-5: planning & development activity (real geometry-derived per-postal count)
  | 'active_plan_count';

// PO-2: layers that carry a 5-year history array and can be scrubbed with the
// time slider. Maps the active LayerId to the history property whose per-year
// values share the layer's color scale (so the animation shows real change).
export const TIME_SERIES_LAYERS: Partial<Record<LayerId, string>> = {
  median_income: 'income_history',
  unemployment: 'unemployment_history',
  // CF-7: property prices (€/m²) and crime (per 1,000) now carry a real year series.
  property_price: 'property_price_history',
  crime_rate: 'crime_index_history',
  // Foreign-language postal layer is a time series: 2020 is real postal data,
  // 2021- is an is_proxy estimate (2020 distribution scaled by the municipal share
  // change). Scrub the slider to compare years; foreign_lang_municipal shows the
  // separate flat real current municipal share.
  foreign_lang: 'foreign_language_history',
  // Copernicus Tree Cover Density, every year 2018- for every area in both countries. In
  // the capital region the current value is HSY's LiDAR and the series is Copernicus.
  tree_canopy: 'tree_canopy_history',
};

/**
 * Configuration for a single data layer displayed on the map.
 *
 * Each layer defines how a GeoJSON property is visualized as a choropleth:
 * - `id` is a unique LayerId used in URL state and layer switching
 * - `property` is the key on NeighborhoodProperties to read
 * - `colors` and `stops` define the interpolated color scale (must be same length)
 * - `format` converts raw values to display strings (e.g., "25 000 €")
 * - `labelKey` is a translation key resolved via `t()` from i18n
 * - `gridProperty` (optional) maps to a sub-postal-code grid data layer
 *
 * Grouping in the LayerSelector UI is not configured here — it lives in
 * LAYER_GROUPS in src/components/LayerSelector.tsx.
 */
export interface LayerConfig {
  id: LayerId;
  labelKey: string;
  /** GeoJSON feature property name to read the value from */
  property: string;
  unit: string;
  /** Hex color values for the interpolated scale, aligned with `stops` */
  colors: string[];
  /** Breakpoint values for the color scale, aligned with `colors` */
  stops: number[];
  /** Per-country overrides, for a country other than HOME (countries.ts).
   *  - `stops`: that country's own breakpoints for a key both countries publish under
   *    definitions that do not compare (different registers, counting rules or bases),
   *    from its own area distribution (p2…p98). Its presence is the "not comparable"
   *    flag: a one-country map of it uses these stops (`layerForCountry`), and a map
   *    showing several colours each feature on its own country's scale
   *    (`buildFillColorExpression`) and says so in the legend. Comparable metrics share
   *    HOME's stops and carry none.
   *  - `labelKey`: the label on a one-country map, where that country's source measures
   *    something close to but not the same as HOME's (see `crossCountryNoteKey`). */
  byCountry?: Partial<Record<CountryId, { stops?: number[]; labelKey?: string }>>;
  /** Shown under the legend whenever a country other than HOME is on the map: the
   *  layer joins countries' related but differently defined measures on one scale. */
  crossCountryNoteKey?: string;
  /** Format a raw value for display in tooltips, legends, and panels */
  format: (v: number) => string;
  /**
   * Optional verbose formatter used by the hover tooltip's aggregate value.
   * Falls back to `format` when omitted. Used to surface extra detail
   * (e.g. the 0-7 mean grade alongside the YTL letter) without bloating
   * legend tick labels.
   */
  tooltipFormat?: (v: number) => string;
  /**
   * Whether higher values are "better" for this metric.
   * Used by Tooltip and comparison displays to color differences correctly.
   * Defaults to true if not specified.
   */
  higherIsBetter?: boolean;
  /**
   * When true, this layer has a fine-grained grid dataset (e.g. 250m cells)
   * that can be rendered instead of the postal-code choropleth.
   * The grid data property name used for coloring the cells.
   */
  gridProperty?: string;
  /**
   * For diverging color scales, the data value the palette's neutral midpoint
   * must stay pinned to when rescaling to a region's data range (e.g. 0 for
   * change-over-time layers, 1.0 for gender_ratio). Omit for sequential scales —
   * those are simply spread evenly across [min, max]. Without this, rescaling a
   * diverging layer moves the neutral color off-center and inverts its meaning.
   */
  divergingCenter?: number;
}

import { getLang, t } from './i18n';
import { HOME_COUNTRY, PREFIXED_COUNTRIES, countryDef, forCountry, type CountryId } from './countries.ts';
import { estimateKey, hasEstimates } from './spatialEstimate.ts';

// Cache Intl.NumberFormat per locale to avoid recreating on every format call.
// These format functions run on the tooltip hot path (~60Hz mousemove).
let _fmtLocale = '';
let _fmtNum: Intl.NumberFormat | null = null;

function numFmt(opts?: Intl.NumberFormatOptions): Intl.NumberFormat {
  // PO-7: Swedish maps to sv-SE (was silently falling through to fi-FI).
  const lang = getLang();
  const loc = lang === 'en' ? 'en-US' : lang === 'sv' ? 'sv-SE' : 'fi-FI';
  // Only the default (option-less) formatter is cached — it is the hot one, hit
  // on every tooltip repaint. Callers passing options are rare (legend rows).
  if (opts) return new Intl.NumberFormat(loc, opts);
  if (_fmtNum && _fmtLocale === loc) return _fmtNum;
  _fmtLocale = loc;
  _fmtNum = new Intl.NumberFormat(loc);
  return _fmtNum;
}

const euro = (v: number) => `${numFmt().format(v)} €`;
const pound = (v: number) => `£${numFmt().format(v)}`;
// Swedish kronor, for SCB's income layers. Never converted to euros: a rate we chose
// would be baked into every value. Sweden's layers are ranked and coloured on their own.
const sek = (v: number) => `${numFmt().format(v)} kr`;
const sekSqmMonth = (v: number) => `${v.toFixed(0)} kr/m²/kk`;
const nokSqm = (v: number) => `${numFmt().format(v)} kr/m²`;
const gradePts = (v: number) => `${v.toFixed(1)}/20`;
const days = (v: number) => `${v.toFixed(1)} pv`;
const pct = (v: number) => `${v.toFixed(1)} %`;
// QW-1: whole-number percent — job_self_sufficiency can reach tens of thousands in a tiny
// residential postal code hosting a large employer, where a one-decimal format is unusable.
const wholePct = (v: number) => `${numFmt().format(Math.round(v))} %`;
const age = (v: number) => `${v.toFixed(1)}`;
// Service densities in Finland are genuinely long-tailed: the median non-zero
// grocery density is 0.04/km² and the max is 14.5. Intl's default 3-decimal cap
// renders the small end as "0,004" — technically right, but three near-identical
// legend rows. Two significant figures below 1 keeps them distinguishable
// without inventing precision.
const density = (v: number) => {
  const abs = Math.abs(v);
  const opts: Intl.NumberFormatOptions =
    abs > 0 && abs < 1 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 1 };
  return `${numFmt(opts).format(v)} /km²`;
};
const sqm = (v: number) => `${v.toFixed(1)} m²`;
const euroSqm = (v: number) => `${numFmt().format(v)} €/m²`;
const euroSqmMonth = (v: number) => `${v.toFixed(2)} €/m²/kk`;
const stops = (v: number) => `${v.toFixed(1)} /km²`;
const perThousand = (v: number) => `${v.toFixed(1)} /1000`;
const gini = (v: number) => `${v.toFixed(2)}`;
const score = (v: number) => `${v.toFixed(0)}/100`;
const radiance = (v: number) => `${v.toFixed(1)} nW/cm²/sr`;
/**
 * Ground outside every mapped noise zone counts at this value in the noise pipeline
 * (`fetch_noise_pollution.py`, `se/fetch_se_noise.py`), and an area no zone reaches gets
 * exactly it. That is not a reading: such an area is quieter than its survey's lowest
 * zone, by an unknown amount, so it scores as quiet and prints as quiet — with the
 * bound (`noise_floor_db`) wherever the area's properties are at hand (formatNoise).
 */
export const NOISE_FLOOR_DB = 40;
const decibel = (v: number) => (v === NOISE_FLOOR_DB ? t('noise.quiet') : `${v.toFixed(1)} dB`);
/** The noise value as text, using the area's bound when no mapped zone reaches it. */
export function formatNoise(value: number, floorDb: number | null | undefined): string {
  return floorDb != null ? t('noise.quiet_below').replace('{db}', String(floorDb)) : decibel(value);
}
// CF-19: radon median concentration (whole Bq/m³); CF-21: morbidity index (100 = avg).
const bq = (v: number) => `${numFmt().format(Math.round(v))} Bq/m³`;
const years = (v: number) => `${v.toFixed(1)} v`;
const meters = (v: number) => `${numFmt().format(v)} m`;
const yearFmt = (v: number) => `${v.toFixed(0)}`;
// CF-5: a whole-number count of nearby kaavat & hankkeet (planning entries).
const count = (v: number) => numFmt().format(Math.round(v));

// Single-hue ramps shared by the voting layers: each party layer is drawn alone, and
// both countries' parties reuse them (a Swedish party takes its sister party's hue).
const BLUES = ['#f7fbff', '#deebf7', '#c6dbef', '#9ecae1', '#6baed6', '#4292c6', '#2171b5', '#084594'];
const REDS = ['#fff5f0', '#fee0d2', '#fcbba1', '#fc9272', '#fb6a4a', '#ef3b2c', '#cb181d', '#99000d'];
const INDIGO = ['#f7f7ff', '#e0e0f0', '#c0c0e0', '#9090c8', '#6060b0', '#404098', '#2a2a80', '#16165a'];
const GREENS = ['#f7fcf5', '#e5f5e0', '#c7e9c0', '#a1d99b', '#74c476', '#41ab5d', '#238b45', '#005a32'];
const YLGN = ['#ffffe5', '#f7fcb9', '#d9f0a3', '#addd8e', '#78c679', '#41ab5d', '#238443', '#005a32'];
const RDPU = ['#fff7f3', '#fde0dd', '#fcc5c0', '#fa9fb5', '#f768a1', '#dd3497', '#ae017e', '#7a0177'];
const YLORBR = ['#ffffe5', '#fff7bc', '#fee391', '#fec44f', '#fe9929', '#ec7014', '#cc4c02', '#8c2d04'];

/** A Swedish Riksdag party's vote share (Valmyndigheten 2026, fetch_se_election.py). */
const seParty = (p: string, colors: string[], stops: number[]): LayerConfig => ({
  id: `party_se_${p}` as LayerId,
  labelKey: `layer.party_se_${p}`,
  property: `party_vote_se_${p}_pct`,
  unit: '%',
  colors,
  stops,
  format: pct,
});

/** Residents by world region of origin; Sweden and the Netherlands have the first two. */
export const ORIGIN_LAYERS: LayerId[] = ['origin_europe', 'origin_outside_europe', 'origin_asia', 'origin_africa'];

export const LAYERS: LayerConfig[] = [
  {
    id: 'quality_index',
    labelKey: 'layer.quality_index',
    // The composite AS PRESENTED under the selected display scale (qualityScale.ts),
    // not the raw composite — the map has to follow the Settings toggle the same way
    // the panel and the profile do.
    //
    // THREE producers must set this, and missing one paints that view grey. Pointing
    // the layer here once before blanked the all-Finland landing because only two of
    // them did:
    //   1. computeQualityIndices → applyQualityScale, for postal areas;
    //   2. buildMetroAreaFeatures, for the 69 region aggregates built from the full
    //      national set;
    //   3. buildMetroAreaFeaturesFromAggregates, for the 69 region aggregates built
    //      from the prebuilt region_aggregates.json — which is what the DEFAULT
    //      landing actually paints, and was the one that got missed.
    // regionAggregates.test.ts asserts the property on the output of both region
    // producers, since headless Chromium has no WebGL and no test can render the map.
    property: 'quality_display',
    unit: '',
    // Red → green. The previous ramp opened on purple/violet, which reads as
    // "special" rather than "bad" for a quality verdict. Kept at 8 stops: the ramp
    // length is load-bearing (rescaleLayerToData and the colourblind resampler both
    // key off it).
    colors: ['#991b1b', '#dc2626', '#ea580c', '#f59e0b', '#facc15', '#a3e635', '#22c55e', '#15803d'],
    stops: [0, 14, 28, 43, 57, 71, 86, 100],
    format: (v: number) => v.toFixed(0),
  },
  {
    id: 'median_income',
    labelKey: 'layer.median_income',
    property: 'hr_mtu',
    unit: '€',
    colors: ['#1a1a2e', '#16213e', '#0f3460', '#1a759f', '#34a0a4', '#76c893', '#b5e48c', '#d9ed92'],
    stops: [15000, 20000, 25000, 30000, 35000, 40000, 45000, 55000],
    format: euro,
  },
  {
    // Sweden (SCB): median economic standard — household disposable income per
    // consumption unit, SEK per year. Stops follow Sweden's own DeSO distribution
    // (p2 206k, median 325k, p98 540k).
    id: 'economic_standard',
    labelKey: 'layer.economic_standard',
    property: 'economic_standard_median',
    unit: 'kr',
    colors: ['#1a1a2e', '#16213e', '#0f3460', '#1a759f', '#34a0a4', '#76c893', '#b5e48c', '#d9ed92'],
    stops: [200000, 250000, 290000, 310000, 330000, 370000, 430000, 540000],
    format: sek,
  },
  {
    // Norway (SSB 06944): median household income after tax, NOK per year. Per household,
    // not per consumption unit, so neither Finland's nor Sweden's income measure.
    id: 'household_income_no',
    labelKey: 'layer.household_income_no',
    property: 'household_income_nok',
    unit: 'kr',
    colors: ['#1a1a2e', '#16213e', '#0f3460', '#1a759f', '#34a0a4', '#76c893', '#b5e48c', '#d9ed92'],
    stops: [500000, 580000, 625000, 660000, 700000, 740000, 790000, 920000],
    format: sek,
  },
  {
    // Sweden (SCB): share of residents below 60 % of the national median economic
    // standard. Stops follow Sweden's DeSO distribution (median 10 %, p98 45 %).
    id: 'low_economic_standard',
    labelKey: 'layer.low_economic_standard',
    property: 'low_economic_standard_pct',
    unit: '%',
    colors: ['#fff5f0', '#fee0d2', '#fcbba1', '#fc9272', '#fb6a4a', '#ef3b2c', '#cb181d', '#99000d'],
    stops: [2, 4, 6, 9, 12, 17, 25, 45],
    format: pct,
    higherIsBetter: false,
  },
  {
    // QW-1: median household DISPOSABLE income (tr_mtu, after tax+transfers) —
    // distinct from median_income (hr_mtu, residents' taxable income).
    id: 'disposable_income',
    labelKey: 'layer.disposable_income',
    property: 'tr_mtu',
    unit: '€',
    colors: ['#1a1a2e', '#16213e', '#0f3460', '#1a759f', '#34a0a4', '#76c893', '#b5e48c', '#d9ed92'],
    stops: [25000, 30000, 35000, 40000, 45000, 50000, 60000, 75000],
    format: euro,
  },
  {
    // QW-1: share of households in the lowest national income decile (hr_pi_tul / hr_tuy).
    // A new income axis beyond central tendency — two areas with the same €31k median can be
    // a stable middle-income suburb or a polarised one. Higher share = worse (deep red).
    id: 'low_income',
    labelKey: 'layer.low_income',
    property: 'low_income_pct',
    unit: '%',
    colors: ['#fff5f0', '#fee0d2', '#fcbba1', '#fc9272', '#fb6a4a', '#ef3b2c', '#cb181d', '#99000d'],
    stops: [8, 12, 16, 20, 24, 28, 34, 45],
    byCountry: { nl: { stops: [0.9, 1.6, 2.1, 2.5, 3, 3.6, 5, 10] } },
    format: pct,
    higherIsBetter: false,
  },
  {
    // QW-1: jobs located in the area per 100 employed residents (tp_tyopy / pt_tyoll) — the
    // closest thing to a commute signal at postal granularity. Diverging around 100: blue =
    // residential/commuter (<100), red = employment hub (>100); city centres exceed 300.
    id: 'job_self_sufficiency',
    labelKey: 'layer.job_self_sufficiency',
    crossCountryNoteKey: 'note.xc_municipal',
    property: 'job_self_sufficiency',
    unit: '%',
    colors: ['#2166ac', '#4393c3', '#92c5de', '#d1e5f0', '#fddbc7', '#f4a582', '#d6604d', '#b2182b'],
    stops: [40, 60, 80, 100, 140, 200, 300, 500],
    format: wholePct,
    divergingCenter: 100,
  },
  {
    id: 'unemployment',
    labelKey: 'layer.unemployment',
    property: 'unemployment_rate',
    unit: '%',
    colors: ['#1a9850', '#66bd63', '#a6d96a', '#d9ef8b', '#ffffbf', '#fee08b', '#fdae61', '#f46d43', '#d73027', '#a50026'],
    // Unemployed per labour force in both, but Finland's register counts every unemployed
    // jobseeker and SCB's far fewer (national 10.9 % vs 5.4 %), so each its own stops.
    stops: [3, 5, 7, 8.5, 10, 11.5, 13, 15, 18, 25],
    byCountry: { se: { stops: [1, 2, 2.5, 3, 3.5, 4, 5, 7, 10, 20] }, no: { stops: [0.6, 1, 1.2, 1.5, 1.8, 2, 2.2, 2.4, 2.6, 2.9] }, nl: { stops: [2.7, 2.9, 3, 3.2, 3.3, 3.5, 3.8, 4.2, 4.7, 5.6] }, ie: { stops: [2.4, 3.8, 4.8, 5.5, 6.2, 7, 8.2, 9.4, 11.3, 17] }, uk: { stops: [2.2, 3.1, 3.5, 3.9, 4.4, 5, 5.7, 6.8, 8.6, 13] }, es: { stops: [6.5, 9.2, 11, 12.9, 14.8, 16.8, 18.9, 22, 26, 34.5] }, fr: { stops: [4.8, 6.2, 7.2, 8.3, 9.4, 10.6, 12, 14.2, 17.6, 27] } },
    format: pct,
    higherIsBetter: false,
  },
  {
    id: 'education',
    labelKey: 'layer.education',
    property: 'higher_education_rate',
    unit: '%',
    colors: ['#1a1a2e', '#16213e', '#0f3460', '#533483', '#7b2d8e', '#e94560', '#f38375', '#f8c291'],
    stops: [10, 20, 30, 40, 50, 60, 70, 80],
    byCountry: { se: { stops: [24, 32, 37, 42, 49, 57, 68, 82] }, no: { stops: [21, 24, 27, 30, 34, 40, 47, 64] }, nl: { stops: [13.5, 19, 23, 26, 30, 34, 41, 62] }, ie: { stops: [19, 28, 31, 34, 37, 41, 46, 68] }, uk: { stops: [15.5, 21, 25, 29, 33.5, 38, 45, 64] }, es: { stops: [11.2, 15.3, 19.3, 23, 27, 33.5, 43, 63] }, fr: { stops: [14, 19.2, 23.5, 27.5, 31.5, 37.5, 46.5, 70] } },
    format: pct,
  },
  // Foreign-language postal layer = a time series. The scalar property is the latest
  // year's ESTIMATE (is_proxy); foreign_language_history carries [[2020, real],
  // [2021, est], ...] for the year slider. 2020 is real postal data; later years scale
  // the 2020 within-city distribution per municipality by the StatFin vaerak 159t share
  // change — open postal-code language data exists only for 2020. The estimate disclaimer
  // and method are in metric_explanation.foreign_language_est_pct + note.foreign_language_estimate.
  // foreign_share_pct is this estimate in Finland and SCB's foreign background in Sweden
  // (computeQuickWinMetrics), which keeps no language statistics: related, not equal,
  // so one scale and a note on the legend rather than a pretend-identical number.
  {
    id: 'foreign_lang',
    labelKey: 'layer.foreign_lang',
    byCountry: { se: { labelKey: 'layer.foreign_background' }, no: { labelKey: 'layer.foreign_background' }, nl: { labelKey: 'layer.foreign_background' }, ie: { labelKey: 'layer.foreign_background' }, uk: { labelKey: 'layer.foreign_background' }, es: { labelKey: 'layer.foreign_background' }, fr: { labelKey: 'layer.foreign_background' } },
    crossCountryNoteKey: 'note.foreign_cross_country',
    property: 'foreign_share_pct',
    unit: '%',
    colors: ['#f0f0f0', '#d4b9da', '#c994c7', '#df65b0', '#e7298a', '#ce1256', '#980043', '#67001f'],
    stops: [2, 5, 10, 15, 20, 25, 35, 50],
    format: pct,
  },
  // Sweden (SCB): foreign background — born abroad, or born in Sweden with both parents
  // born abroad. A different concept from Finland's language-based layers, so its own.
  {
    id: 'foreign_background',
    labelKey: 'layer.foreign_background',
    property: 'foreign_background_pct',
    unit: '%',
    colors: ['#f0f0f0', '#d4b9da', '#c994c7', '#df65b0', '#e7298a', '#ce1256', '#980043', '#67001f'],
    stops: [5, 10, 15, 20, 25, 35, 55, 85],
    format: pct,
  },
  // Real LATEST-year municipal foreign-language share (StatFin vaerak 159t) assigned
  // flat to every postal code of the municipality (is_proxy — a real municipal figure
  // shown at a finer granularity). Uniform within each city; same palette/stops as
  // foreign_lang. A current companion to the 2020 postal layer.
  {
    id: 'foreign_lang_municipal',
    labelKey: 'layer.foreign_lang_municipal',
    property: 'foreign_language_municipal_pct',
    unit: '%',
    colors: ['#f0f0f0', '#d4b9da', '#c994c7', '#df65b0', '#e7298a', '#ce1256', '#980043', '#67001f'],
    stops: [2, 5, 10, 15, 20, 25, 35, 50],
    format: pct,
  },
  // Where residents come from, by world region (scripts/fetch_origin.py). Finland:
  // foreign background, the municipality's figure. Sweden: country of birth, the area's
  // own, and only Europe / the rest of the world. The Netherlands: the same two
  // groups by CBS's origin, the area's own. Norway: immigrants and their
  // Norwegian-born children, the kommune's or Oslo district's.
  ...ORIGIN_LAYERS.map((id, i): LayerConfig => ({
    id,
    labelKey: `layer.${id}`,
    crossCountryNoteKey: 'note.origin_cross_country',
    property: `${id}_pct`,
    unit: '%',
    colors: ['#f0f0f0', '#d4b9da', '#c994c7', '#df65b0', '#e7298a', '#ce1256', '#980043', '#67001f'],
    stops: [
      [2, 4, 6, 9, 12, 16, 22, 30],
      [1, 3, 6, 10, 15, 25, 40, 60],
      [0.5, 1, 2, 4, 6, 9, 14, 25],
      [0.2, 0.5, 1, 2, 3, 4, 6, 10],
    ][i],
    format: pct,
  })),
  {
    id: 'avg_age',
    labelKey: 'layer.avg_age',
    crossCountryNoteKey: 'note.xc_municipal',
    property: 'he_kika',
    unit: '',
    colors: ['#ffffcc', '#ffeda0', '#fed976', '#feb24c', '#fd8d3c', '#fc4e2a', '#e31a1c', '#b10026'],
    stops: [28, 32, 36, 38, 40, 42, 45, 50],
    format: age,
  },
  {
    id: 'pensioners',
    labelKey: 'layer.pensioners',
    property: 'pensioner_share',
    unit: '%',
    colors: ['#f7fbff', '#deebf7', '#c6dbef', '#9ecae1', '#6baed6', '#4292c6', '#2171b5', '#084594'],
    stops: [5, 10, 15, 20, 25, 30, 35, 45],
    format: pct,
  },
  // Sweden: pensioners among residents aged 65-74, per kommun (Kolada N02287) — a rate
  // within one age band, not Finland's share of all residents.
  {
    id: 'pensioners_se',
    labelKey: 'layer.pensioners_se',
    property: 'pensioners_6574_pct',
    unit: '%',
    colors: ['#f7fbff', '#deebf7', '#c6dbef', '#9ecae1', '#6baed6', '#4292c6', '#2171b5', '#084594'],
    stops: [61, 65, 66.5, 68, 69.5, 70.5, 72.5, 75],
    format: pct,
  },
  // --- Phase 1: Housing & Demographics ---
  {
    id: 'ownership',
    labelKey: 'layer.ownership',
    property: 'ownership_rate',
    unit: '%',
    colors: ['#fff5eb', '#fee6ce', '#fdd0a2', '#fdae6b', '#fd8d3c', '#f16913', '#d94801', '#8c2d04'],
    stops: [10, 20, 30, 40, 50, 60, 70, 85],
    byCountry: { se: { stops: [8, 40, 58, 70, 80, 90, 95, 99] }, no: { stops: [60, 68, 72, 74, 75, 77, 79, 82] }, nl: { stops: [20, 45, 59, 67, 73, 78, 84, 93] }, ie: { stops: [28, 65, 76, 82, 86, 89, 92, 95] }, uk: { stops: [23, 42, 54, 63, 70, 75, 81, 90] }, es: { stops: [58, 68, 73, 76, 79, 81, 84, 89] }, fr: { stops: [17.7, 36, 52, 65, 72, 77, 81, 87] } },
    format: pct,
  },
  {
    id: 'rental',
    labelKey: 'layer.rental',
    property: 'rental_rate',
    unit: '%',
    colors: ['#f7fcf5', '#e5f5e0', '#c7e9c0', '#a1d99b', '#74c476', '#41ab5d', '#238b45', '#005a32'],
    stops: [10, 20, 30, 40, 50, 60, 70, 85],
    byCountry: { se: { stops: [0.5, 2.5, 7, 15, 26, 40, 60, 95] }, no: { stops: [18, 21, 23, 24, 26, 27, 30, 40] }, nl: { stops: [7, 15, 20, 25, 31, 38, 52, 79] }, ie: { stops: [2.5, 5.5, 7.5, 10, 14, 20, 30, 70] }, uk: { stops: [9.5, 18, 24, 29, 36, 45, 56, 76] }, es: { stops: [3.9, 6.4, 8.7, 11, 13.7, 17, 21.5, 31.5] }, fr: { stops: [11.7, 16.8, 21.5, 26, 33.5, 47.5, 62, 83] } },
    format: pct,
  },
  {
    id: 'apt_size',
    labelKey: 'layer.apt_size',
    property: 'ra_as_kpa',
    unit: 'm²',
    colors: ['#f2f0f7', '#dadaeb', '#bcbddc', '#9e9ac8', '#807dba', '#6a51a3', '#54278f', '#3f007d'],
    stops: [30, 40, 50, 60, 70, 80, 90, 110],
    format: sqm,
  },
  {
    // QW-1: living space per person (te_as_valj, m²/person) — the most concrete
    // crowding signal, distinct from apt_size (ra_as_kpa, dwelling m²).
    id: 'living_space',
    labelKey: 'layer.living_space',
    property: 'te_as_valj',
    unit: 'm²',
    colors: ['#f2f0f7', '#dadaeb', '#bcbddc', '#9e9ac8', '#807dba', '#6a51a3', '#54278f', '#3f007d'],
    stops: [32, 38, 42, 46, 50, 54, 58, 64],
    format: sqm,
  },
  {
    id: 'detached_houses',
    labelKey: 'layer.detached_houses',
    property: 'detached_house_share',
    unit: '%',
    colors: ['#f7fcfd', '#e5f5f9', '#ccece6', '#99d8c9', '#66c2a4', '#41ae76', '#238b45', '#005824'],
    stops: [0, 5, 10, 20, 30, 40, 55, 75],
    byCountry: { se: { stops: [0, 3, 27, 55, 75, 88, 95, 99] }, no: { stops: [25, 74, 83, 86, 90, 93, 96, 98] }, nl: { stops: [4, 49, 72, 82, 88, 92, 96, 99] }, ie: { stops: [46, 90, 96, 97.5, 98.5, 99, 99.5, 100] }, uk: { stops: [11, 57, 75, 83, 88, 92, 95, 99] }, fr: { stops: [0.8, 15.7, 47.5, 71, 84, 91, 95, 98] } },
    format: pct,
  },
  {
    id: 'student_share',
    labelKey: 'layer.student_share',
    property: 'student_share',
    unit: '%',
    colors: ['#ffffd4', '#fee391', '#fec44f', '#fe9929', '#ec7014', '#cc4c02', '#993404', '#662506'],
    stops: [2, 4, 6, 8, 10, 14, 18, 25],
    format: pct,
  },
  {
    id: 'population_density',
    labelKey: 'layer.population_density',
    property: 'population_density',
    unit: '/km²',
    colors: ['#fff7ec', '#fee8c8', '#fdd49e', '#fdbb84', '#fc8d59', '#ef6548', '#d7301f', '#990000'],
    stops: [500, 1000, 2000, 4000, 6000, 8000, 12000, 20000],
    format: density,
  },
  {
    id: 'child_ratio',
    labelKey: 'layer.child_ratio',
    property: 'child_ratio',
    unit: '%',
    colors: ['#f7fcf0', '#e0f3db', '#ccebc5', '#a8ddb5', '#7bccc4', '#4eb3d3', '#2b8cbe', '#08589e'],
    stops: [2, 4, 6, 8, 10, 12, 15, 20],
    format: pct,
  },
  // --- Phase 2: External data ---
  {
    id: 'property_price',
    labelKey: 'layer.property_price',
    property: 'property_price_sqm',
    unit: '€/m²',
    colors: ['#ffffb2', '#fed976', '#feb24c', '#fd8d3c', '#fc4e2a', '#e31a1c', '#bd0026', '#800026'],
    stops: [1000, 2000, 3000, 4000, 5000, 6000, 8000, 12000],
    byCountry: { fr: { stops: [850, 1200, 1600, 2000, 2400, 3100, 4100, 7500] } },
    format: euroSqm,
  },
  // Sweden: mean price of detached houses sold per kommun (SCB TAB1169). Not per m² and not
  // flats, so not Finland's property_price.
  {
    id: 'house_price_se',
    labelKey: 'layer.house_price_se',
    property: 'house_price_sek',
    unit: 'kr',
    colors: ['#ffffb2', '#fed976', '#feb24c', '#fd8d3c', '#fc4e2a', '#e31a1c', '#bd0026', '#800026'],
    stops: [950000, 1750000, 2450000, 3450000, 4200000, 5400000, 7150000, 10000000],
    format: sek,
  },
  // The Netherlands: mean standardised disposable household income, and mean assessed value
  // of a home (WOZ), both per wijk (CBS), in euros. Ireland: median household income, and
  // median price of homes sold (CSO), on scales of their own. Spain and France: mean income
  // after tax per consumption unit (INE, INSEE).
  {
    id: 'household_income_nl',
    labelKey: 'layer.household_income_nl',
    property: 'household_income_eur',
    unit: '€',
    colors: ['#1a1a2e', '#16213e', '#0f3460', '#1a759f', '#34a0a4', '#76c893', '#b5e48c', '#d9ed92'],
    stops: [28500, 34000, 37000, 39000, 41000, 44000, 49000, 74000],
    byCountry: { ie: { stops: [31500, 39000, 44000, 48000, 52000, 56000, 61000, 72000] }, es: { stops: [15000, 17000, 19000, 20500, 22000, 24500, 28000, 41500] }, fr: { stops: [17000, 20500, 22500, 23500, 24500, 26000, 28500, 38000] } },
    format: euro,
  },
  {
    id: 'home_value_nl',
    labelKey: 'layer.home_value_nl',
    property: 'home_value_eur',
    unit: '€',
    colors: ['#ffffb2', '#fed976', '#feb24c', '#fd8d3c', '#fc4e2a', '#e31a1c', '#bd0026', '#800026'],
    stops: [205000, 270000, 315000, 350000, 390000, 430000, 500000, 735000],
    byCountry: { ie: { stops: [162000, 195000, 215000, 250000, 280000, 310000, 365000, 640000] } },
    format: euro,
  },
  // The United Kingdom: disposable income per resident, children included (ONS), and the
  // median price of homes sold (HM Land Registry, Registers of Scotland), in pounds.
  {
    id: 'disposable_income_uk',
    labelKey: 'layer.disposable_income_uk',
    property: 'disposable_income_gbp',
    unit: '£',
    colors: ['#1a1a2e', '#16213e', '#0f3460', '#1a759f', '#34a0a4', '#76c893', '#b5e48c', '#d9ed92'],
    stops: [15000, 18500, 20500, 22000, 23500, 25500, 29500, 46000],
    format: pound,
  },
  {
    id: 'home_value_uk',
    labelKey: 'layer.home_value_uk',
    property: 'home_value_gbp',
    unit: '£',
    colors: ['#ffffb2', '#fed976', '#feb24c', '#fd8d3c', '#fc4e2a', '#e31a1c', '#bd0026', '#800026'],
    stops: [92000, 150000, 180000, 220000, 275000, 340000, 440000, 760000],
    format: pound,
  },
  // Norway: mean price per m² of homes sold per kommune (SSB 14545), in NOK.
  {
    id: 'house_price_no',
    labelKey: 'layer.house_price_no',
    property: 'house_price_sqm_nok',
    unit: 'kr/m²',
    colors: ['#ffffb2', '#fed976', '#feb24c', '#fd8d3c', '#fc4e2a', '#e31a1c', '#bd0026', '#800026'],
    stops: [13000, 19500, 24500, 28000, 33000, 40500, 55000, 98000],
    format: nokSqm,
  },
  {
    id: 'transit_access',
    labelKey: 'layer.transit_access',
    crossCountryNoteKey: 'note.xc_transit_stops',
    property: 'transit_stop_density',
    unit: '/km²',
    colors: ['#f7f4f9', '#e7e1ef', '#d4b9da', '#c994c7', '#df65b0', '#e7298a', '#ce1256', '#91003f'],
    stops: [5, 10, 20, 40, 60, 80, 120, 200],
    format: stops,
  },
  {
    id: 'air_quality',
    labelKey: 'layer.air_quality',
    property: 'air_quality_index',
    unit: '',
    colors: ['#1a9850', '#66bd63', '#a6d96a', '#d9ef8b', '#fee08b', '#fdae61', '#f46d43', '#d73027'],
    stops: [18, 22, 26, 30, 34, 38, 42, 48],
    format: age,
    higherIsBetter: false,
    gridProperty: 'air_quality',
  },
  {
    id: 'crime_rate',
    labelKey: 'layer.crime_rate',
    property: 'crime_index',
    unit: '/1000',
    colors: ['#f7fcf5', '#d5efcf', '#a1d99b', '#74c476', '#f9d057', '#fd8d3c', '#e5533d', '#b00026'],
    stops: [20, 35, 50, 65, 80, 100, 130, 170],
    byCountry: { se: { stops: [65, 78, 94, 104, 114, 128, 148, 245] }, no: { stops: [23, 32, 37, 44, 51, 59, 69, 100] }, nl: { stops: [11, 16, 20, 25, 31, 39, 57, 180] }, ie: { stops: [4, 8, 11, 14.5, 18.5, 26, 41, 91] }, uk: { stops: [17, 34, 46, 57, 70, 87, 115, 240] }, es: { stops: [25, 29.5, 33.5, 38.5, 42, 46, 59, 97] }, fr: { stops: [14.9, 21, 27, 33, 40, 49.5, 63, 105] } },
    format: perThousand,
    higherIsBetter: false,
  },
  // Crimes against life and health — what "safety" actually means to a resident,
  // and only 8 % of the total-offences figure above (which is 47 % property and
  // 22 % traffic infractions). Five-year mean, withheld under 2,000 residents:
  // at ~8.5 per 1,000 a small municipality sees single digits a year.
  {
    id: 'violent_crime',
    labelKey: 'layer.violent_crime',
    property: 'violent_crime_rate',
    unit: '/1000',
    colors: ['#f7fcf5', '#d5efcf', '#a1d99b', '#74c476', '#f9d057', '#fd8d3c', '#e5533d', '#b00026'],
    stops: [3, 4.5, 5.5, 6.5, 7.5, 9, 11, 13],
    byCountry: { se: { stops: [4, 5.5, 6.5, 7.5, 8.5, 9.5, 11, 14] }, no: { stops: [3.3, 4.7, 5.6, 6.3, 7.4, 8.6, 10, 13] }, nl: { stops: [0.5, 1.1, 1.7, 2.2, 2.9, 3.8, 5.7, 18] }, ie: { stops: [0.8, 1.7, 2.3, 3, 3.7, 4.5, 6.2, 12] }, uk: { stops: [7.7, 14.5, 18, 23, 30, 38, 52, 98] }, es: { stops: [0.71, 0.84, 1.1, 1.34, 1.54, 1.82, 3.3, 6.9] }, fr: { stops: [2.58, 4.3, 6, 7.5, 9.3, 11.7, 14.4, 21] } },
    format: perThousand,
    higherIsBetter: false,
  },
  // Offences against property — theft, break-ins, damage. The largest single
  // component of the total and the one most people can act on.
  {
    id: 'property_crime',
    labelKey: 'layer.property_crime',
    property: 'property_crime_rate',
    unit: '/1000',
    colors: ['#f7fcf5', '#d5efcf', '#a1d99b', '#74c476', '#f9d057', '#fd8d3c', '#e5533d', '#b00026'],
    stops: [14, 19, 24, 30, 36, 44, 55, 70],
    byCountry: { se: { stops: [32, 38, 45, 52, 58, 64, 78, 160] }, no: { stops: [3, 4.7, 6.7, 9, 12.5, 16.5, 23, 42] }, nl: { stops: [2, 4, 6, 8, 11, 16, 25, 90] }, ie: { stops: [1.8, 3.6, 5.2, 6.8, 8.9, 12.5, 21, 42] }, uk: { stops: [5.4, 12, 16.5, 21, 26.5, 34.5, 45, 107] }, es: { stops: [4.4, 5.3, 6.4, 8.1, 9.7, 12.8, 19.8, 42] }, fr: { stops: [3.9, 6.5, 9.1, 11.8, 15.2, 20, 28.5, 61] } },
    format: perThousand,
    higherIsBetter: false,
  },
  // --- Phase 3: Services & Amenities ---
  // Stops for the service layers are the 12/26/40/54/68/80/90/97th percentiles of
  // the NON-ZERO values, rounded for legibility. The previous round numbers
  // (0.5, 1, 2, ... ) predated the rounding fix and assumed urban-scale
  // densities: only 3-8 % of postal areas reached even the first stop, so
  // 92-97 % of the country shared one flat colour and the top two stops were
  // unreachable nationally. See scripts/services_honesty_2026_08.py. Daycare and
  // school stops were re-derived the same way in 2026-10, when both layers moved
  // from OSM to the national registers (scripts/fetch_education_registers.py).
  {
    id: 'daycare_density',
    labelKey: 'layer.daycare_density',
    property: 'daycare_density',
    unit: '/km²',
    colors: ['#f7fbff', '#deebf7', '#c6dbef', '#9ecae1', '#6baed6', '#4292c6', '#2171b5', '#084594'],
    stops: [0.006, 0.015, 0.03, 0.065, 0.25, 0.65, 1.4, 3.4],
    format: density,
  },
  {
    id: 'school_density',
    labelKey: 'layer.school_density',
    property: 'school_density',
    unit: '/km²',
    colors: ['#f7fbff', '#deebf7', '#c6dbef', '#9ecae1', '#6baed6', '#4292c6', '#2171b5', '#084594'],
    stops: [0.005, 0.01, 0.02, 0.03, 0.08, 0.25, 0.55, 1.35],
    format: density,
  },
  {
    id: 'healthcare_access',
    labelKey: 'layer.healthcare_access',
    property: 'healthcare_density',
    unit: '/km²',
    colors: ['#fff5eb', '#fee6ce', '#fdd0a2', '#fdae6b', '#fd8d3c', '#f16913', '#d94801', '#8c2d04'],
    stops: [0.006, 0.01, 0.025, 0.06, 0.2, 0.6, 1.5, 7.5],
    format: density,
  },
  {
    id: 'restaurant_density',
    labelKey: 'layer.restaurant_density',
    property: 'restaurant_density',
    unit: '/km²',
    colors: ['#ffffcc', '#ffeda0', '#fed976', '#feb24c', '#fd8d3c', '#fc4e2a', '#e31a1c', '#b10026'],
    stops: [0.007, 0.015, 0.03, 0.065, 0.2, 0.7, 2.5, 14],
    format: density,
  },
  {
    id: 'grocery_access',
    labelKey: 'layer.grocery_access',
    property: 'grocery_density',
    unit: '/km²',
    colors: ['#f7fcf0', '#e0f3db', '#ccebc5', '#a8ddb5', '#7bccc4', '#4eb3d3', '#2b8cbe', '#08589e'],
    stops: [0.005, 0.01, 0.02, 0.055, 0.2, 0.5, 1, 3],
    format: density,
  },
  {
    // LIPAS is still stored at one decimal — its upstream API 500s reproducibly
    // at page 271 of the 489-page walk, so it could not be refetched at the new
    // precision. These stops therefore sit on the 0.1 quantisation grid rather
    // than on percentiles; revisit once fetch_lipas.py can complete a run.
    id: 'sports_facilities',
    labelKey: 'layer.sports_facilities',
    property: 'sports_facility_density',
    unit: '/km²',
    colors: ['#f7fcf5', '#d5efcf', '#a1d99b', '#74c476', '#41ab5d', '#238b45', '#006d2c', '#00441b'],
    stops: [0.1, 0.2, 0.3, 0.5, 1, 2, 4, 10],
    format: density,
  },
  {
    // NOTE: this counts OSM way *records*, not length, so it partly measures how
    // finely contributors split ways. Replacing it with real km/km² from
    // Digiroad (dr_tielinkki, linkkityyp=8) is tracked separately.
    id: 'cycling_infra',
    labelKey: 'layer.cycling_infra',
    property: 'cycling_density',
    unit: '/km²',
    colors: ['#f7fcf5', '#e5f5e0', '#c7e9c0', '#a1d99b', '#74c476', '#41ab5d', '#238b45', '#005a32'],
    stops: [0.045, 0.15, 0.35, 1, 5, 19, 47, 100],
    format: density,
  },
  {
    id: 'single_person_hh',
    labelKey: 'layer.single_person_hh',
    property: 'single_person_hh_pct',
    unit: '%',
    colors: ['#ffffd4', '#fee391', '#fec44f', '#fe9929', '#ec7014', '#cc4c02', '#993404', '#662506'],
    stops: [10, 20, 30, 40, 50, 60, 70, 85],
    format: pct,
  },
  // CF-4: Change over time layers
  {
    id: 'income_change',
    labelKey: 'layer.income_change',
    property: 'income_change_pct',
    unit: '%',
    colors: ['#b2182b', '#d6604d', '#f4a582', '#fddbc7', '#d1e5f0', '#92c5de', '#4393c3', '#2166ac'],
    stops: [-15, -10, -5, 0, 5, 10, 15, 25],
    format: pct,
    divergingCenter: 0,
  },
  {
    id: 'population_change',
    labelKey: 'layer.population_change',
    crossCountryNoteKey: 'note.xc_population_change',
    property: 'population_change_pct',
    unit: '%',
    colors: ['#b2182b', '#d6604d', '#f4a582', '#fddbc7', '#d1e5f0', '#92c5de', '#4393c3', '#2166ac'],
    stops: [-15, -10, -5, 0, 5, 10, 15, 25],
    format: pct,
    divergingCenter: 0,
  },
  // CF-6: forward-looking projected population change 2024→2040 (StatFin
  // Väestöennuste 2024, municipal base projection assigned to postal codes —
  // is_proxy). Same diverging ramp/center as population_change (growth good,
  // decline bad). Distinct from the backward-looking, real-postal
  // population_change layer.
  {
    id: 'population_projection',
    labelKey: 'layer.population_projection',
    crossCountryNoteKey: 'note.xc_projection',
    property: 'population_projection_pct',
    unit: '%',
    colors: ['#b2182b', '#d6604d', '#f4a582', '#fddbc7', '#d1e5f0', '#92c5de', '#4393c3', '#2166ac'],
    stops: [-15, -10, -5, 0, 5, 10, 15, 25],
    format: pct,
    divergingCenter: 0,
  },  // Total net migration per 1,000 residents a year, 2023–2025 (StatFin muutl 11ae,
  // municipal — is_proxy). Diverging like population_change: inflow good, outflow bad.
  {
    id: 'net_migration',
    labelKey: 'layer.net_migration',
    property: 'net_migration_rate',
    unit: '‰',
    colors: ['#b2182b', '#d6604d', '#f4a582', '#fddbc7', '#d1e5f0', '#92c5de', '#4393c3', '#2166ac'],
    stops: [-15, -10, -5, 0, 5, 10, 15, 20],
    format: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} ‰`,
    divergingCenter: 0,
  },
  // 2026 municipal income tax rate (Verohallinto, municipal — is_proxy). Åland's
  // 17–19.7 % sit above the ramp: the 2023 wellbeing-services reform cut every
  // mainland rate by 12.64 points and did not apply there.
  {
    id: 'municipal_tax',
    labelKey: 'layer.municipal_tax',
    property: 'municipal_tax_rate',
    unit: '%',
    colors: ['#f7fcf5', '#d5efcf', '#a1d99b', '#74c476', '#f9d057', '#fd8d3c', '#e5533d', '#b00026'],
    stops: [5, 7, 8, 8.5, 9, 9.5, 10, 11],
    format: (v) => `${v.toFixed(2)} %`,
    higherIsBetter: false,
  },

  {
    id: 'unemployment_change',
    labelKey: 'layer.unemployment_change',
    property: 'unemployment_change_pct',
    unit: '%',
    colors: ['#2166ac', '#4393c3', '#92c5de', '#d1e5f0', '#fddbc7', '#f4a582', '#d6604d', '#b2182b'],
    stops: [-30, -20, -10, 0, 10, 20, 30, 50],
    format: pct,
    higherIsBetter: false,
    divergingCenter: 0,
  },
  // CF-7: crime change over time (rising crime is worse → reversed ramp like unemployment_change)
  {
    id: 'crime_index_change',
    labelKey: 'layer.crime_index_change',
    property: 'crime_index_change_pct',
    unit: '%',
    colors: ['#2166ac', '#4393c3', '#92c5de', '#d1e5f0', '#fddbc7', '#f4a582', '#d6604d', '#b2182b'],
    stops: [-30, -20, -10, 0, 10, 20, 30, 50],
    format: pct,
    higherIsBetter: false,
    divergingCenter: 0,
  },
  // --- Phase 7: New data layers ---
  // #1 Voting & Political
  {
    id: 'voter_turnout',
    labelKey: 'layer.voter_turnout',
    crossCountryNoteKey: 'note.xc_turnout',
    property: 'voter_turnout_pct',
    unit: '%',
    colors: BLUES,
    stops: [40, 50, 55, 60, 65, 70, 75, 85],
    format: pct,
  },
  {
    id: 'party_diversity',
    labelKey: 'layer.party_diversity',
    property: 'party_diversity_index',
    unit: '',
    colors: ['#f7f4f9', '#e7e1ef', '#d4b9da', '#c994c7', '#df65b0', '#e7298a', '#ce1256', '#91003f'],
    stops: [0.4, 0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.85],
    byCountry: { se: { stops: [0.56, 0.66, 0.69, 0.71, 0.73, 0.74, 0.76, 0.8] }, no: { stops: [0.62, 0.655, 0.67, 0.68, 0.69, 0.7, 0.71, 0.735] }, nl: { stops: [0.67, 0.695, 0.705, 0.72, 0.73, 0.745, 0.755, 0.78] }, ie: { stops: [0.69, 0.72, 0.75, 0.78, 0.8, 0.81, 0.83, 0.89] }, uk: { stops: [0.6, 0.68, 0.715, 0.74, 0.77, 0.8, 0.835, 0.895] }, fr: { stops: [0.56, 0.63, 0.67, 0.7, 0.72, 0.75, 0.79, 0.85] }, es: { stops: [0.58, 0.65, 0.69, 0.71, 0.74, 0.77, 0.82, 0.88] } },
    format: gini,
  },
  // Political lean — vote-weighted left–right position (0 = left … 100 = right),
  // weighted by 2023 party vote shares using Chapel Hill Expert Survey (CHES 2019)
  // left–right placements. Diverging palette pinned to the ideological midpoint 50
  // (Finnish convention: red = left, blue = right). Neutral metric, no better/worse.
  {
    id: 'political_lean',
    labelKey: 'layer.political_lean',
    property: 'political_lean_index',
    unit: '',
    colors: ['#b2182b', '#ef8a62', '#fddbc7', '#f7f7f7', '#d1e5f0', '#67a9cf', '#2166ac', '#053061'],
    stops: [44, 48, 50, 52, 56, 60, 64, 70],
    format: score,
    divergingCenter: 50,
  },
  // Per-party vote shares (% of valid votes, 2023 parliamentary). Each rendered
  // alone, so a single-hue ramp per party reads cleanly. Higher ≠ better.
  {
    id: 'party_kok',
    labelKey: 'layer.party_kok',
    property: 'party_vote_kok_pct',
    unit: '%',
    colors: BLUES,
    stops: [4, 8, 14, 20, 26, 32, 38, 44],
    format: pct,
  },
  {
    id: 'party_sdp',
    labelKey: 'layer.party_sdp',
    property: 'party_vote_sdp_pct',
    unit: '%',
    colors: REDS,
    stops: [5, 10, 15, 20, 25, 30, 35, 40],
    format: pct,
  },
  {
    id: 'party_ps',
    labelKey: 'layer.party_ps',
    property: 'party_vote_ps_pct',
    unit: '%',
    colors: INDIGO,
    stops: [5, 12, 20, 28, 35, 42, 48, 55],
    format: pct,
  },
  {
    id: 'party_kesk',
    labelKey: 'layer.party_kesk',
    property: 'party_vote_kesk_pct',
    unit: '%',
    colors: GREENS,
    stops: [3, 8, 16, 24, 32, 40, 48, 56],
    format: pct,
  },
  {
    id: 'party_vihr',
    labelKey: 'layer.party_vihr',
    property: 'party_vote_vihr_pct',
    unit: '%',
    colors: YLGN,
    stops: [1, 2, 4, 6, 8, 10, 12, 15],
    format: pct,
  },
  {
    id: 'party_vas',
    labelKey: 'layer.party_vas',
    property: 'party_vote_vas_pct',
    unit: '%',
    colors: RDPU,
    stops: [1, 3, 6, 9, 12, 16, 20, 28],
    format: pct,
  },
  {
    id: 'party_rkp',
    labelKey: 'layer.party_rkp',
    property: 'party_vote_rkp_pct',
    unit: '%',
    colors: YLORBR,
    stops: [1, 3, 6, 12, 25, 45, 65, 88],
    format: pct,
  },
  // Sweden's eight Riksdag parties, 2026 (% of valid votes counted in the districts).
  seParty('s', REDS, [13.5, 19, 23, 26, 29, 32, 36.5, 45]),
  seParty('m', BLUES, [5, 11, 15, 17.5, 19.5, 22, 25.5, 35.5]),
  seParty('sd', YLORBR, [5, 8, 12, 15.5, 18.5, 22, 26, 34]),
  seParty('v', RDPU, [1.5, 3, 4, 5, 6.5, 9, 14.5, 33.5]),
  seParty('c', GREENS, [1, 3, 4.5, 5.5, 7, 8, 10, 15]),
  seParty('kd', INDIGO, [1.5, 3, 4.5, 5.5, 6.5, 7, 8.5, 13]),
  seParty('mp', YLGN, [1.5, 2.5, 3.5, 4, 5, 6.5, 9, 18.5]),
  seParty('l', ['#f7fcf0', '#e0f3db', '#ccebc5', '#a8ddb5', '#7bccc4', '#4eb3d3', '#2b8cbe', '#08589e'], [1, 2.5, 3.5, 4, 5, 6, 7.5, 13]),
  // #8 Internet & Connectivity
  {
    id: 'broadband_coverage',
    labelKey: 'layer.broadband_coverage',
    crossCountryNoteKey: 'note.xc_broadband',
    property: 'broadband_coverage_pct',
    unit: '%',
    colors: ['#f7fcf5', '#e5f5e0', '#c7e9c0', '#a1d99b', '#74c476', '#41ab5d', '#238b45', '#005a32'],
    stops: [30, 50, 60, 70, 80, 85, 90, 98],
    format: pct,
  },
  {
    id: 'ev_charging_density',
    labelKey: 'layer.ev_charging_density',
    property: 'ev_charging_density',
    unit: '/km²',
    colors: ['#f7fcf5', '#e5f5e0', '#c7e9c0', '#a1d99b', '#74c476', '#41ab5d', '#238b45', '#005a32'],
    stops: [0.5, 1, 2, 4, 6, 10, 15, 25],
    format: density,
  },
  // #10 Tree Canopy / Urban Heat Island
  {
    id: 'tree_canopy',
    labelKey: 'layer.tree_canopy',
    property: 'tree_canopy_pct',
    unit: '%',
    colors: ['#ffffcc', '#d9f0a3', '#addd8e', '#78c679', '#41ab5d', '#238443', '#006837', '#004529'],
    stops: [5, 10, 15, 20, 30, 40, 55, 75],
    format: pct,
  },
  // #12 Accessibility
  {
    id: 'transit_reachability',
    labelKey: 'layer.transit_reachability',
    crossCountryNoteKey: 'note.xc_transit_reach',
    property: 'transit_reachability_score',
    unit: '/100',
    colors: ['#67001f', '#b2182b', '#d6604d', '#f4a582', '#d1e5f0', '#92c5de', '#4393c3', '#2166ac'],
    stops: [10, 20, 30, 40, 50, 60, 70, 85],
    format: score,
    gridProperty: 'reachability',
  },
  // #11 Quick wins — derived from existing GeoJSON fields
  {
    id: 'youth_ratio',
    labelKey: 'layer.youth_ratio',
    property: 'youth_ratio_pct',
    unit: '%',
    colors: ['#ffffd4', '#fee391', '#fec44f', '#fe9929', '#ec7014', '#cc4c02', '#993404', '#662506'],
    stops: [3, 5, 7, 9, 11, 13, 16, 20],
    format: pct,
  },
  {
    id: 'gender_ratio',
    labelKey: 'layer.gender_ratio',
    property: 'gender_ratio',
    unit: '',
    colors: ['#2166ac', '#4393c3', '#92c5de', '#d1e5f0', '#fddbc7', '#f4a582', '#d6604d', '#b2182b'],
    stops: [0.8, 0.85, 0.9, 0.95, 1.0, 1.05, 1.1, 1.2],
    format: (v: number) => `${v.toFixed(2)}`,
    divergingCenter: 1.0,
  },
  {
    id: 'single_parent_hh',
    labelKey: 'layer.single_parent_hh',
    property: 'single_parent_hh_pct',
    unit: '%',
    colors: ['#f7fcf5', '#e5f5e0', '#c7e9c0', '#a1d99b', '#74c476', '#41ab5d', '#238b45', '#005a32'],
    stops: [2, 4, 6, 8, 10, 14, 18, 25],
    byCountry: { se: { stops: [3, 4.5, 5.5, 6, 7, 8, 9.5, 14] }, no: { stops: [2, 3, 3.5, 4, 4.4, 4.8, 5.3, 6.5] }, nl: { stops: [4.8, 5.6, 6.1, 6.6, 7.1, 7.6, 8.2, 10.6] }, ie: { stops: [3.5, 6.2, 7.5, 8.6, 9.8, 11, 13, 19] }, uk: { stops: [2.4, 3.7, 4.7, 5.6, 6.8, 8.1, 10, 16] }, fr: { stops: [4.3, 6.2, 7.6, 8.6, 9.6, 11, 13.4, 20] } },
    format: pct,
  },
  {
    id: 'families_with_children',
    labelKey: 'layer.families_with_children',
    property: 'families_with_children_pct',
    unit: '%',
    colors: ['#f7fcf0', '#e0f3db', '#ccebc5', '#a8ddb5', '#7bccc4', '#4eb3d3', '#2b8cbe', '#08589e'],
    stops: [5, 10, 15, 20, 25, 30, 35, 45],
    byCountry: { se: { stops: [11, 19, 24, 27, 31, 35, 41, 55] }, no: { stops: [10, 16, 19, 21, 23.5, 26, 28.5, 34] }, nl: { stops: [13, 26, 31, 33.5, 36, 38, 42, 54] }, ie: { stops: [23, 39, 44, 48, 50.5, 53, 56.5, 63] }, uk: { stops: [13.5, 21.5, 24.5, 26.5, 28.5, 31, 34.5, 44.5] }, fr: { stops: [14, 20, 25.5, 29, 32, 35.5, 39, 47.5] } },
    format: pct,
  },
  {
    id: 'tech_sector_jobs',
    labelKey: 'layer.tech_sector_jobs',
    property: 'tech_sector_pct',
    unit: '%',
    colors: ['#f7f4f9', '#e7e1ef', '#d4b9da', '#c994c7', '#df65b0', '#e7298a', '#ce1256', '#91003f'],
    stops: [2, 4, 6, 8, 12, 16, 22, 30],
    format: pct,
  },
  {
    id: 'healthcare_workers',
    labelKey: 'layer.healthcare_workers',
    property: 'healthcare_workers_pct',
    unit: '%',
    colors: ['#fff5eb', '#fee6ce', '#fdd0a2', '#fdae6b', '#fd8d3c', '#f16913', '#d94801', '#8c2d04'],
    stops: [2, 4, 6, 8, 10, 14, 18, 25],
    format: pct,
  },
  // #12 Phase 8: More demographic detail + trends
  {
    id: 'employment_rate',
    labelKey: 'layer.employment_rate',
    property: 'employment_rate',
    unit: '%',
    colors: ['#d73027', '#f46d43', '#fdae61', '#fee08b', '#d9ef8b', '#a6d96a', '#66bd63', '#1a9850'],
    // Employed per 100 residents aged 20–64 in both countries (SCB's definition;
    // Finland's from Paavo, see prepare_data.fi_employment_rate), so one scale.
    stops: [62, 70, 75, 78.5, 81, 83.5, 86, 90],
    byCountry: { no: { stops: [69, 72.5, 74, 76, 77, 78.5, 79.5, 82] }, nl: { stops: [60, 66, 69, 71, 73, 75, 78, 84] }, ie: { stops: [42, 49.5, 52.5, 54.5, 56.5, 58, 60.5, 66] }, uk: { stops: [41.5, 50.5, 54, 56, 58.5, 60.5, 63.5, 71] }, es: { stops: [30.5, 37.5, 41.5, 44.5, 47, 50, 54, 62] }, fr: { stops: [46, 58, 65, 68, 70, 73, 75, 79] } },
    format: pct,
  },
  {
    id: 'elderly_ratio',
    labelKey: 'layer.elderly_ratio',
    property: 'elderly_ratio_pct',
    unit: '%',
    colors: ['#f7fbff', '#deebf7', '#c6dbef', '#9ecae1', '#6baed6', '#4292c6', '#2171b5', '#084594'],
    stops: [5, 10, 15, 20, 25, 30, 35, 45],
    byCountry: { no: { stops: [9, 13, 15.5, 17.5, 20, 22, 25, 32], labelKey: 'layer.elderly_67' } },
    format: pct,
  },
  {
    id: 'avg_household_size',
    labelKey: 'layer.avg_household_size',
    property: 'avg_household_size',
    unit: '',
    colors: ['#f7f4f9', '#e7e1ef', '#d4b9da', '#c994c7', '#df65b0', '#e7298a', '#ce1256', '#91003f'],
    stops: [1.0, 1.3, 1.5, 1.7, 1.9, 2.2, 2.5, 3.0],
    format: (v: number) => `${v.toFixed(2)}`,
  },
  {
    id: 'manufacturing_jobs',
    labelKey: 'layer.manufacturing_jobs',
    property: 'manufacturing_jobs_pct',
    unit: '%',
    colors: ['#ffffd4', '#fee391', '#fec44f', '#fe9929', '#ec7014', '#cc4c02', '#993404', '#662506'],
    stops: [1, 3, 5, 8, 12, 18, 25, 35],
    format: pct,
  },
  {
    id: 'public_sector_jobs',
    labelKey: 'layer.public_sector_jobs',
    property: 'public_sector_jobs_pct',
    unit: '%',
    colors: ['#f7fcf5', '#e5f5e0', '#c7e9c0', '#a1d99b', '#74c476', '#41ab5d', '#238b45', '#005a32'],
    stops: [1, 3, 5, 8, 12, 16, 22, 30],
    format: pct,
  },
  {
    id: 'service_sector_jobs',
    labelKey: 'layer.service_sector_jobs',
    property: 'service_sector_jobs_pct',
    unit: '%',
    colors: ['#fff5eb', '#fee6ce', '#fdd0a2', '#fdae6b', '#fd8d3c', '#f16913', '#d94801', '#8c2d04'],
    stops: [30, 45, 55, 65, 70, 80, 85, 95],
    format: pct,
  },
  {
    id: 'new_construction',
    labelKey: 'layer.new_construction',
    property: 'new_construction_pct',
    unit: '%',
    colors: ['#f7fcf5', '#e5f5e0', '#c7e9c0', '#a1d99b', '#74c476', '#41ab5d', '#238b45', '#005a32'],
    stops: [0, 2, 5, 8, 12, 18, 25, 40],
    format: pct,
  },
  // Sweden: residential buildings built 2021 or later, per DeSO (SCB TAB6540). Finished
  // buildings, where Finland's new_construction counts ones under way.
  {
    id: 'new_buildings_se',
    labelKey: 'layer.new_buildings_se',
    property: 'new_buildings_pct',
    unit: '%',
    colors: ['#f7fcf5', '#e5f5e0', '#c7e9c0', '#a1d99b', '#74c476', '#41ab5d', '#238b45', '#005a32'],
    stops: [0, 0.2, 0.6, 1.3, 3, 6, 12, 25],
    format: pct,
  },
  // --- Phase 9: Real open data layers ---
  {
    id: 'rental_price',
    labelKey: 'layer.rental_price',
    property: 'rental_price_sqm',
    unit: '€/m²/kk',
    colors: ['#ffffb2', '#fed976', '#feb24c', '#fd8d3c', '#fc4e2a', '#e31a1c', '#bd0026', '#800026'],
    stops: [8, 12, 15, 18, 21, 25, 30, 40],
    byCountry: { es: { stops: [2.09, 3.1, 4, 4.9, 6.1, 7.4, 9.4, 15.2] }, fr: { stops: [7.7, 8.9, 10.2, 11.4, 12.6, 14.3, 17.4, 26.5] } },
    format: euroSqmMonth,
  },
  // Sweden: mean rent per m² in rental flats (SCB), kommun or Stockholm/Malmö district.
  {
    id: 'rent_se',
    labelKey: 'layer.rent_se',
    property: 'rent_sqm_month_sek',
    unit: 'kr/m²/kk',
    colors: ['#ffffb2', '#fed976', '#feb24c', '#fd8d3c', '#fc4e2a', '#e31a1c', '#bd0026', '#800026'],
    stops: [94, 103, 113, 120, 129, 135, 150, 172],
    format: sekSqmMonth,
  },
  {
    id: 'price_to_rent',
    labelKey: 'layer.price_to_rent',
    property: 'price_to_rent_ratio',
    unit: '',
    colors: ['#1a9850', '#66bd63', '#a6d96a', '#d9ef8b', '#fee08b', '#fdae61', '#f46d43', '#d73027'],
    stops: [10, 15, 18, 20, 23, 26, 30, 40],
    format: years,
    higherIsBetter: false,
  },
  // Gross: before the maintenance charge, empty months, tax and repairs. High is good for a
  // landlord but mostly means cheap homes, so the ramp is neutral, not green to red.
  {
    id: 'rental_yield',
    labelKey: 'layer.rental_yield',
    property: 'gross_rental_yield_pct',
    unit: '%',
    colors: ['#fcfbfd', '#efedf5', '#dadaeb', '#bcbddc', '#9e9ac8', '#807dba', '#6a51a3', '#4a1486'],
    stops: [3.5, 5, 6, 7, 8.5, 10, 12, 16],
    format: pct,
  },
  {
    id: 'walkability',
    labelKey: 'layer.walkability',
    property: 'walkability_index',
    unit: '/100',
    colors: ['#67001f', '#b2182b', '#d6604d', '#f4a582', '#d1e5f0', '#92c5de', '#4393c3', '#2166ac'],
    stops: [10, 20, 30, 40, 50, 60, 70, 85],
    format: score,
  },
  {
    id: 'traffic_accidents',
    labelKey: 'layer.traffic_accidents',
    property: 'traffic_accident_rate',
    unit: '/1000',
    colors: ['#f7fcf5', '#d5efcf', '#a1d99b', '#74c476', '#f9d057', '#fd8d3c', '#e5533d', '#b00026'],
    stops: [0.5, 1, 2, 3, 5, 8, 12, 20],
    byCountry: { se: { stops: [0.6, 0.75, 0.9, 1, 1.1, 1.2, 1.45, 1.8] }, no: { stops: [0.2, 0.33, 0.4, 0.5, 0.6, 0.75, 0.95, 1.8] }, nl: { stops: [0.2, 0.4, 0.6, 0.9, 1.2, 1.6, 2.5, 8.5] }, ie: { stops: [0.8, 0.96, 0.98, 1.04, 1.08, 1.12, 1.27, 1.3] }, uk: { stops: [0.5, 0.8, 1.1, 1.35, 1.6, 1.8, 2, 3] }, fr: { stops: [0, 0.21, 0.36, 0.49, 0.64, 0.89, 1.38, 3.4] } },
    format: perThousand,
    higherIsBetter: false,
  },
  {
    id: 'property_price_change',
    labelKey: 'layer.property_price_change',
    property: 'property_price_change_pct',
    unit: '%',
    colors: ['#b2182b', '#d6604d', '#f4a582', '#fddbc7', '#d1e5f0', '#92c5de', '#4393c3', '#2166ac'],
    stops: [-30, -20, -10, 0, 5, 10, 20, 40],
    format: pct,
    divergingCenter: 0,
  },
  // Sweden: change in house_price_se's mean, 2020–2025, per kommun (SCB TAB1169).
  {
    id: 'house_price_change_se',
    labelKey: 'layer.house_price_change_se',
    property: 'house_price_change_pct',
    unit: '%',
    colors: ['#b2182b', '#d6604d', '#f4a582', '#fddbc7', '#d1e5f0', '#92c5de', '#4393c3', '#2166ac'],
    stops: [-10, 0, 5, 10, 15, 20, 30, 50],
    byCountry: { nl: { stops: [-60, -40, -20, 0, 25, 40, 50, 65], labelKey: 'layer.property_price_change' }, ie: { stops: [30, 37, 45, 59, 63, 66, 72, 100], labelKey: 'layer.property_price_change' }, uk: { stops: [1, 13, 17, 21, 26, 31, 36, 43], labelKey: 'layer.property_price_change' }, fr: { stops: [-13, -6, 0, 4, 7.7, 12, 17.4, 31], labelKey: 'layer.property_price_change' } }, // CBS and the CSO count every home sold; the UK's index holds the mix still
    format: pct,
    divergingCenter: 0,
  },
  {
    id: 'school_quality',
    labelKey: 'layer.school_quality',
    property: 'school_quality_score',
    unit: '',
    colors: ['#67001f', '#b2182b', '#d6604d', '#f4a582', '#d1e5f0', '#92c5de', '#4393c3', '#2166ac'],
    stops: [30, 40, 50, 55, 60, 65, 70, 80],
    format: formatYtlGrade,
    tooltipFormat: formatYtlGradeFull,
  },
  // Sweden: upper-secondary schools' average grade points (0-20) for diploma students,
  // the mean of the schools in the DeSO (Skolverket). Not on Finland's YTL scale.
  {
    id: 'school_grades_se',
    labelKey: 'layer.school_grades_se',
    property: 'school_grade_points',
    unit: '/20',
    colors: ['#67001f', '#b2182b', '#d6604d', '#f4a582', '#d1e5f0', '#92c5de', '#4393c3', '#2166ac'],
    stops: [11.8, 12.6, 13.3, 13.7, 14, 14.5, 15.1, 17],
    format: gradePts,
  },
  {
    id: 'light_pollution',
    labelKey: 'layer.light_pollution',
    property: 'light_pollution',
    unit: 'nW/cm²/sr',
    colors: ['#000004', '#1b0c41', '#4a0c6b', '#781c6d', '#a52c60', '#cf4446', '#ed6925', '#fcffa4'],
    stops: [2, 5, 10, 25, 50, 100, 200, 400],
    format: radiance,
    higherIsBetter: false,
    gridProperty: 'radiance',
  },
  {
    id: 'noise_pollution',
    labelKey: 'layer.noise_pollution',
    property: 'noise_pollution',
    unit: 'dB',
    colors: ['#1a9850', '#66bd63', '#a6d96a', '#d9ef8b', '#fee08b', '#fdae61', '#f46d43', '#d73027'],
    stops: [40, 43, 46, 49, 52, 55, 58, 62],
    format: decibel,
    higherIsBetter: false,
  },
  // CF-19: indoor radon (STUK, postal-code median Bq/m³). 300 = Finnish action level.
  {
    id: 'radon',
    labelKey: 'layer.radon',
    property: 'radon',
    unit: 'Bq/m³',
    colors: ['#1a9850', '#66bd63', '#a6d96a', '#d9ef8b', '#fee08b', '#fdae61', '#f46d43', '#d73027'],
    stops: [50, 100, 150, 200, 300, 400, 600, 900],
    format: bq,
    higherIsBetter: false,
  },
  // CF-21: THL/Kela morbidity index (Sotkanet 5641; 100 = national average).
  {
    id: 'health_index',
    labelKey: 'layer.health_index',
    property: 'health_index',
    unit: '',
    colors: ['#1a9850', '#66bd63', '#a6d96a', '#d9ef8b', '#fee08b', '#fdae61', '#f46d43', '#d73027'],
    stops: [85, 92, 97, 100, 104, 108, 115, 130],
    format: age,
    higherIsBetter: false,
  },
  // Sweden: Försäkringskassan's ohälsotal, benefit days per resident aged 16-64, per kommun
  // (Kolada N00957). Not Kela's age-standardised morbidity index.
  {
    id: 'sickness_se',
    labelKey: 'layer.sickness_se',
    property: 'sickness_days',
    unit: 'pv',
    colors: ['#1a9850', '#66bd63', '#a6d96a', '#d9ef8b', '#fee08b', '#fdae61', '#f46d43', '#d73027'],
    stops: [12.5, 15, 17.5, 20.5, 23, 25.5, 29, 34.5],
    format: days,
    higherIsBetter: false,
  },
  // CF-20: SYKE 1/100a flood hazard exposure (% of postal land in the flood zone).
  {
    id: 'flood_risk',
    labelKey: 'layer.flood_risk',
    property: 'flood_risk_pct',
    unit: '%',
    colors: ['#f7fbff', '#deebf7', '#c6dbef', '#9ecae1', '#6baed6', '#4292c6', '#2171b5', '#084594'],
    stops: [0, 0.5, 2, 5, 10, 20, 40, 70],
    format: pct,
    higherIsBetter: false,
  },
  // Phase 10: Water proximity & building age
  {
    id: 'water_proximity',
    labelKey: 'layer.water_proximity',
    property: 'water_proximity_m',
    unit: 'm',
    colors: ['#08519c', '#3182bd', '#6baed6', '#9ecae1', '#c6dbef', '#fee0d2', '#fc9272', '#de2d26'],
    stops: [0, 50, 150, 350, 600, 1000, 1500, 2500],
    format: meters,
    higherIsBetter: false,
  },
  {
    id: 'weather_score',
    labelKey: 'layer.weather_score',
    property: 'weather_score',
    unit: '/100',
    colors: ['#2c5a8c', '#4f8bb8', '#93bfd3', '#d6e3d8', '#fdeba8', '#fbc75a', '#f39a2b', '#d9680f'],
    stops: [14, 19, 24, 28, 32, 36, 40, 44],
    format: score,
  },
  {
    id: 'building_age',
    labelKey: 'layer.building_age',
    crossCountryNoteKey: 'note.xc_building_age',
    property: 'avg_construction_year',
    unit: '',
    colors: ['#67000d', '#a50f15', '#cb181d', '#ef3b2c', '#fb6a4a', '#fc9272', '#fcbba1', '#fee0d2'],
    stops: [1940, 1955, 1965, 1975, 1985, 1995, 2005, 2015],
    // SCB's residential buildings per DeSO: older stock than Finland's municipal estimate.
    format: yearFmt,
  },
  // CF-11: construction activity — new dwellings completed 2020- per 1,000
  // residents, a municipal new-dwelling FLOW (StatFin raku 15f6) assigned to each
  // postal code (is_proxy). Sequential, neutral (count/density-like, no
  // higherIsBetter): the national counterpart to the city-only planning data.
  {
    id: 'construction_activity',
    labelKey: 'layer.construction_activity',
    property: 'construction_activity',
    unit: '/1000',
    colors: ['#f7fcfd', '#e0ecf4', '#bfd3e6', '#9ebcda', '#8c96c6', '#8c6bb1', '#88419d', '#6e016b'],
    stops: [2, 5, 10, 18, 28, 40, 55, 75],
    format: perThousand,
  },
  // CF-5: planning & development activity — the number of distinct kaavat &
  // hankkeet (municipal vireillä asemakaavat + Väylävirasto state projects) that
  // geometrically intersect each postal polygon (build_planning_data.mjs →
  // area_planning.json, REAL sub-postal geometry, is_proxy:false). Sequential and
  // NEUTRAL (a count, no higherIsBetter — active development is a preference, not
  // good/bad, like property_price/foreign_lang). Full national coverage, most
  // areas honestly 0; the lightest stop reads as "no nearby planning". Distinct
  // palette (YlGnBu) from construction_activity's BuPu in the same housing group.
  {
    id: 'active_plan_count',
    labelKey: 'layer.active_plan_count',
    property: 'active_plan_count',
    unit: '',
    colors: ['#ffffd9', '#edf8b1', '#c7e9b4', '#7fcdbb', '#41b6c4', '#1d91c0', '#225ea8', '#0c2c84'],
    stops: [0, 1, 2, 3, 4, 6, 8, 12],
    format: count,
  },
  // Sweden: new homes current detailed plans allow, per 1,000 residents, per kommun (SKR's
  // survey via Kolada N07923). A municipal total, not Finland's nearby planning cases.
  {
    id: 'planned_homes_se',
    labelKey: 'layer.planned_homes_se',
    property: 'planned_homes_per_1000',
    unit: '/1000',
    colors: ['#ffffd9', '#edf8b1', '#c7e9b4', '#7fcdbb', '#41b6c4', '#1d91c0', '#225ea8', '#0c2c84'],
    stops: [0, 10, 20, 26, 30, 40, 55, 120],
    format: perThousand,
  },
];

// Colorblind-safe palettes (8 stops each)
export type ColorblindType = 'off' | 'protanopia' | 'deuteranopia' | 'tritanopia';

const CB_PALETTES: Record<Exclude<ColorblindType, 'off'>, string[]> = {
  // Viridis — safe for protanopia (red-blind)
  protanopia: ['#440154', '#46327e', '#365c8d', '#277f8e', '#1fa187', '#4ac16d', '#9fda3a', '#fde725'],
  // Cividis — optimized for deuteranopia (green-blind)
  deuteranopia: ['#00204d', '#1a3a5c', '#40546a', '#696e78', '#918985', '#bba58e', '#e6c28f', '#ffe945'],
  // Inferno-like — safe for tritanopia (blue-blind)
  tritanopia: ['#000004', '#2c115f', '#711f81', '#b63679', '#ee605e', '#fb9d3a', '#f7e54a', '#fcffa4'],
};

// Single CVD-safe diverging ramp (blue → near-neutral grey → orange), defined low→high.
// Shared by all three colorblind modes: blue/orange poles stay distinguishable under
// protan/deutan/tritan vision while the grey center preserves a diverging layer's
// neutral midpoint (which the sequential CB_PALETTES would destroy).
const CB_DIVERGING: string[] = ['#2c7bb6', '#5ca9d6', '#a6cee3', '#dcdcdc', '#fdd49e', '#fdae61', '#e8722a', '#b8531a'];

let colorblindMode: ColorblindType = 'off';

/**
 * Switch the colorblind-safe palette mode. Invalidates the substituted-layer
 * cache so getLayerById rebuilds configs, and persists the choice to
 * localStorage key 'naapurustot-colorblind' (restored at module load).
 */
export function setColorblindMode(mode: ColorblindType) {
  if (colorblindMode !== mode) cbLayerCache.clear();
  colorblindMode = mode;
  try { localStorage.setItem('naapurustot-colorblind', mode); } catch { /* localStorage unavailable */ }
}

export function getColorblindMode(): ColorblindType {
  return colorblindMode;
}

// Initialize from localStorage
const VALID_CB_MODES = new Set<string>(['protanopia', 'deuteranopia', 'tritanopia']);
try {
  const stored = localStorage.getItem('naapurustot-colorblind');
  if (stored === '1') colorblindMode = 'protanopia'; // migrate old boolean
  else if (stored && VALID_CB_MODES.has(stored)) colorblindMode = stored as ColorblindType;
} catch { /* localStorage unavailable */ }

/**
 * Linearly resample a colorblind-safe palette to match the number of stops a layer needs.
 * When count > palette length, intermediate colors are interpolated via RGB lerp.
 */
function resamplePalette(palette: string[], count: number): string[] {
  if (count === palette.length) return palette;
  if (count <= 1) return [palette[0]];
  const result: string[] = [];
  for (let i = 0; i < count; i++) {
    // Map output index to a fractional position in the source palette
    const t = (i / (count - 1)) * (palette.length - 1);
    const lo = Math.floor(t);
    const hi = Math.min(lo + 1, palette.length - 1);
    const frac = t - lo;
    if (frac === 0 || lo === hi) {
      result.push(palette[lo]);
    } else {
      // Lerp between two adjacent palette colors
      const c1 = parseInt(palette[lo].slice(1), 16);
      const c2 = parseInt(palette[hi].slice(1), 16);
      const r = Math.round(((c1 >> 16) & 0xff) * (1 - frac) + ((c2 >> 16) & 0xff) * frac);
      const g = Math.round(((c1 >> 8) & 0xff) * (1 - frac) + ((c2 >> 8) & 0xff) * frac);
      const b = Math.round((c1 & 0xff) * (1 - frac) + (c2 & 0xff) * frac);
      result.push(`#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`);
    }
  }
  return result;
}

// Warmth of a #rrggbb color: red minus blue. Positive = warm, negative = cool.
function warmth(hex: string): number {
  const c = parseInt(hex.slice(1), 16);
  return ((c >> 16) & 0xff) - (c & 0xff);
}

// True when the original ramp runs warm→cool (low end warmer than high end), so the
// cool→warm CB_DIVERGING palette must be reversed to preserve the layer's polarity.
function runsWarmToCool(colors: string[]): boolean {
  return warmth(colors[0]) > warmth(colors[colors.length - 1]);
}

// O(1) layer lookup instead of O(n) Array.find() on every call.
// getLayerById is called on every hover (tooltip), layer switch, and map paint update.
/**
 * Which layers each country other than HOME has. HOME (Finland) has every layer except
 * the other countries' own (`ONLY_LAYERS`); another country has exactly the layers in
 * `COUNTRY_LAYERS`, its own plus the shared keys its publisher defines (data_sources.json
 * `countries.<id>`). A new country adds one entry to each.
 *
 * Sweden (SCB, DeSO 2025): its own layers first.
 */
const SE_ONLY_LAYERS: ReadonlySet<LayerId> = new Set<LayerId>([
  'economic_standard', 'low_economic_standard', 'foreign_background',
  'party_se_s', 'party_se_m', 'party_se_sd', 'party_se_v', 'party_se_c', 'party_se_kd',
  'party_se_mp', 'party_se_l', 'house_price_se', 'house_price_change_se', 'rent_se', 'new_buildings_se',
  'school_grades_se', 'sickness_se', 'pensioners_se', 'planned_homes_se',
]);
const SE_LAYERS: ReadonlySet<LayerId> = new Set<LayerId>([
  ...SE_ONLY_LAYERS,
  // Comparable across the border (same definition, product or method): Finland's stops
  // for both. Where a source or base still differs, crossCountryNoteKey says so on the
  // legend — jobs per resident and mean age are Sweden's municipal figures, transit stops
  // are Digiroad's register in Finland and OpenStreetMap in Sweden, and so on.
  'population_density', 'elderly_ratio', 'gender_ratio', 'avg_household_size', 'single_person_hh',
  'building_age', 'avg_age', 'job_self_sufficiency', 'broadband_coverage', 'voter_turnout',
  'transit_access', 'school_density', 'healthcare_access', 'restaurant_density',
  'grocery_access', 'cycling_infra', 'air_quality', 'walkability', 'water_proximity', 'weather_score',
  'ev_charging_density', 'tree_canopy', 'noise_pollution', 'light_pollution',
  'construction_activity', 'population_projection', 'crime_index_change', 'political_lean', 'population_change',
  'transit_reachability', 'employment_rate', 'foreign_lang', 'origin_europe', 'origin_outside_europe',
  // Not comparable (own `byCountry` stops): different registers (unemployment), counting rules (Brå's
  // crime, Trafikanalys's injury-only accidents), bases (households vs residents for
  // tenure and house type; children under 25 vs 18; education 25–65 vs 18+) or party
  // systems. Each country is coloured on its own scale, including when both are shown.
  'unemployment', 'education', 'ownership', 'rental', 'detached_houses',
  'families_with_children', 'single_parent_hh', 'violent_crime', 'property_crime', 'crime_rate',
  'traffic_accidents', 'party_diversity',
  // One scale for every country (utils/countryRanges.ts).
  'quality_index',
]);

/** Norway (SSB, delområder): the tract's own population, income and households, services and
 *  environment; the rest is its kommune's or city district's (docs/NORWAY_EXPANSION.md). */
const NO_ONLY_LAYERS: ReadonlySet<LayerId> = new Set<LayerId>(['household_income_no', 'house_price_no', 'foreign_background']);
const NO_LAYERS: ReadonlySet<LayerId> = new Set<LayerId>([
  ...NO_ONLY_LAYERS,
  // Comparable: Finland's stops.
  'population_density', 'gender_ratio', 'avg_household_size', 'single_person_hh', 'building_age', 'avg_age',
  'job_self_sufficiency', 'voter_turnout', 'transit_access', 'school_density', 'daycare_density',
  'healthcare_access', 'restaurant_density', 'grocery_access', 'cycling_infra', 'air_quality', 'walkability',
  'water_proximity', 'weather_score', 'ev_charging_density', 'tree_canopy', 'noise_pollution', 'light_pollution',
  'construction_activity', 'population_projection', 'foreign_lang',
  ...ORIGIN_LAYERS,
  // Not comparable (own stops): 67+ rather than 65+, rates over ages 20–66, SSB's own
  // counting of crime, and distributions so much narrower that Finland's scale is one colour.
  'elderly_ratio', 'employment_rate', 'unemployment', 'education', 'ownership', 'rental', 'detached_houses',
  'families_with_children', 'single_parent_hh', 'violent_crime', 'property_crime', 'crime_rate',
  'traffic_accidents', 'party_diversity',
  'quality_index',
]);

/** The Netherlands (CBS, wijken 2023): nearly everything is the wijk's own; work, mean age,
 *  prices over time, building and the election are its gemeente's (docs/NETHERLANDS_EXPANSION.md). */
const NL_ONLY_LAYERS: ReadonlySet<LayerId> = new Set<LayerId>(['household_income_nl', 'home_value_nl', 'house_price_change_se', 'foreign_background']);
const NL_LAYERS: ReadonlySet<LayerId> = new Set<LayerId>([
  ...NL_ONLY_LAYERS,
  // Comparable: Finland's stops.
  'population_density', 'elderly_ratio', 'gender_ratio', 'avg_household_size', 'single_person_hh', 'building_age',
  'avg_age', 'job_self_sufficiency', 'voter_turnout', 'transit_access', 'transit_reachability', 'school_density',
  'daycare_density', 'healthcare_access', 'restaurant_density', 'grocery_access', 'cycling_infra', 'air_quality',
  'walkability', 'water_proximity', 'weather_score', 'ev_charging_density', 'tree_canopy', 'noise_pollution', 'light_pollution',
  'construction_activity', 'population_projection', 'crime_index_change', 'population_change', 'foreign_lang',
  'origin_europe', 'origin_outside_europe',
  // Not comparable (own stops): ages 15–74 for work, CBS's low-income line, shares of
  // dwellings rather than households, children of any age, Dutch counting of crime.
  'low_income', 'employment_rate', 'unemployment', 'education', 'ownership', 'rental', 'detached_houses',
  'families_with_children', 'single_parent_hh', 'violent_crime', 'property_crime', 'crime_rate',
  'traffic_accidents', 'party_diversity',
  'quality_index',
]);

/** Ireland (CSO, Electoral Divisions 2022): the census figures are the division's own; prices,
 *  building, crime, accidents and the election are coarser (docs/IRELAND_EXPANSION.md). */
const IE_ONLY_LAYERS = NL_ONLY_LAYERS;
const IE_LAYERS: ReadonlySet<LayerId> = new Set<LayerId>([
  ...IE_ONLY_LAYERS,
  // Comparable: Finland's stops.
  'population_density', 'elderly_ratio', 'gender_ratio', 'avg_household_size', 'single_person_hh', 'building_age',
  'avg_age', 'voter_turnout', 'transit_access', 'transit_reachability', 'school_density', 'healthcare_access',
  'restaurant_density', 'grocery_access', 'cycling_infra', 'air_quality', 'walkability', 'water_proximity', 'weather_score',
  'ev_charging_density', 'tree_canopy', 'noise_pollution', 'light_pollution', 'construction_activity',
  'population_change', 'foreign_lang',
  // Not comparable (own stops): work among everyone over 15, the census's unemployed, children
  // of any age, Irish counting of crime.
  'employment_rate', 'unemployment', 'education', 'ownership', 'rental', 'detached_houses',
  'families_with_children', 'single_parent_hh', 'violent_crime', 'property_crime', 'crime_rate',
  'traffic_accidents', 'party_diversity',
  'quality_index',
]);

/** The United Kingdom (areas of the 2021 and 2022 censuses): most figures are the area's own;
 *  crime, accidents, building, price change and the election are coarser (docs/UK_EXPANSION.md). */
const UK_ONLY_LAYERS: ReadonlySet<LayerId> = new Set<LayerId>(['disposable_income_uk', 'home_value_uk', 'house_price_change_se', 'foreign_background']);
const UK_LAYERS: ReadonlySet<LayerId> = new Set<LayerId>([
  ...UK_ONLY_LAYERS,
  // Comparable: Finland's stops.
  'population_density', 'elderly_ratio', 'gender_ratio', 'avg_household_size', 'single_person_hh', 'building_age',
  'avg_age', 'voter_turnout', 'transit_access', 'school_density', 'healthcare_access',
  'restaurant_density', 'grocery_access', 'cycling_infra', 'air_quality', 'walkability', 'water_proximity', 'weather_score',
  'ev_charging_density', 'tree_canopy', 'light_pollution', 'construction_activity', 'population_change', 'foreign_lang',
  ...ORIGIN_LAYERS,
  // Not comparable (own stops): work among everyone over 16, the censuses' unemployed,
  // dependent children, British counting of crime.
  'employment_rate', 'unemployment', 'education', 'ownership', 'rental', 'detached_houses',
  'families_with_children', 'single_parent_hh', 'violent_crime', 'property_crime', 'crime_rate',
  'traffic_accidents', 'party_diversity',
  'quality_index',
]);

/** Spain (municipalities, the largest divided): all but crime is the area's own (docs/SPAIN_EXPANSION.md). */
const ES_ONLY_LAYERS: ReadonlySet<LayerId> = new Set<LayerId>(['household_income_nl', 'foreign_background']);
const ES_LAYERS: ReadonlySet<LayerId> = new Set<LayerId>([
  ...ES_ONLY_LAYERS,
  // Comparable: Finland's stops.
  'population_density', 'elderly_ratio', 'gender_ratio', 'avg_household_size', 'single_person_hh', 'avg_age',
  'voter_turnout', 'transit_access', 'school_density', 'healthcare_access', 'restaurant_density', 'grocery_access',
  'cycling_infra', 'air_quality', 'walkability', 'water_proximity', 'weather_score', 'ev_charging_density',
  'tree_canopy', 'population_change', 'foreign_lang',
  // Not comparable (own stops): work among everyone over 16, the census's unemployed, rents
  // from tax returns, Spanish counting of crime.
  'employment_rate', 'unemployment', 'education', 'ownership', 'rental', 'rental_price', 'violent_crime',
  'property_crime', 'crime_rate', 'party_diversity',
  'quality_index',
]);

/** France (INSEE's districts and postal codes): crime, rent and the election are per commune (docs/FRANCE_EXPANSION.md). */
const FR_ONLY_LAYERS: ReadonlySet<LayerId> = new Set<LayerId>(['household_income_nl', 'house_price_change_se', 'foreign_background']);
const FR_LAYERS: ReadonlySet<LayerId> = new Set<LayerId>([
  ...FR_ONLY_LAYERS,
  // Comparable: Finland's stops.
  'population_density', 'elderly_ratio', 'gender_ratio', 'avg_household_size', 'single_person_hh', 'building_age',
  'voter_turnout', 'transit_access', 'school_density', 'healthcare_access', 'restaurant_density', 'grocery_access',
  'cycling_infra', 'air_quality', 'walkability', 'water_proximity', 'weather_score', 'ev_charging_density',
  'tree_canopy', 'foreign_lang',
  // Not comparable (own stops): work at ages 15–64, the census's unemployed, children under 25,
  // prices of houses and flats together, advertised rents with charges, French counting of crime.
  'employment_rate', 'unemployment', 'education', 'ownership', 'rental', 'detached_houses', 'families_with_children',
  'single_parent_hh', 'property_price', 'rental_price', 'violent_crime', 'property_crime', 'crime_rate',
  'traffic_accidents', 'party_diversity',
  'quality_index',
]);

/** Each country's own layers, which HOME does not have. */
export const ONLY_LAYERS: Partial<Record<CountryId, ReadonlySet<LayerId>>> = { se: SE_ONLY_LAYERS, no: NO_ONLY_LAYERS, nl: NL_ONLY_LAYERS, ie: IE_ONLY_LAYERS, uk: UK_ONLY_LAYERS, es: ES_ONLY_LAYERS, fr: FR_ONLY_LAYERS };
/** Every layer a country other than HOME has data for. */
export const COUNTRY_LAYERS: Partial<Record<CountryId, ReadonlySet<LayerId>>> = { se: SE_LAYERS, no: NO_LAYERS, nl: NL_LAYERS, ie: IE_LAYERS, uk: UK_LAYERS, es: ES_LAYERS, fr: FR_LAYERS };

/** Whether a layer has data in `country`, or in any of several; with none, every layer. */
export function layerInCountry(id: LayerId, country: CountryId | readonly CountryId[] | null): boolean {
  if (!country) return true;
  if (typeof country === 'object') return country.some((c) => layerInCountry(id, c));
  if (country === HOME_COUNTRY) return !Object.values(ONLY_LAYERS).some((set) => set.has(id));
  return COUNTRY_LAYERS[country]?.has(id) ?? false;
}

/** A country's own stops for a not-comparable layer, else the layer's (HOME's). */
export function countryStops(layer: LayerConfig, country: CountryId | null | undefined): number[] {
  return forCountry(layer.byCountry, country, undefined)?.stops ?? layer.stops;
}

/** The layer's label on a one-country map of `country`. */
export function countryLabelKey(layer: LayerConfig, country: CountryId | null | undefined): string {
  return forCountry(layer.byCountry, country, undefined)?.labelKey ?? layer.labelKey;
}

/** Countries that colour this layer on their own scale (it is not comparable there). */
export function ownScaleCountries(layer: LayerConfig): CountryId[] {
  return PREFIXED_COUNTRIES.filter((c) => layer.byCountry?.[c.id]?.stops).map((c) => c.id);
}

/** The layer as drawn for a one-country map: that country's stops and label where it has its own. */
export function layerForCountry(layer: LayerConfig, country: CountryId | null): LayerConfig {
  const own = forCountry(layer.byCountry, country, undefined);
  if (!own) return layer;
  // The country's stops become THE stops, so the per-country branch has nothing left to
  // do (and a region rescale of `stops` is not undone by stale per-country stops).
  return { ...layer, stops: own.stops ?? layer.stops, labelKey: own.labelKey ?? layer.labelKey, byCountry: undefined };
}

/** The layer a view of `country` opens on when the current one has no data there. */
export const DEFAULT_LAYER_BY_COUNTRY: Record<CountryId, LayerId> = {
  fi: 'quality_index',
  se: 'quality_index',
  no: 'quality_index',
  nl: 'quality_index',
  ie: 'quality_index',
  uk: 'quality_index',
  es: 'quality_index',
  fr: 'quality_index',
};

export const LAYER_MAP = new Map<LayerId, LayerConfig>();
for (const layer of LAYERS) {
  LAYER_MAP.set(layer.id, layer);
}

// Cache resampled colorblind palettes to avoid recomputing on every getLayerById call.
// Key: "mode:family:colorCount", e.g. "protanopia:s:8" (s=sequential, d=diverging) so the
// shared sequential and diverging palette families never collide in the cache.
const cbPaletteCache = new Map<string, string[]>();

// Cache colorblind-substituted LayerConfig objects to return stable references.
// Without this, every getLayerById call in colorblind mode created a new object,
// defeating React.memo in Legend, TooltipOverlay, and the effectiveLayer comparison in App.
const cbLayerCache = new Map<string, LayerConfig>();

/** Look up a layer config by ID, applying colorblind palette substitution if active. */
/**
 * The quality_index layer keeps its fixed 0…100 stops in every view, on purpose. The
 * composite spans ~23–74 nationally, so the map sits mostly in the ramp's orange-yellow
 * middle — which is the honest picture: the real differences between areas are that
 * narrow. Cutting the ramp at the verdict bands (cohort quintiles) was tried on
 * 2026-12-21 and reverted the same day: it spread a few points of score across the
 * whole red-to-green ramp and overstated the differences. The verdict WORD stays
 * cohort-relative; the COLOUR is the score's own, and the panel badge, strip, rankings
 * and social card read it off this same layer, so they always match the map.
 */
export function getLayerById(id: LayerId): LayerConfig {
  const layer = LAYER_MAP.get(id) ?? LAYERS[0];
  if (colorblindMode === 'off') return layer;
  const layerKey = `${colorblindMode}:${id}`;
  const cached = cbLayerCache.get(layerKey);
  if (cached) return cached;
  // Diverging layers use the shared CVD-safe diverging ramp (preserving their neutral
  // midpoint); sequential layers use the per-mode sequential CB palette.
  const isDiverging = layer.divergingCenter != null;
  // For diverging layers the polarity ('w'arm→cool reversed vs 'c'ool→warm) is part of
  // the cache identity so two same-length diverging layers of opposite polarity don't collide.
  const reverse = isDiverging && runsWarmToCool(layer.colors);
  const family = isDiverging ? (reverse ? 'dw' : 'dc') : 's';
  const paletteKey = `${colorblindMode}:${family}:${layer.colors.length}`;
  let cbColors = cbPaletteCache.get(paletteKey);
  if (!cbColors) {
    if (isDiverging) {
      cbColors = resamplePalette(CB_DIVERGING, layer.colors.length);
      // Match the layer's polarity: reverse the cool→warm CB ramp for warm→cool layers.
      if (reverse) cbColors = [...cbColors].reverse();
    } else {
      cbColors = resamplePalette(CB_PALETTES[colorblindMode], layer.colors.length);
    }
    cbPaletteCache.set(paletteKey, cbColors);
  }
  const result = { ...layer, colors: cbColors };
  cbLayerCache.set(layerKey, result);
  return result;
}

/** Map a numeric value to a color from the layer's scale — the area's country's own for
 *  a not-comparable layer (`byCountry` stops). Returns gray for null/undefined. */
export function getColorForValue(layer: LayerConfig, value: number | null | undefined, country: CountryId = HOME_COUNTRY): string {
  if (value == null) return '#d1d5db';
  const stops = countryStops(layer, country);
  for (let i = stops.length - 1; i >= 0; i--) {
    if (value >= stops[i]) return layer.colors[i];
  }
  return layer.colors[0];
}

function hexToRgb(hex: string): [number, number, number] {
  const c = hex.replace('#', '');
  return [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)];
}

function lerpHex(a: string, b: string, tt: number): string {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  const r = Math.round(ar + (br - ar) * tt);
  const g = Math.round(ag + (bg - ag) * tt);
  const bl = Math.round(ab + (bb - ab) * tt);
  return `#${((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1)}`;
}

/**
 * T3: JS equivalent of buildFillColorExpression's `interpolate ['linear']` — linear
 * RGB interpolation between the two bracketing stops. Use this (not getColorForValue,
 * which snaps to the nearest stop) when a UI swatch/badge must match the continuous
 * on-map fill color exactly for the same value. Returns gray for null/undefined.
 */
export function getInterpolatedColor(layer: LayerConfig, value: number | null | undefined): string {
  if (value == null || !isFinite(value)) return '#d1d5db';
  const { stops, colors } = layer;
  const last = stops.length - 1;
  if (value <= stops[0]) return colors[0];
  if (value >= stops[last]) return colors[last];
  for (let i = 0; i < last; i++) {
    const lo = stops[i];
    const hi = stops[i + 1];
    if (value >= lo && value <= hi) {
      const tt = hi === lo ? 0 : (value - lo) / (hi - lo);
      return lerpHex(colors[i], colors[i + 1], tt);
    }
  }
  return colors[last];
}

/**
 * CSS `linear-gradient` painting a layer's ramp across the value range [lo, hi].
 *
 * Every ramp stop strictly inside the range becomes a gradient stop, so the result is
 * the ramp itself rather than a straight fade between the endpoint colours — a two-stop
 * fade would silently drop every colour in between and no longer match the choropleth
 * the swatch is meant to explain.
 */
export function rampGradientCss(layer: LayerConfig, lo: number, hi: number): string {
  const parts = [`${getInterpolatedColor(layer, lo)} 0%`];
  if (hi > lo) {
    for (let i = 0; i < layer.stops.length; i++) {
      const s = layer.stops[i];
      if (s > lo && s < hi) parts.push(`${layer.colors[i]} ${(((s - lo) / (hi - lo)) * 100).toFixed(2)}%`);
    }
  }
  parts.push(`${getInterpolatedColor(layer, hi)} 100%`);
  return `linear-gradient(to right, ${parts.join(', ')})`;
}

/**
 * Pick the foreground (#0f172a near-black vs #ffffff white) with the higher WCAG
 * contrast against a hex background. Shared so every quality-index swatch (panel,
 * profile, score card) stays legible on light ramp colors (gold/lime) — white text
 * would fail contrast there.
 */
export function readableTextColor(bgHex: string): string {
  const c = bgHex.replace('#', '');
  if (c.length < 6) return '#ffffff';
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const L =
    0.2126 * lin(parseInt(c.slice(0, 2), 16)) +
    0.7152 * lin(parseInt(c.slice(2, 4), 16)) +
    0.0722 * lin(parseInt(c.slice(4, 6), 16));
  const contrastWhite = 1.05 / (L + 0.05);
  const contrastDark = (L + 0.05) / 0.05;
  return contrastDark >= contrastWhite ? '#0f172a' : '#ffffff';
}

let _rescaleCache: { layerId: string; features: GeoJSON.Feature[]; result: LayerConfig } | null = null;

/**
 * Drop the rescale cache. Call after mutating feature property values in place
 * (e.g. recomputing quality_index): the cache keys on the features array's
 * identity, so in-place edits would otherwise return stale rescaled stops.
 */
export function clearRescaleCache(): void {
  _rescaleCache = null;
}

/** Share trimmed off each end of the rescaled range, as in national_ranges.json. */
const RESCALE_TRIM = 0.02;

/**
 * Rescale a layer's color stops to the range found in the given features.
 * Colors stay the same; only stop breakpoints shift to span the data range.
 * The range is the 2nd to 98th percentile (nearest rank, so a set under 26 areas is
 * untrimmed): spanning raw min/max let one downtown area push 282 of Helsinki's 296
 * into the lowest restaurant colour. Areas with no residents do not count, as in the
 * ranking: Paavo stores 0 for their income, age and dwelling size.
 * Returns the original layer unchanged if no valid values are found or min === max.
 *
 * Caches the result per (layerId, features identity) so repeated calls during React
 * re-renders skip the O(n) min/max scan. The cache is invalidated when a different
 * layer or dataset is passed.
 */
export function rescaleLayerToData(
  layer: LayerConfig,
  features: GeoJSON.Feature[],
): LayerConfig {
  if (_rescaleCache && _rescaleCache.layerId === layer.id && _rescaleCache.features === features) {
    return _rescaleCache.result;
  }
  const values: number[] = [];
  for (const f of features) {
    if (f.properties?.he_vakiy === 0) continue;
    const raw = f.properties?.[layer.property];
    const v = typeof raw === 'string' ? Number(raw) : raw;
    if (typeof v === 'number' && isFinite(v)) values.push(v);
  }
  values.sort((a, b) => a - b);
  const last = values.length - 1;
  const cut = Math.round(RESCALE_TRIM * last);
  let min = values[cut];
  let max = values[last - cut];
  // Nearly every area ties: the few that differ are the whole range.
  if (min === max) { min = values[0]; max = values[last]; }
  if (!isFinite(min) || !isFinite(max) || min === max) {
    _rescaleCache = { layerId: layer.id, features, result: layer };
    return layer;
  }
  const n = layer.stops.length;
  if (n <= 1) {
    _rescaleCache = { layerId: layer.id, features, result: layer };
    return layer;
  }
  const center = layer.divergingCenter;
  let newStops: number[];
  if (typeof center === 'number') {
    // Diverging scale: keep the neutral midpoint pinned to `center` and scale each
    // half by the data's actual deviation on that side. A side with no data keeps
    // its original breakpoints (so it never collapses to zero width), and the
    // closest-to-center stop is pinned exactly so the neutral color stays at center.
    let ci = 0;
    for (let i = 1; i < n; i++) {
      if (Math.abs(layer.stops[i] - center) < Math.abs(layer.stops[ci] - center)) ci = i;
    }
    const negSpanData = center - min; // > 0 when data extends below center
    const posSpanData = max - center; // > 0 when data extends above center
    const origNeg = center - layer.stops[0];
    const origPos = layer.stops[n - 1] - center;
    const negScale = negSpanData > 0 ? negSpanData / (origNeg || 1) : null;
    const posScale = posSpanData > 0 ? posSpanData / (origPos || 1) : null;
    newStops = layer.stops.map((s, i) => {
      if (i === ci) return center;
      if (s < center) return negScale != null ? center - (center - s) * negScale : s;
      return posScale != null ? center + (s - center) * posScale : s;
    });
  } else if (layer.id === 'quality_index') {
    // Absolute stops here too (see getLayerById): the within-region scope already
    // re-scores against the region, and the badge colours off the unscaled layer.
    newStops = layer.stops;
  } else {
    newStops = layer.stops.map((_, i) => min + (i / (n - 1)) * (max - min));
  }
  const result = { ...layer, stops: newStops };
  _rescaleCache = { layerId: layer.id, features, result };
  return result;
}

/**
 * Build a MapLibre style expression for interpolated fill color.
 * Returns gray (#d1d5db) for features where the property is null/missing.
 */
export function buildFillColorExpression(layer: LayerConfig, propertyOverride?: string): ExpressionSpecification {
  const prop = propertyOverride ?? layer.property;
  // The typeof guard below ensures we only reach the interpolation for actual numbers,
  // so no coercion fallback is needed. String-encoded numeric properties are converted
  // to real numbers by useMapData at load time.
  const ramp = (stops: number[], key: string) => {
    const r: unknown[] = ['interpolate', ['linear'], ['get', key]];
    for (let i = 0; i < stops.length; i++) r.push(stops[i], layer.colors[i]);
    return r;
  };
  // A not-comparable layer colours every feature on its own country's scale, so a map
  // showing several never reads a definitional gap as a difference between them. Every
  // feature carries its region id in `city`, prefixed outside HOME (countries.ts). Grid
  // cells (propertyOverride) are HOME's alone.
  const own = propertyOverride ? [] : ownScaleCountries(layer);
  const interpolation = (key: string) => own.length
    ? ['case', ...own.flatMap((c) => [
        ['==', ['slice', ['to-string', ['get', 'city']], 0, 3], countryDef(c).regionPrefix], ramp(countryStops(layer, c), key),
      ]), ramp(layer.stops, key)]
    : ramp(layer.stops, key);
  const isNumber = (key: string) => ['all',
    ['has', key],
    ['!=', ['get', key], null],
    ['==', ['typeof', ['get', key]], 'number'],
  ];
  // Show gray for features where the property is null/missing/non-numeric.
  // The typeof check prevents non-numeric strings (e.g. "N/A") from being
  // silently coerced to 0 by the to-number fallback. A layer with neighbour estimates
  // (spatialEstimate.ts) paints an area with no measured value from its `<prop>_est`
  // instead — NO_DATA_LAYER still hatches it (it tests the measured key), so the map
  // reads it as an estimate rather than as measured data.
  const est = !propertyOverride && hasEstimates(prop) ? estimateKey(prop) : null;
  return [
    'case',
    isNumber(prop),
    interpolation(prop),
    ...(est ? [isNumber(est), interpolation(est)] : []),
    '#d1d5db',
  ] as unknown as ExpressionSpecification;
}
