/**
 * Tests for dataLoader.ts caching and retry behavior.
 *
 * These are integration-level tests — the data-loading pipeline (fetch →
 * coerce → quality index → metro averages) is exercised via mocked fetch.
 * loadAllData consumes the geometry-stripped region_properties.json; the
 * per-region loader consumes TopoJSON.
 *
 * Risk targets:
 *  - A failed fetch must evict the cache so the NEXT navigation retries.
 *    Without this, a transient 500 permanently strands the user on an error
 *    screen until reload. This regression broke once before (see resetDataCache).
 *  - resetDataCache() must clear BOTH combined and per-region caches.
 *  - Successful loads must be Promise-level deduped: two concurrent callers
 *    see the same inflight promise, not two fetches.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { COUNTRY_IDS } from '../utils/countries';

type FetchMock = ReturnType<typeof vi.fn>;

// region_properties.json shape: a plain array of postal-code property objects
// (no geometry). 2 entries so metro averages produce non-trivial output.
const MOCK_PROPERTIES = [
  {
    pno: '00100', nimi: 'A', namn: 'A', kunta: '091', city: 'helsinki_metro',
    he_vakiy: '1000', hr_mtu: '22000',
  },
  {
    pno: '00200', nimi: 'B', namn: 'B', kunta: '091', city: 'helsinki_metro',
    he_vakiy: '2000', hr_mtu: '30000',
  },
];

// Minimal valid TopoJSON for the per-region loader path.
const MOCK_TOPO = {
  type: 'Topology',
  objects: {
    neighborhoods: {
      type: 'GeometryCollection',
      geometries: [
        {
          type: 'Polygon',
          arcs: [[0]],
          properties: {
            pno: '00100',
            nimi: 'A',
            namn: 'A',
            kunta: '091',
            city: 'helsinki_metro',
            he_vakiy: '1000',
            hr_mtu: '35000',
          },
        },
        {
          type: 'Polygon',
          arcs: [[1]],
          properties: {
            pno: '00200',
            nimi: 'B',
            namn: 'B',
            kunta: '091',
            city: 'helsinki_metro',
            he_vakiy: '2000',
            hr_mtu: '40000',
          },
        },
      ],
    },
  },
  arcs: [
    [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
      [0, 0],
    ],
    [
      [200, 200],
      [300, 200],
      [300, 300],
      [200, 300],
      [200, 200],
    ],
  ],
  bbox: [0, 0, 300, 300],
};

function okJson(body: unknown) {
  return { ok: true, json: () => Promise.resolve(body) };
}

describe('dataLoader — caching and retry', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('processes region_properties.json into a FeatureCollection with computed quality_index + metroAverages', async () => {
    const { loadAllData, resetDataCache } = await import('../utils/dataLoader');
    resetDataCache();

    (fetch as FetchMock).mockResolvedValueOnce(okJson(MOCK_PROPERTIES));

    const result = await loadAllData('fi');
    expect(result.data.type).toBe('FeatureCollection');
    expect(result.data.features).toHaveLength(2);

    // Numeric coercion: he_vakiy was a string, must now be a number.
    const p0 = result.data.features[0].properties!;
    expect(typeof p0.he_vakiy).toBe('number');
    expect(p0.he_vakiy).toBe(1000);
    expect(p0.hr_mtu).toBe(22000);

    // Quality index is normalized against the national ranges (the default
    // scope), not the 2-feature loaded set. Both incomes sit inside the national
    // band, so the richer postal code (30k) still scores above the poorer (22k)
    // — national normalization preserves the "richer ranks higher" ordering
    // without min-maxing to the local extremes.
    const qi0 = p0.quality_index as number | null;
    const qi1 = result.data.features[1].properties!.quality_index as number | null;
    expect(qi0).not.toBeNull();
    expect(qi1).not.toBeNull();
    expect(qi1).toBeGreaterThan(qi0!);

    // Metro averages: population-weighted income
    // = (1000*22000 + 2000*30000) / 3000 = 27333.33 → rounded integer
    expect(result.metroAverages.he_vakiy).toBe(3000);
    expect(result.metroAverages.hr_mtu).toBe(27333);
  });

  it('caches the combined loader — a second call does not re-fetch', async () => {
    const { loadAllData, resetDataCache } = await import('../utils/dataLoader');
    resetDataCache();

    (fetch as FetchMock).mockResolvedValueOnce(okJson(MOCK_PROPERTIES));
    const r1 = await loadAllData('fi');
    const r2 = await loadAllData('fi');

    expect((fetch as FetchMock).mock.calls).toHaveLength(1);
    // Same processed result (cached Promise).
    expect(r2).toBe(r1);
  });

  it('dedupes concurrent in-flight requests (same Promise for both callers)', async () => {
    const { loadAllData, resetDataCache } = await import('../utils/dataLoader');
    resetDataCache();

    (fetch as FetchMock).mockResolvedValueOnce(okJson(MOCK_PROPERTIES));
    const [r1, r2] = await Promise.all([loadAllData('fi'), loadAllData('fi')]);
    expect((fetch as FetchMock).mock.calls).toHaveLength(1);
    expect(r1).toBe(r2);
  });

  it('evicts the cache on fetch failure so the next call retries', async () => {
    const { loadAllData, resetDataCache } = await import('../utils/dataLoader');
    resetDataCache();

    // First attempt: network error.
    (fetch as FetchMock).mockRejectedValueOnce(new Error('offline'));
    await expect(loadAllData('fi')).rejects.toThrow('offline');

    // Second attempt: success. If the cache wasn't evicted, this would
    // return the rejected promise again without calling fetch.
    (fetch as FetchMock).mockResolvedValueOnce(okJson(MOCK_PROPERTIES));
    const result = await loadAllData('fi');
    expect(result.data.features).toHaveLength(2);
    expect((fetch as FetchMock).mock.calls).toHaveLength(2);
  });

  it('evicts the cache on non-OK HTTP response and retries on next call', async () => {
    const { loadAllData, resetDataCache } = await import('../utils/dataLoader');
    resetDataCache();

    (fetch as FetchMock).mockResolvedValueOnce({ ok: false, status: 500 });
    await expect(loadAllData('fi')).rejects.toThrow(/500/);

    (fetch as FetchMock).mockResolvedValueOnce(okJson(MOCK_PROPERTIES));
    const result = await loadAllData('fi');
    expect(result.data.features).toHaveLength(2);
  });

  it('resetDataCache() clears the combined cache', async () => {
    const { loadAllData, resetDataCache } = await import('../utils/dataLoader');
    resetDataCache();

    (fetch as FetchMock).mockResolvedValueOnce(okJson(MOCK_PROPERTIES));
    await loadAllData('fi');
    expect((fetch as FetchMock).mock.calls).toHaveLength(1);

    resetDataCache();
    (fetch as FetchMock).mockResolvedValueOnce(okJson(MOCK_PROPERTIES));
    await loadAllData('fi');
    expect((fetch as FetchMock).mock.calls).toHaveLength(2);
  });

  it('loads a country with Finland, whose averages are the national ones, and every country without one', async () => {
    const { loadAllData, resetDataCache } = await import('../utils/dataLoader');
    resetDataCache();
    (fetch as FetchMock).mockImplementation(() => Promise.resolve(okJson(MOCK_PROPERTIES)));
    await loadAllData('nl');
    const urls = () => (fetch as FetchMock).mock.calls.map((c) => String(c[0]));
    expect(urls()).toHaveLength(2);
    expect(urls()[0]).toContain('region_properties.json');
    expect(urls()[1]).toBe('/data/region_properties/nl.json');
    await loadAllData();
    expect(urls()).toHaveLength(2 + COUNTRY_IDS.length);
  });

  it('loadRegionData processes a per-region TopoJSON into a valid FeatureCollection', async () => {
    const { loadRegionData, resetDataCache } = await import('../utils/dataLoader');
    resetDataCache();

    // loadRegionData resolves the per-region glob and fetches that TopoJSON.
    (fetch as FetchMock).mockResolvedValueOnce(okJson(MOCK_TOPO));
    const result = await loadRegionData('rauma');
    expect(result.data.type).toBe('FeatureCollection');
    expect(Array.isArray(result.data.features)).toBe(true);
  });
});
