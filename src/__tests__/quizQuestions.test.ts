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
  buildGame, fingerprint, scoreChoice, scoreSlider, scoringSpan, closeness, timeFraction, makeRng, hashSeed, dailyKey, regionChoices,
  METRICS, WIDE_METRICS, QUESTIONS_PER_GAME, formatValue, formatDay, yearTolerance, QUESTION_MS, READ_MS, MAX_POINTS, THEMES, DIFFICULTIES, kmBetween,
  type Loc, type Question, type SliderQuestion,
} from '../quiz/questions';
import { dailyStreak, pastDays, readLate, writeLate, writeDaily, previousDay, readProgress, writeProgress, type DailyRecord } from '../quiz/progress';
import { freezeDay, thawDay, type FrozenDay } from '../quiz/daily';
import { betterThan, crowdOf } from '../quiz/stats';
import { decodeFacts } from '../quiz/facts';
import factRows from '../quiz/facts.json';
import { shareText, gameQuery, parseGameQuery, shareUrl } from '../quiz/share';
import fiStrings from '../quiz/locales/fi.json';
import enStrings from '../quiz/locales/en.json';
import svStrings from '../quiz/locales/sv.json';

const payload = rawAreas as unknown as Columnar;
const areas = decodeAreas(payload);
const byPno = new Map(areas.map((a) => [a.pno, a]));
const FACTS = decodeFacts(factRows);

const FI: Loc = { lang: 'fi', s: fiStrings };
const EN: Loc = { lang: 'en', s: enStrings };
const SV: Loc = { lang: 'sv', s: svStrings };
const LOCS = [FI, EN, SV];
const regionNames = payload.regions!;
const wide = payload.wide!;
const DECK = { areas, facts: FACTS, regions: regionNames, wide };
/** The record a question's point stands for: a postal area's or a seutukunta's. */
const recordOf = (p: { pno?: string; region?: string }) => (p.pno ? byPno.get(p.pno)! : wide[p.region!]);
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
    expect(buildGame(DECK, 42, FI).map((q) => q.id)).toEqual(buildGame(DECK, 42, FI).map((q) => q.id));
  });

  it('deals nine questions mixing all three styles, without repeats', () => {
    for (const seed of seeds) {
      const g = buildGame(DECK, seed, FI);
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
      for (const q of buildGame(DECK, seed, FI)) {
        if (q.kind === 'slider') {
          expect(q.answer).toBeGreaterThanOrEqual(q.min);
          expect(q.answer).toBeLessThanOrEqual(q.max);
          continue;
        }
        expect(q.correct).toBeGreaterThanOrEqual(0);
        expect(q.correct).toBeLessThan(q.options.length);
        expect(new Set(q.options).size, q.id).toBe(q.options.length);
        if (!q.check) continue;
        const vals = q.points.map((p) => recordOf(p)[q.check!.key] as number);
        const target = q.check.want === 'max' ? Math.max(...vals) : Math.min(...vals);
        expect(vals[q.correct], `${q.id}: ${q.prompt}`).toBe(target);
      }
    }
  });

  it('hides the map until answered when it would give the answer away', () => {
    for (const seed of seeds) {
      for (const q of buildGame(DECK, seed, FI)) {
        if (/^(muni|pno|dir|km2|odd|fact|sub)-|^r(cmp|top)-km2-/.test(q.id)) expect(q.mapAfter, q.id).toBe(true);
      }
    }
  });

  it('deals the same game in every language, worded in each', () => {
    for (const seed of seeds.slice(0, 25)) {
      const [fi, en, sv] = LOCS.map((L) => buildGame(DECK, seed, L));
      for (const g of [en, sv]) {
        expect(g.map((q) => q.id)).toEqual(fi.map((q) => q.id));
        expect(g.map((q) => (q.kind === 'slider' ? q.answer : q.correct))).toEqual(fi.map((q) => (q.kind === 'slider' ? q.answer : q.correct)));
      }
      for (const g of [fi, en, sv]) {
        for (const q of g) {
          for (const t of texts(q)) {
            // An unfilled {placeholder} or a missing key (which prints itself) is a bug.
            expect(t, q.id).not.toMatch(/\{\w+\}|^(metric|region|nation|vs|wide|approx|geo|fact|src|svname|cat)\b\.?/);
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
      for (const q of buildGame(DECK, seed * 104729, FI)) {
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
        const g = buildGame(DECK, seed, FI, { region });
        expect(g, `${region} ${seed}`).toHaveLength(QUESTIONS_PER_GAME);
        for (const q of g) {
          if (q.id.startsWith('odd-')) continue; // its outsider is a neighbour, maybe across the line
          for (const p of q.points) if (p.pno) expect(byPno.get(p.pno)!.region, `${region}: ${q.id}`).toBe(region);
          for (const p of q.points) if (p.region) expect(p.region, q.id).toBe(region);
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
      for (const m of WIDE_METRICS) {
        for (const k of ['more', 'less', 'most', 'least', 'value']) expect(L.s[`region.${m.key}.${k}`], `${L.lang} region.${m.key}.${k}`).toBeTruthy();
        if (m.key !== 'income' && m.key !== 'density') expect(L.s[`nation.${m.key}`], `${L.lang} nation.${m.key}`).toBeTruthy();
        expect(L.s[`metric.${m.key}.noun`], `${L.lang} ${m.key}.noun`).toBeTruthy();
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
        // The knob starts mid-track: an answer there would be given away by not moving it.
        if (step === 1) expect(Math.abs(f.year - (f.min + f.max) / 2), f.id).toBeGreaterThan(yearTolerance(f));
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
      'Pystytkö parempaan?',
      'https://naapurustot.fi/visa/?pv=2026-12-20&p=1234',
    ]);
    expect(shareText(EN, 'free', { seed: 42, region: 'tampere' }, 0, []).split('\n')[4])
      .toBe('https://kindofplace.com/en/quiz/?s=16&r=tampere&p=0');
  });

  it('carries the score to beat, and a free game\'s fingerprint', () => {
    const free = { seed: 7, region: null, theme: 'all' as const, difficulty: 'normal' as const, points: 940, h: 'abc12' };
    expect(parseGameQuery(gameQuery(free))).toEqual(free);
    expect(parseGameQuery('?pv=2026-12-23&p=0')).toEqual({ day: '2026-12-23', points: 0 });
    for (const p of ['1351', '-1', '1e3', '9.5', '<b>', '']) expect(parseGameQuery(`?pv=2026-12-23&p=${p}`)).toEqual({ day: '2026-12-23' });
    expect(parseGameQuery('?s=1&h=<x>')).not.toHaveProperty('h');
  });

  it('round-trips a game through its query, and refuses junk', () => {
    for (const ref of [{ seed: 0 }, { seed: 2 ** 32 - 1, region: 'helsinki_metro' }, { day: '2026-12-21' }]) {
      const back = parseGameQuery(gameQuery(ref));
      expect(back).toMatchObject(ref.day ? { day: ref.day } : { seed: ref.seed, region: ref.region ?? null });
    }
    expect(parseGameQuery('')).toBeNull();
    expect(parseGameQuery('?s=../../x')).toBeNull();
    expect(parseGameQuery('?s=zzzzzzz')).toBeNull(); // over 2^32
    expect(parseGameQuery('?s=1&r=<script>')).toEqual({ seed: 1, region: null, theme: 'all', difficulty: 'normal' });
    expect(parseGameQuery('?s=1&t=../x&d=impossible')).toEqual({ seed: 1, region: null, theme: 'all', difficulty: 'normal' });
    expect(shareUrl('sv', { day: '2026-12-21' })).toBe('https://kindofplace.com/sv/fragesport/?pv=2026-12-21');
  });
});

describe('themes and difficulty', () => {
  const seeds = Array.from({ length: 40 }, (_, i) => i * 104729 + 3);
  const factOf = (q: Question) => FACTS.find((f) => `fact-${f.id}` === q.id);

  it('fill every theme at every difficulty', () => {
    for (const theme of THEMES) {
      for (const difficulty of DIFFICULTIES) {
        for (const seed of seeds.slice(0, 10)) {
          const g = buildGame(DECK, seed, FI, { theme, difficulty });
          expect(g, `${theme} ${difficulty} ${seed}`).toHaveLength(QUESTIONS_PER_GAME);
          expect(new Set(g.map((q) => q.id)).size).toBe(g.length);
          expect(g[0].kind).not.toBe('slider');
        }
      }
    }
  });

  it('ask each theme only about its own subject', () => {
    for (const seed of seeds) {
      for (const q of buildGame(DECK, seed, FI, { theme: 'history' })) {
        expect(factOf(q), q.id).toBeTruthy();
        expect(['historia', 'sekalainen']).toContain(q.category);
      }
      for (const q of buildGame(DECK, seed, FI, { theme: 'numbers' })) expect(q.id).toMatch(/^([rn]?(cmp|top|val|sld)|vs)-/);
      for (const q of buildGame(DECK, seed, FI, { theme: 'places' })) {
        expect(['maantieto', 'luonto'], q.id).toContain(q.category);
        expect(q.id).not.toMatch(/^tax-/);
      }
    }
  });

  it('spread a mixed game over the categories, with few sliders', () => {
    let distinct = 0;
    for (const seed of seeds) {
      const g = buildGame(DECK, seed, FI);
      const count = new Map<string, number>();
      for (const q of g) count.set(q.category, (count.get(q.category) ?? 0) + 1);
      expect(Math.max(...count.values()), `seed ${seed}`).toBeLessThanOrEqual(2);
      expect(g.filter((q) => q.kind === 'slider').length, `seed ${seed}`).toBeLessThanOrEqual(3);
      distinct += count.size;
    }
    expect(distinct / seeds.length).toBeGreaterThan(6);
  });

  it('never asks a which-of-only figure as a value', () => {
    const noValue = new Set(METRICS.filter((m) => m.noValue).map((m) => m.key));
    for (const seed of seeds) {
      for (const q of buildGame(DECK, seed, FI)) {
        const m = /^(val|sld)-([a-z]+)-/.exec(q.id);
        if (m) expect(noValue.has(m[2]), q.id).toBe(false);
      }
    }
  });

  it('draws better-known places on easy than on hard', () => {
    const meanPop = (difficulty: 'easy' | 'hard') => {
      const pops: number[] = [];
      for (const seed of seeds) {
        for (const q of buildGame(DECK, seed, FI, { theme: 'numbers', difficulty })) {
          for (const p of q.points) if (p.pno) pops.push(byPno.get(p.pno)!.pop);
        }
      }
      return pops.reduce((s, v) => s + v, 0) / pops.length;
    };
    expect(meanPop('easy')).toBeGreaterThan(meanPop('hard') * 1.5);
  });

  it('carries theme and difficulty in a free game\'s link, defaults left out', () => {
    const ref = { seed: 12345, region: null, theme: 'history' as const, difficulty: 'hard' as const };
    expect(parseGameQuery(gameQuery(ref))).toEqual(ref);
    expect(gameQuery({ seed: 1, theme: 'all', difficulty: 'normal' })).toBe('?s=1');
    expect(gameQuery({ day: '2026-12-21', theme: 'places' })).toBe('?pv=2026-12-21');
  });
});

describe('new question types', () => {
  const found = (prefix: string, n: number) => {
    const out: Question[] = [];
    for (let seed = 1; seed < 3000 && out.length < n; seed++) {
      for (const q of buildGame(DECK, seed * 7907, FI, { theme: 'places' })) if (q.id.startsWith(prefix)) out.push(q);
    }
    return out;
  };

  it('outline: four areas of one municipality, the outlined one right', () => {
    const qs = found('shape-', 20);
    expect(qs.length).toBeGreaterThan(10);
    for (const q of qs) {
      if (q.kind !== 'choice') throw new Error(q.id);
      const a = byPno.get(q.points[0].pno!)!;
      expect(q.points).toHaveLength(1);
      expect(q.options[q.correct]).toBe(a.name);
      expect(q.frame).toBe('close');
      expect(q.mapAfter).toBe(false); // the outline IS the question
      const muniNames = new Set(areas.filter((x) => x.muni === a.muni).map((x) => x.name));
      for (const o of q.options) expect(muniNames.has(o), `${q.id}: ${o}`).toBe(true);
    }
  });

  it('nearest: the right option is clearly the nearest by centroid', () => {
    const qs = found('near-', 20);
    expect(qs.length).toBeGreaterThan(10);
    for (const q of qs) {
      if (q.kind !== 'choice') throw new Error(q.id);
      const [target, ...opts] = q.points.map((p) => byPno.get(p.pno!)!);
      const d = opts.map((o) => kmBetween(target, o));
      const best = Math.min(...d);
      expect(d[q.correct]).toBe(best);
      for (let i = 0; i < d.length; i++) if (i !== q.correct) expect(best).toBeLessThanOrEqual(d[i] * 0.7);
      expect(q.mapAfter).toBe(true);
    }
  });
});

describe('seutukunnat and all of Finland', () => {
  const WIDE_ID = /^(r(cmp|top|val|sld)|n(val|sld)|vs|sub)-/;
  const games = Array.from({ length: 300 }, (_, i) => buildGame(DECK, i * 7907 + 5, FI));
  const all = games.flat();
  const of = (re: RegExp) => all.filter((q) => re.test(q.id));

  it('carries every wide figure for all 69 regions and the country', () => {
    expect(Object.keys(wide).sort()).toEqual(['fi', ...Object.keys(regionNames)].sort());
    expect(Object.keys(regionNames)).toHaveLength(69);
    for (const [id, r] of Object.entries(wide)) for (const m of WIDE_METRICS) expect(typeof r[m.key], `${id} ${m.key}`).toBe('number');
    // Every region belongs to the country: the counts add up to its own.
    for (const k of ['pop', 'jobs', 'schools', 'restaurants', 'groceries']) {
      expect(Object.entries(wide).reduce((s, [id, r]) => s + (id === 'fi' ? 0 : r[k]!), 0), k).toBe(wide.fi[k]);
    }
  });

  it('are part of every mixed game, without crowding out the postal areas', () => {
    for (const g of games) {
      const n = g.filter((q) => WIDE_ID.test(q.id)).length;
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(5);
    }
    for (const re of [/^rcmp-/, /^rtop-/, /^rval-/, /^rsld-/, /^nval-/, /^nsld-/, /^vs-/, /^sub-/]) expect(of(re).length, String(re)).toBeGreaterThan(3);
  });

  it('state the right figure for a region and for Finland', () => {
    for (const q of of(/^[rn](val|sld)-/)) {
      const [, , key, id] = /^[rn](val|sld)-([a-z0-9]+)-(.+)$/.exec(q.id)!;
      const truth = wide[id][key]!;
      if (q.kind === 'slider') {
        expect(q.answer, q.id).toBe(truth);
        // The answer is never right where the knob starts.
        expect(closeness(q, (q.min + q.max) / 2), q.id).toBeLessThan(0.95);
      } else if (q.kind === 'choice') {
        const shown = q.options.map((o) => Number(o.replace(/[^\d,−-]/g, '').replace(',', '.')));
        const off = shown.map((v) => Math.abs(v - truth));
        expect(off[q.correct], `${q.id}: ${q.options}`).toBe(Math.min(...off));
      }
    }
  });

  it('compare with Finland on the right side', () => {
    for (const q of of(/^vs-/)) {
      if (q.kind !== 'compare') throw new Error(q.id);
      const key = q.id.split('-')[1];
      const v = recordOf(q.points[0])[key] as number;
      expect(v, q.id).not.toBe(wide.fi[key]);
      expect(q.correct, q.id).toBe(v > wide.fi[key]! ? 0 : 1);
      if (q.points[0].pno) expect(key).not.toBe('foreign'); // two different statistics
    }
  });

  it("ask a municipality's region without naming it", () => {
    for (const q of of(/^sub-/)) {
      if (q.kind !== 'choice') throw new Error(q.id);
      const muni = q.id.slice(4);
      const home = areas.find((a) => a.muni === muni)!.region!;
      expect(q.points[q.correct].region).toBe(home);
      expect(q.options[q.correct]).toBe(regionNames[home][0]);
      expect(q.options[q.correct].toLowerCase()).not.toContain(muni.toLowerCase().slice(0, 4));
    }
  });
});

describe('where the answer sits', () => {
  const games = Array.from({ length: 700 }, (_, i) => buildGame(DECK, i * 7907 + 11, FI, { theme: i % 2 ? 'numbers' : 'all' })).flat();

  it('is as often the lowest or highest figure as a middle one', () => {
    const rank = [0, 0, 0, 0];
    for (const q of games) if (/^[rn]?val-/.test(q.id) && q.kind === 'choice') rank[q.correct]++;
    const n = rank.reduce((s, v) => s + v, 0);
    expect(n).toBeGreaterThan(500);
    for (const v of rank) {
      expect(v / n, String(rank)).toBeGreaterThan(0.15);
      expect(v / n, String(rank)).toBeLessThan(0.4);
    }
  });

  it('is spread over the slider, and rarely where the knob starts', () => {
    const fifth = [0, 0, 0, 0, 0];
    let untouched = 0;
    for (const q of games) {
      if (q.kind !== 'slider') continue;
      fifth[Math.min(4, Math.floor(((q.answer - q.min) / (q.max - q.min)) * 5))]++;
      if (closeness(q, (q.min + q.max) / 2) >= 0.9) untouched++;
    }
    const n = fifth.reduce((s, v) => s + v, 0);
    for (const v of fifth) {
      expect(v / n, String(fifth)).toBeGreaterThan(0.08);
      expect(v / n, String(fifth)).toBeLessThan(0.4);
    }
    expect(untouched / n).toBeLessThan(0.02);
  });
});

describe('progress and statistics', () => {
  it('steps back across month and year boundaries', () => {
    expect(previousDay('2026-03-01')).toBe('2026-02-28');
    expect(previousDay('2027-01-01')).toBe('2026-12-31');
  });

  it('counts a streak ending today, or yesterday before today is played', () => {
    const rec: DailyRecord = { points: 1, grades: [] };
    const played = (days: string[]) => (d: string) => (days.includes(d) ? rec : null);
    expect(dailyStreak('2026-12-21', played(['2026-12-21', '2026-12-20', '2026-12-19', '2026-12-17']))).toBe(3);
    expect(dailyStreak('2026-12-21', played(['2026-12-20', '2026-12-19']))).toBe(2);
    expect(dailyStreak('2026-12-21', played(['2026-12-19']))).toBe(0);
    expect(dailyStreak('2027-01-01', played(['2027-01-01', '2026-12-31']))).toBe(2);
  });

  it('gives a percentage only once enough have played, beating the others', () => {
    expect(betterThan({ n: 3, below: 2 })).toBeNull();
    expect(betterThan({ n: 11, below: 5 })).toBe(50);
    expect(betterThan({ n: 11, below: 10 })).toBe(100);
    expect(betterThan({ n: 11, below: 0 })).toBe(0);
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
        for (const q of buildGame(DECK, seed, L)) {
          if (q.term) expect(q.prompt.toLowerCase()).toContain(q.term.word.toLowerCase());
        }
      }
    }
  });
});

describe('options worth choosing between', () => {
  it('never sets a figure among near-identical ones', () => {
    // "How many schools are there in Finland? 2,295 / 2,296 / 2,297 / 2,298" shipped once.
    const number = (o: string) => parseFloat(o.replace(/[^\d.]/g, ''));
    let schools = 0;
    for (let seed = 1; seed < 500; seed++) {
      for (const q of buildGame(DECK, seed * 7919, EN, { theme: 'numbers' })) {
        if (q.kind !== 'choice' || !/^[rn]?val-/.test(q.id)) continue;
        if (q.id.includes('val-schools')) schools++;
        const v = q.options.map(number);
        expect((Math.max(...v) - Math.min(...v)) / Math.max(...v), `${q.id}: ${q.options}`).toBeGreaterThan(0.12);
      }
    }
    expect(schools).toBeGreaterThan(5);
  });

  it('names no small places unless the game is hard', () => {
    for (let seed = 1; seed < 60; seed++) {
      for (const q of buildGame(DECK, seed * 104729, FI)) {
        for (const p of q.points) if (p.pno) expect(byPno.get(p.pno)!.pop, q.id).toBeGreaterThanOrEqual(3000);
      }
    }
  });
});

describe('municipal tax comparisons', () => {
  it('may name any municipality, a clear percentage point apart, with the right answer', () => {
    const taxOf = new Map(areas.map((a) => [a.muni, a.tax as number]));
    const muniPop = new Map<string, number>();
    for (const a of areas) muniPop.set(a.muni, (muniPop.get(a.muni) ?? 0) + a.pop);
    const seen = new Set<string>();
    for (let seed = 1; seed < 900; seed++) {
      for (const q of buildGame(DECK, seed * 7919, FI)) {
        if (!q.id.startsWith('tax-') || q.kind !== 'compare') continue;
        const [a, b] = q.options.map((o) => taxOf.get(o)!);
        expect(Math.abs(a - b), q.id).toBeGreaterThan(0.99);
        const more = q.prompt === fiStrings['geo.tax.more'];
        expect(q.correct, q.id).toBe((a > b) === more ? 0 : 1);
        for (const o of q.options) seen.add(o);
      }
    }
    expect([...seen].some((m) => muniPop.get(m)! < 5000)).toBe(true);
    expect([...seen].some((m) => muniPop.get(m)! > 100000)).toBe(true);
  }, 20_000); // 900 games: over the default 5 s on a busy runner
});

describe('frozen daily quizzes', () => {
  // Vite-native reads: node:fs is not in this tsconfig's types.
  const raw = import.meta.glob<string>('../../public/data/quiz_daily/*.json', { query: '?raw', import: 'default', eager: true });
  const files = Object.keys(raw).sort().map((k) => ({ f: k.slice(-15), day: JSON.parse(raw[k]) as FrozenDay }));

  it('come back from the file as they were dealt, in every language', () => {
    const [fi, en, sv] = LOCS.map((L) => buildGame(DECK, 99, L));
    const back = JSON.parse(JSON.stringify(freezeDay('2027-01-01', { fi, en, sv }))) as FrozenDay;
    for (const [L, g] of [[FI, fi], [EN, en], [SV, sv]] as const) {
      const bare = JSON.parse(JSON.stringify(g)) as Question[];
      for (const q of bare) delete q.check;
      expect(thawDay(back, L.lang)).toEqual(bare);
    }
  });

  it('cover every day from the first to the last with a whole, playable game', () => {
    expect(files.length).toBeGreaterThan(100);
    files.forEach(({ f, day }, i) => {
      if (i) expect(previousDay(day.day)).toBe(files[i - 1].day.day);
      expect(`${day.day}.json`).toBe(f);
      for (const { lang } of LOCS) {
        const g = thawDay(day, lang);
        expect(g, f).toHaveLength(QUESTIONS_PER_GAME);
        expect(new Set(g.map((q) => q.id)).size, f).toBe(g.length);
        for (const q of g) {
          for (const t of texts(q)) expect(t.trim(), `${f} ${q.id}`).toBeTruthy();
          if (q.kind === 'slider') expect(q.answer >= q.min && q.answer <= q.max, `${f} ${q.id}`).toBe(true);
          else {
            expect(q.options[q.correct], `${f} ${q.id}`).toBeTruthy();
            expect(new Set(q.options).size, `${f} ${q.id}`).toBe(q.options.length);
          }
        }
      }
    });
  });

  it('do not repeat a fact within two months', () => {
    const last = new Map<string, number>();
    files.forEach(({ f, day }, i) => {
      for (const { q } of day.questions) {
        const id = q.id as string;
        if (!id.startsWith('fact-')) continue;
        if (last.has(id)) expect(i - last.get(id)!, `${f} ${id}`).toBeGreaterThan(60);
        last.set(id, i);
      }
    });
  });

  it('ask about municipal tax now and then, never twice in three weeks', () => {
    const at = files.flatMap(({ day }, i) => day.questions.filter(({ q }) => (q.id as string).startsWith('tax-')).map(() => i));
    expect(at.length).toBeGreaterThan(2);
    at.forEach((d, k) => { if (k) expect(d - at[k - 1]).toBeGreaterThan(21); });
  });

  it('deals the longest-unasked facts first', () => {
    const f = FACTS.find((x) => x.category === 'historia')!;
    const factRank = new Map(FACTS.filter((x) => x !== f).map((x) => [x.id, 100]));
    for (const seed of [1, 2, 3]) expect(buildGame(DECK, seed, FI, { theme: 'history', factRank }).map((q) => q.id)).toContain(`fact-${f.id}`);
  });
});

describe('an unfinished daily', () => {
  it('is resumed only on its own day and its own questions', () => {
    const answers = [{ grade: 'hit' as const, points: 120, given: 2 }];
    writeProgress('2026-12-23', 'abc', answers);
    expect(readProgress('2026-12-23', 'abc')).toEqual(answers);
    expect(readProgress('2026-12-24', 'abc')).toEqual([]);
    expect(readProgress('2026-12-23', 'xyz')).toEqual([]);
    localStorage.removeItem('quiz-progress');
    expect(readProgress('2026-12-23', 'abc')).toEqual([]);
  });

  it('fingerprints a game by its questions, not its language', () => {
    expect(fingerprint(buildGame(DECK, 5, SV))).toBe(fingerprint(buildGame(DECK, 5, FI)));
    expect(fingerprint(buildGame(DECK, 5, FI))).not.toBe(fingerprint(buildGame(DECK, 6, FI)));
  });
});

describe('how everyone answered', () => {
  it('waits for five players, then gives shares and the middle estimate', () => {
    expect(crowdOf(undefined, 4)).toBeNull();
    expect(crowdOf([[0, 4]], 4)).toBeNull();
    expect(crowdOf([[-1, 1], [0, 1], [2, 2], [3, 1]], 4)).toEqual({ shares: [20, 0, 40, 20] });
    expect(crowdOf([[-1, 2], [10, 1], [20, 1], [90, 1]], 0)).toEqual({ median: 20 });
    expect(crowdOf([[-1, 9]], 0)).toBeNull(); // nobody answered in time
  });
});

describe('blind guesses on a slider', () => {
  const games = Array.from({ length: 700 }, (_, i) => buildGame(DECK, i * 7919 + 1, FI));
  const sliders = games.flat().filter((q): q is SliderQuestion => q.kind === 'slider');
  const at = (q: SliderQuestion) => (q.answer - q.min) / (q.max - q.min);
  /** Mean share of the points (before the time bonus) for always locking the same spot. */
  const best = (qs: SliderQuestion[]) => Math.max(...Array.from({ length: 21 }, (_, i) => i / 20)
    .map((f) => qs.reduce((s, q) => s + closeness(q, q.min + f * (q.max - q.min)), 0) / qs.length));

  it('find the answer about as often in every fifth of the track', () => {
    expect(sliders.length).toBeGreaterThan(900);
    for (let k = 0; k < 5; k++) {
      const share = sliders.filter((q) => Math.min(4, Math.floor(at(q) * 5)) === k).length / sliders.length;
      expect(share, `fifth ${k + 1}`).toBeGreaterThan(0.14);
      expect(share, `fifth ${k + 1}`).toBeLessThan(0.27);
    }
  });

  it('earn about what guessing among four options does, wherever they are', () => {
    expect(best(sliders)).toBeLessThan(0.28);
    // Nor do the ends give it away: a track starting at or near zero is no hint.
    expect(best(sliders.filter((q) => q.min < 0.15 * (q.max - q.min)))).toBeLessThan(0.36);
  });

  it('keep a scale within its limits, with stops enough to answer on', () => {
    for (const q of sliders) {
      expect(q.min, q.id).toBeGreaterThanOrEqual(0);
      if (q.unit === '%') expect(q.max, q.id).toBeLessThanOrEqual(100);
      if (q.yearStep) expect(q.max, q.id).toBeLessThanOrEqual(2030);
      expect((q.max - q.min) / q.step, q.id).toBeGreaterThanOrEqual((q.yearStep ?? 1) > 1 ? 5 : 12);
      expect(Math.abs(Math.round((q.max - q.min) / q.step) - (q.max - q.min) / q.step), q.id).toBeLessThan(1e-6);
      // Some stop on the track is a hit.
      const [a, b] = scoringSpan(q);
      expect(Array.from({ length: Math.round((b - a) / q.step) + 1 }, (_, i) => closeness(q, a + i * q.step)).some((c) => c >= 0.8), q.id).toBe(true);
    }
  });
});

describe('answers in context', () => {
  const all = Array.from({ length: 200 }, (_, i) => buildGame(DECK, i * 6151 + 3, FI)).flat();

  it('sets every single figure beside others, with no placeholder left', () => {
    for (const q of all.filter((x) => /^[rn]?(val|sld)-/.test(x.id))) {
      expect(q.explain, q.id).toMatch(/Vertailuksi:|Luku on (suurempi|pienempi) kuin|Sija \d+\/69|Seutukunnista suurin/);
      expect(q.explain, q.id).not.toMatch(/\{|undefined|NaN/);
    }
  });

  it("never sets an area's foreign-language share beside the wider statistic", () => {
    const qs = all.filter((x) => /^(val|sld)-foreign-/.test(x.id));
    expect(qs.length).toBeGreaterThan(0);
    for (const q of qs) expect(q.explain).not.toContain('Vertailuksi');
  });
});

describe('where a slider guess earned points', () => {
  it('spans exactly the positions that score', () => {
    const sliders = Array.from({ length: 150 }, (_, i) => buildGame(DECK, i * 911 + 1, FI)).flat()
      .filter((q): q is SliderQuestion => q.kind === 'slider');
    for (const q of sliders) {
      const [a, b] = scoringSpan(q);
      const pts = (v: number) => scoreSlider(q, v, QUESTION_MS).points;
      expect(pts(a), q.id).toBeGreaterThan(0);
      expect(pts(b), q.id).toBeGreaterThan(0);
      expect(a).toBeLessThanOrEqual(q.answer + q.step);
      expect(b).toBeGreaterThanOrEqual(q.answer - q.step);
      if (a - q.step >= q.min) expect(pts(a - q.step), q.id).toBe(0);
      if (b + q.step <= q.max) expect(pts(b + q.step), q.id).toBe(0);
    }
  });
});

describe('earlier daily quizzes', () => {
  it('go back a week, never past the first frozen day', () => {
    expect(pastDays('2026-12-22')).toEqual([]);
    expect(pastDays('2026-12-24')).toEqual(['2026-12-23', '2026-12-22']);
    expect(pastDays('2027-01-10')).toHaveLength(7);
  });

  it('keep the first score and leave the streak alone', () => {
    localStorage.clear();
    writeLate('2026-12-23', 500);
    writeLate('2026-12-23', 900);
    expect(readLate('2026-12-23')).toBe(500);
    expect(dailyStreak('2026-12-24')).toBe(0);
    writeDaily('2026-12-22', { points: 700, grades: [] });
    writeLate('2026-12-22', 900);
    expect(readLate('2026-12-22')).toBeNull();
    localStorage.clear();
  });
});
