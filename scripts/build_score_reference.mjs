#!/usr/bin/env node
/**
 * What 50 means on the quality scale all countries share (docs/CROSS_COUNTRY_SCORE.md).
 *
 *   scripts/score_reference.json          the median resident's composite under the default
 *                                         weights, and the countries it was taken over
 *   public/data/score_reference/<id>.json a sample of each country's areas, which the app
 *                                         centres changed weights on (loadScoreReference)
 *
 * FROZEN, so NOT in build:data: a new country or fresh figures would otherwise move every
 * score. Run by hand after build:data, then run build:data again:
 *
 *   npm run build:score-reference              samples for countries that have none (a new
 *                                              country: existing scores stay as they are)
 *   npm run build:score-reference -- --refresh everything over every country: MOVES SCORES
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { computeQualityIndices, QUALITY_FACTORS } from '../src/utils/qualityIndex.ts';
import { COUNTRY_IDS } from '../src/utils/countries.ts';
import { loadCountryProperties } from './lib/region-properties.mjs';
import { loadCountryRanges } from './lib/countryRanges.mjs';
import { encodeColumnar } from './lib/columnar.mjs';

const SAMPLE = 400;
const ROOT = resolve(import.meta.dirname, '..');
const DIR = join(ROOT, 'public', 'data', 'score_reference');
const REFERENCE = join(ROOT, 'scripts', 'score_reference.json');
const refresh = process.argv.includes('--refresh');
const props = [...new Set(QUALITY_FACTORS.flatMap((f) => [...f.properties, ...Object.values(f.byCountry ?? {}).flat()]))];
const uncentred = { ...loadCountryRanges(ROOT), centre: undefined };
const residents = (p) => (p.he_vakiy > 0 ? p.he_vakiy : 0);

mkdirSync(DIR, { recursive: true });
const scored = [];
for (const c of COUNTRY_IDS) {
  const file = join(DIR, `${c}.json`);
  if (!refresh && existsSync(file)) continue;
  const areas = loadCountryProperties(ROOT, c).map((properties) => ({ type: 'Feature', properties, geometry: null }));
  computeQualityIndices(areas, undefined, uncentred);
  // Every n-th area from the lowest score to the highest, so the sample's spread is the country's.
  const ranked = areas.map((f) => f.properties).filter((p) => p.quality_index != null && residents(p))
    .sort((a, b) => a.quality_index - b.quality_index || (a.pno < b.pno ? -1 : 1));
  scored.push(...ranked.map((p) => [p.quality_index, residents(p)]));
  const n = Math.min(SAMPLE, ranked.length);
  const sample = Array.from({ length: n }, (_, i) => ranked[Math.floor(((i + 0.5) * ranked.length) / n)]);
  const sum = (rows) => rows.reduce((s, p) => s + residents(p), 0);
  const each = sum(ranked) / sum(sample);
  const rows = sample.map((p) => ({
    pno: p.pno,
    _w: Math.round(residents(p) * each),
    ...Object.fromEntries(props.filter((k) => typeof p[k] === 'number').map((k) => [k, Number(p[k].toPrecision(3))])),
  }));
  writeFileSync(file, JSON.stringify(encodeColumnar(rows)) + '\n');
  console.log(`  → score_reference/${c}.json (${n} of ${ranked.length} areas)`);
}

if (refresh || !existsSync(REFERENCE)) {
  scored.sort((a, b) => a[0] - b[0]);
  const half = scored.reduce((s, r) => s + r[1], 0) / 2;
  let seen = 0;
  const [median] = scored.find((r) => (seen += r[1]) >= half);
  const { generated } = JSON.parse(readFileSync(join(ROOT, 'src', 'data', 'build_metadata.json'), 'utf-8'));
  writeFileSync(REFERENCE, JSON.stringify({ dataFrom: generated, median, countries: COUNTRY_IDS }, null, 2) + '\n');
  console.log(`  → score_reference.json: a composite of ${median} becomes 50`);
}
