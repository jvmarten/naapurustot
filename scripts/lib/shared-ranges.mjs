/**
 * Ranges that put another country's areas on Finland's scale (docs/CROSS_COUNTRY_SCORE.md).
 *
 * The quality index scores a value by where it falls between a range's two ends. So a figure
 * counted differently abroad is not converted area by area: Finland's range is converted into
 * the other country's units instead, and the area's own published figure is scored against it.
 *
 *   factor = (Finland's local figure ÷ the country's local figure)
 *            × (the country's Eurostat figure ÷ Finland's Eurostat figure)
 *   range abroad = Finland's range ÷ factor
 *
 * The local figures are resident-weighted, so the country's average resident lands exactly at
 * its Eurostat level. Income is a median on both sides, so its local figure is a median too.
 *
 * Without a Eurostat level the second term is 1: the country's average counts as Finland's,
 * i.e. no difference between the countries is claimed. Only opt-in factors are in that group;
 * a default factor without a level stops the build.
 *
 * A figure counted the same way in both countries needs nothing: Finland's range is its range.
 */

/** Shared keys whose figures are counted differently abroad. crossCountryRanges.test.ts holds
 *  this to the layers that have a colour scale of their own for the country (colorScales.ts). */
export const COUNTED_DIFFERENTLY = {
  se: [
    'crime_index', 'detached_house_share', 'families_with_children_pct', 'higher_education_rate',
    'ownership_rate', 'party_diversity_index', 'property_crime_rate', 'rental_rate', 'single_parent_hh_pct',
    'traffic_accident_rate', 'unemployment_rate', 'violent_crime_rate',
  ],
  no: [
    'crime_index', 'detached_house_share', 'elderly_ratio_pct', 'employment_rate', 'families_with_children_pct',
    'higher_education_rate', 'ownership_rate', 'party_diversity_index', 'property_crime_rate', 'rental_rate',
    'single_parent_hh_pct', 'traffic_accident_rate', 'unemployment_rate', 'violent_crime_rate',
  ],
  nl: [
    'crime_index', 'detached_house_share', 'employment_rate', 'families_with_children_pct', 'higher_education_rate',
    'low_income_pct', 'ownership_rate', 'party_diversity_index', 'property_crime_rate', 'rental_rate',
    'single_parent_hh_pct', 'traffic_accident_rate', 'unemployment_rate', 'violent_crime_rate',
  ],
  ie: [
    'crime_index', 'detached_house_share', 'employment_rate', 'families_with_children_pct', 'higher_education_rate',
    'ownership_rate', 'party_diversity_index', 'property_crime_rate', 'rental_rate', 'single_parent_hh_pct',
    'traffic_accident_rate', 'unemployment_rate', 'violent_crime_rate',
  ],
  uk: [
    'crime_index', 'detached_house_share', 'employment_rate', 'families_with_children_pct', 'higher_education_rate',
    'ownership_rate', 'party_diversity_index', 'property_crime_rate', 'rental_rate', 'single_parent_hh_pct',
    'traffic_accident_rate', 'unemployment_rate', 'violent_crime_rate',
  ],
  es: [
    'crime_index', 'employment_rate', 'higher_education_rate', 'ownership_rate', 'party_diversity_index', 'property_crime_rate',
    'rental_price_sqm', 'rental_rate', 'unemployment_rate', 'violent_crime_rate',
  ],
  fr: [
    'crime_index', 'detached_house_share', 'employment_rate', 'families_with_children_pct', 'higher_education_rate',
    'ownership_rate', 'party_diversity_index', 'property_crime_rate', 'property_price_sqm', 'rental_price_sqm', 'rental_rate',
    'single_parent_hh_pct', 'traffic_accident_rate', 'unemployment_rate', 'violent_crime_rate',
  ],
};

/** Medians at the publisher, so their local country figure is a median as well. */
const MEDIANS = new Set(['hr_mtu']);

const residents = (rows, key) => rows
  .filter((p) => typeof p[key] === 'number' && isFinite(p[key]) && p.he_vakiy > 0)
  .map((p) => [p[key], p.he_vakiy]);

function countryFigure(rows, key, median) {
  const v = residents(rows, key);
  const total = v.reduce((s, [, n]) => s + n, 0);
  if (!median) return v.reduce((s, [x, n]) => s + x * n, 0) / total;
  v.sort((a, b) => a[0] - b[0]);
  let left = total / 2;
  for (const [x, n] of v) if ((left -= n) <= 0) return x;
  return NaN;
}

/**
 * `{ property: [min, max] }` for the properties of `country` whose range is not simply
 * Finland's. `ranges` are Finland's, `own` the country's own (what it has data for).
 */
export function sharedRanges({ country, factors, homeRows, rows, ranges, own, levels }) {
  const out = {};
  for (const factor of factors) {
    const props = factor.byCountry?.[country] ?? factor.properties;
    props.forEach((prop, i) => {
      const home = factor.properties[i];
      if (!own[prop] || !ranges[home]) return;
      if (prop === home && !COUNTED_DIFFERENTLY[country].includes(prop)) return;
      const level = levels[home]?.values;
      if (!level && factor.defaultWeight) throw new Error(`${home}: a default factor counted differently in ${country} needs a Eurostat level`);
      if (level && !(level[country] > 0)) throw new Error(`${home}: no Eurostat level for ${country} (scripts/fetch_eurostat.py)`);
      const median = MEDIANS.has(home);
      const f = (countryFigure(homeRows, home, median) / countryFigure(rows, prop, median))
        * (level ? level[country] / level.fi : 1);
      if (!(f > 0 && isFinite(f))) throw new Error(`${prop}: no usable conversion for ${country}`);
      out[prop] = [ranges[home].min / f, ranges[home].max / f].map((v) => Number(v.toPrecision(4)));
    });
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}
