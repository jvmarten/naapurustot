/**
 * The simple weight editor's six directions (QualityRadar.tsx): each stands for a bundle of
 * quality-index factors, and a level 0–100 says how much the reader cares about it.
 *
 * 50 is the default weighting, on every axis, so the untouched shape is a regular hexagon;
 * 0 leaves the bundle out and 100 counts it four times over. Levels are only a view of the
 * ordinary per-factor weights: nothing new is stored, and the advanced sliders, profiles,
 * share links and sync keep working on the same map.
 */
import { getDefaultWeights, type QualityWeights } from './qualityIndex';

export interface QualityAxis {
  id: 'safety' | 'nature' | 'quiet' | 'livelihood' | 'mobility' | 'services';
  factors: readonly string[];
}

export const QUALITY_AXES: readonly QualityAxis[] = [
  { id: 'safety', factors: ['safety', 'traffic_accidents'] },
  { id: 'nature', factors: ['air_quality', 'tree_canopy', 'water_proximity'] },
  { id: 'quiet', factors: ['noise_pollution', 'light_pollution'] },
  { id: 'livelihood', factors: ['income', 'employment', 'education'] },
  { id: 'mobility', factors: ['walkability', 'transit', 'cycling'] },
  { id: 'services', factors: ['services', 'school_quality', 'grocery_access', 'restaurants'] },
];

export const DEFAULT_LEVEL = 50;
const MAX_FACTOR = 4;

const sumAbs = (w: QualityWeights, ids: readonly string[]) => ids.reduce((s, id) => s + Math.abs(w[id] ?? 0), 0);

const DEFAULTS = getDefaultWeights();

/** Level → how many times the default the axis counts: 0 → 0, 50 → 1, 100 → 4. */
const toFactor = (level: number) => (level <= 50 ? level / 50 : 1 + ((level - 50) / 50) * (MAX_FACTOR - 1));
const toLevel = (f: number) => Math.round(f <= 1 ? f * 50 : Math.min(100, 50 + ((f - 1) / (MAX_FACTOR - 1)) * 50));

export function axisLevel(w: QualityWeights, axis: QualityAxis): number {
  return toLevel(sumAbs(w, axis.factors) / sumAbs(DEFAULTS, axis.factors));
}

/** The axis's share of the whole index, in per cent. */
export function axisShare(w: QualityWeights, axis: QualityAxis): number {
  const total = sumAbs(w, Object.keys(DEFAULTS));
  return total ? (sumAbs(w, axis.factors) / total) * 100 : 0;
}

/**
 * `w` with one axis moved to `level`. The mix inside the axis comes from `mix` (the weights
 * before the reader began dragging), so a profile's own emphasis and signs survive, also
 * after the axis has been down at zero; an axis that had no weight takes the default mix.
 */
export function withAxisLevel(w: QualityWeights, axis: QualityAxis, level: number, mix: QualityWeights = w): QualityWeights {
  const base = sumAbs(mix, axis.factors) > 0 ? mix : DEFAULTS;
  const scale = (toFactor(level) * sumAbs(DEFAULTS, axis.factors)) / sumAbs(base, axis.factors);
  const next = { ...w };
  for (const id of axis.factors) next[id] = Math.max(-100, Math.min(100, Math.round((base[id] ?? 0) * scale))) || 0;
  return next;
}
