/**
 * Sweden's two area sizes: RegSO, which the map opens on, and DeSO inside it
 * (docs/SWEDEN_EXPANSION.md §20). The two must tile the same ground, and every DeSO that a
 * link or favourite may already name has to stay reachable.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
// @ts-expect-error — plain .mjs build script with no type declarations
import { loadCountryLevels } from '../../scripts/lib/country-files.mjs';
import searchIndex from '../data/region_search_index.json';
import { countryOfId } from '../utils/areaId';
import { hasFineAreas } from '../utils/countries';
import { readInitialUrlState } from '../hooks/useUrlState';

type F = { properties: Record<string, unknown> & { pno: string; regso: string; city: string; he_vakiy: number } };
const ROOT = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
// Resolved by Vite, so a missing file is a missing key.
const fineFiles = Object.keys(import.meta.glob('../../public/data/fine/*.topojson'));
const { main, fine, fineOnly } = loadCountryLevels(ROOT, 'se') as Record<'main' | 'fine' | 'fineOnly', F[]>;

describe('Swedish area sizes', () => {
  it('are SCB\'s 3,363 RegSO and 6,160 DeSO, one ground', () => {
    expect(main).toHaveLength(3363);
    expect(fine).toHaveLength(6160);
    expect(new Set(main.map((f) => f.properties.regso)).size).toBe(3363);
    expect(new Set(fine.map((f) => f.properties.regso))).toEqual(new Set(main.map((f) => f.properties.regso)));
    // SCB's cell noise moves a sum by a few people, never by a part of an area.
    const sum = (fs: F[]) => fs.reduce((s, f) => s + f.properties.he_vakiy, 0);
    expect(Math.abs(sum(main) / sum(fine) - 1)).toBeLessThan(0.001);
  });

  it('keep every DeSO in the search index, marked when it exists only at the small size', () => {
    const rows = (searchIndex as { pno: string; fine?: 1 }[]).filter((r) => countryOfId(r.pno) === 'se');
    expect(rows).toHaveLength(main.length + fineOnly.length);
    expect(new Set(rows.filter((r) => r.fine).map((r) => r.pno))).toEqual(new Set(fineOnly.map((f) => f.properties.pno)));
  });

  it('have a file of small areas for every region', () => {
    for (const city of new Set(main.map((f) => f.properties.city))) {
      expect(hasFineAreas(city)).toBe(true);
      expect(fineFiles).toContain(`../../public/data/fine/${city}.topojson`);
    }
    expect(hasFineAreas('helsinki_metro')).toBe(false);
  });

  it('are carried by `areas=small`', () => {
    window.history.replaceState(null, '', '/?city=se_lulea&areas=small');
    expect(readInitialUrlState().fine).toBe(true);
    window.history.replaceState(null, '', '/?city=se_lulea');
    expect(readInitialUrlState().fine).toBe(false);
  });
});

describe('loadRegionData', () => {
  // Never answered: only which file is asked for matters here, not the loader's retries.
  const fetchMock = vi.fn((_url: string) => new Promise<Response>(() => {}));
  beforeEach(() => { vi.resetModules(); fetchMock.mockClear(); vi.stubGlobal('fetch', fetchMock); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('asks for the small areas only where a country has them', async () => {
    const { loadRegionData } = await import('../utils/dataLoader');
    const asked = () => fetchMock.mock.calls.map(([u]) => String(u));
    void loadRegionData('se_lulea', true);
    await vi.waitFor(() => expect(asked()).toContain('/data/fine/se_lulea.topojson'));
    fetchMock.mockClear();
    void loadRegionData('se_lulea');
    void loadRegionData('helsinki_metro', true);
    await vi.waitFor(() => {
      expect(asked().some((u) => u.includes('se_lulea'))).toBe(true);
      expect(asked().some((u) => u.includes('helsinki_metro'))).toBe(true);
    });
    expect(asked().some((u) => u.includes('/fine/'))).toBe(false);
  });
});
