import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REGION_TABLES } from '../utils/regionTablesAll';
import { PREFIXED_COUNTRIES } from '../utils/countries';

const SHIPPED = import.meta.glob<unknown>('../../public/data/region_tables/*.json', { eager: true, import: 'default' });

/** The other countries' region tables are fetched, so the shipped files must be the generated ones. */
describe('region tables', () => {
  beforeEach(() => { vi.resetModules(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('ship one file per country, equal to its generated table', () => {
    expect(Object.keys(REGION_TABLES)).toEqual(PREFIXED_COUNTRIES.map((c) => c.id));
    for (const { id, regionPrefix } of PREFIXED_COUNTRIES) {
      const rows = REGION_TABLES[id as keyof typeof REGION_TABLES];
      expect(SHIPPED[`../../public/data/region_tables/${id}.json`], id).toEqual(rows);
      expect(rows.every((r) => r[0].startsWith(regionPrefix)), id).toBe(true);
    }
  });

  it('reach REGIONS once loaded, and a file that fails costs only its own country', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => (url.endsWith('/no.json')
      ? Promise.reject(new Error('offline'))
      : Promise.resolve({ ok: true, json: () => Promise.resolve(REGION_TABLES[/(\w+)\.json$/.exec(url)![1] as keyof typeof REGION_TABLES]) }))));
    const { loadRegionTables } = await import('../utils/regionTables');
    await loadRegionTables();
    const { REGION_IDS, REGIONS } = await import('../utils/regions');
    expect(REGION_IDS).toContain('helsinki_metro');
    expect(REGIONS.nl_utrecht.municipalityCount).toBeGreaterThan(0);
    expect(REGION_IDS.some((id) => id.startsWith('no_'))).toBe(false);
  });
});
