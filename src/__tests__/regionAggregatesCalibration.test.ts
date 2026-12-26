import type { Feature } from 'geojson';
import { describe, it, expect } from 'vitest';
import { computeQualityIndices } from '../utils/qualityIndex';
import { buildRegionAggregates } from '../utils/metroAggregation';
import { getCountryRanges } from '../utils/nationalRanges';
import { decodeColumnar } from '../utils/columnar';
import regionProperties from '../data/region_properties.json';
import regionAggregates from '../data/region_aggregates.json';

// The World view paints region_aggregates.json; the map scores the same areas at runtime.
// The build once left out the calibration, so Swedish and Norwegian regions were up to
// 3 points off until the full data loaded.
describe('region_aggregates.json quality index', () => {
  it('is the score the app computes, in every country', () => {
    const rows = decodeColumnar(regionProperties as unknown as Parameters<typeof decodeColumnar>[0]);
    const features = rows.map((properties) => ({ type: 'Feature', properties, geometry: null })) as unknown as Feature[];
    computeQualityIndices(features, undefined, getCountryRanges());
    const { regions } = buildRegionAggregates(features);
    const shipped = regionAggregates.regions as unknown as Record<string, Record<string, unknown>>;
    const pick = (r: Record<string, Record<string, unknown>>) =>
      Object.fromEntries(Object.keys(shipped).map((id) => [id, r[id].quality_index]));
    expect(pick(shipped)).toEqual(pick(regions as Record<string, Record<string, unknown>>));
  });
});
