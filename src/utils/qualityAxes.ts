/**
 * The simple weight editor's six directions (QualityRadar.tsx): each stands for a bundle of
 * quality-index factors, and its distance from the centre is the bundle's summed weight.
 *
 * One scale for all six, so equal distances are equal shares of the index and a regular
 * hexagon means "all the same"; the default is as uneven as its weights are. This is only a
 * view of the ordinary per-factor weights: nothing new is stored, and the advanced sliders,
 * profiles, share links and sync keep working on the same map.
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

/** The rim's weight, unless some axis already weighs more. The profiles' weights total ~100. */
const MIN_SCALE = 45;

const sumAbs = (w: QualityWeights, ids: readonly string[]) => ids.reduce((s, id) => s + Math.abs(w[id] ?? 0), 0);

const DEFAULTS = getDefaultWeights();

export const axisWeight = (w: QualityWeights, axis: QualityAxis): number => sumAbs(w, axis.factors);
export const defaultAxisWeight = (axis: QualityAxis): number => axisWeight(DEFAULTS, axis);

/** The weight at the rim: grows so that no axis is ever cut off, which would hide a difference. */
export const axisScale = (w: QualityWeights): number => Math.max(MIN_SCALE, ...QUALITY_AXES.map((a) => axisWeight(w, a)));

/** The axis's share of the whole index, in per cent. */
export function axisShare(w: QualityWeights, axis: QualityAxis): number {
  const total = sumAbs(w, Object.keys(DEFAULTS));
  return total ? (sumAbs(w, axis.factors) / total) * 100 : 0;
}

/**
 * `w` with one axis moved to the summed weight `target` (a whole number). The mix inside the
 * axis comes from `mix` (the weights before the reader began dragging), so a profile's own
 * emphasis and signs survive, also after the axis has been down at zero; an axis that had no
 * weight takes the default mix. Rounding leftovers go to the largest fractions, so the sum is
 * exact and two axes can be made exactly equal.
 */
export function withAxisWeight(w: QualityWeights, axis: QualityAxis, target: number, mix: QualityWeights = w): QualityWeights {
  const base = axisWeight(mix, axis) > 0 ? mix : DEFAULTS;
  const parts = axis.factors.map((id) => {
    const exact = (Math.abs(base[id] ?? 0) * target) / axisWeight(base, axis);
    return { id, whole: Math.floor(exact), rest: exact % 1 };
  });
  let left = target - parts.reduce((s, p) => s + p.whole, 0);
  const next = { ...w };
  for (const p of parts.sort((a, b) => b.rest - a.rest)) {
    const v = Math.min(100, p.whole + (left-- > 0 ? 1 : 0));
    next[p.id] = v && (base[p.id] < 0 ? -v : v);
  }
  return next;
}
