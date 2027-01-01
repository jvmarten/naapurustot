/**
 * 50 is the middle of whatever is compared (docs/CROSS_COUNTRY_SCORE.md).
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import type { Feature } from 'geojson';
import { AREA_FILES, allAreas, areasOf } from './allAreas';
import ladders from '../data/national_percentiles.json';
import reference from '../../scripts/score_reference.json';
import { COUNTRY_IDS, type CountryId } from '../utils/countries';
import { centreScore, computeQualityIndices, getPersonaWeights, getQualityCategories, getQualityCategory, type QualityWeights } from '../utils/qualityIndex';
import { getCountryRanges, loadNationalPercentiles, loadScoreReference } from '../utils/nationalRanges';

const samples = import.meta.glob<unknown>('../../public/data/score_reference/*.json', { eager: true, import: 'default' });
const features = (rows: Record<string, unknown>[]) => rows.map((p) => ({ type: 'Feature', geometry: null, properties: { ...p } })) as unknown as Feature[];
function median(feats: Feature[], weight: (p: Record<string, number>) => number): number {
  const s = feats.map((f) => f.properties as Record<string, number>).filter((p) => p.quality_index != null)
    .map((p) => [p.quality_index, weight(p)]).sort((a, b) => a[0] - b[0]);
  const half = s.reduce((n, r) => n + r[1], 0) / 2;
  let seen = 0;
  return s.find((r) => (seen += r[1]) >= half)![0];
}
const residents = (p: Record<string, number>) => Math.max(0, p.he_vakiy ?? 0);
const each = () => 1;

describe('centreScore', () => {
  it('puts the median at 50 and keeps the ends and the order', () => {
    expect([0, 30, 60, 80, 100].map((v) => centreScore(v, 60))).toEqual([0, 25, 50, 75, 100]);
    expect([0, 40, 100].map((v) => centreScore(v, 50))).toEqual([0, 40, 100]);
    expect([0, 50, 100].map((v) => centreScore(v, 100))).toEqual([0, 25, 50]);
    expect([0, 100].map((v) => centreScore(v, 0))).toEqual([50, 100]);
  });
});

describe('the middle of each comparison is 50', () => {
  beforeAll(async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => samples[`../../public${url}`] })));
    await loadScoreReference();
    expect(Object.keys(getCountryRanges().reference!).sort()).toEqual([...COUNTRY_IDS].sort());
  });
  const inReference = () => reference.countries.flatMap((c) => areasOf(c as CountryId));

  it('all countries: the typical resident, by the frozen reference', () => {
    const feats = features(inReference());
    computeQualityIndices(feats, undefined, getCountryRanges());
    // Further off than this, the figures have moved on: npm run build:score-reference -- --refresh.
    expect(Math.abs(median(feats, residents) - 50)).toBeLessThan(2);
  }, 20_000);

  it('own country: the median area of each', () => {
    const feats = features(allAreas());
    computeQualityIndices(feats, undefined, getCountryRanges(true));
    let at = 0;
    for (const c of COUNTRY_IDS) {
      const n = AREA_FILES[c].cols[0].length;
      expect(Math.abs(median(feats.slice(at, at += n), each) - 50), c).toBeLessThan(0.5);
    }
  }, 20_000);

  it('changed weights: both of the above still hold, near enough', () => {
    const inputs = inReference();
    for (const persona of ['family', 'student', 'nature']) {
      const w: QualityWeights = getPersonaWeights(persona);
      const feats = features(inputs);
      computeQualityIndices(feats, w, getCountryRanges());
      expect(Math.abs(median(feats, residents) - 50), persona).toBeLessThan(1.5);
      const fi = features(areasOf('fi'));
      computeQualityIndices(fi, w, getCountryRanges(true));
      expect(Math.abs(median(fi, each) - 50), `${persona} fi`).toBeLessThan(1.5);
    }
  }, 30_000);

  it('words the verdicts by position, and cuts them alike whichever areas are loaded', () => {
    const w = getPersonaWeights('family');
    const bands = () => getQualityCategories().map((c) => [c.label.en, c.min, c.max]);
    const all = features(areasOf('se'));
    computeQualityIndices(all, w, getCountryRanges());
    const whole = bands();
    expect(whole.map((b) => b[0])).toEqual(['Well below average', 'Below average', 'Average', 'Above average', 'Well above average']);
    expect(getQualityCategory(50)!.label.en).toBe('Average');
    // Which areas are loaded does not move the verdicts.
    computeQualityIndices(features(areasOf('fi').slice(0, 60)), w, getCountryRanges());
    expect(bands()).toEqual(whole);
    computeQualityIndices(all, undefined, getCountryRanges());
    expect(bands()[0][0]).toBe('Well below average');
    // The same within one country, and the middle of it reads "Average".
    computeQualityIndices(features(areasOf('fi')), w, getCountryRanges(true));
    const finland = bands();
    expect(getQualityCategory(50)!.label.en).toBe('Average');
    computeQualityIndices(features(areasOf('fi').slice(0, 60)), w, getCountryRanges(true));
    expect(bands()).toEqual(finland);
    // Within a region the loaded areas are the comparison.
    computeQualityIndices(features(areasOf('fi').slice(0, 60)), w, null);
    expect(bands()).not.toEqual(finland);
  });

  it('scores an area alike whether it is loaded alone or with the rest', () => {
    const rows = areasOf('se');
    const all = features(rows);
    const few = features(rows.slice(0, 5));
    const w = getPersonaWeights('family');
    computeQualityIndices(all, w, getCountryRanges());
    computeQualityIndices(few, w, getCountryRanges());
    expect(few.map((f) => f.properties!.quality_index)).toEqual(all.slice(0, 5).map((f) => f.properties!.quality_index));
  });

  it('the areas on the map: their median', () => {
    const feats = features(areasOf('fi').filter((p) => p.city === 'turku'));
    computeQualityIndices(feats, undefined, null, getCountryRanges());
    expect(Math.abs(median(feats, each) - 50)).toBeLessThan(0.1);
  });

  it('ranks a Finnish area on a ladder of the scale it is scored on', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ladders })));
    const { quality_index: qi } = await loadNationalPercentiles('fi');
    expect(qi.ladder[50]).toBeCloseTo(centreScore(ladders.metrics.quality_index.ladder[50], reference.median));
  });
});
