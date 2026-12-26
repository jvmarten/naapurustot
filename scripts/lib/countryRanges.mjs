/**
 * The quality-index ranges the APP scores with, for build scripts.
 *
 * Mirrors `getCountryRanges()` in src/utils/nationalRanges.ts (which cannot be imported under
 * Node: it reads the JSON through a bundler import and a Vite `import.meta.glob`). Pass the
 * result as the third argument of computeQualityIndices and a prerendered score is the one the
 * map shows: on the scale every country shares, or with `own` the area's standing within its
 * own country.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { countrySets } from '../../src/utils/countryRanges.ts';

export function loadCountryRanges(root, own = false) {
  const sets = countrySets(JSON.parse(readFileSync(join(root, 'src', 'data', 'national_ranges.json'), 'utf-8')));
  return own ? sets.own : sets.shared;
}
