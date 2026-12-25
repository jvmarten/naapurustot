/**
 * Where each prefixed country's areas live: the build input its pipeline writes
 * (scripts/se/, scripts/no/). None of them ships (vite.config.ts strips them from dist).
 * Finland's own file is public/data/metro_neighborhoods.geojson.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PREFIXED_COUNTRIES } from '../../src/utils/countries.ts';

const COUNTRY_FILES = { se: 'se_deso.geojson', no: 'no_tracts.geojson' };

/** The countries other than Finland, in the registry's order. */
export const ABROAD = PREFIXED_COUNTRIES.map((c) => c.id);

/** The raw text of a country's file: build_region_data.mjs hashes it. */
export const readCountryFile = (root, country) =>
  readFileSync(join(root, 'public', 'data', COUNTRY_FILES[country]), 'utf-8');

export const loadCountryFeatures = (root, country) => JSON.parse(readCountryFile(root, country)).features;
