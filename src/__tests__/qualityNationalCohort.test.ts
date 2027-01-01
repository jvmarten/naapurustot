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
    expect(getQualityCategory(52)!.label.fi).toBe('Keskitasoa');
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

describe('quality map ramp stays absolute', () => {
  beforeEach(() => {
    setQualityScaleMode('raw');
    clearQualityCohort();
    clearNationalQualityCohort();
  });

  it('keeps the fixed 0–100 stops under cohort-relative verdicts', async () => {
    const { getLayerById, rescaleLayerToData } = await import('../utils/colorScales');
    const agg = (await import('../data/region_aggregates.json')).default as unknown as { qualityCohort: [number, number][] };
    setQualityScaleCohort(agg.qualityCohort);
    // The verdicts are national quintiles...
    expect(getQualityCategory(52)!.label.fi).toBe('Yli keskitason');
    // ...but the colour is the score's own: a few points of composite must not be spread
    // across the whole red-to-green ramp.
    const layer = getLayerById('quality_index');
    expect(layer.stops).toEqual([0, 14, 28, 43, 57, 71, 86, 100]);
    // The within-region scope keeps them too, so the badge (coloured off getLayerById)
    // matches the map there as well.
    const feats = Array.from({ length: 40 }, (_, i) => ({ type: 'Feature', geometry: null, properties: { quality_display: 40 + i / 2 } })) as unknown as GeoJSON.Feature[];
    expect(rescaleLayerToData(layer, feats).stops).toEqual(layer.stops);
  });
});
