/**
 * Every country's region table, for code that runs without a server: import this before
 * regions.ts in tests and build scripts. Never import it from the app, which fetches the
 * tables (regionTables.ts).
 */
import type { CountryId } from './countries.ts';
import { regionRows, type RegionRow } from './regionTables.ts';
import { SE_REGION_ROWS } from './regionsSe.ts';
import { NO_REGION_ROWS } from './regionsNo.ts';
import { NL_REGION_ROWS } from './regionsNl.ts';
import { IE_REGION_ROWS } from './regionsIe.ts';
import { UK_REGION_ROWS } from './regionsUk.ts';
import { ES_REGION_ROWS } from './regionsEs.ts';
import { FR_REGION_ROWS } from './regionsFr.ts';

/** In the registry's order (countries.ts). */
export const REGION_TABLES: Record<Exclude<CountryId, 'fi'>, readonly RegionRow[]> = {
  se: SE_REGION_ROWS,
  no: NO_REGION_ROWS,
  nl: NL_REGION_ROWS,
  ie: IE_REGION_ROWS,
  uk: UK_REGION_ROWS,
  es: ES_REGION_ROWS,
  fr: FR_REGION_ROWS,
};

if (!regionRows.length) regionRows.push(...Object.values(REGION_TABLES).flat());
