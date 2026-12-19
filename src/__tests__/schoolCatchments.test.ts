import { describe, expect, it } from 'vitest';
import raw from '../data/school_catchments.json';
import { resolveCatchments, inDistrict, distanceM, type CatchmentData } from '../utils/schoolCatchments';
import { composeResidentClauses, residentsSentence } from '../utils/areaSummary';

const data = raw as unknown as CatchmentData;
const names = (ix: number[]) => ix.map((i) => data.districts[i].n);
// A day inside the 2026–27 school year, so the expectations do not drift with the clock.
const AUTUMN_2026 = new Date('2026-12-19T12:00:00Z');

describe('school catchments asset', () => {
  it('covers the four cities with the fields the card reads', () => {
    expect(new Set(data.districts.map((d) => d.c))).toEqual(new Set(['helsinki', 'espoo', 'turku', 'tampere']));
    for (const d of data.districts) {
      expect(d.g).toBeGreaterThanOrEqual(0);
      expect(d.g).toBeLessThan(6);
      expect(d.n).toBeTruthy();
      expect(d.geom.length).toBeGreaterThan(0);
      for (const id of d.s ?? []) expect(data.schools[id]).toHaveLength(2);
    }
  });

  it('every area share points at a real district and lies in 3–100 %', () => {
    for (const list of Object.values(data.areas)) {
      for (const [i, share] of list) {
        expect(data.districts[i]).toBeDefined();
        expect(share).toBeGreaterThanOrEqual(3);
        expect(share).toBeLessThanOrEqual(100);
      }
    }
  });
});

describe('resolveCatchments', () => {
  it('an address resolves to exactly one district per row (Kallio school yard)', () => {
    const point: [number, number] = [24.9501, 60.1835];
    const { rows, year } = resolveCatchments(data, 'helsinki', '00530', point, AUTUMN_2026);
    expect(year).toBe(2026);
    const fiLower = rows.find((r) => r.g === 0)!;
    expect(names(fiLower.cur)).toEqual(['Kallion ala-asteen koulu']);
    for (const r of rows) expect(r.cur).toHaveLength(1);
    expect(inDistrict(point, data.districts[fiLower.cur[0]])).toBe(true);
  });

  it('a postal area lists overlapping districts, largest first, for the current year only', () => {
    const { rows } = resolveCatchments(data, 'helsinki', '00530', null, AUTUMN_2026);
    const fiLower = rows.find((r) => r.g === 0)!;
    expect(names(fiLower.cur)[0]).toBe('Kallion ala-asteen koulu');
    expect(fiLower.cur.length).toBeGreaterThan(1);
    for (const i of fiLower.cur) expect(data.districts[i].y).toBe(2026);
  });

  it('switches to the published year that starts in August', () => {
    expect(resolveCatchments(data, 'helsinki', '00530', null, new Date('2027-08-15T12:00:00Z')).year).toBe(2027);
    // A date before anything published falls forward to the first published year.
    expect(resolveCatchments(data, 'helsinki', '00530', null, new Date('2020-01-01T12:00:00Z')).year).toBe(2026);
  });

  it('keeps undated districts (Turku, Tampere) current, with Turku split into lower/upper names', () => {
    const tku = resolveCatchments(data, 'turku', '20100', null, AUTUMN_2026);
    expect(tku.year).toBeNull();
    const d = data.districts[tku.rows[0].cur[0]];
    expect(d.k).toBe('area');
    expect(d.lo && d.up).toBeTruthy();
    const tre = resolveCatchments(data, 'tampere', '33720', null, AUTUMN_2026);
    expect(data.districts[tre.rows[0].cur[0]].k).toBe('path');
  });

  it('answers nothing for an area outside the city it is asked about', () => {
    expect(resolveCatchments(data, 'turku', '00530', null, AUTUMN_2026).rows).toEqual([]);
  });

  it('distanceM is a great-circle distance', () => {
    // One degree of latitude ≈ 111.2 km.
    expect(distanceM([25, 60], [25, 61])).toBeGreaterThan(111_000);
    expect(distanceM([25, 60], [25, 61])).toBeLessThan(111_400);
  });
});

describe('composeResidentClauses', () => {
  const national = { he_kika: 44, hr_mtu: 27000, families_with_children_pct: 20, higher_education_rate: 36, ownership_rate: 61, single_person_hh_pct: 47 };

  it('names only gaps past their threshold, biggest first, at most three', () => {
    const props = { he_vakiy: 5000, he_kika: 41.6, hr_mtu: 28000, families_with_children_pct: 7, higher_education_rate: 51, ownership_rate: 43, single_person_hh_pct: 67 };
    const keys = composeResidentClauses(props, national).map((c) => c.key);
    expect(keys).toEqual(['note.residents_families_fewer', 'note.residents_educated_more', 'note.residents_single_more']);
  });

  it('carries the rounded gap as a token', () => {
    const [c] = composeResidentClauses({ he_vakiy: 5000, he_kika: 50.4 }, national);
    expect(c).toEqual({ key: 'note.residents_older', tokens: { n: '6' } });
  });

  it('says nothing for a tiny population, missing national data, or an average area', () => {
    expect(composeResidentClauses({ he_vakiy: 50, he_kika: 30 }, national)).toEqual([]);
    expect(composeResidentClauses({ he_vakiy: 5000, he_kika: 30 }, null)).toEqual([]);
    expect(composeResidentClauses({ he_vakiy: 5000, he_kika: 44.5, hr_mtu: 27500 }, national)).toEqual([]);
  });

  it('residentsSentence joins and capitalises', () => {
    expect(residentsSentence(['a', 'b', 'c'], 'ja')).toBe('A, b ja c.');
    expect(residentsSentence(['only'], 'and')).toBe('Only.');
    expect(residentsSentence([], 'and')).toBe('');
  });
});
