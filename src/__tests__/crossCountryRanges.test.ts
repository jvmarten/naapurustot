/**
 * One quality scale for every country (docs/CROSS_COUNTRY_SCORE.md): Finland's ranges,
 * converted into another country's units where the two count a thing differently.
 */
import { describe, it, expect } from 'vitest';
import type { Feature } from 'geojson';
// @ts-expect-error — plain .mjs build helper with no type declarations
import { COUNTED_DIFFERENTLY, sharedRanges } from '../../scripts/lib/shared-ranges.mjs';
import eurostat from '../../scripts/eurostat_levels.json';
import rangesFile from '../data/national_ranges.json';
import { COUNTRY_IDS, HOME_COUNTRY } from '../utils/countries';
import { LAYERS } from '../utils/colorScales';
import { getCountryRanges } from '../utils/nationalRanges';
import { computeQualityIndices, QUALITY_FACTORS, type QualityWeights } from '../utils/qualityIndex';

const abroad = COUNTRY_IDS.filter((c) => c !== HOME_COUNTRY) as Exclude<(typeof COUNTRY_IDS)[number], 'fi'>[];
const levels = eurostat.levels as Record<string, { values: Record<string, number> }>;
const area = (pno: string, props: Record<string, unknown>) => ({ type: 'Feature', geometry: null, properties: { pno, ...props } }) as unknown as Feature;
const only = (id: string): QualityWeights => Object.fromEntries(QUALITY_FACTORS.map((f) => [f.id, f.id === id ? 10 : 0]));
const qi = (f: Feature) => f.properties!.quality_index;

describe('the shared quality scale', () => {
  it('converts the index inputs whose layers have a colour scale of their own for the country', () => {
    const inputs = new Set<string>(QUALITY_FACTORS.flatMap((f) => f.properties as string[]));
    for (const c of abroad) {
      const own = LAYERS.filter((l) => l.byCountry?.[c]?.stops && inputs.has(l.property)).map((l) => l.property as string);
      expect((COUNTED_DIFFERENTLY as Record<string, string[]>)[c]).toEqual([...new Set(own)].sort());
    }
  });

  it('has a Eurostat level in every country for every default factor counted differently', () => {
    for (const c of abroad) {
      for (const f of QUALITY_FACTORS.filter((x) => x.defaultWeight)) {
        const props = (f.byCountry?.[c] ?? f.properties) as string[];
        props.forEach((prop, i) => {
          const home = f.properties[i] as string;
          if (prop === home && !COUNTED_DIFFERENTLY[c].includes(prop)) return;
          expect(levels[home].values[c], `${c} ${home}`).toBeGreaterThan(0);
          expect((rangesFile.countries[c].shared as Record<string, number[]>)[prop], `${c} ${prop}`).toHaveLength(2);
        });
      }
    }
  });

  it('puts a country’s average resident at its Eurostat level on Finland’s scale', () => {
    const rows = (values: number[], key: string) => values.map((v) => ({ [key]: v, he_vakiy: 100 }));
    const factors = QUALITY_FACTORS.filter((f) => f.id === 'employment');
    const [min, max] = sharedRanges({
      country: 'se', factors, homeRows: rows([8, 12], 'unemployment_rate'), rows: rows([3, 5], 'unemployment_rate'),
      ranges: { unemployment_rate: { min: 0, max: 20 } }, own: { unemployment_rate: { min: 3, max: 5 } },
      levels: { unemployment_rate: { values: { fi: 10, se: 5 } } },
    }).unemployment_rate;
    // Sweden's average 4 is half Finland's 10 by Eurostat, i.e. a Finnish 5.
    expect(4 / (max - min)).toBeCloseTo(5 / 20);
  });

  it('uses Finland’s range as it is for what both count alike', () => {
    const r = getCountryRanges();
    for (const prop of ['tree_canopy_pct', 'air_quality_index', 'walkability_index', 'transit_stop_density']) {
      for (const c of abroad) expect(r[c]!.get(prop), `${c} ${prop}`).toEqual(r.fi!.get(prop));
    }
    expect(r.calibration).toBeUndefined();
  });

  it('within the regions on the map, compares two countries in the same units', () => {
    // 5 kronor abroad are 1 euro at home: the ends of the two ranges say so.
    const shared = {
      fi: new Map([['hr_mtu', { min: 10, max: 50, avg: 30 }]]),
      se: new Map([['economic_standard_median', { min: 50, max: 250, avg: 150 }]]),
    };
    const feats = [area('00100', { hr_mtu: 20 }), area('00200', { hr_mtu: 40 }), area('0180C1090', { economic_standard_median: 150 }), area('0180C1100', { economic_standard_median: 300 })];
    computeQualityIndices(feats, only('income'), null, shared);
    // 0, 50, 25 and 100 before the middle of the four (25) is put at 50.
    expect(feats.map(qi)).toEqual([0, 66.7, 50, 100]);
  });
});
