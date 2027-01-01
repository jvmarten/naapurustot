/**
 * Where each prefixed country's areas live: the build inputs its pipeline writes
 * (scripts/se/, scripts/no/, scripts/nl/, scripts/ie/, scripts/uk/, scripts/es/, scripts/fr/). None of them ships (vite.config.ts strips them from dist).
 * Finland's own file is public/data/metro_neighborhoods.geojson.
 *
 * Sweden has two levels. The one the map opens on, and every ranking, range and region
 * figure is built from, is SCB's RegSO; DeSO is the finer one a reader can switch to. A
 * RegSO made of a single DeSO is that DeSO's record under that DeSO's code (scripts/se/
 * regso.py), so the first level is se_regso.geojson plus those DeSOs.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PREFIXED_COUNTRIES } from '../../src/utils/countries.ts';

const COUNTRY_FILES = { se: ['se_regso.geojson', 'se_deso.geojson'], no: ['no_tracts.geojson'], nl: ['nl_wijken.geojson'], ie: ['ie_eds.geojson'], uk: ['uk_areas.geojson'], es: ['es_areas.geojson'], fr: ['fr_areas.geojson'] };

/** The countries other than Finland, in the registry's order. */
export const ABROAD = PREFIXED_COUNTRIES.map((c) => c.id);

const read = (root, file) => readFileSync(join(root, 'public', 'data', file), 'utf-8');

/** The raw text of a country's files: build_region_data.mjs hashes it. */
export const readCountryFiles = (root, country) => COUNTRY_FILES[country].map((f) => read(root, f)).join('');

/**
 * A country's areas by level: `main`, the areas the map opens on; `fine`, the finer
 * level's full set (empty where a country has one level); and `fineOnly`, the fine areas
 * that are not themselves a main area.
 */
export function loadCountryLevels(root, country) {
  const [main, fine] = COUNTRY_FILES[country].map((f) => JSON.parse(read(root, f)).features);
  if (!fine) return { main, fine: [], fineOnly: [] };
  const merged = new Set(main.map((f) => f.properties.regso));
  const whole = (f) => !merged.has(f.properties.regso);
  return {
    main: [...main, ...fine.filter(whole)].sort((a, b) => (a.properties.pno < b.properties.pno ? -1 : 1)),
    fine,
    fineOnly: fine.filter((f) => !whole(f)),
  };
}

export const loadCountryFeatures = (root, country) => loadCountryLevels(root, country).main;

/** Every area with a profile page of its own: both levels, each piece of ground once per level. */
export const loadCountryPages = (root, country) => {
  const { main, fineOnly } = loadCountryLevels(root, country);
  return [...main, ...fineOnly];
};
