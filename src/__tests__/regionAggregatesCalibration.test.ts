import type { Feature } from 'geojson';
import { describe, it, expect } from 'vitest';
import { computeQualityIndices } from '../utils/qualityIndex';
import { buildRegionAggregates } from '../utils/metroAggregation';
import { getCountryRanges } from '../utils/nationalRanges';
import { allAreas } from './allAreas';
import regionAggregates from '../data/region_aggregates.json';

// The World view paints region_aggregates.json; the map scores the same areas at runtime.
// The build once left out the calibration, so Swedish and Norwegian regions were up to
// 3 points off until the full data loaded.
const rows = allAreas();
const scored = (own: boolean) => {
  const features = rows.map((p) => ({ type: 'Feature', properties: { ...p }, geometry: null })) as unknown as Feature[];
  computeQualityIndices(features, undefined, getCountryRanges(own));
  return features;
};
const shipped = regionAggregates.regions as unknown as Record<string, Record<string, unknown>>;
const regionScores = (features: Feature[]) =>
  Object.fromEntries(Object.entries(buildRegionAggregates(features).regions).map(([id, r]) => [id, (r as Record<string, unknown>).quality_index]));

describe('region_aggregates.json quality index', () => {
  it('is the score the app computes, in every country', () => {
    expect(Object.fromEntries(Object.entries(shipped).map(([id, r]) => [id, r.quality_index]))).toEqual(regionScores(scored(false)));
  }, 20_000);

  it('carries the within-the-country score of every region abroad, and of no Finnish one', () => {
    const own = regionScores(scored(true));
    for (const [id, r] of Object.entries(shipped)) {
      expect(r.quality_index_own, id).toBe(/^[a-z]{2}_/.test(id) ? own[id] : undefined);
    }
  }, 20_000);

  it('gives Finland the same scores under both comparisons', () => {
    const [shared, own] = [scored(false), scored(true)].map((fs) =>
      fs.filter((f) => /^\d{5}$/.test(f.properties!.pno)).map((f) => f.properties!.quality_index));
    expect(shared.length).toBe(3018);
    expect(shared).toEqual(own);
  }, 20_000);
});
