/**
 * Tests for areaId.ts — the one place that knows each country's area-id format.
 * A format that silently rejects a valid id drops it from URLs, favourites and notes.
 */
import { describe, it, expect } from 'vitest';
import { isAreaId, normalizeAreaId, countryOf } from '../utils/areaId';

describe('isAreaId', () => {
  it('accepts Finnish postal codes, Swedish DeSO codes, Norwegian delområde codes, Dutch wijk codes, Irish Electoral Divisions, British census areas, Spanish municipalities and French postal codes and districts', () => {
    expect(isAreaId('00100')).toBe(true);
    expect(isAreaId('99999')).toBe(true);
    expect(isAreaId('0180C1090')).toBe(true);
    expect(isAreaId('2584A0010')).toBe(true);
    expect(isAreaId('0180R030')).toBe(true); // RegSO
    expect(isAreaId('03010100')).toBe(true);
    expect(isAreaId('WK036300')).toBe(true);
    expect(isAreaId('WK0363AA')).toBe(true);
    expect(isAreaId('ED017001')).toBe(true);
    expect(isAreaId('ED147008A')).toBe(true);
    for (const s of ['E02000001', 'W02000001', 'S02002501', 'N21000001']) expect(isAreaId(s)).toBe(true);
    for (const s of ['ES28079', 'ES2807901001', 'FR14170', 'FR2A004', 'FR7510101', 'FR290190101']) expect(isAreaId(s)).toBe(true);
  });

  it('rejects near misses', () => {
    for (const s of ['0010', '001000', '0180D1090', '0180c1090', '0180C109', '0180R0300', '0180R03', '03010101', '0301010', 'wk036300', 'WK03630', 'BU03630000', 'GM0363', 'ED01700', 'ED147008C', 'E01000001', 'E0200001', 'N20000001', 'ES2807', 'ES28079010', 'FR2C004', 'FR751010', '7510101', 'helsinki_metro', '', ' 00100']) {
      expect(isAreaId(s)).toBe(false);
    }
  });
});

describe('normalizeAreaId', () => {
  it('upper-cases a slug-cased DeSO code', () => {
    expect(normalizeAreaId('0180c1090')).toBe('0180C1090');
    expect(normalizeAreaId('wk0363aa')).toBe('WK0363AA');
    expect(normalizeAreaId('00100')).toBe('00100');
    expect(normalizeAreaId('abc')).toBeNull();
  });
});

describe('countryOf', () => {
  it('derives the country from the id format', () => {
    expect(countryOf('00100')).toBe('fi');
    expect(countryOf('0180C1090')).toBe('se');
    expect(countryOf('0180R030')).toBe('se');
    expect(countryOf('03010100')).toBe('no');
    expect(countryOf('WK036300')).toBe('nl');
    expect(countryOf('ED147008A')).toBe('ie');
    expect(countryOf('S02002501')).toBe('uk');
    expect(countryOf('ES2807901001')).toBe('es');
    expect(countryOf('FR2A004')).toBe('fr');
  });
});
