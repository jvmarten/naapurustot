import { describe, it, expect } from 'vitest';
import { LAYERS, ORIGIN_LAYERS, layerInCountry } from '../utils/colorScales';
import { QUALITY_FACTORS } from '../utils/qualityIndex';
import originRaw from '../../scripts/origin.json?raw';
import { AVAILABLE_SIMILARITY_METRICS } from '../utils/similarity';

const ORIGIN = ORIGIN_LAYERS;
const origin = JSON.parse(originRaw);

describe('origin layers', () => {
  it('Sweden and the Netherlands have Europe and outside Europe only', () => {
    expect(ORIGIN.filter((id) => layerInCountry(id, 'fi'))).toEqual(ORIGIN);
    expect(ORIGIN.filter((id) => layerInCountry(id, 'no'))).toEqual(ORIGIN);
    expect(ORIGIN.filter((id) => layerInCountry(id, 'se'))).toEqual(ORIGIN.slice(0, 2));
    expect(ORIGIN.filter((id) => layerInCountry(id, 'nl'))).toEqual(ORIGIN.slice(0, 2));
  });

  it('says on the legend that the countries count differently', () => {
    for (const id of ORIGIN) expect(LAYERS.find((l) => l.id === id)?.crossCountryNoteKey).toBe('note.origin_cross_country');
  });

  it('never scores an area or matches similar areas by origin', () => {
    expect(JSON.stringify(QUALITY_FACTORS)).not.toContain('origin_');
    expect(JSON.stringify(AVAILABLE_SIMILARITY_METRICS)).not.toContain('origin_');
  });

  it('Asia and Africa fit inside the share from outside Europe', () => {
    for (const c of ['fi', 'no']) {
      for (const [id, a] of Object.entries<Record<string, number>>(origin[c].areas)) {
        // Each share is rounded, and SSB rounds small counts to 0 or 3.
        expect(a.asia + a.africa, `${c} ${id}`).toBeLessThanOrEqual(a.outside_europe + (c === 'no' ? 1 : 0.2));
      }
    }
  });
});
