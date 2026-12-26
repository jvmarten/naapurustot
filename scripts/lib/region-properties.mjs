/**
 * The geometry-stripped area properties, one columnar file per country: Finland's in
 * src/data/ (a hashed asset), the others' in public/data/region_properties/, fetched by
 * plain path (src/utils/dataLoader.ts). Written by build_region_data.mjs.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COUNTRY_IDS, HOME_COUNTRY } from '../../src/utils/countries.ts';
import { decodeColumnar } from './columnar.mjs';

export const propertiesFile = (root, country) => (country === HOME_COUNTRY
  ? join(root, 'src', 'data', 'region_properties.json')
  : join(root, 'public', 'data', 'region_properties', `${country}.json`));

export const loadCountryProperties = (root, country = HOME_COUNTRY) =>
  decodeColumnar(JSON.parse(readFileSync(propertiesFile(root, country), 'utf-8')));

/** Every country's areas, in the registry's order. */
export const loadRegionProperties = (root) => COUNTRY_IDS.flatMap((c) => loadCountryProperties(root, c));
