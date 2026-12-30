/**
 * The quality-index ranges the APP scores with, for build scripts.
 *
 * Mirrors `getCountryRanges()` in src/utils/nationalRanges.ts (which cannot be imported under
 * Node: it reads the JSON through a bundler import and a Vite `import.meta.glob`). Pass the
 * result as the third argument of computeQualityIndices and a prerendered score is the one the
 * map shows: on the scale every country shares, or with `own` the area's standing within its
 * own country, as naapurustot.fi scores Finland.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { countrySets } from '../../src/utils/countryRanges.ts';
import { COUNTRY_IDS } from '../../src/utils/countries.ts';
import { decodeColumnar } from './columnar.mjs';

export function loadCountryRanges(root, own = false) {
  const sets = countrySets(JSON.parse(readFileSync(join(root, 'src', 'data', 'national_ranges.json'), 'utf-8')));
  const reference = Object.fromEntries(COUNTRY_IDS.map((c) => [c, join(root, 'public', 'data', 'score_reference', `${c}.json`)])
    .filter(([, f]) => existsSync(f))
    .map(([c, f]) => [c, decodeColumnar(JSON.parse(readFileSync(f, 'utf-8'))).map((properties) => ({ type: 'Feature', properties, geometry: null }))]));
  return { ...(own ? sets.own : sets.shared), reference };
}
