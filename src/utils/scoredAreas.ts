import type { FeatureCollection } from 'geojson';
import { loadAllData } from './dataLoader';
import { getCountryRanges, loadScoreReference } from './nationalRanges';
import { computeQualityIndices, isCustomWeights, type QualityWeights } from './qualityIndex';

/**
 * Every area, scored with the reader's weights like the map: on the scale all countries
 * share, or with `own` each country against itself. A copy, because loadAllData's set is
 * cached and the map scores that one its own way.
 */
export async function loadScoredAreas(weights?: QualityWeights, own = false): Promise<FeatureCollection> {
  const [{ data }] = await Promise.all([loadAllData(), weights && isCustomWeights(weights) ? loadScoreReference() : null]);
  if (!weights) return data;
  const features = data.features.map((f) => ({ ...f, properties: { ...f.properties } }));
  computeQualityIndices(features, weights, getCountryRanges(own));
  return { ...data, features };
}
