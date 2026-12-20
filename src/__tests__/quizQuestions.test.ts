/**
 * Naapurustovisa (/peli/): the question generator, scoring and facts.
 *
 * Runs against the committed quiz_areas.json, so a data rebuild that breaks a
 * template (a renamed key, a metric gone null everywhere) fails here.
 */
import { describe, it, expect } from 'vitest';
import rawAreas from '../data/quiz_areas.json';
import { decodeAreas, areaLabel, type Columnar } from '../quiz/quizArea';
import {
  buildGame, scoreChoice, scoreSlider, closeness, timeFraction, makeRng, hashSeed, dailyKey,
  METRICS, QUESTIONS_PER_GAME, formatValue, yearTolerance, QUESTION_MS, READ_MS, MAX_POINTS, type SliderQuestion,
} from '../quiz/questions';
import { FACTS } from '../quiz/facts';
import { shareText, fiDate } from '../quiz/share';

const payload = rawAreas as unknown as Columnar;
const areas = decodeAreas(payload);
const byPno = new Map(areas.map((a) => [a.pno, a]));

describe('quiz data', () => {
  it('holds Finnish areas only, each with a name, municipality and centroid', () => {
    expect(areas.length).toBeGreaterThan(1000);
    for (const a of areas) {
      expect(a.pno).toMatch(/^\d{5}$/);
      expect(a.name).toBeTruthy();
      expect(a.muni).toBeTruthy();
      expect(a.lat).toBeGreaterThan(59);
      expect(a.lat).toBeLessThan(71);
      expect(a.pop).toBeGreaterThanOrEqual(300);
    }
  });

  it('carries every metric the generator asks about', () => {
    for (const m of METRICS) {
      const n = areas.filter((a) => typeof a[m.key] === 'number').length;
      expect(n, m.key).toBeGreaterThan(200);
    }
  });

  it('never carries a neighbour estimate', () => {
    expect(payload.keys.some((k) => k.endsWith('_est'))).toBe(false);
  });
});

describe('buildGame', () => {
  const seeds = Array.from({ length: 60 }, (_, i) => i * 7919 + 1);

  it('is deterministic for a seed', () => {
    expect(buildGame(areas, 42).map((q) => q.id)).toEqual(buildGame(areas, 42).map((q) => q.id));
  });

  it('deals nine questions mixing all three styles, without repeats', () => {
    for (const seed of seeds) {
      const g = buildGame(areas, seed);
      expect(g).toHaveLength(QUESTIONS_PER_GAME);
      expect(new Set(g.map((q) => q.id)).size).toBe(g.length);
      const kinds = new Set(g.map((q) => q.kind));
      expect(kinds.has('slider'), `seed ${seed}`).toBe(true);
      expect(kinds.has('choice'), `seed ${seed}`).toBe(true);
      expect(g[0].kind).not.toBe('slider');
    }
  });

  it('every answer key is right according to the data', () => {
    for (const seed of seeds) {
      for (const q of buildGame(areas, seed)) {
        if (q.kind === 'slider') {
          expect(q.answer).toBeGreaterThanOrEqual(q.min);
          expect(q.answer).toBeLessThanOrEqual(q.max);
          continue;
        }
        expect(q.correct).toBeGreaterThanOrEqual(0);
        expect(q.correct).toBeLessThan(q.options.length);
        expect(new Set(q.options).size, q.id).toBe(q.options.length);
        if (!q.check) continue;
        const vals = q.points.map((p) => byPno.get(p.pno!)![q.check!.key] as number);
        const target = q.check.want === 'max' ? Math.max(...vals) : Math.min(...vals);
        expect(vals[q.correct], `${q.id}: ${q.prompt}`).toBe(target);
      }
    }
  });

  it('hides the map until answered when it would give the answer away', () => {
    for (const seed of seeds) {
      for (const q of buildGame(areas, seed)) {
        if (/^(muni|pno|dir|km2|fact)-/.test(q.id)) expect(q.mapAfter, q.id).toBe(true);
      }
    }
  });
});

describe('scoring', () => {
  it('gives the whole time bonus while the question is being read', () => {
    expect(timeFraction(0)).toBe(1);
    expect(timeFraction(READ_MS)).toBe(1);
    expect(timeFraction(QUESTION_MS)).toBe(0);
    expect(scoreChoice(true, 0).points).toBe(150);
    expect(scoreChoice(true, QUESTION_MS).points).toBe(100);
    expect(scoreChoice(false, 0)).toEqual({ grade: 'miss', points: 0 });
    expect(MAX_POINTS).toBe(9 * 150);
  });

  const slider = (over: Partial<SliderQuestion>): SliderQuestion => ({
    kind: 'slider', id: 's', category: 'talous', prompt: '', points: [], mapAfter: false, explain: '', source: '',
    min: 0, max: 100, step: 1, answer: 50, unit: '', decimals: 0, scoring: 'abs', tolerance: 10, ...over,
  });

  it('scores a slider by closeness, linear to the tolerance', () => {
    const q = slider({});
    expect(closeness(q, 50)).toBe(1);
    expect(closeness(q, 55)).toBeCloseTo(0.5);
    expect(closeness(q, 70)).toBe(0);
    expect(scoreSlider(q, 50, 0)).toEqual({ grade: 'hit', points: 150 });
    expect(scoreSlider(q, 55, 0).grade).toBe('near');
    expect(scoreSlider(q, null, 0)).toEqual({ grade: 'miss', points: 0 });
  });

  it('scores a ratio slider symmetrically in log space', () => {
    const q = slider({ scoring: 'ratio', tolerance: 1, answer: 1000 });
    expect(closeness(q, 2000)).toBeCloseTo(0);
    expect(closeness(q, 500)).toBeCloseTo(0);
    expect(closeness(q, Math.SQRT2 * 1000)).toBeCloseTo(0.5);
  });
});

describe('facts', () => {
  it('are well-formed', () => {
    const ids = new Set<string>();
    for (const f of FACTS) {
      expect(ids.has(f.id), f.id).toBe(false);
      ids.add(f.id);
      expect(f.source).toBeTruthy();
      if (f.kind === 'year') {
        expect(f.year).toBeGreaterThan(f.min);
        expect(f.year).toBeLessThan(f.max);
        const step = f.precision === 'century' ? 100 : f.precision === 'decade' ? 10 : 1;
        expect(f.min % step, f.id).toBe(0);
        expect(f.max % step, f.id).toBe(0);
      } else {
        expect(f.options).toHaveLength(4);
        expect(new Set(f.options).size).toBe(4);
      }
    }
  });
});

describe('year precision', () => {
  it('formats a decade and a century as a -luku period', () => {
    expect(formatValue(1229, '', 0, 1)).toBe('1229');
    expect(formatValue(1840, '', 0, 10)).toBe('1840-luku');
    expect(formatValue(1200, '', 0, 100)).toBe('1200-luku');
  });

  it('makes the right period a hit, one off near, two off a miss', () => {
    for (const [precision, step] of [['decade', 10], ['century', 100]] as const) {
      const tolerance = yearTolerance({ kind: 'year', id: 'x', category: 'historia', prompt: '', year: 1229, min: 1000, max: 2000, precision, explain: '', source: '' });
      const q = { kind: 'slider', scoring: 'abs', tolerance, answer: 1200 } as SliderQuestion;
      expect(scoreSlider(q, 1200, 0).grade).toBe('hit');
      expect(scoreSlider(q, 1200 + step, 0).grade).toBe('near');
      expect(scoreSlider(q, 1200 - 2 * step, 0).grade).toBe('miss');
    }
  });
});

describe('helpers', () => {
  it('labels an area with its municipality unless the name already has it', () => {
    expect(areaLabel({ name: 'Tapanila', muni: 'Helsinki' })).toBe('Tapanila, Helsinki');
    expect(areaLabel({ name: 'Helsinki keskusta - Etu-Töölö', muni: 'Helsinki' })).toBe('Helsinki keskusta - Etu-Töölö');
  });

  it('seeds reproducibly and keys the daily quiz to the Finnish calendar day', () => {
    const a = makeRng(hashSeed('x'));
    const b = makeRng(hashSeed('x'));
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    // 23:30 UTC on 31 Dec is already 1 Jan in Helsinki.
    expect(dailyKey(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01');
  });
});

describe('share', () => {
  it('prints the date, the emoji row, the score and the link', () => {
    expect(fiDate('2026-12-05')).toBe('5.12.2026');
    const t = shareText('daily', '2026-12-20', 1234, ['hit', 'near', 'miss']);
    expect(t.split('\n')).toEqual([
      'Naapurustovisa 20.12.2026 🗺️',
      '🟩🟨⬛',
      `1/3 oikein · ${new Intl.NumberFormat('fi-FI').format(1234)} pistettä`,
      'naapurustot.fi/peli/',
    ]);
    expect(shareText('free', '2026-12-20', 0, []).startsWith('Naapurustovisa 🗺️')).toBe(true);
  });
});
