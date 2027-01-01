#!/usr/bin/env node
/**
 * Build the AI assistant's lookup table: server/api/data/assist_areas.json.
 *
 * The assistant (server/api/src/assist.ts) answers from tool calls over this file and never
 * from the model's own memory. It holds Finland's postal areas with the figures the map shows:
 * measured values, and for price and rent the neighbour estimate in a field of its own
 * (`est`), which searches and rankings never read. It lives under server/ because the API's
 * Docker image is built from there, and because a change there is what redeploys the API.
 *
 * Deliberately left out, so the assistant cannot steer anyone by them: language, origin,
 * gender ratio, and how an area votes.
 *
 * Deterministic (no clock), for the build:data idempotency gate.
 *
 * Usage: node scripts/build_assist_data.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { encodeColumnar } from './lib/columnar.mjs';
import { loadCountryRanges } from './lib/countryRanges.mjs';
import { loadCountryProperties } from './lib/region-properties.mjs';
import { computeQualityIndices } from '../src/utils/qualityIndex.ts';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = resolve(ROOT, 'server', 'api', 'data', 'assist_areas.json');
const LANGS = ['fi', 'en', 'sv'];

/**
 * [id, property, label key, unit, decimals, which end people usually want, what it means].
 * The meaning is written for the model; the label is what a reader sees. `null` for the
 * good end: a matter of taste. Estimated properties carry their `_est` beside them.
 */
const METRICS = [
  ['population', 'he_vakiy', 'panel.population', '', 0, null, 'residents'],
  ['price_sqm', 'property_price_sqm', 'layer.property_price', '€/m²', 0, 'low', 'average sale price per m²; mostly the largest municipalities have one'],
  ['rent_sqm', 'rental_price_sqm', 'layer.rental_price', '€/m²', 2, 'low', 'average monthly rent per m²; mostly the largest municipalities have one'],
  ['price_change_pct', 'property_price_change_pct', 'layer.property_price_change', '%', 1, null, 'change of sale prices over about five years'],
  ['income', 'hr_mtu', 'layer.median_income', '€', 0, null, 'median disposable income per resident, per year'],
  ['low_income_pct', 'low_income_pct', 'layer.low_income', '%', 1, null, 'share in the lowest national income class'],
  ['unemployment_pct', 'unemployment_rate', 'layer.unemployment', '%', 1, 'low', 'unemployed share of the labour force'],
  ['employment_pct', 'employment_rate', 'layer.employment_rate', '%', 1, 'high', 'employed residents relative to residents aged 20 to 64'],
  ['higher_education_pct', 'higher_education_rate', 'layer.education', '%', 1, null, 'adults with a higher-education degree'],
  ['crime', 'crime_index', 'layer.crime_rate', '/1000', 1, 'low', 'reported crimes per 1000 residents'],
  ['violent_crime', 'violent_crime_rate', 'layer.violent_crime', '/1000', 1, 'low', 'reported violent crimes per 1000 residents'],
  ['accidents', 'traffic_accident_rate', 'layer.traffic_accidents', '/1000', 1, 'low', 'traffic accidents per 1000 residents'],
  ['noise_db', 'noise_pollution', 'layer.noise_pollution', 'dB', 0, 'low', 'traffic noise; the lowest value means at or below the mapped level, not silence'],
  ['air_quality', 'air_quality_index', 'layer.air_quality', '', 1, 'low', 'modelled air pollution index, lower is cleaner'],
  ['tree_canopy_pct', 'tree_canopy_pct', 'layer.tree_canopy', '%', 1, 'high', 'land under tree canopy'],
  ['water_distance_m', 'water_proximity_m', 'layer.water_proximity', 'm', 0, 'low', 'distance to the nearest sea, lake or river'],
  ['flood_risk_pct', 'flood_risk_pct', 'layer.flood_risk', '%', 1, 'low', 'land in a mapped flood hazard area; no value means not mapped, never safe'],
  ['weather_score', 'weather_score', 'layer.weather_score', '/100', 1, 'high', 'how warm, dry and sunny April to October is'],
  ['transit_stops', 'transit_stop_density', 'layer.transit_access', '/km²', 1, 'high', 'public transport stops per km²'],
  ['transit_reach', 'transit_reachability_score', 'layer.transit_reachability', '/100', 1, 'high', 'destinations reachable within 30 minutes by public transport; Helsinki region only'],
  ['walkability', 'walkability_index', 'layer.walkability', '/100', 0, 'high', 'walkability score'],
  ['cycling', 'cycling_density', 'layer.cycling_infra', '/km²', 1, 'high', 'cycling infrastructure per km²'],
  ['groceries', 'grocery_density', 'layer.grocery_access', '/km²', 2, 'high', 'grocery stores per km²'],
  ['restaurants', 'restaurant_density', 'layer.restaurant_density', '/km²', 2, null, 'restaurants and cafes per km²'],
  ['healthcare', 'healthcare_density', 'layer.healthcare_access', '/km²', 2, 'high', 'healthcare places per km²'],
  ['schools', 'school_density', 'layer.school_density', '/km²', 2, 'high', 'schools per km²'],
  ['daycares', 'daycare_density', 'layer.daycare_density', '/km²', 2, 'high', 'daycares per km²'],
  ['sports', 'sports_facility_density', 'layer.sports_facilities', '/km²', 2, 'high', 'sports facilities per km²'],
  ['school_quality', 'school_quality_score', 'layer.school_quality', '', 1, 'high', 'upper-secondary matriculation results; most areas have no such school'],
  ['families_pct', 'families_with_children_pct', 'layer.families_with_children', '%', 1, null, 'households that are families with children'],
  ['small_children_pct', 'child_ratio', 'layer.child_ratio', '%', 1, null, 'residents aged 0 to 6'],
  ['young_adults_pct', 'youth_ratio_pct', 'layer.youth_ratio', '%', 1, null, 'residents aged 18 to 29'],
  ['over_65_pct', 'elderly_ratio_pct', 'layer.elderly_ratio', '%', 1, null, 'residents aged 65 or more'],
  ['students_pct', 'student_share', 'layer.student_share', '%', 1, null, 'residents who are students'],
  ['owner_occupied_pct', 'ownership_rate', 'layer.ownership', '%', 1, null, 'households owning their home'],
  ['detached_houses_pct', 'detached_house_share', 'layer.detached_houses', '%', 1, null, 'homes that are houses rather than flats'],
  ['apartment_size_m2', 'ra_as_kpa', 'layer.apt_size', 'm²', 0, null, 'average size of a home'],
  ['building_year', 'avg_construction_year', 'panel.building_age', 'year', 0, null, 'average construction year'],
  ['population_density', 'population_density', 'layer.population_density', '/km²', 0, null, 'residents per km²'],
  ['population_change_pct', 'population_change_pct', 'layer.population_change', '%', 1, null, 'change of population over about five years'],
  ['construction', 'construction_activity', 'layer.construction_activity', '/1000', 1, null, 'recently completed homes relative to residents'],
  ['municipal_tax_pct', 'municipal_tax_rate', 'layer.municipal_tax', '%', 1, 'low', 'municipal income tax rate'],
  ['morbidity', 'health_index', 'layer.health_index', '', 1, 'low', 'morbidity index, 100 is the national level'],
  ['radon', 'radon', 'layer.radon', 'Bq/m³', 0, 'low', 'indoor radon measured in detached homes; about half of areas have it'],
  ['broadband_pct', 'broadband_coverage_pct', 'layer.broadband_coverage', '%', 1, 'high', 'buildings with broadband of at least 100 Mbit/s available'],
];

const locales = Object.fromEntries(LANGS.map((l) => [l, {
  ...JSON.parse(readFileSync(resolve(ROOT, 'src', 'locales', `${l}.json`), 'utf-8')),
  ...(l === 'fi' ? Object.assign({}, ...['fi-extra', 'fi-detail'].map((f) => JSON.parse(readFileSync(resolve(ROOT, 'src', 'locales', `${f}.json`), 'utf-8')))) : {}),
}]));
const inLangs = (key) => Object.fromEntries(LANGS.map((l) => {
  const text = locales[l][key];
  if (!text) throw new Error(`build_assist_data: no ${l} text for ${key}`);
  return [l, text];
}));
const muniSv = JSON.parse(readFileSync(resolve(ROOT, 'scripts', 'fi_municipality_names_sv.json'), 'utf-8')).names;
const sources = JSON.parse(readFileSync(resolve(ROOT, 'src', 'data', 'data_sources.json'), 'utf-8')).metrics;

const areas = loadCountryProperties(ROOT).sort((a, b) => (a.pno < b.pno ? -1 : 1));
/** The quality index as each site scores it: kindofplace.com across countries, naapurustot.fi within Finland. */
const quality = (own) => {
  const features = areas.map((p) => ({ type: 'Feature', geometry: null, properties: { ...p } }));
  computeQualityIndices(features, undefined, loadCountryRanges(ROOT, own));
  return features.map((f) => f.properties.quality_index ?? null);
};
const qualityHome = quality(true);
const qualityGlobal = quality(false);

/** True when every municipality has one value: such a figure cannot tell two areas of one town apart. */
const isMunicipal = (property) => {
  const seen = new Map();
  for (const p of areas) {
    if (typeof p[property] !== 'number') continue;
    if (!seen.has(p.municipality)) seen.set(p.municipality, p[property]);
    else if (seen.get(p.municipality) !== p[property]) return false;
  }
  return true;
};

const round = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(d)) : null);

for (const [id, property] of METRICS) {
  if (!areas.some((p) => typeof p[property] === 'number')) throw new Error(`build_assist_data: ${id} reads ${property}, which no area has`);
}

const estimated = METRICS.filter(([, property]) => areas.some((p) => typeof p[`${property}_est`] === 'number'));
const records = areas.map((p, i) => ({
  pno: p.pno,
  name: p.nimi,
  name_sv: p.namn && p.namn !== p.nimi ? p.namn : null,
  municipality: p.municipality,
  region: p.city,
  lon: round(p.lon, 4),
  lat: round(p.lat, 4),
  quality_home: round(qualityHome[i], 1),
  quality_global: round(qualityGlobal[i], 1),
  ...Object.fromEntries(METRICS.map(([id, property, , , decimals]) => [id, round(p[property], decimals)])),
  ...Object.fromEntries(estimated.map(([id, property, , , decimals]) => [`${id}_est`, round(p[`${property}_est`], decimals)])),
}));

const payload = {
  metrics: [
    { id: 'quality', label: inLangs('layer.quality_index'), unit: '/100', decimals: 0, better: 'high', about: 'the site\'s overall quality index', municipal: false, year: null },
    ...METRICS.map(([id, property, labelKey, unit, decimals, better, about]) => ({
      id,
      label: inLangs(labelKey),
      unit,
      decimals,
      better,
      about,
      municipal: isMunicipal(property),
      year: sources[property]?.vintage ?? null,
    })),
  ],
  regions: Object.fromEntries([...new Set(areas.map((p) => p.city))].sort().map((id) => [id, inLangs(`city.${id}`)])),
  municipalities_sv: Object.fromEntries(areas.map((p) => [p.municipality, muniSv[p.kunta]]).filter(([fi, sv]) => sv && sv !== fi)),
  areas: encodeColumnar(records),
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(payload)}\n`);
console.log(`assist_areas.json: ${records.length} areas, ${payload.metrics.length} metrics`);
