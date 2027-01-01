import type { RegionId } from './regions';
import { countryOfId, type CountryId } from './areaId.ts';
import { HOME_COUNTRY, PREFIXED_COUNTRIES, forCountry } from './countries.ts';
// Import attribute required so this module runs under Node's type-stripping in
// scripts/prerender.mjs (which imports metrics.ts directly), not just under Vite.
import dataSources from '../data/data_sources.json' with { type: 'json' };
import { countrySources } from './regionTables.ts';

/** Supported city/region identifiers. */
export type CityId = RegionId;

/**
 * Properties attached to each GeoJSON feature representing a postal code area.
 *
 * Fields prefixed with `he_`, `ko_`, `hr_`, `pt_`, `ra_`, `te_`, `tp_` come directly
 * from Statistics Finland's Paavo open data. Derived fields (e.g., `unemployment_rate`,
 * `quality_index`) are computed client-side after data loading.
 *
 * The index signature allows dynamic property access by layer config `property` keys.
 */
export interface NeighborhoodProperties {
  /** 5-digit Finnish postal code (e.g., "00100") */
  pno: string;
  /** Neighborhood name in Finnish */
  nimi: string;
  /** Neighborhood name in Swedish */
  namn: string;
  /** Municipality code (e.g., "091" for Helsinki, "853" for Turku) */
  kunta: string | null;
  /** CF-4: municipality name (Tilastokeskus classification), baked at build:data */
  municipality?: string | null;
  /** CF-4: WGS84 centroid (baked at build:data) for journey-planner deep links */
  lat?: number | null;
  lon?: number | null;
  /** City/region this neighborhood belongs to */
  city: CityId | null;

  // --- Paavo fields (Statistics Finland) ---
  // Prefix key: he_ = population, ko_ = education, hr_ = income,
  //             pt_ = economic activity, ra_ = buildings, te_ = households, tp_ = jobs
  /** Total population (he = henkilöt) */
  he_vakiy: number | null;
  /** Average age */
  he_kika: number | null;
  /** Population aged 18+ (adult population) */
  ko_ika18y: number | null;
  /** Higher tertiary education (university degree) count */
  ko_yl_kork: number | null;
  /** Lower tertiary education (polytechnic) count */
  ko_al_kork: number | null;
  /** Vocational education count */
  ko_ammat: number | null;
  /** Basic education only count */
  ko_perus: number | null;
  /** Median income (€/year) */
  hr_mtu: number | null;
  /** Average income (€/year) */
  hr_ktu: number | null;
  /** QW-1: median household disposable income (€/year, after tax + transfers) */
  tr_mtu?: number | null;
  /** QW-1: average household disposable income (€/year, after tax + transfers) */
  tr_ktu?: number | null;
  /** QW-1: households in the lowest national income decile (count) */
  hr_pi_tul?: number | null;
  /** QW-1: total households (count) — denominator for low_income_pct */
  hr_tuy?: number | null;
  /** QW-1: share of households in the lowest national income decile (hr_pi_tul / hr_tuy, %) */
  low_income_pct?: number | null;
  /** QW-1: jobs in the area per 100 employed residents (tp_tyopy / pt_tyoll, %); >100 = job hub */
  job_self_sufficiency?: number | null;
  /** Employed persons count */
  pt_tyoll: number | null;
  /** Unemployed persons count */
  pt_tyott: number | null;
  /** Students count */
  pt_opisk: number | null;
  /** Working-age population (15–74) */
  pt_vakiy: number | null;
  /** Pensioners count */
  pt_elakel: number | null;
  /** Total dwellings count */
  ra_asunn: number | null;
  /** Average apartment size (m²) */
  ra_as_kpa: number | null;
  /** Detached houses count */
  ra_pt_as: number | null;
  /** Households with children count */
  te_takk: number | null;
  /** Total households count */
  te_taly: number | null;
  /** QW-1: living space per person (m²/person) */
  te_as_valj?: number | null;
  /** Owner-occupied dwellings count */
  te_omis_as: number | null;
  /** Rental dwellings count */
  te_vuok_as: number | null;
  /** Land area (m²) */
  pinta_ala: number | null;
  /** Sweden (SCB, DeSO) — see docs/SWEDEN_EXPANSION.md. Absent on Finnish areas. */
  /** Share with foreign background: born abroad, or both parents born abroad (%). Norway's
   *  immigrants and Norwegian-born to immigrant parents are the same idea. */
  foreign_background_pct?: number | null;
  /** Median economic standard: disposable income per consumption unit (SEK/yr). */
  economic_standard_median?: number | null;
  /** Share below 60 % of Sweden's median economic standard (%). */
  low_economic_standard_pct?: number | null;
  /** Norway (SSB, delområde) — see docs/NORWAY_EXPANSION.md. Median household income after
   *  tax (NOK/yr, per household), and mean price of homes sold in the kommune (NOK/m²). */
  household_income_nok?: number | null;
  house_price_sqm_nok?: number | null;
  /** The Netherlands (CBS, wijk) — see docs/NETHERLANDS_EXPANSION.md. Mean standardised
   *  disposable household income (€/yr) and mean assessed value of a home (WOZ, €). */
  household_income_eur?: number | null;
  home_value_eur?: number | null;
  /** United Kingdom: disposable income per resident (ONS), median price of homes sold. */
  disposable_income_gbp?: number | null;
  home_value_gbp?: number | null;
  /** The UK's violent crime with its three police systems evened out: the index's alone, never shown. */
  violent_crime_balanced?: number | null;
  /** SCB numerators/denominators behind the Swedish rates (region aggregation only). */
  se_lf?: number | null;
  se_unemp?: number | null;
  se_emp?: number | null;
  se_pop2064?: number | null;
  se_edu?: number | null;
  se_edu3?: number | null;
  se_ten?: number | null;
  se_own?: number | null;
  se_rent?: number | null;
  se_hus?: number | null;
  se_smahus?: number | null;
  se_land?: number | null;
  /** Children aged 0–2 */
  he_0_2: number | null;
  /** Children aged 3–6 */
  he_3_6: number | null;
  unemployment_rate: number | null;
  higher_education_rate: number | null;
  pensioner_share: number | null;
  foreign_language_pct: number | null;
  /** Real latest-year municipal foreign-language share (StatFin vaerak 159t) assigned
   *  flat to each postal code of the municipality — is_proxy; a current companion to
   *  the 2020 postal foreign_language_pct. Optional (absent in legacy fixtures). */
  foreign_language_municipal_pct?: number | null;
  /** Latest-year postal foreign-language ESTIMATE — is_proxy; the 2020 postal
   *  distribution scaled by the municipal share change (see foreign_language_history
   *  for the full series). Optional (absent in legacy fixtures). */
  foreign_language_est_pct?: number | null;
  /** The foreign_lang layer's value: foreign_language_est_pct in Finland, SCB's
   *  foreign_background_pct in Sweden (no language statistics there). Client-derived. */
  foreign_share_pct?: number | null;
  /** Residents by world region of origin (%), see the origin_* layers. Sweden and
   *  the Netherlands have only the first two. */
  origin_europe_pct?: number | null;
  origin_outside_europe_pct?: number | null;
  origin_asia_pct?: number | null;
  origin_africa_pct?: number | null;
  quality_index: number | null;
  /** The composite as presented under the active display scale (see qualityScale.ts).
   *  Equals quality_index in the default 'raw' mode. This is what the map, panel and
   *  profile render; quality_index stays the raw composite for exports and /api/v1. */
  quality_display?: number | null;
  /** CF-8: per-dimension Quality Index sub-scores (0–100), keyed by DimensionId.
   *  Populated alongside quality_index in computeQualityIndices; absent until then. */
  quality_dimension_scores?: Record<string, number> | null;
  ownership_rate: number | null;
  rental_rate: number | null;
  population_density: number | null;
  child_ratio: number | null;
  student_share: number | null;
  detached_house_share: number | null;
  property_price_sqm: number | null;
  // €/m² by dwelling type and the year's sales count (ashi 13mu); absent where suppressed.
  price_sqm_studio?: number | null;
  price_sqm_two_room?: number | null;
  price_sqm_three_room?: number | null;
  price_sqm_rowhouse?: number | null;
  property_sales_count?: number | null;
  // Their 2020– series, JSON strings like property_price_history.
  price_sqm_studio_history?: string | null;
  price_sqm_two_room_history?: string | null;
  price_sqm_three_room_history?: string | null;
  price_sqm_rowhouse_history?: string | null;
  property_sales_count_history?: string | null;
  // Municipal (is_proxy): 2026 income tax rate (Verohallinto), net migration ‰/yr 2023–2025 (StatFin 11ae).
  municipal_tax_rate?: number | null;
  net_migration_rate?: number | null;
  transit_stop_density: number | null;
  air_quality_index: number | null;
  crime_index: number | null;
  // Crime sub-groups: siblings under crime_index, so they never overlap it.
  // Municipal figures, withheld below 2,000 residents (small-count noise).
  // Optional like the other post-launch metrics, so existing fixtures still type.
  violent_crime_rate?: number | null;
  property_crime_rate?: number | null;
  // CF-19: indoor radon median Bq/m³ (STUK, postal). CF-21: morbidity index (Sotkanet, proxy).
  radon: number | null;
  health_index: number | null;
  // CF-20: share of postal land inside the SYKE 1/100a flood hazard zone (%).
  flood_risk_pct: number | null;
  daycare_density: number | null;
  school_density: number | null;
  healthcare_density: number | null;
  single_person_hh_pct: number | null;
  cycling_density: number | null;
  restaurant_density: number | null;
  grocery_density: number | null;
  sports_facility_density: number | null;
  /** Raw OSM facility counts the *_density values above are derived from.
   *  These are what the profile page shows: "6 grocery stores" is a claim we can
   *  stand behind, where the density it used to round to ("0") was not. Absent
   *  on region aggregates, where a count has no population-weighted meaning. */
  grocery_count?: number | null;
  school_count?: number | null;
  daycare_count?: number | null;
  healthcare_count?: number | null;
  restaurant_count?: number | null;
  // Historical time-series data (JSON-encoded arrays of [year, value] pairs)
  income_history: string | null;
  population_history: string | null;
  unemployment_history: string | null;
  // CF-7: property-price (€/m²) and crime (per 1,000) time-series
  property_price_history: string | null;
  crime_index_history: string | null;
  tree_canopy_history?: string | null;
  /** Sweden: SCB's median ekonomisk standard per year (SEK), for DeSOs continuous with DeSO 2018. */
  economic_standard_history?: string | null;
  // Foreign-language speakers time series: [[2020, real], [2021, est], ...].
  // 2020 is real postal data; later years are an is_proxy estimate (the 2020
  // distribution scaled by the StatFin vaerak 159t municipal share change).
  // Optional (absent in legacy fixtures), like foreign_language_municipal_pct.
  foreign_language_history?: string | null;
  // CF-4: Computed change metrics (derived from history arrays)
  income_change_pct: number | null;
  population_change_pct: number | null;
  unemployment_change_pct: number | null;
  // CF-6: projected % population change 2024→2040 (StatFin Väestöennuste 2024,
  // municipal base projection assigned to postal codes — is_proxy). Optional to
  // match the QW-1 pattern that keeps test fixtures spreading Partial<> valid.
  population_projection_pct?: number | null;
  // CF-11: construction activity — new dwellings completed 2020- per 1,000
  // residents (StatFin raku 15f6, municipal new-dwelling flow assigned to postal
  // codes — is_proxy). Optional to match the QW-1 Partial<> fixture pattern.
  construction_activity?: number | null;
  // CF-5: planning & development activity — count of distinct kaavat & hankkeet
  // geometrically intersecting the postal polygon (build_planning_data.mjs, REAL
  // sub-postal geometry, is_proxy:false; 0 where no nearby planning). Optional to
  // match the QW-1 Partial<> fixture pattern.
  active_plan_count?: number | null;
  // CF-7: crime change derived from crime_index_history
  crime_index_change_pct: number | null;
  // Phase 7: New data layers
  voter_turnout_pct: number | null;
  party_diversity_index: number | null;
  // Voting preferences — 2023 parliamentary election (eduskuntavaalit).
  // Sub-municipal where current precinct geometry exists, municipal elsewhere.
  political_lean_index: number | null;
  party_vote_kok_pct: number | null;
  party_vote_sdp_pct: number | null;
  party_vote_ps_pct: number | null;
  party_vote_kesk_pct: number | null;
  party_vote_vihr_pct: number | null;
  party_vote_vas_pct: number | null;
  party_vote_rkp_pct: number | null;
  /** Sweden's Riksdag parties, 2026 (Valmyndigheten, apportioned to DeSO). */
  party_vote_se_s_pct?: number | null;
  party_vote_se_m_pct?: number | null;
  party_vote_se_sd_pct?: number | null;
  party_vote_se_v_pct?: number | null;
  party_vote_se_c_pct?: number | null;
  party_vote_se_kd_pct?: number | null;
  party_vote_se_mp_pct?: number | null;
  party_vote_se_l_pct?: number | null;
  /** Sweden, per kommun (rent also per Stockholm/Malmö district): SCB. */
  rent_sqm_month_sek?: number | null;
  house_price_sek?: number | null;
  house_price_change_pct?: number | null;
  /** Sweden: SCB new residential buildings (DeSO), Skolverket grade points (school DeSOs),
   *  and per kommun ohälsotal, pensioners among 65-74, planned homes per 1,000. */
  new_buildings_pct?: number | null;
  school_grade_points?: number | null;
  sickness_days?: number | null;
  pensioners_6574_pct?: number | null;
  planned_homes_per_1000?: number | null;
  broadband_coverage_pct: number | null;
  ev_charging_density: number | null;
  tree_canopy_pct: number | null;
  transit_reachability_score: number | null;
  // Quick wins — derived from existing Paavo fields
  youth_ratio_pct: number | null;
  gender_ratio: number | null;
  single_parent_hh_pct: number | null;
  families_with_children_pct: number | null;
  tech_sector_pct: number | null;
  healthcare_workers_pct: number | null;
  // Phase 8: More demographic detail + trends
  employment_rate: number | null;
  elderly_ratio_pct: number | null;
  avg_household_size: number | null;
  manufacturing_jobs_pct: number | null;
  public_sector_jobs_pct: number | null;
  service_sector_jobs_pct: number | null;
  new_construction_pct: number | null;
  // --- Raw Paavo fields used for quick-win metric computations ---
  /** Female population */
  he_naiset: number | null;
  /** Male population */
  he_miehet: number | null;
  /** Population aged 18–19 */
  he_18_19: number | null;
  /** Population aged 20–24 */
  he_20_24: number | null;
  /** Population aged 25–29 */
  he_25_29: number | null;
  /** Population aged 30–34 … 60–64 (with 20–29: the employment rate's denominator) */
  he_30_34?: number | null;
  he_35_39?: number | null;
  he_40_44?: number | null;
  he_45_49?: number | null;
  he_50_54?: number | null;
  he_55_59?: number | null;
  he_60_64?: number | null;
  /** Population aged 65–69 */
  he_65_69: number | null;
  /** Population aged 70–74 */
  he_70_74: number | null;
  /** Population aged 75–79 */
  he_75_79: number | null;
  /** Population aged 80–84 */
  he_80_84: number | null;
  /** Population aged 85+ */
  he_85_: number | null;
  /** Single-parent households (ei lapsiperhe = not a two-parent family) */
  te_eil_np: number | null;
  /** Households with children */
  te_laps: number | null;
  /** Total jobs in the area */
  tp_tyopy: number | null;
  /** Information sector jobs */
  tp_j_info: number | null;
  /** Health/social sector jobs */
  tp_q_terv: number | null;
  /** Manufacturing/secondary sector jobs */
  tp_jalo_bf: number | null;
  /** Public administration jobs */
  tp_o_julk: number | null;
  /** Service sector jobs */
  tp_palv_gu: number | null;
  /** Buildings under construction */
  ra_raky: number | null;
  // Phase 9: Real open data layers
  rental_price_sqm: number | null;
  price_to_rent_ratio: number | null;
  /** A year's rent over the sale price, per cent, before any costs (scripts/rental_yield.py). */
  gross_rental_yield_pct?: number | null;
  walkability_index: number | null;
  traffic_accident_rate: number | null;
  property_price_change_pct: number | null;
  school_quality_score: number | null;
  /** Individual lukios in this postal code that contributed to the aggregate
   *  school_quality_score (sorted score-desc). Null if no lukios in the area
   *  (in which case school_quality_score is either null or interpolated from
   *  neighbors). */
  schools?: Array<{ name: string; score: number }> | null;
  light_pollution: number | null;
  noise_pollution: number | null;
  /** Set when no mapped noise zone reaches the area: the lower edge (dB) of its survey's
   *  lowest zone, which the area is known to be quieter than. noise_pollution is then the
   *  40 dB background, so it still scores as quiet. */
  noise_floor_db?: number | null;
  // Phase 10: Water proximity & building age
  /** Minimum distance to nearest water body (meters) */
  water_proximity_m: number | null;
  /** 0-100: how often April-October days are warm, dry and sunny (scripts/fetch_weather.py). */
  weather_score?: number | null;
  /** Estimated weighted average construction year of dwellings */
  avg_construction_year: number | null;
  /** Marker for merged metro area features (not real postal code areas) */
  _isMetroArea?: boolean;
  /** Marker for a seutukunta with no ingested data — renders gray, panel is empty (CF-5 Phase D) */
  _noData?: boolean;
  [key: string]: string | number | boolean | null | undefined | Array<{ name: string; score: number }> | Record<string, number>;
}

/** A single data point in a time series: [year, value] */
export type TrendDataPoint = [number, number];

const trendParseCache = new Map<string, TrendDataPoint[] | null>();

/** Parse a JSON-encoded trend series from GeoJSON properties.
 *  Results are cached by string value — same JSON string returns the same array reference. */
export function parseTrendSeries(raw: string | null | undefined): TrendDataPoint[] | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const cached = trendParseCache.get(raw);
    if (cached !== undefined) return cached;
  }
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (
      Array.isArray(parsed) &&
      parsed.length >= 2 &&
      parsed.every(
        (p: unknown) =>
          Array.isArray(p) &&
          p.length === 2 &&
          typeof p[0] === 'number' &&
          typeof p[1] === 'number' &&
          isFinite(p[0]) &&
          isFinite(p[1]),
      )
    ) {
      if (typeof raw === 'string') trendParseCache.set(raw, parsed as TrendDataPoint[]);
      return parsed as TrendDataPoint[];
    }
  } catch {
    // invalid JSON
  }
  if (typeof raw === 'string') trendParseCache.set(raw, null);
  return null;
}

const AGE_BANDS_20_64 = [
  'he_20_24', 'he_25_29', 'he_30_34', 'he_35_39', 'he_40_44',
  'he_45_49', 'he_50_54', 'he_55_59', 'he_60_64',
] as const;

/** Residents aged 20–64 from Paavo's five-year bands, or null if any band is suppressed. */
export function pop20to64(p: NeighborhoodProperties): number | null {
  let sum = 0;
  for (const k of AGE_BANDS_20_64) {
    const v = p[k];
    if (v == null || v < 0) return null;
    sum += v;
  }
  return sum;
}

/**
 * Phase 7: Compute demographic detail metrics from existing Paavo fields.
 * These layers require no new data — they derive from fields already in the GeoJSON.
 */
/** Where foreign_share_pct comes from in each country: HOME's foreign-language estimate,
 *  the others' foreign background (they keep no language statistics). */
const FOREIGN_SHARE_SOURCE: Partial<Record<CountryId, keyof NeighborhoodProperties>> = {
  se: 'foreign_background_pct',
  no: 'foreign_background_pct',
  nl: 'foreign_background_pct',
  ie: 'foreign_background_pct',
  uk: 'foreign_background_pct',
  es: 'foreign_background_pct',
  fr: 'foreign_background_pct',
};

export function computeQuickWinMetrics(features: GeoJSON.Feature[]): void {
  for (const f of features) {
    const p = f.properties as NeighborhoodProperties;
    const pop = p.he_vakiy;

    // One layer for every country's nearest measure (see foreign_share_pct).
    const foreign = p[forCountry(FOREIGN_SHARE_SOURCE, countryOfId(p.pno), 'foreign_language_est_pct')] as number | null | undefined;
    if (foreign != null) p.foreign_share_pct = foreign;

    // Youth ratio (18-29 year olds as % of population)
    const he_18_19 = p.he_18_19 as number | null;
    const he_20_24 = p.he_20_24 as number | null;
    const he_25_29 = p.he_25_29 as number | null;
    if (pop != null && pop > 0 && he_18_19 != null && he_20_24 != null && he_25_29 != null) {
      p.youth_ratio_pct = Math.round(((he_18_19 + he_20_24 + he_25_29) / pop) * 1000) / 10;
    }

    // Gender ratio (women / men)
    const naiset = p.he_naiset as number | null;
    const miehet = p.he_miehet as number | null;
    if (naiset != null && miehet != null && miehet > 0) {
      p.gender_ratio = Math.round((naiset / miehet) * 100) / 100;
    }

    // Single-parent households (% of total households)
    const eil_np = p.te_eil_np as number | null;
    const taly = p.te_taly as number | null;
    if (eil_np != null && taly != null && taly > 0) {
      p.single_parent_hh_pct = Math.round((eil_np / taly) * 1000) / 10;
    }

    // Families with children (% of total households)
    const te_laps = p.te_laps as number | null;
    if (te_laps != null && taly != null && taly > 0) {
      p.families_with_children_pct = Math.round((te_laps / taly) * 1000) / 10;
    }

    // Tech sector jobs (information sector / total jobs %)
    const tp_tyopy = p.tp_tyopy as number | null;
    const tp_jk_info = p.tp_j_info as number | null;
    if (tp_jk_info != null && tp_tyopy != null && tp_tyopy > 0) {
      p.tech_sector_pct = Math.round((tp_jk_info / tp_tyopy) * 1000) / 10;
    }

    // Healthcare workers (health/social sector / total jobs %)
    const tp_qr_terv = p.tp_q_terv as number | null;
    if (tp_qr_terv != null && tp_tyopy != null && tp_tyopy > 0) {
      p.healthcare_workers_pct = Math.round((tp_qr_terv / tp_tyopy) * 1000) / 10;
    }

    // Employment rate: employed per 100 residents aged 20–64 (SCB's definition, so
    // the two countries share a scale). Paavo's employed count has no age split, so
    // a ratio past 100 % is the approximation failing — left without a value.
    const pt_tyoll = p.pt_tyoll as number | null;
    const pop2064 = pop20to64(p);
    if (pt_tyoll != null && pop2064 != null && pop2064 > 0 && pt_tyoll <= pop2064) {
      p.employment_rate = Math.round((pt_tyoll / pop2064) * 1000) / 10;
    }

    // Elderly ratio (65+ as % of population)
    const he_65_69 = p.he_65_69 as number | null;
    const he_70_74 = p.he_70_74 as number | null;
    const he_75_79 = p.he_75_79 as number | null;
    const he_80_84 = p.he_80_84 as number | null;
    const he_85_ = p.he_85_ as number | null;
    if (pop != null && pop > 0 && he_65_69 != null && he_70_74 != null && he_75_79 != null && he_80_84 != null && he_85_ != null) {
      p.elderly_ratio_pct = Math.round(((he_65_69 + he_70_74 + he_75_79 + he_80_84 + he_85_) / pop) * 1000) / 10;
    }

    // Average household size (population / households)
    if (pop != null && pop > 0 && taly != null && taly > 0) {
      p.avg_household_size = Math.round((pop / taly) * 100) / 100;
    }

    // Manufacturing jobs (secondary sector / total jobs %)
    const tp_jalo_bf = p.tp_jalo_bf as number | null;
    if (tp_jalo_bf != null && tp_tyopy != null && tp_tyopy > 0) {
      p.manufacturing_jobs_pct = Math.round((tp_jalo_bf / tp_tyopy) * 1000) / 10;
    }

    // Public sector jobs (public admin / total jobs %)
    const tp_o_julk = p.tp_o_julk as number | null;
    if (tp_o_julk != null && tp_tyopy != null && tp_tyopy > 0) {
      p.public_sector_jobs_pct = Math.round((tp_o_julk / tp_tyopy) * 1000) / 10;
    }

    // Service sector jobs (services / total jobs %)
    const tp_palv_gu = p.tp_palv_gu as number | null;
    if (tp_palv_gu != null && tp_tyopy != null && tp_tyopy > 0) {
      p.service_sector_jobs_pct = Math.round((tp_palv_gu / tp_tyopy) * 1000) / 10;
    }

    // New construction (buildings under construction / total buildings %)
    const ra_raky = p.ra_raky as number | null;
    const ra_asunn = p.ra_asunn;
    if (ra_raky != null && ra_asunn != null && ra_asunn > 0) {
      p.new_construction_pct = Math.round((ra_raky / ra_asunn) * 1000) / 10;
    }
  }
}

/**
 * CF-4: Compute year-over-year change from a trend series.
 * Returns the percentage change between the first and last data points.
 */
function computeChangePct(series: TrendDataPoint[] | null): number | null {
  if (!series || series.length < 2) return null;
  const first = series[0][1];
  const last = series[series.length - 1][1];
  if (!isFinite(first) || first === 0 || !isFinite(last)) return null;
  return ((last - first) / Math.abs(first)) * 100;
}

/**
 * CF-4: Compute change metrics for all features from their history arrays.
 * Should be called after data is loaded.
 */
export function computeChangeMetrics(features: GeoJSON.Feature[]): void {
  for (const f of features) {
    const p = f.properties as NeighborhoodProperties;
    p.income_change_pct = computeChangePct(parseTrendSeries(p.income_history));
    p.population_change_pct = computeChangePct(parseTrendSeries(p.population_history));
    p.unemployment_change_pct = computeChangePct(parseTrendSeries(p.unemployment_history));
    // CF-7: crime change from its history. property_price_change_pct stays as written
    // into the GeoJSON (kept consistent with the series by the data pipeline) so codes
    // without a fresh series keep their existing value.
    const crimeSeries = parseTrendSeries(p.crime_index_history);
    if (crimeSeries) p.crime_index_change_pct = computeChangePct(crimeSeries);
  }
}

// PO-2: history arrays that back the time slider / historical playback.
export const TIME_SERIES_HISTORY_PROPS = ['income_history', 'population_history', 'unemployment_history', 'property_price_history', 'crime_index_history', 'foreign_language_history', 'tree_canopy_history'] as const;

/** Property key holding a single year's materialized value, e.g. `income_history__2023`. */
export function timeSeriesYearProp(historyProp: string, year: number): string {
  return `${historyProp}__${year}`;
}

/**
 * PO-2: Materialize each history array's [year, value] points into flat numeric
 * properties (`<historyProp>__<year>`) so the MapLibre fill-color expression can
 * read a single year's value via `['get', key]` — expressions can't index a
 * JSON-encoded array stored in a string property. Derived only; no new data.
 */
export function computeTimeSeriesValues(features: GeoJSON.Feature[]): void {
  for (const f of features) {
    const p = f.properties as Record<string, unknown>;
    for (const hp of TIME_SERIES_HISTORY_PROPS) {
      const series = parseTrendSeries(p[hp] as string | null);
      if (!series) continue;
      for (const [year, value] of series) {
        p[timeSeriesYearProp(hp, year)] = value;
      }
    }
  }
}

/** PO-2: Sorted union of years present in a given history property across features. */
export function getAvailableYears(features: GeoJSON.Feature[], historyProp: string): number[] {
  const years = new Set<number>();
  for (const f of features) {
    const series = parseTrendSeries((f.properties as Record<string, unknown>)[historyProp] as string | null);
    if (series) for (const [year] of series) years.add(year);
  }
  return [...years].sort((a, b) => a - b);
}

/**
 * IN-1: Data-driven metro average computation.
 * Each metric is defined once with its property name, weighting type, and rounding precision.
 * Adding a new layer is a one-line config change.
 */
type WeightType = 'population' | 'household' | 'count';

interface MetricDef {
  property: string;
  weight: WeightType;
  /** Decimal places for rounding (default: 1) */
  precision?: number;
  /** Require value > 0 to include (e.g., income) */
  requirePositive?: boolean;
  /** For percentage properties that need conversion from pct to count */
  pctOfPop?: boolean;
  /** For percentage properties weighted by household count */
  pctOfHh?: boolean;
  /** For percentage properties whose denominator is total jobs (tp_tyopy), e.g.
   *  sector employment shares. Population-weighting these biases the metro
   *  average toward residential population instead of where the jobs are. */
  pctOfJobs?: boolean;
}

/** Data source attribution for metrics shown in the neighborhood panel. */
export interface MetricSource {
  source: string;
  year: number | string;
}

/**
 * QW-5: Properties with a plain-language explanation under the `metric_explanation.*`
 * i18n key. NeighborhoodPanel uses this to decide whether to show an explanation
 * in the info popover alongside the source attribution.
 */
export const METRIC_EXPLANATIONS: ReadonlySet<string> = new Set([
  'he_vakiy', 'hr_mtu', 'hr_ktu', 'economic_standard_median', 'low_economic_standard_pct', 'foreign_background_pct', 'household_income_nok', 'house_price_sqm_nok', 'household_income_eur', 'home_value_eur', 'disposable_income_gbp', 'home_value_gbp', 'low_income_pct', 'job_self_sufficiency', 'unemployment_rate', 'employment_rate',
  'higher_education_rate', 'property_price_sqm', 'foreign_language_pct',
  'foreign_language_municipal_pct', 'foreign_language_est_pct',
  'origin_europe_pct', 'origin_outside_europe_pct', 'origin_asia_pct', 'origin_africa_pct',
  'population_density', 'child_ratio', 'student_share', 'single_person_hh_pct',
  'youth_ratio_pct', 'elderly_ratio_pct', 'gender_ratio', 'avg_household_size',
  'single_parent_hh_pct', 'families_with_children_pct', 'ownership_rate',
  'rental_rate', 'ra_as_kpa', 'detached_house_share', 'avg_construction_year',
  'new_construction_pct', 'rental_price_sqm', 'price_to_rent_ratio', 'gross_rental_yield_pct',
  'transit_stop_density', 'transit_reachability_score', 'air_quality_index',
  'crime_index', 'walkability_index', 'traffic_accident_rate', 'light_pollution',
  'noise_pollution', 'water_proximity_m', 'weather_score', 'tree_canopy_pct', 'restaurant_density',
  'grocery_density', 'daycare_density', 'school_density', 'school_quality_score',
  'healthcare_density', 'sports_facility_density', 'cycling_density',
  'ev_charging_density', 'voter_turnout_pct', 'party_diversity_index',
  'political_lean_index', 'party_vote_kok_pct', 'party_vote_sdp_pct',
  'party_vote_ps_pct', 'party_vote_kesk_pct', 'party_vote_vihr_pct',
  'party_vote_vas_pct', 'party_vote_rkp_pct',
  'broadband_coverage_pct', 'tech_sector_pct', 'healthcare_workers_pct',
  'manufacturing_jobs_pct', 'public_sector_jobs_pct', 'service_sector_jobs_pct',
  'property_price_change_pct',
]);

/** A publisher in the data-source registry (src/data/data_sources.json): the
 *  citable organization behind one or more metrics, with a clickable URL and license. */
export interface DataSourcePublisher {
  name: string;
  url: string;
  license: string;
}

/** A metric's registry row resolved together with its publisher's URL/license. */
export interface ResolvedMetricSource extends MetricSource {
  /** Publisher id (key into DATA_SOURCE_PUBLISHERS) */
  publisher: string;
  /** Publisher display name (e.g. "Tilastokeskus") */
  publisherName: string;
  /** Clickable canonical source URL */
  url: string;
  /** Data license, e.g. "CC BY 4.0" / "ODbL 1.0" */
  license: string;
  /** Finest resolution actually shipped: "postal" | "250m grid" | "derived" */
  granularity: string;
  /** True when the value is a regression/derived estimate, not a direct measurement */
  isProxy: boolean;
  /** PO-4: optional clarifying caveat for proxy/derived/partial metrics, stored as an
   *  i18n KEY (e.g. "note.transit_reachability") — render via t(note) so only bundled
   *  fi.json carries the prose. Covers regression estimates, OSM composites, distributed
   *  municipality figures, mixed-survey vintages, and largest-municipality-only coverage. */
  note?: string;
  /** PO-6: year the upstream source was last published before being retired. Set
   *  only for frozen/discontinued sources (e.g. the postal-code rent table); the
   *  value can never refresh past this year. */
  discontinued?: number;
}

interface RegistryMetricEntry {
  source: string;
  publisher: string;
  vintage: number | string;
  granularity: string;
  is_proxy: boolean;
  /** false only for values computed purely client-side (absent from the GeoJSON) */
  stored?: boolean;
  /** false to keep a derived/composite metric out of the per-row attribution map */
  panel?: boolean;
  /** PO-4: i18n KEY for a caveat note (e.g. "note.walkability"); rendered via t(note). */
  note?: string;
  /** PO-6: last-published year for a retired/frozen upstream source */
  discontinued?: number;
}

interface DataSourceRegistry {
  publishers: Record<string, DataSourcePublisher>;
  metrics: Record<string, RegistryMetricEntry>;
  /** Other countries' metrics, keyed by country id; top-level `metrics` are Finland's. */
  countries?: Partial<Record<CountryId, { metrics: Record<string, RegistryMetricEntry> }>>;
}

// IN-2: single source-of-truth registry. METRIC_SOURCES below and the richer
// getMetricSource() accessor are both generated from it, so the URL-less,
// hand-maintained attribution map can no longer silently drift from the
// documented, dated, licensed sources. Parity is enforced by
// src/__tests__/dataSourceRegistry.test.ts and scripts/validate_data.py.
// The app's bundle holds Finland's part; the other countries' arrives with their region
// tables, before this module is evaluated.
const REGISTRY = {
  ...dataSources,
  publishers: { ...dataSources.publishers, ...countrySources.publishers },
  countries: { ...(dataSources as { countries?: object }).countries, ...countrySources.countries },
} as unknown as DataSourceRegistry;

/** All publishers in the data-source registry, keyed by publisher id. */
export const DATA_SOURCE_PUBLISHERS: Record<string, DataSourcePublisher> = REGISTRY.publishers;

/** Raw per-metric registry rows, keyed by GeoJSON property. */
export const DATA_SOURCE_METRICS: Record<string, RegistryMetricEntry> = REGISTRY.metrics;

/**
 * Resolve a metric property to its full registry entry — source label, vintage,
 * clickable URL, license, granularity, and proxy flag. Returns undefined when the
 * property has no registry row. Backs the public sources page (CF-9), the proxy
 * badge (PO-2), and the per-layer freshness panel (PO-3).
 */
export function getMetricSource(property: string, country: CountryId = HOME_COUNTRY): ResolvedMetricSource | undefined {
  const entry = country === HOME_COUNTRY ? REGISTRY.metrics[property] : REGISTRY.countries?.[country]?.metrics[property];
  if (!entry) return undefined;
  const pub = REGISTRY.publishers[entry.publisher];
  return {
    source: entry.source,
    year: entry.vintage,
    publisher: entry.publisher,
    publisherName: pub?.name ?? entry.publisher,
    url: pub?.url ?? '',
    license: pub?.license ?? '',
    granularity: entry.granularity,
    isProxy: entry.is_proxy,
    note: entry.note,
    discontinued: entry.discontinued,
  };
}

/**
 * PO-2: Compact per-metric coverage map ({ property: coverage_pct }) inlined at
 * build time from src/data/build_metadata.json via Vite's `__COVERAGE_PCT__`
 * define (see vite.config.ts). coverage_pct is the share of the 3,018 metro
 * postal codes that carry a real value for the metric — it is computed FROM the
 * registry by the data pipeline, so it is read here, never folded back in.
 */
const COVERAGE_PCT: Record<string, number> =
  typeof __COVERAGE_PCT__ !== 'undefined' ? __COVERAGE_PCT__ : {};
const COUNTRY_COVERAGE_PCT: Record<string, Record<string, number>> =
  typeof __COUNTRY_COVERAGE_PCT__ !== 'undefined' ? __COUNTRY_COVERAGE_PCT__ : {};

/**
 * PO-2: real coverage (% of metro postal codes with a value) for a metric, or
 * null when build_metadata.json carries no coverage_pct for it. Degrades to null
 * rather than fabricating a number, so the UI can simply omit the caption/column.
 */
export function getCoveragePct(property: string, country: CountryId = HOME_COUNTRY): number | null {
  const v = (country === HOME_COUNTRY ? COVERAGE_PCT : COUNTRY_COVERAGE_PCT[country] ?? {})[property];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * PO-2: a layer counts as "partial coverage" (worth a subtle caption) when a real
 * coverage value exists and falls below this share of postal codes. ~95% leaves
 * the near-complete Paavo layers (97–100%) unflagged while surfacing the genuinely
 * sparse ones (transit ~11%, school quality ~10%, property price ~30%, rent ~16%).
 */
export const PARTIAL_COVERAGE_THRESHOLD = 95;

/**
 * PO-2: a layer is "low coverage" (worth a prominent warning banner, not just a
 * caption) when under half the postal codes carry a value. Below this point the
 * gray no-data polygons dominate the map and the choropleth is easy to misread.
 */
export const LOW_COVERAGE_THRESHOLD = 50;

/** PO-2: true when a metric has a real, below-threshold coverage value. */
export function isPartialCoverage(property: string, country: CountryId = 'fi'): boolean {
  const c = getCoveragePct(property, country);
  return c != null && c < PARTIAL_COVERAGE_THRESHOLD;
}

/** PO-2: true when a metric has real coverage below the low-coverage threshold. */
export function isLowCoverage(property: string, country: CountryId = 'fi'): boolean {
  const c = getCoveragePct(property, country);
  return c != null && c < LOW_COVERAGE_THRESHOLD;
}

/** PO-2: format a coverage fraction for display — whole-percent for clean values,
 *  one decimal otherwise (e.g. 100 → "100", 10.9 → "10.9"). */
export function formatCoveragePct(pct: number): string {
  return Number.isInteger(pct) ? String(pct) : pct.toFixed(1);
}

/**
 * PO-3: extract the most recent calendar year from a registry vintage, which may
 * be a number (2024) or a range string ("2012–2022", "2020–2025"). Used to flag
 * stale layers. Returns null when no 4-digit year is present.
 */
export function latestVintageYear(year: number | string | undefined | null): number | null {
  if (year == null) return null;
  if (typeof year === 'number') return Number.isFinite(year) ? year : null;
  const matches = String(year).match(/\d{4}/g);
  if (!matches) return null;
  return Math.max(...matches.map(Number));
}

/** PO-3: a layer is flagged "stale" when its newest data year is more than this many years old. */
export const STALE_VINTAGE_YEARS = 3;

/**
 * PO-3: reference "current year" for freshness math. Fixed (not `new Date()`) so
 * the staleness UI is deterministic across builds and tests — it tracks the dataset
 * build vintage, not the wall clock, and is bumped alongside the data refresh. Kept
 * in step with build_metadata.json's `generated` year.
 */
export const NOW_YEAR = 2026;

/** PO-3: per-layer freshness derived from a registry vintage. */
export interface VintageFreshness {
  /** Newest calendar year in the vintage (e.g. 2022 from "2012–2022"). */
  latest: number;
  /** Whole years between `latest` and NOW_YEAR (0 when same year or in the future). */
  yearsAgo: number;
  /** True when older than the staleness threshold (worth an amber flag). */
  isStale: boolean;
}

/**
 * PO-3: resolve a registry vintage to its freshness — newest year, whole years
 * since then, and whether that exceeds STALE_VINTAGE_YEARS. Returns null when the
 * vintage carries no usable year, so callers can simply omit the indicator.
 */
export function vintageFreshness(year: number | string | undefined | null): VintageFreshness | null {
  const latest = latestVintageYear(year);
  if (latest == null) return null;
  const yearsAgo = Math.max(0, NOW_YEAR - latest);
  return { latest, yearsAgo, isStale: yearsAgo > STALE_VINTAGE_YEARS };
}

/**
 * Maps GeoJSON property names to their data source and year, generated from the
 * single source-of-truth registry (src/data/data_sources.json). Derived/composite
 * metrics flagged `panel: false` in the registry (the quality index and the
 * *_change layers) are excluded — they are not direct measurements with a per-row
 * source. NeighborhoodPanel and the profile StatCard read this for attribution.
 */
export const METRIC_SOURCES: Record<string, MetricSource> = Object.fromEntries(
  Object.entries(REGISTRY.metrics)
    .filter(([, e]) => e.panel !== false)
    .map(([prop, e]) => [prop, { source: e.source, year: e.vintage }]),
);

const METRIC_DEFS: MetricDef[] = [
  // Economy
  { property: 'hr_mtu', weight: 'population', precision: 0, requirePositive: true },
  { property: 'hr_ktu', weight: 'population', precision: 0, requirePositive: true },
  // QW-1: household disposable income (€/yr) + living space per person (m²).
  { property: 'tr_mtu', weight: 'household', precision: 0, requirePositive: true },
  { property: 'property_price_sqm', weight: 'population', precision: 0, requirePositive: true },
  { property: 'ra_as_kpa', weight: 'population', precision: 1, requirePositive: true },
  { property: 'te_as_valj', weight: 'population', precision: 1, requirePositive: true },

  // Demographics
  { property: 'he_kika', weight: 'population', precision: 1 },

  // Quality of life
  { property: 'quality_index', weight: 'population', precision: 1 },
  { property: 'transit_stop_density', weight: 'population', precision: 4 },
  { property: 'air_quality_index', weight: 'population', precision: 1 },
  { property: 'crime_index', weight: 'population', precision: 1 },
  { property: 'radon', weight: 'population', precision: 0 },
  { property: 'health_index', weight: 'population', precision: 1 },
  { property: 'flood_risk_pct', weight: 'population', precision: 1 },

  // Services
  { property: 'daycare_density', weight: 'population', precision: 4 },
  { property: 'school_density', weight: 'population', precision: 4 },
  { property: 'healthcare_density', weight: 'population', precision: 4 },
  { property: 'restaurant_density', weight: 'population', precision: 4 },
  { property: 'grocery_density', weight: 'population', precision: 4 },
  { property: 'sports_facility_density', weight: 'population', precision: 4 },

  // Demographics
  { property: 'foreign_language_pct', weight: 'population', precision: 1, pctOfPop: true },
  // Municipal foreign-language share (StatFin 159t) distributed to postal codes
  // (is_proxy). Same population-weighted treatment as the postal layer above.
  { property: 'foreign_language_municipal_pct', weight: 'population', precision: 1, pctOfPop: true },
  // Postal foreign-language estimate (is_proxy); same population-weighted treatment.
  { property: 'foreign_language_est_pct', weight: 'population', precision: 1, pctOfPop: true },
  { property: 'foreign_share_pct', weight: 'population', precision: 1, pctOfPop: true },
  { property: 'origin_europe_pct', weight: 'population', precision: 1, pctOfPop: true },
  { property: 'origin_outside_europe_pct', weight: 'population', precision: 1, pctOfPop: true },
  { property: 'origin_asia_pct', weight: 'population', precision: 1, pctOfPop: true },
  { property: 'origin_africa_pct', weight: 'population', precision: 1, pctOfPop: true },
  { property: 'single_person_hh_pct', weight: 'household', precision: 1, pctOfHh: true },

  // Mobility
  { property: 'cycling_density', weight: 'population', precision: 4 },

  // Phase 7: New layers
  { property: 'voter_turnout_pct', weight: 'population', precision: 1 },
  { property: 'party_diversity_index', weight: 'population', precision: 2 },
  // Voting preferences (2023 parliamentary) — population-weighted aggregation.
  { property: 'political_lean_index', weight: 'population', precision: 1 },
  { property: 'party_vote_kok_pct', weight: 'population', precision: 1 },
  { property: 'party_vote_sdp_pct', weight: 'population', precision: 1 },
  { property: 'party_vote_ps_pct', weight: 'population', precision: 1 },
  { property: 'party_vote_kesk_pct', weight: 'population', precision: 1 },
  { property: 'party_vote_vihr_pct', weight: 'population', precision: 1 },
  { property: 'party_vote_vas_pct', weight: 'population', precision: 1 },
  { property: 'party_vote_rkp_pct', weight: 'population', precision: 1 },
  { property: 'party_vote_se_s_pct', weight: 'population', precision: 1 },
  { property: 'party_vote_se_m_pct', weight: 'population', precision: 1 },
  { property: 'party_vote_se_sd_pct', weight: 'population', precision: 1 },
  { property: 'party_vote_se_v_pct', weight: 'population', precision: 1 },
  { property: 'party_vote_se_c_pct', weight: 'population', precision: 1 },
  { property: 'party_vote_se_kd_pct', weight: 'population', precision: 1 },
  { property: 'party_vote_se_mp_pct', weight: 'population', precision: 1 },
  { property: 'party_vote_se_l_pct', weight: 'population', precision: 1 },
  { property: 'rent_sqm_month_sek', weight: 'population', precision: 1 },
  { property: 'house_price_sek', weight: 'population', precision: 0 },
  { property: 'household_income_nok', weight: 'population', precision: 0, requirePositive: true },
  { property: 'house_price_sqm_nok', weight: 'population', precision: 0 },
  { property: 'household_income_eur', weight: 'population', precision: 0, requirePositive: true },
  { property: 'home_value_eur', weight: 'population', precision: 0, requirePositive: true },
  { property: 'disposable_income_gbp', weight: 'population', precision: 0, requirePositive: true },
  { property: 'home_value_gbp', weight: 'population', precision: 0, requirePositive: true },
  { property: 'house_price_change_pct', weight: 'population', precision: 1 },
  { property: 'new_buildings_pct', weight: 'population', precision: 1 },
  { property: 'school_grade_points', weight: 'population', precision: 1 },
  { property: 'sickness_days', weight: 'population', precision: 1 },
  { property: 'pensioners_6574_pct', weight: 'population', precision: 1 },
  { property: 'planned_homes_per_1000', weight: 'population', precision: 1 },
  { property: 'broadband_coverage_pct', weight: 'population', precision: 1 },
  { property: 'ev_charging_density', weight: 'population', precision: 4 },
  { property: 'tree_canopy_pct', weight: 'population', precision: 1 },
  { property: 'transit_reachability_score', weight: 'population', precision: 1 },
  { property: 'youth_ratio_pct', weight: 'population', precision: 1, pctOfPop: true },
  { property: 'single_parent_hh_pct', weight: 'household', precision: 1, pctOfHh: true },
  { property: 'families_with_children_pct', weight: 'household', precision: 1, pctOfHh: true },
  { property: 'gender_ratio', weight: 'population', precision: 2 },
  { property: 'tech_sector_pct', weight: 'count', precision: 1, pctOfJobs: true },
  { property: 'healthcare_workers_pct', weight: 'count', precision: 1, pctOfJobs: true },
  // Phase 8: More demographic detail + trends
  // employment_rate is handled as a special ratio below (totalEmployed2064 / totalPop2064)
  { property: 'elderly_ratio_pct', weight: 'population', precision: 1, pctOfPop: true },
  { property: 'avg_household_size', weight: 'population', precision: 2 },
  { property: 'manufacturing_jobs_pct', weight: 'count', precision: 1, pctOfJobs: true },
  { property: 'public_sector_jobs_pct', weight: 'count', precision: 1, pctOfJobs: true },
  { property: 'service_sector_jobs_pct', weight: 'count', precision: 1, pctOfJobs: true },
  { property: 'new_construction_pct', weight: 'population', precision: 1 },
  // Phase 9: Real open data layers
  { property: 'rental_price_sqm', weight: 'population', precision: 2, requirePositive: true },
  { property: 'price_to_rent_ratio', weight: 'population', precision: 1, requirePositive: true },
  { property: 'gross_rental_yield_pct', weight: 'population', precision: 1, requirePositive: true },
  { property: 'walkability_index', weight: 'population', precision: 0 },
  { property: 'traffic_accident_rate', weight: 'population', precision: 1 },
  { property: 'property_price_change_pct', weight: 'population', precision: 1 },
  // CF-6: projected population change % (municipal proxy, population-weighted).
  { property: 'population_projection_pct', weight: 'population', precision: 1 },
  // CF-11: construction activity (new dwellings/1000 res., municipal proxy).
  { property: 'construction_activity', weight: 'population', precision: 1 },
  // CF-5: planning & development activity — count of nearby kaavat & hankkeet
  // (real per-postal geometry). Population-weighted whole-number count; 0 is a
  // valid real value (no nearby planning), so NOT requirePositive.
  { property: 'active_plan_count', weight: 'population', precision: 0 },
  { property: 'school_quality_score', weight: 'population', precision: 0 },
  { property: 'light_pollution', weight: 'population', precision: 1 },
  { property: 'noise_pollution', weight: 'population', precision: 1 },
  // Phase 10: Water proximity & building age
  { property: 'water_proximity_m', weight: 'population', precision: 0 },
  { property: 'weather_score', weight: 'population', precision: 1 },
  { property: 'avg_construction_year', weight: 'population', precision: 0 },
  // Sweden (SCB, DeSO). The median follows hr_mtu's precedent: a population-weighted
  // mean of the areas' medians, since a median cannot be re-derived from medians.
  { property: 'foreign_background_pct', weight: 'population', precision: 1, pctOfPop: true },
  { property: 'economic_standard_median', weight: 'population', precision: 0, requirePositive: true },
  { property: 'low_economic_standard_pct', weight: 'population', precision: 1, pctOfPop: true },
];

function roundTo(value: number, precision: number): number {
  const factor = Math.pow(10, precision);
  return Math.round(value * factor) / factor;
}

/**
 * Compute population-weighted (or household-weighted) metro-wide averages for all metrics.
 *
 * Some metrics are ratio-based (e.g., unemployment rate) and need special handling:
 * raw counts are summed and divided at the end rather than averaging percentages directly.
 * Data-driven metrics use the METRIC_DEFS config array; adding a new metric is a one-line change.
 */
export function computeMetroAverages(features: GeoJSON.Feature[]): Record<string, number> {
  // Accumulators for data-driven metrics
  const totals: Record<string, number> = {};
  const weights: Record<string, number> = {};
  for (const def of METRIC_DEFS) {
    totals[def.property] = 0;
    weights[def.property] = 0;
  }

  // Accumulators for special ratio-based metrics that can't be data-driven
  let totalPop = 0;
  let totalUnemployed = 0;
  let totalKoYlKork = 0;
  let totalKoAlKork = 0;
  let totalKoAmmat = 0;
  let totalKoPerus = 0;
  let totalAdultPop = 0;
  let totalOwnerOcc = 0;
  let totalHouseholds = 0;
  let totalRental = 0;
  let totalStudents = 0;
  let totalActPop = 0;
  let totalChildren = 0;
  let totalArea = 0;
  let totalDetached = 0;
  let totalDwellings = 0;
  let totalPensioners = 0;
  let totalEmployed = 0;
  // Unemployment rate: Σ unemployed / Σ labour force, over areas publishing both counts.
  let totalUnemployedLf = 0;
  let totalLabourForce = 0;
  // Employment rate: Σ employed / Σ residents 20–64, over areas publishing both
  // (Paavo's counts in Finland, SCB's in Sweden).
  let totalEmployed2064 = 0;
  let totalPop2064 = 0;
  // QW-1: sum numerators and denominators for the two derived ratios — NEVER average per-area
  // ratios. low_income_pct = Σhr_pi_tul / Σhr_tuy; job_self_sufficiency = Σtp_tyopy / Σpt_tyoll.
  let totalLowIncomeHh = 0;
  let totalIncomeHh = 0;
  let totalJobs = 0;

  // Per-numerator data-presence flags. Without these, a region that has
  // population but no employment/education/housing counts ingested would
  // emit a fabricated 0% (because totalActPop falls back to pop and totalX
  // stays at 0) — making the all-Finland choropleth color it as "0%" instead
  // of rendering gray for "no data".
  let hasEmployedData = false;
  let hasStudentData = false;
  let hasHigherEdData = false;
  let hasOwnershipData = false;
  let hasRentalData = false;
  let hasChildrenData = false;
  let hasPensionerData = false;
  let hasDetachedData = false;
  let hasLowIncomeData = false;
  let hasJobsData = false;
  // Sweden: SCB's own numerators/denominators (se_*), summed per pair so a region's
  // rate is Σ numerator / Σ denominator over areas that publish both.
  // Kept per country: their rates are defined differently.
  const abroad: Partial<Record<CountryId, Record<string, [number, number]>>> = {};
  let hasFinnish = false;
  const addPair = (country: CountryId, key: string, num: number | null | undefined, den: number | null | undefined) => {
    if (num == null || den == null || den <= 0) return;
    const acc = ((abroad[country] ??= {})[key] ??= [0, 0]);
    acc[0] += num;
    acc[1] += den;
  };

  for (const f of features) {
    const p = f.properties as NeighborhoodProperties;
    const pop = p.he_vakiy;
    if (pop == null || pop <= 0) continue;

    totalPop += pop;

    // Paavo's raw counts are HOME's; another country's area contributes its publisher's
    // own pairs instead, so a mixed selection never pads a Finnish denominator.
    const country = countryOfId(p.pno);
    if (country === HOME_COUNTRY) {
      hasFinnish = true;
      // Count-based special metrics
      if (p.pt_tyoll != null) { totalEmployed += p.pt_tyoll; hasEmployedData = true; }
      const pop2064 = pop20to64(p);
      if (p.pt_tyoll != null && pop2064 != null) { totalEmployed2064 += p.pt_tyoll; totalPop2064 += pop2064; }
      if (p.hr_pi_tul != null) { totalLowIncomeHh += p.hr_pi_tul; hasLowIncomeData = true; }
      if (p.hr_tuy != null) totalIncomeHh += p.hr_tuy;
      if (p.tp_tyopy != null) { totalJobs += p.tp_tyopy; hasJobsData = true; }
      if (p.pt_tyott != null) totalUnemployed += p.pt_tyott;
      if (p.pt_tyott != null && p.pt_tyoll != null) { totalUnemployedLf += p.pt_tyott; totalLabourForce += p.pt_tyott + p.pt_tyoll; }
      if (p.ko_yl_kork != null) { totalKoYlKork += p.ko_yl_kork; hasHigherEdData = true; }
      if (p.ko_al_kork != null) { totalKoAlKork += p.ko_al_kork; hasHigherEdData = true; }
      if (p.ko_ammat != null) totalKoAmmat += p.ko_ammat;
      if (p.ko_perus != null) totalKoPerus += p.ko_perus;
      if (p.ko_ika18y != null) totalAdultPop += p.ko_ika18y;
      if (p.te_omis_as != null) { totalOwnerOcc += p.te_omis_as; hasOwnershipData = true; }
      if (p.te_taly != null) totalHouseholds += p.te_taly;
      if (p.te_vuok_as != null) { totalRental += p.te_vuok_as; hasRentalData = true; }
      if (p.pt_opisk != null) { totalStudents += p.pt_opisk; hasStudentData = true; }
      if (p.pt_vakiy != null) totalActPop += p.pt_vakiy;
      else totalActPop += pop;
      if (p.he_0_2 != null) { totalChildren += p.he_0_2; hasChildrenData = true; }
      if (p.he_3_6 != null) { totalChildren += p.he_3_6; hasChildrenData = true; }
      if (p.pinta_ala != null) totalArea += p.pinta_ala;
      if (p.ra_pt_as != null) { totalDetached += p.ra_pt_as; hasDetachedData = true; }
      if (p.ra_asunn != null) totalDwellings += p.ra_asunn;
      if (p.pt_elakel != null) { totalPensioners += p.pt_elakel; hasPensionerData = true; }
    } else {
      // An area whose publisher gives only the rate (Norway's are a kommune's or a city
      // district's) weighs in with its residents: the region gets their weighted mean.
      const seAdd = (key: string & keyof NeighborhoodProperties, num: number | null | undefined, den: number | null | undefined) => {
        const rate = p[key] as number | null | undefined;
        if (num == null && den == null && rate != null) addPair(country, key, (rate * pop) / 100, pop);
        else addPair(country, key, num, den);
      };
      seAdd('unemployment_rate', p.se_unemp, p.se_lf);
      // Finland's and Sweden's is one definition (20–64), so a mixed selection pools them.
      // Norway's covers ages 20–66, the Netherlands' 15–74, Ireland's 15 and over, the UK's 16 and over: each stays its own.
      if (p.se_emp != null && p.se_pop2064 != null && p.se_pop2064 > 0) {
        totalEmployed2064 += p.se_emp;
        totalPop2064 += p.se_pop2064;
      } else seAdd('employment_rate', p.se_emp, p.se_pop2064);
      seAdd('higher_education_rate', p.se_edu3, p.se_edu);
      seAdd('ownership_rate', p.se_own, p.se_ten);
      seAdd('rental_rate', p.se_rent, p.se_ten);
      seAdd('detached_house_share', p.se_smahus, p.se_hus);
      // The Netherlands' share of households, so weighted by them.
      if (p.low_income_pct != null && p.te_taly != null) addPair(country, 'low_income_pct', (p.low_income_pct * p.te_taly) / 100, p.te_taly);
      addPair(country, 'population_density', pop, p.se_land);
    }

    // Data-driven weighted metrics
    for (const def of METRIC_DEFS) {
      const value = p[def.property] as number | null;
      if (value == null || !isFinite(value as number)) continue;
      if (def.requirePositive && value <= 0) continue;

      const w = def.weight === 'household' ? (p.te_taly ?? 0) : pop;
      if (w <= 0) continue;

      if (def.pctOfPop) {
        // Percentage of population: accumulate count, not pct
        totals[def.property] += (value / 100) * pop;
        weights[def.property] += pop;
      } else if (def.pctOfHh) {
        // Percentage of households
        totals[def.property] += (value / 100) * (p.te_taly ?? 0);
        weights[def.property] += p.te_taly ?? 0;
      } else if (def.pctOfJobs) {
        // Percentage of total jobs: weight by jobs count so the metro average
        // equals sum(sector jobs) / sum(all jobs), not a population-weighted blend.
        const jobs = p.tp_tyopy;
        if (jobs == null || jobs <= 0) continue;
        totals[def.property] += (value / 100) * jobs;
        weights[def.property] += jobs;
      } else {
        totals[def.property] += value * w;
        weights[def.property] += w;
      }
    }
  }

  // Build result from data-driven metrics.
  // Properties with no data (weight === 0 / denominator === 0) are left absent
  // so the choropleth's `has` check fails and the region renders gray, and
  // tooltip/panel null-checks show "no data" instead of "0".
  const result: Record<string, number> = {};

  for (const def of METRIC_DEFS) {
    const w = weights[def.property];
    if (w <= 0) continue;
    const precision = def.precision ?? 1;
    if (def.pctOfPop || def.pctOfHh || def.pctOfJobs) {
      result[def.property] = roundTo((totals[def.property] / w) * 100, precision);
    } else {
      result[def.property] = roundTo(totals[def.property] / w, precision);
    }
  }

  // Add special ratio-based metrics. Each ratio is emitted only when both the
  // denominator > 0 AND at least one feature contributed numerator data —
  // otherwise the key is left absent so the all-Finland choropleth renders the
  // region gray instead of as a fabricated 0%.
  result.he_vakiy = totalPop;
  if (totalActPop > 0) {
    if (hasStudentData) {
      result.student_share = roundTo((totalStudents / totalActPop) * 100, 1);
    }
  }
  if (totalLabourForce > 0) {
    result.unemployment_rate = roundTo((totalUnemployedLf / totalLabourForce) * 100, 1);
  }
  if (totalPop2064 > 0) {
    result.employment_rate = roundTo((totalEmployed2064 / totalPop2064) * 100, 1);
  }
  if (totalAdultPop > 0 && hasHigherEdData) {
    result.higher_education_rate = roundTo(((totalKoYlKork + totalKoAlKork) / totalAdultPop) * 100, 1);
  }
  if (totalHouseholds > 0) {
    if (hasOwnershipData) {
      result.ownership_rate = roundTo((totalOwnerOcc / totalHouseholds) * 100, 1);
    }
    if (hasRentalData) {
      result.rental_rate = roundTo((totalRental / totalHouseholds) * 100, 1);
    }
  }
  if (totalArea > 0) {
    // 2 decimals, matching prepare_data: a sparse region's aggregate is itself sub-1
    // (Pohjois-Lappi is ~0.5/km²), and Math.round reported those regions as empty.
    result.population_density = roundTo(totalPop / (totalArea / 1_000_000), 2);
  }
  if (totalPop > 0) {
    if (hasChildrenData) {
      result.child_ratio = roundTo((totalChildren / totalPop) * 100, 1);
    }
    if (hasPensionerData) {
      result.pensioner_share = roundTo((totalPensioners / totalPop) * 100, 1);
    }
  }
  if (totalDwellings > 0 && hasDetachedData) {
    result.detached_house_share = roundTo((totalDetached / totalDwellings) * 100, 1);
  }
  // QW-1: sum-of-numerator / sum-of-denominator ratios (not a mean of per-area ratios).
  if (totalIncomeHh > 0 && hasLowIncomeData) {
    result.low_income_pct = roundTo((totalLowIncomeHh / totalIncomeHh) * 100, 1);
  }
  if (totalEmployed > 0 && hasJobsData && hasEmployedData) {
    result.job_self_sufficiency = roundTo((totalJobs / totalEmployed) * 100, 1);
  }

  // A mixed selection keeps Finland's definition, else the first country's that has one.
  for (const [key, [num, den]] of PREFIXED_COUNTRIES.flatMap((c) => Object.entries(abroad[c.id] ?? {}))) {
    if (key in result) continue;
    result[key] = key === 'population_density' ? roundTo(num / den, 2) : roundTo((num / den) * 100, 1);
  }

  // Raw counts: the panel's Education Breakdown and Activity Status sections
  // read these directly (they show counts, not rates), so the metro-area
  // feature must carry them or those sections render blank.
  // Paavo counts only: a Swedish-only set has none, and 0 would read as "measured zero".
  if (hasFinnish) {
    result.ko_yl_kork = totalKoYlKork;
    result.ko_al_kork = totalKoAlKork;
    result.ko_ammat = totalKoAmmat;
    result.ko_perus = totalKoPerus;
    result.pt_tyoll = totalEmployed;
    result.pt_tyott = totalUnemployed;
    result.pt_opisk = totalStudents;
    result.pt_elakel = totalPensioners;
  }

  return result;
}
