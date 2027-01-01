/**
 * The national_ranges.json properties client code normalizes against, outside the radar
 * and fit-score components so scripts/build_national_ranges.mjs can import them: the
 * bundled ranges file carries only these plus the quality index's factors.
 */

import type { CountryId } from './countries.ts';

/** Each radar axis's metrics; a composite axis averages its constituents' bounds. */
export const RADAR_METRICS = {
  'radar.income': ['hr_mtu'],
  'radar.safety': ['crime_index'],
  'radar.transit': ['transit_stop_density'],
  'radar.education': ['higher_education_rate'],
  'radar.services': ['grocery_density', 'healthcare_density', 'school_density'],
  'radar.housing': ['property_price_sqm'],
} as const satisfies Record<string, readonly string[]>;

/** A country's own metric for an axis, where its publisher measures the concept
 *  differently (Sweden's income is SCB's ekonomisk standard, Norway's household income, the Netherlands' home value the assessed one). An axis a country has no
 *  metric for keeps HOME's, which its areas lack, so the radar marks it "no data". */
export const RADAR_METRICS_BY_COUNTRY: Partial<Record<CountryId, Partial<Record<keyof typeof RADAR_METRICS, readonly string[]>>>> = {
  se: { 'radar.income': ['economic_standard_median'] },
  no: { 'radar.income': ['household_income_nok'], 'radar.housing': ['house_price_sqm_nok'] },
  nl: { 'radar.income': ['household_income_eur'], 'radar.housing': ['home_value_eur'] },
  ie: { 'radar.income': ['household_income_eur'], 'radar.housing': ['home_value_eur'] },
  uk: { 'radar.income': ['disposable_income_gbp'], 'radar.housing': ['home_value_gbp'] },
  es: { 'radar.income': ['household_income_eur'] },
  fr: { 'radar.income': ['household_income_eur'] },
};

/** The metrics the fit scorer normalizes against. */
export const FIT_RANGE_KEYS = [
  'transit_stop_density', 'restaurant_density', 'ra_as_kpa', 'child_ratio',
  'daycare_density', 'school_density', 'healthcare_density', 'ownership_rate', 'rental_rate',
  // All three foreign-language variants: the scorer normalizes against whichever one
  // it actually read (latest estimate → 2020 postal → municipal proxy), and their
  // national spreads differ enough that the ranges are not interchangeable.
  'foreign_language_est_pct', 'foreign_language_pct', 'foreign_language_municipal_pct',
] as const;
