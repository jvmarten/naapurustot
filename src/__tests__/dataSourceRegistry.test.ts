/**
 * IN-2: Data-source registry drift checks.
 *
 * src/data/data_sources.json is the single source of truth for every map layer's
 * attribution. These tests fail CI if a layer loses its registry row, a publisher
 * reference dangles, or the generated METRIC_SOURCES map drifts from the registry —
 * so every number shown on the map always traces to a citable, dated, licensed source.
 */
import { describe, it, expect } from 'vitest';
import { LAYERS } from '../utils/colorScales';
import {
  METRIC_SOURCES,
  DATA_SOURCE_PUBLISHERS,
  DATA_SOURCE_METRICS,
  getMetricSource,
  latestVintageYear,
  vintageFreshness,
  NOW_YEAR,
  STALE_VINTAGE_YEARS,
} from '../utils/metrics';

const VALID_GRANULARITY = new Set(['postal', '250m grid', 'derived']);

describe('Data-source registry (IN-2)', () => {
  it('every map layer has a registry entry for its property', () => {
    for (const layer of LAYERS) {
      // Another country's own layer is registered under countries.<id> instead.
      expect(
        DATA_SOURCE_METRICS[layer.property] ?? getMetricSource(layer.property, 'se') ?? getMetricSource(layer.property, 'no') ?? getMetricSource(layer.property, 'nl') ?? getMetricSource(layer.property, 'uk') ?? getMetricSource(layer.property, 'es') ?? getMetricSource(layer.property, 'fr'),
        `Layer "${layer.id}" (property "${layer.property}") has no row in data_sources.json`,
      ).toBeDefined();
    }
  });

  it('every metric references a publisher that exists', () => {
    for (const [prop, entry] of Object.entries(DATA_SOURCE_METRICS)) {
      expect(
        DATA_SOURCE_PUBLISHERS[entry.publisher],
        `Metric "${prop}" references unknown publisher "${entry.publisher}"`,
      ).toBeDefined();
    }
  });

  it('every metric row has valid required fields', () => {
    for (const [prop, entry] of Object.entries(DATA_SOURCE_METRICS)) {
      expect(typeof entry.source, `${prop}.source`).toBe('string');
      expect(entry.source.length, `${prop}.source empty`).toBeGreaterThan(0);
      expect(['string', 'number'], `${prop}.vintage type`).toContain(typeof entry.vintage);
      expect(String(entry.vintage).length, `${prop}.vintage empty`).toBeGreaterThan(0);
      expect(
        VALID_GRANULARITY.has(entry.granularity),
        `${prop}.granularity "${entry.granularity}" not one of ${[...VALID_GRANULARITY].join(', ')}`,
      ).toBe(true);
      expect(typeof entry.is_proxy, `${prop}.is_proxy`).toBe('boolean');
    }
  });

  it('every publisher has a name, an https URL, and a license', () => {
    for (const [id, pub] of Object.entries(DATA_SOURCE_PUBLISHERS)) {
      expect(pub.name?.length, `${id}.name empty`).toBeGreaterThan(0);
      expect(pub.license?.length, `${id}.license empty`).toBeGreaterThan(0);
      expect(pub.url, `${id}.url not https`).toMatch(/^https:\/\//);
    }
  });

  it('METRIC_SOURCES is generated from the registry with matching source/year', () => {
    for (const [prop, entry] of Object.entries(DATA_SOURCE_METRICS)) {
      if (entry.panel === false) {
        expect(
          METRIC_SOURCES[prop],
          `panel:false metric "${prop}" should not be in METRIC_SOURCES`,
        ).toBeUndefined();
      } else {
        expect(METRIC_SOURCES[prop], `metric "${prop}" missing from METRIC_SOURCES`).toBeDefined();
        expect(METRIC_SOURCES[prop].source).toBe(entry.source);
        expect(METRIC_SOURCES[prop].year).toBe(entry.vintage);
      }
    }
  });

  it('every METRIC_SOURCES key traces back to a registry row', () => {
    for (const prop of Object.keys(METRIC_SOURCES)) {
      expect(DATA_SOURCE_METRICS[prop], `METRIC_SOURCES key "${prop}" not in registry`).toBeDefined();
    }
  });

  it('getMetricSource resolves URL + license for every registry metric', () => {
    for (const prop of Object.keys(DATA_SOURCE_METRICS)) {
      const resolved = getMetricSource(prop);
      expect(resolved, `getMetricSource("${prop}")`).toBeDefined();
      expect(resolved!.url, `${prop} url`).toMatch(/^https:\/\//);
      expect(resolved!.license.length, `${prop} license`).toBeGreaterThan(0);
      expect(resolved!.publisherName.length, `${prop} publisherName`).toBeGreaterThan(0);
    }
  });

  it('getMetricSource returns undefined for an unknown property', () => {
    expect(getMetricSource('totally_made_up_property')).toBeUndefined();
  });

  it('preserves attribution for a sample of pre-existing layers (no display regression)', () => {
    expect(METRIC_SOURCES.hr_mtu).toEqual({ source: 'Tilastokeskus (Paavo)', year: 2024 });
    expect(METRIC_SOURCES.crime_index).toEqual({
      source: 'Tilastokeskus (StatFin 13h4)',
      year: 2025,
    });
    expect(METRIC_SOURCES.noise_pollution.year).toBe('2012–2022');
  });

  it('attributes tree canopy to Copernicus, and dates it to the year it was captured', () => {
    // 2,820 of 3,018 areas come from Copernicus HRL Tree Cover Density 2024 (the
    // yearly release, 2018–2024 behind the year slider); the capital region uses
    // HSY's 2024 LiDAR land cover. The vintage is the year the shown value was
    // captured, never the series' "2018–2024" span: latestVintageYear takes Math.max
    // over every 4-digit match, so a span reads as its newest year whatever is shown.
    expect(METRIC_SOURCES.tree_canopy_pct.year).toBe(2024);
    expect(DATA_SOURCE_METRICS.tree_canopy_pct.publisher).toBe('copernicus');
    expect(latestVintageYear(DATA_SOURCE_METRICS.tree_canopy_pct.vintage)).toBe(2024);
  });

  it('flags modelled air quality as a proxy (no area has a station reading)', () => {
    // Every shipped value is model output — SILAM nationally, ENFUSER in the
    // capital region. The fabricated Turku distance gradient and the hardcoded
    // Tampere 20.0 baseline are gone; nothing here is a measurement of the area.
    expect(getMetricSource('air_quality_index')?.isProxy).toBe(true);
  });

  it('flags transit_reachability and light_pollution as proxy/estimate (PO-2)', () => {
    expect(getMetricSource('transit_reachability_score')?.isProxy).toBe(true);
    expect(getMetricSource('light_pollution')?.isProxy).toBe(true);
    expect(getMetricSource('hr_mtu')?.isProxy).toBe(false);
  });

  it('flags municipality-distributed metrics as proxy (QW-4)', () => {
    // Distributed from municipality-level figures down to postal codes (broadband
    // by municipality; voter turnout / party diversity by within-municipality income
    // proxy) — must wear the estimate badge, not present as direct postal measurement.
    expect(getMetricSource('broadband_coverage_pct')?.isProxy).toBe(true);
    expect(getMetricSource('voter_turnout_pct')?.isProxy).toBe(true);
    expect(getMetricSource('party_diversity_index')?.isProxy).toBe(true);
  });

  it('declares air_quality_index granularity honestly as postal (QW-4)', () => {
    // Nationwide air quality is coarse FMI SILAM model output (~5–10 km) distributed
    // to postal codes; the 250 m ENFUSER grid is Helsinki-metro only. Declaring
    // "postal" keeps the registry honest (and within VALID_GRANULARITY).
    expect(DATA_SOURCE_METRICS.air_quality_index.granularity).toBe('postal');
  });
});

describe('latestVintageYear (PO-3)', () => {
  it('returns a numeric year as-is', () => {
    expect(latestVintageYear(2024)).toBe(2024);
  });
  it('extracts the most recent year from a range string', () => {
    expect(latestVintageYear('2012–2022')).toBe(2022);
    expect(latestVintageYear('2020–2025')).toBe(2025);
  });
  it('returns null for missing/yearless input', () => {
    expect(latestVintageYear(null)).toBeNull();
    expect(latestVintageYear(undefined)).toBeNull();
    expect(latestVintageYear('n/a')).toBeNull();
  });
});

describe('vintageFreshness (PO-3)', () => {
  it('returns null when no usable year is present', () => {
    expect(vintageFreshness(null)).toBeNull();
    expect(vintageFreshness('n/a')).toBeNull();
  });

  it('computes years-ago from the newest year in a range', () => {
    const f = vintageFreshness('2012–2022');
    expect(f?.latest).toBe(2022);
    expect(f?.yearsAgo).toBe(NOW_YEAR - 2022);
  });

  it('flags a layer stale only when older than the threshold', () => {
    const stale = vintageFreshness(NOW_YEAR - STALE_VINTAGE_YEARS - 1);
    expect(stale?.isStale).toBe(true);
    const edge = vintageFreshness(NOW_YEAR - STALE_VINTAGE_YEARS);
    expect(edge?.isStale).toBe(false);
    expect(edge?.yearsAgo).toBe(STALE_VINTAGE_YEARS);
  });

  it('clamps a current/future vintage to zero years ago and never stale', () => {
    const current = vintageFreshness(NOW_YEAR);
    expect(current?.yearsAgo).toBe(0);
    expect(current?.isStale).toBe(false);
    expect(vintageFreshness(NOW_YEAR + 2)?.yearsAgo).toBe(0);
  });
});
