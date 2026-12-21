import { describe, it, expect, beforeEach } from 'vitest';
import { applyQualityScale, setQualityScaleCohort, setNationalQualityCohort, clearNationalQualityCohort, setQualityScaleMode } from '../utils/qualityScale';
import { getQualityBands, clearQualityCohort } from '../utils/qualityBands';
import { getQualityCategory } from '../utils/qualityIndex';

// A cold `?city=helsinki_metro` load scored only that region, so the verdict bands were
// cut at Helsinki's own quantiles and Kallio's 52 read "Huono"; reached from the
// all-Finland landing the same 52 read "Hyvä". National scope must use national bands
// whatever subset is loaded.
const feats = (vals: number[]) => vals.map((v) => ({ properties: { quality_index: v } as Record<string, unknown> }));

// National cohort: 0.5 … 100 in 0.5 steps → 200 areas, quintile cuts near 20/40/60/80.
const national: [number, number][] = Array.from({ length: 200 }, (_, i) => [(i + 1) / 2, 1]);
// A region whose areas all sit high: 50 … 99.
const region = feats(Array.from({ length: 50 }, (_, i) => 50 + i));

describe('national quality cohort', () => {
  beforeEach(() => {
    setQualityScaleMode('raw');
    clearQualityCohort();
    clearNationalQualityCohort();
  });

  it('cuts national-scope bands at the national cohort, not the loaded region', () => {
    setNationalQualityCohort(national);
    applyQualityScale(region, { national: true });
    const cuts = getQualityBands()!.thresholds;
    expect(Math.abs(cuts[0] - 20)).toBeLessThanOrEqual(1);
    expect(Math.abs(cuts[3] - 80)).toBeLessThanOrEqual(1);
    expect(getQualityCategory(52)!.label.fi).toBe('OK');
    expect(region[0].properties.quality_display).toBe(50);
  });

  it('gives the same verdict whichever region was loaded last', () => {
    setNationalQualityCohort(national);
    applyQualityScale(region, { national: true });
    const a = getQualityCategory(52)!.label.fi;
    applyQualityScale(feats(Array.from({ length: 50 }, (_, i) => i)), { national: true });
    expect(getQualityCategory(52)!.label.fi).toBe(a);
  });

  it('keeps the loaded cohort for within-region scope or custom weights', () => {
    setNationalQualityCohort(national);
    applyQualityScale(region);
    expect(getQualityBands()!.thresholds[0]).toBeGreaterThanOrEqual(50);
  });

  it('falls back to the loaded cohort when no national cohort is pinned', () => {
    applyQualityScale(region, { national: true });
    expect(getQualityBands()!.thresholds[0]).toBeGreaterThanOrEqual(50);
  });
});

describe('quality map ramp follows the verdict bands', () => {
  beforeEach(() => {
    setQualityScaleMode('raw');
    clearQualityCohort();
    clearNationalQualityCohort();
  });

  it('paints each score the colour of its place in the bands, as the panel does', async () => {
    const { getLayerById, getInterpolatedColor } = await import('../utils/colorScales');
    const agg = (await import('../data/region_aggregates.json')).default as unknown as { qualityCohort: [number, number][] };
    setQualityScaleCohort(agg.qualityCohort);
    const layer = getLayerById('quality_index');
    const fixed = { ...layer, stops: [0, 14, 28, 43, 57, 71, 86, 100] };
    // Each ramp stop moves to the score at its place in the bands: the ramp's 28 %, 43 %,
    // 71 % and 86 % stops (fifths 1.4, 2.15, 3.55, 4.3) land in Huono, OK, Hyvä and
    // Erinomainen, which is where the panel's strip draws those colours.
    const s = layer.stops;
    expect(getQualityCategory(s[2])!.label.fi).toBe('Huono');
    expect(getQualityCategory(s[3])!.label.fi).toBe('OK');
    expect(getQualityCategory(s[5])!.label.fi).toBe('Hyvä');
    expect(getQualityCategory(s[6])!.label.fi).toBe('Erinomainen');
    // ...and NOT where the fixed 0–100 stops put it (the reported mismatch).
    expect(getInterpolatedColor(layer, 60)).not.toBe(getInterpolatedColor(fixed, 60));
    // Kallio's 52 sits just above the national "Hyvä" cut, so it is painted past the
    // ramp's midpoint, not on the orange it got from the fixed 0–100 stops.
    expect(getQualityCategory(52)!.label.fi).toBe('Hyvä');
  });

  it('keeps the fixed stops on a scale that already spans 0–100', async () => {
    const { getLayerById } = await import('../utils/colorScales');
    setQualityScaleMode('percentile');
    setNationalQualityCohort(national);
    applyQualityScale(region, { national: true });
    expect(getLayerById('quality_index').stops).toEqual([0, 14, 28, 43, 57, 71, 86, 100]);
  });
});
