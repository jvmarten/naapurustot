/**
 * Naapurustovisa (/visa/): the question generator, scoring, facts, languages and share links.
 *
 * Runs against the committed quiz_areas.json, so a data rebuild that breaks a
 * template (a renamed key, a metric gone null everywhere) fails here.
 */
import { describe, it, expect } from 'vitest';
import rawAreas from '../data/quiz_areas.json';
import { decodeAreas, areaLabel, quizSlug, type Columnar } from '../quiz/quizArea';
import { toSlug } from '../utils/slug';
import {
  buildGame, scoreChoice, scoreSlider, closeness, timeFraction, makeRng, hashSeed, dailyKey, regionChoices,
  METRICS, QUESTIONS_PER_GAME, formatValue, formatDay, yearTolerance, QUESTION_MS, READ_MS, MAX_POINTS,
  type Loc, type Question, type SliderQuestion,
} from '../quiz/questions';
import { FACTS } from '../quiz/facts';
import { shareText, gameQuery, parseGameQuery, shareUrl } from '../quiz/share';
import fiStrings from '../quiz/locales/fi.json';
import enStrings from '../quiz/locales/en.json';
import svStrings from '../quiz/locales/sv.json';

const payload = rawAreas as unknown as Columnar;
const areas = decodeAreas(payload);
const byPno = new Map(areas.map((a) => [a.pno, a]));
const FI: Loc = { lang: 'fi', s: fiStrings };
const EN: Loc = { lang: 'en', s: enStrings };
const SV: Loc = { lang: 'sv', s: svStrings };
const LOCS = [FI, EN, SV];
const regionNames = payload.regions!;
/** Every string a player reads in a question. */
const texts = (q: Question) => [q.prompt, q.explain, q.source, ...(q.kind === 'slider' ? [] : q.options)];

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
    expect(buildGame(areas, 42, FI).map((q) => q.id)).toEqual(buildGame(areas, 42, FI).map((q) => q.id));
  });

  it('deals nine questions mixing all three styles, without repeats', () => {
    for (const seed of seeds) {
      const g = buildGame(areas, seed, FI);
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
      for (const q of buildGame(areas, seed, FI)) {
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
      for (const q of buildGame(areas, seed, FI)) {
        if (/^(muni|pno|dir|km2|odd|fact)-/.test(q.id)) expect(q.mapAfter, q.id).toBe(true);
      }
    }
  });

  it('deals the same game in every language, worded in each', () => {
    for (const seed of seeds.slice(0, 25)) {
      const [fi, en, sv] = LOCS.map((L) => buildGame(areas, seed, L));
      for (const g of [en, sv]) {
        expect(g.map((q) => q.id)).toEqual(fi.map((q) => q.id));
        expect(g.map((q) => (q.kind === 'slider' ? q.answer : q.correct))).toEqual(fi.map((q) => (q.kind === 'slider' ? q.answer : q.correct)));
      }
      for (const g of [fi, en, sv]) {
        for (const q of g) {
          for (const t of texts(q)) {
            // An unfilled {placeholder} or a missing key (which prints itself) is a bug.
            expect(t, q.id).not.toMatch(/\{\w+\}|^(metric|geo|fact|src|svname|cat)\./);
            expect(t.trim(), q.id).not.toBe('');
          }
          if (q.kind !== 'slider') expect(new Set(q.options).size, `${q.id}: ${q.options}`).toBe(q.options.length);
        }
      }
      expect(en.some((q, i) => q.prompt !== fi[i].prompt)).toBe(true);
    }
  });

  it('asks "which is not in the municipality" with one real outsider', () => {
    let seen = 0;
    for (let seed = 1; seed < 600 && seen < 25; seed++) {
      for (const q of buildGame(areas, seed * 104729, FI)) {
        if (!q.id.startsWith('odd-') || q.kind !== 'choice') continue;
        seen++;
        const opts = q.points.map((p) => byPno.get(p.pno!)!);
        const odd = opts[q.correct];
        const rest = opts.filter((_, i) => i !== q.correct);
        expect(new Set(rest.map((a) => a.muni)).size, q.id).toBe(1);
        expect(odd.muni, q.id).not.toBe(rest[0].muni);
        // The options are bare names, and none of the municipality's own areas shares the outsider's.
        expect(q.options[q.correct]).toBe(odd.name);
        expect(areas.some((a) => a.muni === rest[0].muni && a.name === odd.name), q.id).toBe(false);
        expect(q.prompt).toContain(rest[0].muni);
      }
    }
    expect(seen).toBeGreaterThan(5);
  });

  it('fills a whole game from every region it offers, asking only about that region', () => {
    const offered = regionChoices(FI, areas, regionNames);
    expect(offered.length).toBeGreaterThan(30);
    for (const [region] of offered) {
      for (const seed of [1, 99991]) {
        const g = buildGame(areas, seed, FI, { region });
        expect(g, `${region} ${seed}`).toHaveLength(QUESTIONS_PER_GAME);
        for (const q of g) {
          if (q.id.startsWith('odd-')) continue; // its outsider is a neighbour, maybe across the line
          for (const p of q.points) if (p.pno) expect(byPno.get(p.pno)!.region, `${region}: ${q.id}`).toBe(region);
        }
      }
    }
  });
});

describe('locales', () => {
  it('carry the same keys in all three languages', () => {
    expect(Object.keys(enStrings).sort()).toEqual(Object.keys(fiStrings).sort());
    expect(Object.keys(svStrings).sort()).toEqual(Object.keys(fiStrings).sort());
  });

  it('word every metric and every fact', () => {
    for (const L of LOCS) {
      for (const m of METRICS) {
        for (const k of ['more', 'less', 'most', 'least', 'value', 'noun']) expect(L.s[`metric.${m.key}.${k}`], `${L.lang} ${m.key}.${k}`).toBeTruthy();
        expect(L.s[m.source], m.source).toBeTruthy();
      }
      for (const f of FACTS) {
        if (f.kind === 'choice' && f.template) continue;
        for (const k of ['q', 'x', 'src']) expect(L.s[`fact.${f.id}.${k}`], `${L.lang} ${f.id}.${k}`).toBeTruthy();
        if (f.kind === 'choice') {
          const opts = L.s[`fact.${f.id}.a`].split('|');
          expect(opts, `${L.lang} ${f.id}`).toHaveLength(4);
          expect(new Set(opts).size).toBe(4);
        }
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
      if (f.kind === 'year') {
        expect(f.year).toBeGreaterThan(f.min);
        expect(f.year).toBeLessThan(f.max);
        const step = f.precision === 'century' ? 100 : f.precision === 'decade' ? 10 : 1;
        expect(f.min % step, f.id).toBe(0);
        expect(f.max % step, f.id).toBe(0);
      } else if (f.template) {
        expect(f.template.options).toHaveLength(4);
        expect(new Set(f.template.options).size).toBe(4);
      }
    }
  });
});

describe('year precision', () => {
  it('formats a decade and a century as a -luku period', () => {
    expect(formatValue(FI, 1229, '', 0, 1)).toBe('1229');
    expect(formatValue(FI, 1840, '', 0, 10)).toBe('1840-luku');
    expect(formatValue(FI, 1200, '', 0, 100)).toBe('1200-luku');
    expect(formatValue(EN, 1200, '', 0, 100)).toBe('1200s');
    expect(formatValue(SV, 1840, '', 0, 10)).toBe('1840-talet');
  });

  it('makes the right period a hit, one off near, two off a miss', () => {
    for (const [precision, step] of [['decade', 10], ['century', 100]] as const) {
      const tolerance = yearTolerance({ kind: 'year', id: 'x', category: 'historia', year: 1229, min: 1000, max: 2000, precision });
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
  it('prints the date, the emoji row, the score and a link that deals the same game', () => {
    expect(formatDay(FI, '2026-12-05')).toBe('5.12.2026');
    expect(formatDay(SV, '2026-12-05')).toBe('2026-12-05');
    const t = shareText(FI, 'daily', { day: '2026-12-20' }, 1234, ['hit', 'near', 'miss']);
    expect(t.split('\n')).toEqual([
      'Naapurustovisa 20.12.2026 🗺️',
      '🟩🟨⬛',
      `1/3 oikein · ${new Intl.NumberFormat('fi-FI').format(1234)} pistettä`,
      'https://naapurustot.fi/visa/?pv=2026-12-20',
    ]);
    expect(shareText(EN, 'free', { seed: 42, region: 'tampere' }, 0, []).split('\n')[3])
      .toBe('https://naapurustot.fi/en/quiz/?s=16&r=tampere');
  });

  it('round-trips a game through its query, and refuses junk', () => {
    for (const ref of [{ seed: 0 }, { seed: 2 ** 32 - 1, region: 'helsinki_metro' }, { day: '2026-12-21' }]) {
      const back = parseGameQuery(gameQuery(ref));
      expect(back).toMatchObject(ref.day ? { day: ref.day } : { seed: ref.seed, region: ref.region ?? null });
    }
    expect(parseGameQuery('')).toBeNull();
    expect(parseGameQuery('?s=../../x')).toBeNull();
    expect(parseGameQuery('?s=zzzzzzz')).toBeNull(); // over 2^32
    expect(parseGameQuery('?s=1&r=<script>')).toEqual({ seed: 1, region: null });
    expect(shareUrl('sv', { day: '2026-12-21' })).toBe('https://naapurustot.fi/sv/fragesport/?pv=2026-12-21');
  });
});

describe('profile links', () => {
  it('build the same slug as the profile pages', () => {
    for (const a of areas) expect(quizSlug(a.pno, a.name)).toBe(toSlug(a.pno, a.name));
  });
});

describe('explained terms', () => {
  it('mark a word that is in every prompt that carries one, in every language', () => {
    for (const s of [fiStrings, enStrings, svStrings]) {
      const L = { lang: 'fi' as const, s: s as Record<string, string> };
      for (let seed = 1; seed <= 60; seed++) {
        for (const q of buildGame(areas, seed, L)) {
          if (q.term) expect(q.prompt.toLowerCase()).toContain(q.term.word.toLowerCase());
        }
      }
    }
  });
});
