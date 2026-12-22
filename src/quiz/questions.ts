/**
 * The quiz's question generator and scoring — pure functions over the area table, so a
 * seed reproduces a game exactly (the daily quiz is the same nine questions for
 * everybody) and the tests can pin every template.
 *
 * Every number a question states or asks for is a measured value from quiz_areas.json
 * (or a hand-checked fact from facts.ts). Distractors are the one thing invented here,
 * and they are only ever WRONG answers, offered as such.
 *
 * Words come from the quiz's locale files (`Loc`). Every decision — which area, which
 * distractor, which order — is taken on the Finnish names and never on the localized
 * text, so one seed deals the same game in Finnish, English and Swedish: a shared link
 * works across languages, and switching language mid-game keeps the answers given.
 */
import { areaLabel, type QuizArea, type RegionNames, type WideRecord } from './quizArea';
import type { Fact, YearFact } from './facts';

// ── language ─────────────────────────────────────────────────────────────────

export type QuizLang = 'fi' | 'en' | 'sv';
export type Dict = Record<string, string>;
export interface Loc {
  lang: QuizLang;
  s: Dict;
}

const NUMBER_LOCALE: Record<QuizLang, string> = { fi: 'fi-FI', en: 'en-GB', sv: 'sv-SE' };

/** A string from the locale, `{name}` placeholders filled. A missing key prints itself. */
export function tr(L: Loc, key: string, vars: Record<string, string | number> = {}): string {
  const t = L.s[key] ?? key;
  return t.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** An area's name and municipality in the quiz's language (Swedish where it has one). */
export const nameOf = (L: Loc, a: QuizArea): string => (L.lang === 'sv' && a.name_sv ? a.name_sv : a.name);
export const muniOf = (L: Loc, a: QuizArea): string => (L.lang === 'sv' && a.muni_sv ? a.muni_sv : a.muni);
export const labelOf = (L: Loc, a: QuizArea): string => areaLabel({ name: nameOf(L, a), muni: muniOf(L, a) });

// ── timing & scoring ─────────────────────────────────────────────────────────

/** Time to read the question — the time bonus does not start shrinking until it passes. */
export const READ_MS = 3_000;
/** Time to think once the question has been read. */
export const THINK_MS = 15_000;
export const QUESTION_MS = READ_MS + THINK_MS;
export const QUESTIONS_PER_GAME = 9;
const BASE_POINTS = 100;
const TIME_POINTS = 50;
export const MAX_POINTS = QUESTIONS_PER_GAME * (BASE_POINTS + TIME_POINTS);

export type Grade = 'hit' | 'near' | 'miss';

export interface Outcome {
  grade: Grade;
  points: number;
}

/** Share of the time bonus left after `elapsedMs`: whole while reading, 0 at the buzzer. */
export function timeFraction(elapsedMs: number): number {
  return Math.max(0, Math.min(1, (QUESTION_MS - elapsedMs) / THINK_MS));
}

export function scoreChoice(correct: boolean, elapsedMs: number): Outcome {
  if (!correct) return { grade: 'miss', points: 0 };
  return { grade: 'hit', points: BASE_POINTS + Math.round(TIME_POINTS * timeFraction(elapsedMs)) };
}

/** 1 for a perfect guess, falling linearly to 0 at the question's tolerance. */
export function closeness(q: SliderQuestion, guess: number): number {
  if (q.scoring === 'ratio') {
    if (guess <= 0 || q.answer <= 0) return guess === q.answer ? 1 : 0;
    return Math.max(0, 1 - Math.abs(Math.log(guess / q.answer)) / Math.log(1 + q.tolerance));
  }
  return Math.max(0, 1 - Math.abs(guess - q.answer) / q.tolerance);
}

/**
 * The first and last position on the slider that score anything, at the slowest: what the
 * reveal shows as "this close would have earned points".
 */
export function scoringSpan(q: SliderQuestion): [number, number] {
  const n = Math.round((q.max - q.min) / q.step);
  const ok: number[] = [];
  for (let i = 0; i <= n; i++) {
    const v = Number((q.min + i * q.step).toFixed(4));
    if (scoreSlider(q, v, QUESTION_MS).points > 0) ok.push(v);
  }
  return ok.length ? [ok[0], ok[ok.length - 1]] : [q.answer, q.answer];
}

export function scoreSlider(q: SliderQuestion, guess: number | null, elapsedMs: number): Outcome {
  if (guess === null) return { grade: 'miss', points: 0 };
  const c = closeness(q, guess);
  const points = Math.round(c * (BASE_POINTS + TIME_POINTS * timeFraction(elapsedMs)));
  return { grade: c >= 0.8 ? 'hit' : c >= 0.4 ? 'near' : 'miss', points };
}

// ── question shapes ──────────────────────────────────────────────────────────

export type Category = 'talous' | 'asuminen' | 'ihmiset' | 'palvelut' | 'luonto' | 'maantieto' | 'historia' | 'sekalainen';

/** A place the map marks for a question. `tag` is the option letter it answers to. */
export interface MapPoint {
  pno?: string;
  /** A whole seutukunta, by its region id. */
  region?: string;
  lon: number;
  lat: number;
  tag?: string;
  label: string;
}

export interface Term {
  /** The stem as it appears in the prompt; the word containing it becomes the button. */
  word: string;
  text: string;
}

interface QuestionBase {
  id: string;
  category: Category;
  prompt: string;
  points: MapPoint[];
  /** The map would give the answer away: draw it only once the question is answered. */
  mapAfter: boolean;
  /** Frame the area close up (an outline to recognise), not the region around it. */
  frame?: 'close';
  explain: string;
  source: string;
  /** A term in the prompt that not everyone knows ("pientalo"): tapping it explains it. */
  term?: Term;
  /** Data questions: which figure decides the answer, and which end of it wins (tests read it). */
  check?: { key: string; want: 'max' | 'min' };
}

export interface ChoiceQuestion extends QuestionBase {
  kind: 'choice';
  options: string[];
  correct: number;
  /** Option letters on the map (A–D) when the options are places. */
  tagged: boolean;
}

export interface CompareQuestion extends QuestionBase {
  kind: 'compare';
  options: [string, string];
  correct: 0 | 1;
}

export interface SliderQuestion extends QuestionBase {
  kind: 'slider';
  min: number;
  max: number;
  step: number;
  answer: number;
  unit: string;
  decimals: number;
  scoring: 'ratio' | 'abs';
  /** Ratio: a guess off by this factor scores 0. Abs: off by this many units. */
  tolerance: number;
  /** A year question: 1 = a plain year, 10 = a decade ("1820-luku"), 100 = a century ("1200-luku"). */
  yearStep?: 1 | 10 | 100;
}

export type Question = ChoiceQuestion | CompareQuestion | SliderQuestion;

// ── randomness ───────────────────────────────────────────────────────────────

export type Rng = () => number;

/** mulberry32: small, fast, and good enough to deal quiz questions. */
export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** The daily quiz's seed: the same nine questions for everybody on a Finnish calendar day. */
export function dailyKey(now = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Helsinki', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export const dailySeed = (day: string) => hashSeed(`naapurustovisa:${day}`);

const pick = <T>(rng: Rng, arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];

function shuffle<T>(rng: Rng, arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Population-weighted draw: a place people have heard of turns up more often than a
 * village of 300, without the villages vanishing altogether.
 */
function drawArea(rng: Rng, pool: QuizArea[], weights: number[], total: number): QuizArea {
  let r = rng() * total;
  for (let i = 0; i < pool.length; i++) {
    r -= weights[i];
    if (r <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

// ── formatting ───────────────────────────────────────────────────────────────

export function formatNumber(L: Loc, v: number, decimals = 0): string {
  return new Intl.NumberFormat(NUMBER_LOCALE[L.lang], { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(v);
}

/** A value with its unit; `unit: 'years'` is the localized age unit, a `yearStep` a year or period. */
export function formatValue(L: Loc, v: number, unit: string, decimals: number, yearStep?: 1 | 10 | 100): string {
  if (yearStep) return yearStep === 1 ? String(Math.round(v)) : tr(L, 'year.period', { y: Math.round(v) });
  const n = formatNumber(L, v, decimals);
  if (!unit) return n;
  if (unit === '%') return L.lang === 'en' ? `${n}%` : `${n} %`;
  if (unit.startsWith('/')) return `${n}${unit}`;
  return `${n} ${unit === 'years' ? tr(L, 'unit.years') : unit}`;
}

/** "Wednesday's" date the way each language writes it: 20.12.2026, 20/12/2026, 2026-12-20. */
export function formatDay(L: Loc, day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Intl.DateTimeFormat(NUMBER_LOCALE[L.lang], { timeZone: 'UTC', day: 'numeric', month: 'numeric', year: 'numeric' })
    .format(new Date(Date.UTC(y, m - 1, d)));
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ── metrics ──────────────────────────────────────────────────────────────────

/**
 * A figure the generator asks about. Its words are `metric.<key>.more/less` (which of
 * two), `.most/.least` (which of four), `.value` (one area, `{area}`) and `.noun`.
 */
interface Metric {
  key: string;
  category: Category;
  unit: string;
  decimals: number;
  /** Locale key of the source line. */
  source: string;
  /** Smallest gap between two areas worth asking about, in the metric's units. */
  gap: number;
  /** Distractor spacing for value questions: ratio (×) or absolute units. */
  spread: { mode: 'ratio' | 'abs'; step: number };
  slider?: { min: number; max: number; step: number; scoring: 'ratio' | 'abs'; tolerance: number };
  /** A figure nobody can name outright (a density, a change): asked only as which-of. */
  noValue?: boolean;
  lo?: number;
  hi?: number;
}

export const METRICS: Metric[] = [
  {
    key: 'income', category: 'talous', unit: '€', decimals: 0, source: 'src.paavo',
    gap: 3000, spread: { mode: 'ratio', step: 0.2 },
    slider: { min: 10000, max: 60000, step: 500, scoring: 'ratio', tolerance: 0.5 },
  },
  {
    key: 'price', category: 'asuminen', unit: '€/m²', decimals: 0, source: 'src.prices',
    gap: 600, spread: { mode: 'ratio', step: 0.25 },
    slider: { min: 500, max: 10000, step: 100, scoring: 'ratio', tolerance: 0.6 },
  },
  {
    key: 'age', category: 'ihmiset', unit: 'years', decimals: 0, source: 'src.paavo',
    gap: 5, spread: { mode: 'abs', step: 6 },
    slider: { min: 20, max: 65, step: 1, scoring: 'abs', tolerance: 12 }, lo: 15, hi: 80,
  },
  {
    key: 'unemp', category: 'talous', unit: '%', decimals: 1, source: 'src.paavo',
    gap: 3, spread: { mode: 'abs', step: 4 },
    slider: { min: 0, max: 30, step: 0.5, scoring: 'abs', tolerance: 8 }, lo: 0, hi: 60,
  },
  {
    key: 'edu', category: 'ihmiset', unit: '%', decimals: 1, source: 'src.paavo',
    gap: 8, spread: { mode: 'abs', step: 10 },
    slider: { min: 0, max: 80, step: 1, scoring: 'abs', tolerance: 20 }, lo: 0, hi: 100,
  },
  {
    key: 'foreign', category: 'ihmiset', unit: '%', decimals: 1, source: 'src.paavo',
    gap: 5, spread: { mode: 'abs', step: 6 },
    slider: { min: 0, max: 50, step: 1, scoring: 'abs', tolerance: 12 }, lo: 0, hi: 100,
  },
  {
    key: 'canopy', category: 'luonto', unit: '%', decimals: 1, source: 'src.tcd',
    gap: 10, spread: { mode: 'abs', step: 12 },
    slider: { min: 0, max: 90, step: 1, scoring: 'abs', tolerance: 25 }, lo: 0, hi: 100,
  },
  {
    key: 'detached', category: 'asuminen', unit: '%', decimals: 1, source: 'src.paavo',
    gap: 15, spread: { mode: 'abs', step: 15 },
    slider: { min: 0, max: 100, step: 1, scoring: 'abs', tolerance: 30 }, lo: 0, hi: 100,
  },
  {
    key: 'owner', category: 'asuminen', unit: '%', decimals: 1, source: 'src.paavo',
    gap: 12, spread: { mode: 'abs', step: 12 }, lo: 0, hi: 100,
  },
  {
    key: 'families', category: 'ihmiset', unit: '%', decimals: 1, source: 'src.paavo',
    gap: 6, spread: { mode: 'abs', step: 7 }, lo: 0, hi: 100,
  },
  {
    key: 'single', category: 'ihmiset', unit: '%', decimals: 1, source: 'src.statfi',
    gap: 8, spread: { mode: 'abs', step: 9 }, lo: 0, hi: 100,
  },
  {
    key: 'pension', category: 'ihmiset', unit: '%', decimals: 1, source: 'src.paavo',
    gap: 6, spread: { mode: 'abs', step: 7 },
    slider: { min: 0, max: 60, step: 1, scoring: 'abs', tolerance: 14 }, lo: 0, hi: 100,
  },
  {
    key: 'pop', category: 'ihmiset', unit: '', decimals: 0, source: 'src.paavo',
    gap: 1500, spread: { mode: 'ratio', step: 0.45 },
  },
  {
    key: 'jobs', category: 'talous', unit: '', decimals: 0, source: 'src.paavo',
    gap: 1500, spread: { mode: 'ratio', step: 0.5 },
  },
  {
    key: 'restaurants', category: 'palvelut', unit: '', decimals: 0, source: 'src.osm',
    gap: 10, spread: { mode: 'ratio', step: 0.5 },
  },
  {
    key: 'groceries', category: 'palvelut', unit: '', decimals: 0, source: 'src.osm',
    gap: 3, spread: { mode: 'ratio', step: 0.5 },
  },
  {
    key: 'schools', category: 'palvelut', unit: '', decimals: 0, source: 'src.oph',
    gap: 2, spread: { mode: 'abs', step: 1 }, lo: 0,
  },
  {
    key: 'daycares', category: 'palvelut', unit: '', decimals: 0, source: 'src.varda',
    gap: 3, spread: { mode: 'abs', step: 2 }, lo: 0,
  },
  {
    key: 'health', category: 'palvelut', unit: '', decimals: 0, source: 'src.osm',
    gap: 2, spread: { mode: 'abs', step: 1 }, lo: 0, noValue: true,
  },
  {
    key: 'transit', category: 'palvelut', unit: '/km²', decimals: 1, source: 'src.digiroad',
    gap: 3, spread: { mode: 'ratio', step: 0.5 }, noValue: true,
  },
  {
    key: 'hhsize', category: 'asuminen', unit: '', decimals: 2, source: 'src.paavo',
    gap: 0.35, spread: { mode: 'abs', step: 0.3 }, lo: 1, hi: 5,
  },
  {
    key: 'students', category: 'ihmiset', unit: '%', decimals: 1, source: 'src.paavo',
    gap: 6, spread: { mode: 'abs', step: 6 }, lo: 0, hi: 100,
  },
  {
    key: 'growth', category: 'ihmiset', unit: '%', decimals: 1, source: 'src.paavo',
    gap: 8, spread: { mode: 'abs', step: 8 }, noValue: true,
  },
  {
    key: 'density', category: 'maantieto', unit: '/km²', decimals: 0, source: 'src.paavo',
    gap: 300, spread: { mode: 'ratio', step: 0.6 }, noValue: true,
  },
  {
    key: 'water', category: 'luonto', unit: 'm', decimals: 0, source: 'src.water',
    gap: 500, spread: { mode: 'ratio', step: 0.5 },
    slider: { min: 0, max: 5000, step: 50, scoring: 'abs', tolerance: 1500 },
  },
];

const METRIC_BY_KEY = Object.fromEntries(METRICS.map((m) => [m.key, m]));

const num = (a: QuizArea, key: string): number | null => {
  const v = a[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

const LETTERS = ['A', 'B', 'C', 'D'];

/** A metric's explained term, where the locale has one (`metric.<key>.term` + `.term_x`). */
function termOf(L: Loc, m: Metric, prompt?: string): Term | undefined {
  const word = L.s[`metric.${m.key}.term`];
  const text = L.s[`metric.${m.key}.term_x`];
  return word && text && (!prompt || prompt.toLowerCase().includes(word.toLowerCase())) ? { word, text } : undefined;
}

// ── the deck ─────────────────────────────────────────────────────────────────

interface Ctx {
  L: Loc;
  rng: Rng;
  /** The areas questions are drawn from (one region's, when the game is filtered). */
  areas: QuizArea[];
  /** The same before the game's small places were left out. */
  local: QuizArea[];
  /** Every area of the country, for the names and neighbours a question checks against. */
  all: QuizArea[];
  weights: number[];
  total: number;
  byMuni: Map<string, QuizArea[]>;
  /** 0 for the first question, 1 for the last: margins shrink as the game goes on. */
  progress: number;
  usedAreas: Set<string>;
  nameCount: Map<string, number>;
  diff: DifficultySpec;
  /** The smallest place this game names. */
  minPop: number;
  names: RegionNames;
  /** The seutukunnat in play: all of them, or the one the game is about. */
  regions: Region[];
  nation: WideRecord | undefined;
  /** Every seutukunta's figures and the country's, whatever the game is about. */
  wide: Record<string, WideRecord>;
}

function point(ctx: Ctx, a: QuizArea, tag?: string): MapPoint {
  return { pno: a.pno, lon: a.lon, lat: a.lat, label: labelOf(ctx.L, a), tag };
}

function draw(ctx: Ctx, ok: (a: QuizArea) => boolean = () => true): QuizArea | null {
  for (let i = 0; i < 40; i++) {
    const a = drawArea(ctx.rng, ctx.areas, ctx.weights, ctx.total);
    if (!ctx.usedAreas.has(a.pno) && ok(a)) return a;
  }
  return null;
}

/** A second area: half the time from the first one's municipality, which is the hard question. */
function drawPartner(ctx: Ctx, first: QuizArea, ok: (a: QuizArea) => boolean): QuizArea | null {
  const local = ctx.byMuni.get(first.muni) ?? [];
  if (local.length > 3 && ctx.rng() < 0.5) {
    for (let i = 0; i < 25; i++) {
      const b = pick(ctx.rng, local);
      if (b.pno !== first.pno && !ctx.usedAreas.has(b.pno) && ok(b)) return b;
    }
  }
  return draw(ctx, (b) => b.pno !== first.pno && ok(b));
}

/** Required gap, generous early in the game and tighter later. */
const gapFor = (m: Metric, ctx: Ctx) => m.gap * (1.8 - 0.8 * ctx.progress) * ctx.diff.gap;

function compareQ(ctx: Ctx, m: Metric): Question | null {
  const { L } = ctx;
  const has = (x: QuizArea) => num(x, m.key) !== null;
  const a = draw(ctx, has);
  if (!a) return null;
  const va = num(a, m.key)!;
  const g = gapFor(m, ctx);
  const b = drawPartner(ctx, a, (x) => has(x) && Math.abs(num(x, m.key)! - va) >= g && areaLabel(x) !== areaLabel(a));
  if (!b) return null;
  const vb = num(b, m.key)!;
  const more = ctx.rng() < 0.5;
  const correct: 0 | 1 = (more ? va > vb : va < vb) ? 0 : 1;
  const f = (v: number) => formatValue(L, v, m.unit, m.decimals);
  return {
    kind: 'compare', id: `cmp-${m.key}-${a.pno}-${b.pno}`, category: m.category,
    prompt: tr(L, `metric.${m.key}.${more ? 'more' : 'less'}`),
    options: [labelOf(L, a), labelOf(L, b)], correct,
    points: [point(ctx, a, 'A'), point(ctx, b, 'B')], mapAfter: false,
    check: { key: m.key, want: more ? 'max' : 'min' },
    explain: tr(L, 'cmp.x', { noun: capitalize(tr(L, `metric.${m.key}.noun`)), a: labelOf(L, a), va: f(va), b: labelOf(L, b), vb: f(vb) }),
    source: tr(L, m.source),
    term: termOf(L, m),
  };
}

function topQ(ctx: Ctx, m: Metric): Question | null {
  const { L } = ctx;
  const has = (x: QuizArea) => num(x, m.key) !== null;
  const first = draw(ctx, has);
  if (!first) return null;
  const chosen = [first];
  const fresh = (x: QuizArea) => has(x) && !ctx.usedAreas.has(x.pno) && !chosen.some((c) => c.pno === x.pno || areaLabel(c) === areaLabel(x));
  // A third of the time all four are from one municipality: "which of these Espoo areas".
  const local = (ctx.byMuni.get(first.muni) ?? []).filter((x) => x.pno !== first.pno && has(x));
  if (local.length >= 6 && ctx.rng() < 0.35) {
    for (const x of shuffle(ctx.rng, local)) {
      if (chosen.length === 4) break;
      if (fresh(x)) chosen.push(x);
    }
    if (chosen.length < 4) return null;
  } else {
    for (let i = 0; i < 3; i++) {
      const next = drawPartner(ctx, first, fresh);
      if (!next) return null;
      chosen.push(next);
    }
  }
  const most = ctx.rng() < 0.5;
  const sorted = chosen.slice().sort((p, q) => (num(q, m.key)! - num(p, m.key)!) * (most ? 1 : -1));
  if (Math.abs(num(sorted[0], m.key)! - num(sorted[1], m.key)!) < gapFor(m, ctx) * 0.7) return null;
  const order = shuffle(ctx.rng, chosen);
  const f = (v: number) => formatValue(L, v, m.unit, m.decimals);
  return {
    kind: 'choice', id: `top-${m.key}-${order.map((x) => x.pno).join('-')}`, category: m.category,
    prompt: tr(L, `metric.${m.key}.${most ? 'most' : 'least'}`),
    options: order.map((x) => labelOf(L, x)), correct: order.indexOf(sorted[0]), tagged: true,
    points: order.map((x, i) => point(ctx, x, LETTERS[i])), mapAfter: false,
    check: { key: m.key, want: most ? 'max' : 'min' },
    explain: sorted.map((x) => `${labelOf(L, x)} ${f(num(x, m.key)!)}`).join(' · '),
    source: tr(L, m.source),
    term: termOf(L, m),
  };
}

/** Round to a figure a person would say: 2–3 significant digits, or the metric's decimals. */
function roundNice(v: number, m: Metric): number {
  if (m.spread.mode === 'abs') {
    const k = 10 ** m.decimals;
    return Math.round(v * k) / k;
  }
  if (v < 100) return Math.round(v);
  const mag = 10 ** (Math.floor(Math.log10(v)) - 1);
  return Math.round(v / mag) * mag;
}

/**
 * Four figures to choose from, ascending: the true one (as shown) and three around it.
 * How many of them are smaller is drawn first, so the answer is as likely to be the
 * lowest or highest option as a middle one. Near a limit (0 %, 100 %) the spacing tightens
 * to half at most to make room; past that the options go on the side that has it.
 */
function optionValues(ctx: Ctx, m: Metric, truth: number, shown: number): number[] | null {
  const { mode } = m.spread;
  let { step } = m.spread;
  // A count has no upper limit, so its spacing grows with it: one school apart is a fair
  // question about three schools and an impossible one about thirty.
  if (mode === 'abs' && m.hi === undefined) step = Math.max(step, Math.round(truth * 0.25));
  const below = Math.floor(ctx.rng() * 4);
  if (mode === 'abs') {
    const room = Math.min(
      below && m.lo !== undefined ? (truth - m.lo) / (below + 0.2) : step,
      below < 3 && m.hi !== undefined ? (m.hi - truth) / (3.2 - below) : step,
    );
    step = Math.max(step / 2, Math.min(step, room));
  }
  const values: number[] = [shown];
  // Distinctness is decided on the rounded figure, so it does not depend on the language.
  const key = (v: number) => v.toFixed(m.decimals);
  /** Add up to `n` figures on one side of the truth, nearest first. */
  const add = (sign: 1 | -1, n: number) => {
    for (let o = 1; n > 0 && o <= 4 && values.length < 4; o++) {
      const v = roundNice(mode === 'ratio' ? truth * (1 + step) ** (sign * o) : truth + sign * o * step, m);
      if ((m.lo !== undefined && v < m.lo) || (m.hi !== undefined && v > m.hi) || (v <= 0 && mode === 'ratio')) continue;
      if (values.some((x) => key(x) === key(v))) continue;
      values.push(v);
      n--;
    }
  };
  add(-1, below);
  add(1, 3);
  add(-1, 3);
  return values.length < 4 ? null : values.sort((p, q) => p - q);
}

/** A guess further off than this share of the track scores nothing. */
const BLIND_REACH = 0.25;

/** The step that gives a short track some forty stops, never finer than the figure is stated. */
function fineStep(step: number, width: number, decimals: number): number {
  const k = 10 ** decimals;
  const steps = [1, 2, 5, 10].map((d) => (step * k) / d).filter((n) => n >= 1 && Number.isInteger(n));
  return (steps.find((n) => width * k >= n * 40) ?? steps[steps.length - 1]) / k;
}

/**
 * Where a slider starts and ends, so that no spot on it is a good blind guess.
 *
 * Where the answer sits on the track is drawn first, evenly, and the scale is then fitted
 * around it: a track that would run past a limit (0 %, 100 %, this year) is made shorter
 * instead of being pushed along, which used to pile small shares up in its first third.
 * It seldom reaches the limit itself: a track starting at exactly 0 would say "go right".
 * The reach of a scoring guess is capped at BLIND_REACH of the track, so always locking one
 * spot earns about what guessing among four options does. (Decades and centuries keep
 * their own grid's tolerance.) Only the answer right under the untouched knob is redrawn.
 *
 * It takes one number from the game's randomness and draws the rest from its own, so a
 * change here never changes which questions a seed deals.
 */
function placeSlider(ctx: Ctx, q: SliderQuestion, lo: number, hi: number): SliderQuestion {
  const rng = makeRng(Math.floor(ctx.rng() * 2 ** 32));
  const span = q.max - q.min;
  const grid = (q.yearStep ?? 1) > 1;
  const least = grid ? q.tolerance * 2.5 : Math.max(q.yearStep ? 0 : span / 10, 12 / 10 ** q.decimals);
  let out = q;
  for (let i = 0; i < 40; i++) {
    const at = 0.04 + 0.92 * rng();
    const room = Math.min((q.answer - lo) / at, (hi - q.answer) / (1 - at));
    let width = Math.min(span * (0.5 + rng() / 2), room * (0.5 + rng() / 2));
    width = Math.min(hi - lo, Math.max(width, least));
    const step = grid ? q.step : fineStep(q.step, width, q.decimals);
    const on = (v: number) => Number((Math.round(v / step) * step).toFixed(4));
    const n = Math.max(1, Math.round(width / step));
    const min = on(Math.max(lo, Math.min(hi - n * step, q.answer - at * n * step)));
    const max = on(min + n * step);
    if (min > q.answer || max < q.answer) continue;
    const reach = BLIND_REACH * (max - min);
    const tolerance = grid ? q.tolerance : Math.min(q.tolerance, q.scoring === 'ratio' ? reach / q.answer : reach);
    out = { ...q, min, max, step, tolerance: Number(tolerance.toFixed(4)) };
    if (closeness(out, (min + max) / 2) < 0.9) break;
  }
  return out;
}

function valueQ(ctx: Ctx, m: Metric): Question | null {
  const { L } = ctx;
  const a = draw(ctx, (x) => num(x, m.key) !== null && num(x, m.key)! > 0);
  if (!a) return null;
  const truth = num(a, m.key)!;
  const shown = roundNice(truth, m);
  const values = optionValues(ctx, m, truth, shown);
  if (!values) return null;
  const label = labelOf(L, a);
  return {
    kind: 'choice', id: `val-${m.key}-${a.pno}`, category: m.category,
    prompt: tr(L, `metric.${m.key}.value`, { area: label }),
    options: values.map((v) => formatValue(L, v, m.unit, m.decimals)),
    correct: values.indexOf(shown), tagged: false,
    points: [point(ctx, a)], mapAfter: false,
    explain: tr(L, 'val.x', { area: label, noun: tr(L, `metric.${m.key}.noun`), v: formatValue(L, truth, m.unit, m.decimals) }) + besideArea(ctx, m, a),
    source: tr(L, m.source),
    term: termOf(L, m),
  };
}

function sliderQ(ctx: Ctx, m: Metric): Question | null {
  const { L } = ctx;
  const s = m.slider;
  if (!s) return null;
  const a = draw(ctx, (x) => {
    const v = num(x, m.key);
    return v !== null && v >= s.min && v <= s.max;
  });
  if (!a) return null;
  const v = num(a, m.key)!;
  const label = labelOf(L, a);
  return placeSlider(ctx, {
    kind: 'slider', id: `sld-${m.key}-${a.pno}`, category: m.category,
    prompt: tr(L, `metric.${m.key}.value`, { area: label }),
    min: s.min, max: s.max, step: s.step, answer: v, unit: m.unit, decimals: m.decimals,
    scoring: s.scoring, tolerance: s.scoring === 'ratio' ? s.tolerance * ctx.diff.tol : Math.round(s.tolerance * ctx.diff.tol * 100) / 100,
    points: [point(ctx, a)], mapAfter: false,
    explain: tr(L, 'val.x', { area: label, noun: tr(L, `metric.${m.key}.noun`), v: formatValue(L, v, m.unit, m.decimals) }) + besideArea(ctx, m, a),
    source: tr(L, m.source),
    term: termOf(L, m),
  }, 0, m.hi ?? Infinity);
}

const dist2 = (p: { lon: number; lat: number }, q: { lon: number; lat: number }) => {
  const kx = Math.cos((p.lat * Math.PI) / 180);
  return ((p.lon - q.lon) * kx) ** 2 + (p.lat - q.lat) ** 2;
};

/** The name says its own municipality ("Espoon keskus"): no puzzle in asking where it is. */
const namesMuni = (x: QuizArea, muni = x.muni) => x.name.toLowerCase().includes(muni.toLowerCase());

/** "Missä kunnassa sijaitsee Tapanila?" — wrong answers are the nearest other municipalities. */
function muniQ(ctx: Ctx): Question | null {
  const { L } = ctx;
  // A name that recurs elsewhere ("Keskus", "Kirkonkylä") has no single right answer.
  const a = draw(ctx, (x) => !namesMuni(x) && ctx.nameCount.get(x.name) === 1);
  if (!a) return null;
  const nearest = new Map<string, { d: number; area: QuizArea }>();
  for (const x of ctx.areas) {
    if (x.muni === a.muni) continue;
    const d = dist2(a, x);
    const cur = nearest.get(x.muni);
    if (!cur || d < cur.d) nearest.set(x.muni, { d, area: x });
  }
  const close = [...nearest.values()].sort((p, q) => p.d - q.d).slice(0, 6).map((v) => v.area);
  if (close.length < 3) return null;
  const order = shuffle(ctx.rng, [a, ...shuffle(ctx.rng, close).slice(0, 3)]);
  return {
    kind: 'choice', id: `muni-${a.pno}`, category: 'maantieto',
    prompt: tr(L, 'geo.muni.q', { name: nameOf(L, a) }),
    options: order.map((x) => muniOf(L, x)), correct: order.indexOf(a), tagged: false,
    points: [point(ctx, a)], mapAfter: true,
    explain: tr(L, 'geo.muni.x', { name: nameOf(L, a), pno: a.pno, muni: muniOf(L, a) }),
    source: tr(L, 'src.postal'),
  };
}

/** "Mikä alue on postinumero 33100?" — options from the same municipality when it has them. */
function postalQ(ctx: Ctx): Question | null {
  const { L } = ctx;
  const a = draw(ctx, (x) => (ctx.byMuni.get(x.muni)?.length ?? 0) >= 4);
  if (!a) return null;
  const others = shuffle(ctx.rng, (ctx.byMuni.get(a.muni) ?? []).filter((x) => x.pno !== a.pno && x.name !== a.name)).slice(0, 3);
  if (others.length < 3) return null;
  const order = shuffle(ctx.rng, [a, ...others]);
  return {
    kind: 'choice', id: `pno-${a.pno}`, category: 'maantieto',
    prompt: tr(L, 'geo.pno.q', { pno: a.pno }),
    options: order.map((x) => labelOf(L, x)), correct: order.indexOf(a), tagged: true,
    points: order.map((x, i) => point(ctx, x, LETTERS[i])), mapAfter: true,
    explain: tr(L, 'geo.pno.x', {
      pno: a.pno, area: labelOf(L, a),
      others: order.filter((x) => x !== a).map((x) => `${x.pno} ${nameOf(L, x)}`).join(', '),
    }),
    source: tr(L, 'src.postal'),
  };
}

const DIRECTIONS = [
  { id: 'n', key: 'lat', sign: 1 },
  { id: 's', key: 'lat', sign: -1 },
  { id: 'e', key: 'lon', sign: 1 },
  { id: 'w', key: 'lon', sign: -1 },
] as const;

function compassQ(ctx: Ctx): Question | null {
  const { L } = ctx;
  const dir = pick(ctx.rng, DIRECTIONS);
  const chosen: QuizArea[] = [];
  for (let i = 0; i < 4; i++) {
    const x = draw(ctx, (c) => !chosen.some((y) => y.muni === c.muni));
    if (!x) return null;
    chosen.push(x);
  }
  const sorted = chosen.slice().sort((p, q) => (q[dir.key] - p[dir.key]) * dir.sign);
  if (Math.abs(sorted[0][dir.key] - sorted[1][dir.key]) < 0.25) return null;
  return {
    kind: 'choice', id: `dir-${dir.id}-${chosen.map((x) => x.pno).join('-')}`, category: 'maantieto',
    prompt: tr(L, `geo.dir.${dir.id}`),
    options: chosen.map((x) => labelOf(L, x)), correct: chosen.indexOf(sorted[0]), tagged: true,
    points: chosen.map((x, i) => point(ctx, x, LETTERS[i])), mapAfter: true,
    explain: tr(L, 'geo.dir.x', { list: sorted.map((x) => labelOf(L, x)).join(' → ') }),
    source: tr(L, 'src.postal'),
  };
}

function sizeQ(ctx: Ctx): Question | null {
  const { L } = ctx;
  const chosen: QuizArea[] = [];
  for (let i = 0; i < 4; i++) {
    const x = draw(ctx, (c) => c.km2 !== null && !chosen.some((y) => y.muni === c.muni));
    if (!x) return null;
    chosen.push(x);
  }
  const sorted = chosen.slice().sort((p, q) => (q.km2 ?? 0) - (p.km2 ?? 0));
  if ((sorted[0].km2 ?? 0) < (sorted[1].km2 ?? 0) * 1.4) return null;
  return {
    kind: 'choice', id: `km2-${chosen.map((x) => x.pno).join('-')}`, category: 'maantieto',
    prompt: tr(L, 'geo.km2.q'),
    options: chosen.map((x) => labelOf(L, x)), correct: chosen.indexOf(sorted[0]), tagged: true,
    points: chosen.map((x, i) => point(ctx, x, LETTERS[i])), mapAfter: true,
    explain: sorted.map((x) => `${labelOf(L, x)} ${formatNumber(L, x.km2 ?? 0, 1)} km²`).join(' · '),
    source: tr(L, 'src.postal'),
  };
}

/** Percentage points between two tax rates worth asking about. */
const TAX_GAP = 1;

/**
 * Municipal income tax is a municipality's own figure, so this asks about municipalities:
 * any of them, the small ones a normal game's areas leave out included. The populous ones
 * come up more often, as with areas. The daily quiz spaces these out (build_quiz_daily.mjs).
 */
function taxQ(ctx: Ctx): Question | null {
  const { L } = ctx;
  // Each municipality once, standing at its most populous area.
  const munis = new Map<string, { at: QuizArea; pop: number }>();
  for (const x of ctx.local) {
    if (num(x, 'tax') === null) continue;
    const m = munis.get(x.muni);
    if (!m) munis.set(x.muni, { at: x, pop: x.pop });
    else {
      m.pop += x.pop;
      if (x.pop > m.at.pop) m.at = x;
    }
  }
  const dealt = [...munis.values()]
    .map(({ at, pop }) => ({ at, k: ctx.rng() ** (1 / pop ** ctx.diff.weightExp) }))
    .sort((p, q) => q.k - p.k)
    .map((p) => p.at);
  const a = dealt[0];
  if (!a) return null;
  const ta = num(a, 'tax')!;
  const gap = TAX_GAP * Math.max(1, ctx.diff.gap);
  const b = dealt.find((x) => Math.abs(num(x, 'tax')! - ta) >= gap - 1e-9);
  if (!b) return null;
  const tb = num(b, 'tax')!;
  const more = ctx.rng() < 0.5;
  const correct: 0 | 1 = (more ? ta > tb : ta < tb) ? 0 : 1;
  const f = (v: number) => formatValue(L, v, '%', 2);
  return {
    kind: 'compare', id: `tax-${a.muni}-${b.muni}`, category: 'talous',
    prompt: tr(L, more ? 'geo.tax.more' : 'geo.tax.less'),
    options: [muniOf(L, a), muniOf(L, b)], correct,
    points: [{ lon: a.lon, lat: a.lat, label: muniOf(L, a), tag: 'A' }, { lon: b.lon, lat: b.lat, label: muniOf(L, b), tag: 'B' }],
    mapAfter: false,
    explain: tr(L, 'geo.tax.x', { a: muniOf(L, a), ta: f(ta), b: muniOf(L, b), tb: f(tb) }),
    source: tr(L, 'src.tax'),
  };
}

/**
 * "Mikä näistä alueista ei sijaitse kunnassa Espoo?" — three of the municipality's own
 * areas and one from a neighbouring municipality, named without their municipality (the
 * label would give it away). The odd one out is a real place near by, never an invented
 * name, and never one whose name also turns up in the municipality asked about.
 */
function oddQ(ctx: Ctx): Question | null {
  const { L } = ctx;
  const plain = (x: QuizArea) => !namesMuni(x) && !(x.name_sv && x.muni_sv && x.name_sv.toLowerCase().includes(x.muni_sv.toLowerCase()));
  const a = draw(ctx, (x) => plain(x) && (ctx.byMuni.get(x.muni)?.length ?? 0) >= 4);
  if (!a) return null;
  const muni = a.muni;
  const home = ctx.all.filter((x) => x.muni === muni);
  const homeNames = new Set(home.flatMap((x) => [x.name.toLowerCase(), (x.name_sv ?? x.name).toLowerCase()]));
  const mates = shuffle(ctx.rng, (ctx.byMuni.get(muni) ?? []).filter((x) => x.pno !== a.pno && plain(x) && !ctx.usedAreas.has(x.pno)));
  const chosen = [a];
  for (const x of mates) {
    if (chosen.length === 3) break;
    if (chosen.some((c) => c.name === x.name || (c.name_sv ?? c.name) === (x.name_sv ?? x.name))) continue;
    chosen.push(x);
  }
  if (chosen.length < 3) return null;
  const centre = {
    lon: chosen.reduce((s, x) => s + x.lon, 0) / 3,
    lat: chosen.reduce((s, x) => s + x.lat, 0) / 3,
  };
  const strangers = ctx.all
    .filter((x) => x.pop >= ctx.minPop && x.muni !== muni && plain(x) && !namesMuni(x, muni) && !ctx.usedAreas.has(x.pno)
      && ctx.nameCount.get(x.name) === 1 // "Kirkonkylä" is in a dozen municipalities
      && !homeNames.has(x.name.toLowerCase()) && !homeNames.has((x.name_sv ?? x.name).toLowerCase()))
    .sort((p, q) => dist2(centre, p) - dist2(centre, q))
    .slice(0, 8);
  if (strangers.length < 3) return null;
  const odd = pick(ctx.rng, strangers);
  const order = shuffle(ctx.rng, [...chosen, odd]);
  return {
    kind: 'choice', id: `odd-${order.map((x) => x.pno).join('-')}`, category: 'maantieto',
    prompt: tr(L, 'geo.odd.q', { muni: muniOf(L, a) }),
    options: order.map((x) => nameOf(L, x)), correct: order.indexOf(odd), tagged: true,
    points: order.map((x, i) => point(ctx, x, LETTERS[i])), mapAfter: true,
    explain: tr(L, 'geo.odd.x', {
      odd: nameOf(L, odd), oddMuni: muniOf(L, odd), muni: muniOf(L, a),
      rest: chosen.map((x) => nameOf(L, x)).join(', '),
    }),
    source: tr(L, 'src.postal'),
  };
}

/** Distinct in Finnish and in Swedish: options are bare names, in either language. */
function distinctNames(list: QuizArea[]): boolean {
  const fi = new Set(list.map((x) => x.name));
  const sv = new Set(list.map((x) => x.name_sv ?? x.name));
  return fi.size === list.length && sv.size === list.length;
}

/**
 * "Mikä Espoon alue on merkitty karttaan?" — the map shows one area's outline; the
 * options are four areas of the same municipality, by name.
 */
function shapeQ(ctx: Ctx): Question | null {
  const { L } = ctx;
  const a = draw(ctx, (x) => !namesMuni(x) && (ctx.byMuni.get(x.muni)?.length ?? 0) >= 5);
  if (!a) return null;
  const others = shuffle(ctx.rng, (ctx.byMuni.get(a.muni) ?? []).filter((x) => x.pno !== a.pno && !namesMuni(x)));
  const chosen = [a];
  for (const x of others) {
    if (chosen.length === 4) break;
    if (distinctNames([...chosen, x])) chosen.push(x);
  }
  if (chosen.length < 4) return null;
  const order = shuffle(ctx.rng, chosen);
  return {
    kind: 'choice', id: `shape-${a.pno}`, category: 'maantieto',
    prompt: tr(L, 'geo.shape.q', { muni: muniOf(L, a) }),
    options: order.map((x) => nameOf(L, x)), correct: order.indexOf(a), tagged: false,
    points: [point(ctx, a)], mapAfter: false, frame: 'close',
    explain: tr(L, 'geo.shape.x', { area: labelOf(L, a), pno: a.pno }),
    source: tr(L, 'src.postal'),
  };
}

/** Kilometres between two centroids, near enough for a quiz (equirectangular). */
export const kmBetween = (p: { lon: number; lat: number }, q: { lon: number; lat: number }) => Math.sqrt(dist2(p, q)) * 111.2;

/** "Mikä näistä alueista on lähimpänä Tapanilaa?" — four areas from its surroundings. */
function closestQ(ctx: Ctx): Question | null {
  const { L } = ctx;
  const a = draw(ctx, (x) => ctx.nameCount.get(x.name) === 1);
  if (!a) return null;
  const around = ctx.areas
    .filter((x) => x.pno !== a.pno && !ctx.usedAreas.has(x.pno) && areaLabel(x) !== areaLabel(a))
    .sort((p, q) => dist2(a, p) - dist2(a, q))
    .slice(0, 40);
  const chosen: QuizArea[] = [];
  for (const x of shuffle(ctx.rng, around)) {
    if (chosen.length === 4) break;
    if (!chosen.some((c) => areaLabel(c) === areaLabel(x))) chosen.push(x);
  }
  if (chosen.length < 4) return null;
  const sorted = chosen.slice().sort((p, q) => dist2(a, p) - dist2(a, q));
  // The nearest must be clearly nearest, by centroid.
  if (kmBetween(a, sorted[0]) > kmBetween(a, sorted[1]) * 0.7) return null;
  return {
    kind: 'choice', id: `near-${a.pno}-${chosen.map((x) => x.pno).join('-')}`, category: 'maantieto',
    prompt: tr(L, 'geo.near.q', { area: labelOf(L, a) }),
    options: chosen.map((x) => labelOf(L, x)), correct: chosen.indexOf(sorted[0]), tagged: true,
    points: [point(ctx, a), ...chosen.map((x, i) => point(ctx, x, LETTERS[i]))], mapAfter: true,
    explain: tr(L, 'geo.near.x', {
      list: sorted.map((x) => `${labelOf(L, x)} ${formatNumber(L, kmBetween(a, x), 0)} km`).join(' · '),
    }),
    source: tr(L, 'src.postal'),
  };
}

// ── seutukunnat and all of Finland ───────────────────────────────────────────

/**
 * What is asked about a whole seutukunta or the country, with the gap worth asking
 * about there: regions sit far closer together than postal areas, so the areas' own gaps
 * would leave nothing to ask. `rel` gaps are a ratio (0.3 = 30 % more). `nation: false`
 * leaves out the country's own figure, `vs` allows "above or below Finland's".
 * Which figures qualify is decided in scripts/build_quiz_data.mjs (WIDE_FIELDS).
 */
const WIDE: Record<string, { gap: number; rel?: true; nation?: false; vs?: true }> = {
  income: { gap: 1500, nation: false, vs: true },
  age: { gap: 2, vs: true },
  unemp: { gap: 2, vs: true },
  edu: { gap: 4, vs: true },
  foreign: { gap: 2.5, vs: true },
  detached: { gap: 9, vs: true },
  owner: { gap: 5, vs: true },
  families: { gap: 2.5, vs: true },
  single: { gap: 3, vs: true },
  pension: { gap: 4, vs: true },
  students: { gap: 1.5, vs: true },
  water: { gap: 200, vs: true },
  pop: { gap: 0.3, rel: true },
  jobs: { gap: 0.3, rel: true },
  restaurants: { gap: 0.3, rel: true },
  groceries: { gap: 0.3, rel: true },
  schools: { gap: 0.3, rel: true },
  density: { gap: 0.4, rel: true, nation: false },
  km2: { gap: 0.3, rel: true },
};

export const WIDE_METRICS: Metric[] = [
  ...METRICS.filter((m) => WIDE[m.key]).map((m) => (m.key === 'age' || m.key === 'density' ? { ...m, decimals: 1 }
    : m.key === 'foreign' ? { ...m, source: 'src.statfi' }
      // A region's schools run to dozens and the country's to thousands: spaced by ratio.
      : m.key === 'schools' ? { ...m, spread: { mode: 'ratio' as const, step: 0.4 } } : m)),
  { key: 'km2', category: 'maantieto', unit: 'km²', decimals: 0, source: 'src.postal', gap: 0, spread: { mode: 'ratio', step: 0.4 } },
];

const LANG_INDEX: Record<QuizLang, 0 | 1 | 2> = { fi: 0, en: 1, sv: 2 };
/** The country's record in the wide table. */
const NATION = 'fi';

/** A seutukunta in play: its id and its figures. */
interface Region { id: string; r: WideRecord }

const regionLabel = (ctx: Ctx, id: string) => ctx.names[id][LANG_INDEX[ctx.L.lang]];
const regionPoint = (ctx: Ctx, x: Region, tag?: string): MapPoint => ({ region: x.id, lon: x.r.lon, lat: x.r.lat, label: regionLabel(ctx, x.id), tag });

/** Regions in random order, the populous ones tending to come first (as with areas). */
function dealRegions(ctx: Ctx): Region[] {
  return ctx.regions
    .filter((x) => !ctx.usedAreas.has(x.id))
    .map((x) => ({ x, k: ctx.rng() ** (1 / (x.r.pop ?? 1) ** ctx.diff.weightExp) }))
    .sort((p, q) => q.k - p.k)
    .map((p) => p.x);
}

/** Whether two wide figures are far enough apart to ask which is larger. */
function apart(ctx: Ctx, m: Metric, a: number, b: number): boolean {
  const w = WIDE[m.key];
  const g = w.gap * (1.8 - 0.8 * ctx.progress) * ctx.diff.gap;
  return w.rel ? Math.max(a, b) >= Math.min(a, b) * (1 + g) : Math.abs(a - b) >= g;
}

/** How the wide income figure is made, where one is stated. */
const wideNote = (L: Loc, m: Metric) => (m.key === 'income' ? ` ${tr(L, 'wide.income')}` : '');

/** Which of two, or of four, seutukunnat. */
function regionPickQ(ctx: Ctx, m: Metric, n: 2 | 4): Question | null {
  const { L } = ctx;
  const chosen = dealRegions(ctx).slice(0, n);
  if (chosen.length < n) return null;
  const v = (x: Region) => x.r[m.key]!;
  const most = ctx.rng() < 0.5;
  const sorted = chosen.slice().sort((p, q) => (v(q) - v(p)) * (most ? 1 : -1));
  if (!apart(ctx, m, v(sorted[0]), v(sorted[1]))) return null;
  const f = (x: Region) => formatValue(L, v(x), m.unit, m.decimals);
  const prompt = tr(L, `region.${m.key}.${n === 2 ? (most ? 'more' : 'less') : most ? 'most' : 'least'}`);
  const correct = chosen.indexOf(sorted[0]);
  const names = chosen.map((x) => regionLabel(ctx, x.id));
  const base = {
    category: m.category, prompt,
    points: chosen.map((x, i) => regionPoint(ctx, x, LETTERS[i])), mapAfter: m.key === 'km2',
    check: { key: m.key, want: most ? 'max' : 'min' } as const,
    explain: `${capitalize(tr(L, `metric.${m.key}.noun`))}: ${sorted.map((x) => `${regionLabel(ctx, x.id)} ${f(x)}`).join(' · ')}.${besideWide(ctx, m.key)}${wideNote(L, m)}`,
    source: tr(L, m.source), term: termOf(L, m, prompt),
  };
  const ids = chosen.map((x) => x.id).join('-');
  return n === 2
    ? { ...base, kind: 'compare', id: `rcmp-${m.key}-${ids}`, options: [names[0], names[1]], correct: correct as 0 | 1 }
    : { ...base, kind: 'choice', id: `rtop-${m.key}-${ids}`, options: names, correct, tagged: true };
}

/** One figure of a seutukunta or of all of Finland: four options, or a slider where that is fair. */
function wideValueQ(ctx: Ctx, m: Metric, nation: boolean, slider: boolean): Question | null {
  const { L } = ctx;
  if (m.noValue || (nation && WIDE[m.key].nation === false)) return null;
  const x = nation ? { id: NATION, r: ctx.nation! } : dealRegions(ctx)[0];
  if (!x) return null;
  const truth = x.r[m.key]!;
  const area = nation ? tr(L, 'region_all') : regionLabel(ctx, x.id);
  const prompt = nation ? tr(L, `nation.${m.key}`) : tr(L, `region.${m.key}.value`, { area });
  const shown = roundNice(truth, m);
  // A count for the whole country is stated as roughly as the question's options state it.
  const stated = nation && m.spread.mode === 'ratio' && shown !== truth
    ? tr(L, 'approx', { v: formatValue(L, shown, m.unit, m.decimals) }) : formatValue(L, truth, m.unit, m.decimals);
  const base = {
    category: m.category, prompt, points: nation ? [] : [regionPoint(ctx, x)], mapAfter: false,
    explain: tr(L, 'val.x', { area, noun: tr(L, `metric.${m.key}.noun`), v: stated }) + besideRegion(ctx, m, x, nation) + wideNote(L, m),
    source: tr(L, m.source), term: termOf(L, m, prompt),
  };
  const s = m.slider;
  if (slider && s && truth >= s.min && truth <= s.max) {
    // Averages of whole regions vary less than areas do, so a guess has to be closer.
    return placeSlider(ctx, {
      ...base, kind: 'slider', id: `${nation ? 'n' : 'r'}sld-${m.key}-${x.id}`,
      min: s.min, max: s.max, step: s.step, answer: truth, unit: m.unit, decimals: m.decimals,
      scoring: s.scoring, tolerance: Math.round(s.tolerance * 0.6 * ctx.diff.tol * 100) / 100,
    }, 0, m.hi ?? Infinity);
  }
  const values = optionValues(ctx, m, truth, shown);
  if (!values) return null;
  return {
    ...base, kind: 'choice', id: `${nation ? 'n' : 'r'}val-${m.key}-${x.id}`,
    options: values.map((v) => formatValue(L, v, m.unit, m.decimals)), correct: values.indexOf(shown), tagged: false,
  };
}

/** "Onko työttömyysaste seutukunnassa Kajaanin seutu suurempi vai pienempi kuin koko Suomessa?" */
function versusFinlandQ(ctx: Ctx, m: Metric, ofArea: boolean): Question | null {
  const { L } = ctx;
  // An area's own foreign-language figure is another statistic than the country's.
  if (!WIDE[m.key].vs || (ofArea && m.key === 'foreign')) return null;
  const fin = ctx.nation![m.key]!;
  const a = ofArea ? draw(ctx, (c) => num(c, m.key) !== null && Math.abs(num(c, m.key)! - fin) >= gapFor(m, ctx)) : null;
  const x = ofArea ? null : dealRegions(ctx).find((c) => apart(ctx, m, c.r[m.key]!, fin));
  if (!a && !x) return null;
  const v = a ? num(a, m.key)! : x!.r[m.key]!;
  const area = a ? labelOf(L, a) : regionLabel(ctx, x!.id);
  const noun = tr(L, `metric.${m.key}.noun`);
  const prompt = tr(L, a ? 'vs.area' : 'vs.region', { area, noun, Noun: capitalize(noun) });
  const f = (n: number) => formatValue(L, n, m.unit, m.decimals);
  return {
    kind: 'compare', id: `vs-${m.key}-${a ? a.pno : x!.id}`, category: m.category, prompt,
    options: [tr(L, 'vs.above'), tr(L, 'vs.below')], correct: v > fin ? 0 : 1,
    points: [a ? point(ctx, a) : regionPoint(ctx, x!)], mapAfter: false,
    explain: tr(L, 'cmp.x', { noun: capitalize(noun), a: area, va: f(v), b: tr(L, 'region_all'), vb: f(fin) }) + wideNote(L, m),
    source: tr(L, m.source), term: termOf(L, m, prompt),
  };
}

// ── what an answer means ─────────────────────────────────────────────────────

/**
 * A lone figure says little ("5.1 %: is that a lot?"), so the explanation sets it beside
 * others. No randomness here: the wording of an answer must not change which game is dealt.
 */

/** " For comparison: Helsinki sub-region 43.4 % · All of Finland 35.8 %." — averages and shares only. */
function besideWide(ctx: Ctx, key: string, region?: string | null): string {
  const m = WIDE_METRICS.find((x) => x.key === key);
  if (!m || !WIDE[key].vs || !ctx.nation) return '';
  const { L } = ctx;
  const f = (r: WideRecord) => formatValue(L, r[key]!, m.unit, m.decimals);
  const home = region ? ctx.wide[region] : undefined;
  const list = [...(home ? [`${regionLabel(ctx, region!)} ${f(home)}`] : []), `${tr(L, 'region_all')} ${f(ctx.nation)}`];
  return ` ${tr(L, 'ctx.wide', { list: list.join(' · ') })}`;
}

/** One area's figure: beside its region's and Finland's, or placed among all the areas. */
function besideArea(ctx: Ctx, m: Metric, a: QuizArea): string {
  // An area's own foreign-language figure is another statistic than the region's and the country's.
  const wide = m.key === 'foreign' ? '' : besideWide(ctx, m.key, a.region);
  if (wide) return wide + wideNote(ctx.L, m);
  const v = num(a, m.key)!;
  let n = 0;
  let lower = 0;
  let higher = 0;
  for (const x of ctx.all) {
    const o = num(x, m.key);
    if (o === null || x === a) continue;
    n++;
    if (o < v) lower++;
    else if (o > v) higher++;
  }
  return ` ${tr(ctx.L, lower >= higher ? 'ctx.above' : 'ctx.below', { pct: Math.floor((100 * Math.max(lower, higher)) / n) })}`;
}

/** A region's figure beside Finland's, or its place among the regions; Finland's beside the extremes. */
function besideRegion(ctx: Ctx, m: Metric, x: Region, nation: boolean): string {
  const { L } = ctx;
  const beside = nation ? '' : besideWide(ctx, m.key);
  if (beside) return beside;
  const all = Object.keys(ctx.names).filter((id) => ctx.wide[id]).sort((p, q) => ctx.wide[q][m.key]! - ctx.wide[p][m.key]!);
  if (!nation) return ` ${tr(L, 'ctx.rank', { r: 1 + all.filter((id) => ctx.wide[id][m.key]! > x.r[m.key]!).length, n: all.length })}`;
  const say = (id: string) => `${regionLabel(ctx, id)} ${formatValue(L, ctx.wide[id][m.key]!, m.unit, m.decimals)}`;
  return ` ${tr(L, 'ctx.range', { a: say(all[0]), b: say(all[all.length - 1]) })}`;
}

type WideForm = 'cmp' | 'top' | 'nation' | 'region' | 'vs' | 'vsArea';
const WIDE_FORMS: WideForm[] = ['cmp', 'cmp', 'top', 'top', 'nation', 'region', 'vs', 'vsArea'];
/** A game about one region asks how it stands, not how other regions compare. */
const LOCAL_FORMS: WideForm[] = ['vs', 'vsArea', 'region'];

function wideQ(ctx: Ctx, m: Metric, slider: boolean): Question | null {
  const form = pick(ctx.rng, ctx.regions.length > 1 ? WIDE_FORMS : LOCAL_FORMS);
  if (form === 'cmp' || form === 'top') return regionPickQ(ctx, m, form === 'cmp' ? 2 : 4);
  if (form === 'vs' || form === 'vsArea') return versusFinlandQ(ctx, m, form === 'vsArea');
  return wideValueQ(ctx, m, form === 'nation', slider && ctx.rng() < 0.5);
}

/** "Mihin seutukuntaan kuuluu kunta Sotkamo?" — the wrong answers are the nearest other ones. */
function regionOfQ(ctx: Ctx): Question | null {
  const { L } = ctx;
  if (ctx.regions.length < 4) return null;
  // "Kotka" is no puzzle when an option reads "Kotkan seutu", in any of the languages.
  const says = (id: string, muni: string) => ctx.names[id].some((n) => n.toLowerCase().includes(muni.toLowerCase().slice(0, 4)));
  const a = draw(ctx, (x) => !!x.region && !!ctx.names[x.region] && !says(x.region, x.muni) && !says(x.region, x.muni_sv ?? x.muni));
  if (!a) return null;
  const home = ctx.regions.find((x) => x.id === a.region);
  if (!home) return null;
  const close = ctx.regions.filter((x) => x !== home).sort((p, q) => dist2(a, p.r) - dist2(a, q.r)).slice(0, 5);
  const order = shuffle(ctx.rng, [home, ...shuffle(ctx.rng, close).slice(0, 3)]);
  return {
    kind: 'choice', id: `sub-${a.muni}`, category: 'maantieto',
    prompt: tr(L, 'geo.sub.q', { muni: muniOf(L, a) }),
    options: order.map((x) => regionLabel(ctx, x.id)), correct: order.indexOf(home), tagged: true,
    points: order.map((x, i) => regionPoint(ctx, x, LETTERS[i])), mapAfter: true,
    explain: tr(L, 'geo.sub.x', { muni: muniOf(L, a), region: regionLabel(ctx, home.id) }),
    source: tr(L, 'src.region'),
  };
}

/** The latest year a year slider reaches: the facts' own upper bound. */
const THIS_YEAR = 2026;
const YEAR_STEP = { year: 1, decade: 10, century: 100 } as const;

/**
 * How far off a year guess may be before it scores nothing. A decade or century question
 * is answered on its own grid: the right one is a hit, one step off is near (0.67 / 0.6),
 * two steps off a miss. A plain year scales with the slider's span, so a 900-year range
 * forgives more than a 120-year one.
 */
export function yearTolerance(fact: YearFact): number {
  if (fact.precision === 'decade') return 30;
  if (fact.precision === 'century') return 250;
  return Math.max(8, Math.round((fact.max - fact.min) / 15));
}

function factQ(ctx: Ctx, fact: Fact): Question {
  const { L } = ctx;
  const points: MapPoint[] = fact.at ? [{ lon: fact.at[0], lat: fact.at[1], label: '' }] : [];
  if (fact.kind === 'year') {
    const step = YEAR_STEP[fact.precision ?? 'year'];
    return placeSlider(ctx, {
      kind: 'slider', id: `fact-${fact.id}`, category: fact.category, prompt: tr(L, `fact.${fact.id}.q`),
      min: fact.min, max: fact.max, step, answer: Math.floor(fact.year / step) * step,
      unit: '', decimals: 0, yearStep: step,
      // A period question is answered on its own grid; only a plain year bends with difficulty.
      scoring: 'abs', tolerance: step === 1 ? Math.max(3, Math.round(yearTolerance(fact) * ctx.diff.tol)) : yearTolerance(fact),
      points, mapAfter: true, explain: tr(L, `fact.${fact.id}.x`), source: tr(L, `fact.${fact.id}.src`),
    }, 1000, Math.ceil(THIS_YEAR / step) * step);
  }
  const tpl = fact.template;
  const base = tpl ? tpl.key : `fact.${fact.id}`;
  const vars = tpl?.vars ?? {};
  const given = tpl ? tpl.options : tr(L, `fact.${fact.id}.a`).split('|');
  // Shuffle positions, not strings, so every language deals the same order.
  const perm = shuffle(ctx.rng, given.map((_, i) => i));
  return {
    kind: 'choice', id: `fact-${fact.id}`, category: fact.category, prompt: tr(L, `${base}.q`, vars),
    options: perm.map((i) => given[i]), correct: perm.indexOf(0), tagged: false,
    points, mapAfter: true, explain: tr(L, `${base}.x`, vars), source: tr(L, `${base}.src`),
  };
}

// ── the game ─────────────────────────────────────────────────────────────────

type Slot = 'compare' | 'top' | 'value' | 'slider' | 'geo' | 'fact' | 'extra' | 'wide';

/** What a game asks about. `all` is the daily quiz's mix. */
export type Theme = 'all' | 'numbers' | 'places' | 'history';
export const THEMES: Theme[] = ['all', 'numbers', 'places', 'history'];

export type Difficulty = 'easy' | 'normal' | 'hard';
export const DIFFICULTIES: Difficulty[] = ['easy', 'normal', 'hard'];

interface DifficultySpec {
  /** Multiplies every "worth asking" gap: wider is easier. */
  gap: number;
  /** Multiplies a slider's tolerance: wider is easier. */
  tol: number;
  /** Areas are drawn weighted by population^exp: higher favours places people know. */
  weightExp: number;
  /** Areas with fewer residents are left out (a small region keeps all of its own). */
  minPop: number;
}

const DIFFICULTY: Record<Difficulty, DifficultySpec> = {
  easy: { gap: 1.6, tol: 1.35, weightExp: 0.9, minPop: 6000 },
  normal: { gap: 1, tol: 1, weightExp: 0.7, minPop: 3000 },
  hard: { gap: 0.6, tol: 0.75, weightExp: 0.2, minPop: 300 },
};

/**
 * Nine slots, so a game always mixes the three question styles and reaches beyond the
 * map's numbers and beyond single postal areas: a comparison, a pick-of-four, a value, a
 * slider, two questions about whole seutukunnat or all of Finland (`wide`), geography and
 * a history/miscellany fact. The order is shuffled, but never opens on a slider.
 * A theme swaps the deck for one of its own.
 */
const SLOTS: Record<Theme, Slot[]> = {
  all: ['compare', 'top', 'slider', 'geo', 'wide', 'fact', 'value', 'wide', 'extra'],
  numbers: ['compare', 'top', 'slider', 'wide', 'value', 'slider', 'wide', 'compare', 'wide'],
  places: ['geo', 'geo', 'geo', 'geo', 'geo', 'fact', 'fact', 'wide', 'extra'],
  history: ['fact', 'fact', 'fact', 'fact', 'fact', 'fact', 'fact', 'fact', 'fact'],
};

/** The fact categories a theme draws from (`all` takes any). */
const THEME_FACTS: Record<Theme, Category[] | null> = {
  all: null,
  numbers: [],
  places: ['maantieto', 'luonto'],
  history: ['historia', 'sekalainen'],
};

/** No category more than this many times in a mixed game. */
const CATEGORY_CAP = 2;
/** Sliders are the slowest to answer: at most this many, year questions included. */
const SLIDER_CAP = 3;

/** A region needs this many areas to fill a game of its own. */
export const MIN_REGION_AREAS = 12;
const MIN_POP = 300;
/** Leave the small places out only where this many bigger ones remain to ask about. */
const MIN_KNOWN_AREAS = 25;
/** A fact belongs to a region when it sits this close to one of the region's areas. */
const FACT_RADIUS_DEG = 0.2;

export interface GameOptions {
  /** Draw every area question from one region (`QuizArea.region`); facts must be near it. */
  region?: string | null;
  theme?: Theme;
  difficulty?: Difficulty;
  /** When each fact was last asked (any rising number): the longest-unasked is dealt first. */
  factRank?: Map<string, number>;
}

/** Regions with enough areas for a game, as `[id, name]` in the quiz's language, by name. */
export function regionChoices(L: Loc, areas: QuizArea[], names: RegionNames): [string, string][] {
  const count = new Map<string, number>();
  for (const a of areas) if (a.region && a.pop >= MIN_POP) count.set(a.region, (count.get(a.region) ?? 0) + 1);
  const idx = LANG_INDEX[L.lang];
  return [...count.entries()]
    .filter(([id, n]) => n >= MIN_REGION_AREAS && names[id])
    .map(([id]): [string, string] => [id, names[id][idx]])
    .sort((p, q) => p[1].localeCompare(q[1], NUMBER_LOCALE[L.lang]));
}

const GEO: ((ctx: Ctx) => Question | null)[] = [muniQ, postalQ, compassQ, sizeQ, taxQ, oddQ, shapeQ, closestQ, regionOfQ];
const PLACE_GEO = GEO.filter((g) => g !== taxQ);

/** What a game is dealt from: the area and region tables and the hand-written facts (quizData.ts loads them). */
export interface Deck {
  areas: QuizArea[];
  facts: Fact[];
  regions: RegionNames;
  wide: Record<string, WideRecord>;
}

export function buildGame({ areas, facts: FACTS, regions: names, wide }: Deck, seed: number, L: Loc, opts: GameOptions = {}): Question[] {
  const rng = makeRng(seed);
  const theme = opts.theme ?? 'all';
  const diff = DIFFICULTY[opts.difficulty ?? 'normal'];
  const all = areas.filter((a) => a.pop >= MIN_POP);
  const region = opts.region ?? null;
  const local = region ? all.filter((a) => a.region === region) : all;
  const known = local.filter((a) => a.pop >= diff.minPop);
  const pool = known.length >= MIN_KNOWN_AREAS ? known : local;
  const weights = pool.map((a) => a.pop ** diff.weightExp);
  const byMuni = new Map<string, QuizArea[]>();
  for (const a of pool) {
    const list = byMuni.get(a.muni);
    if (list) list.push(a);
    else byMuni.set(a.muni, [a]);
  }
  const nameCount = new Map<string, number>();
  for (const a of areas) nameCount.set(a.name, (nameCount.get(a.name) ?? 0) + 1);
  const ctx: Ctx = {
    L, rng, areas: pool, local, all, weights, total: weights.reduce((s, w) => s + w, 0), byMuni, progress: 0, usedAreas: new Set(), nameCount, diff, minPop: pool === known ? diff.minPop : MIN_POP,
    names, nation: wide[NATION], wide,
    regions: Object.keys(names).filter((id) => wide[id] && (!region || id === region)).map((id) => ({ id, r: wide[id] })),
  };

  const slots = shuffle(rng, SLOTS[theme]);
  const usedMetrics = new Set<string>();
  const near = (at: [number, number]) => pool.some((a) => dist2({ lon: at[0], lat: at[1] }, a) < FACT_RADIUS_DEG ** 2);
  const themeFacts = THEME_FACTS[theme];
  const ofTheme = (f: Fact) => !themeFacts || themeFacts.includes(f.category);
  // A region's game takes the facts near it first; a history game tops up with the rest of Finland's.
  const nearby = region ? FACTS.filter((f) => ofTheme(f) && f.at && near(f.at)) : FACTS.filter(ofTheme);
  const rest = region && theme === 'history' ? FACTS.filter((f) => ofTheme(f) && !nearby.includes(f)) : [];
  const facts = [...shuffle(rng, rest), ...shuffle(rng, nearby)];
  const { factRank } = opts;
  // Dealt from the end; the sort is stable, so never-asked facts keep their shuffle.
  if (factRank) facts.sort((a, b) => (factRank.get(b.id) ?? -1) - (factRank.get(a.id) ?? -1));
  const out: Question[] = [];
  const catCount = new Map<Category, number>();
  const capped = (c: Category) => theme === 'all' && (catCount.get(c) ?? 0) >= CATEGORY_CAP;
  const sliders = () => out.filter((q) => q.kind === 'slider').length;

  /** The next fact (from the end of the shuffled deck) a game can still take, or null. */
  const nextFact = (): Fact | null => {
    for (let i = facts.length - 1; i >= 0; i--) {
      const f = facts[i];
      if (capped(f.category)) continue;
      if (f.kind === 'year' && sliders() >= SLIDER_CAP) continue;
      facts.splice(i, 1);
      return f;
    }
    return null;
  };

  const metricFor = (ok: (m: Metric) => boolean, from = METRICS) => {
    const choices = from.filter((m) => !usedMetrics.has(m.key) && !capped(m.category) && ok(m));
    if (!choices.length) return null;
    // Prefer a category the game has not touched yet, so a game spans more of them.
    const unseen = choices.filter((m) => !catCount.has(m.category));
    return unseen.length && rng() < 0.75 ? pick(rng, unseen) : pick(rng, choices);
  };

  const fill = (slot: Slot): Question | null => {
    let q: Question | null = null;
    for (let attempt = 0; attempt < 30 && !q; attempt++) {
      if (slot === 'fact' || (slot === 'extra' && rng() < 0.5)) {
        const f = nextFact();
        if (f) q = factQ(ctx, f);
        // A region with no facts left asks about its places instead.
        else if (slot === 'fact') slot = theme === 'history' ? 'fact' : 'geo';
        if (!f && theme === 'history') break;
        continue;
      }
      if (slot === 'geo' || slot === 'extra') {
        const t = pick(rng, theme === 'places' ? PLACE_GEO : GEO);
        q = t(ctx);
        if (q && capped(q.category)) q = null;
        continue;
      }
      if (slot === 'wide') {
        const m = metricFor((x) => theme !== 'places' || THEME_FACTS.places!.includes(x.category), WIDE_METRICS);
        if (!m || !ctx.nation) break;
        q = wideQ(ctx, m, sliders() < SLIDER_CAP);
        if (q) usedMetrics.add(m.key);
        continue;
      }
      if (slot === 'slider' && sliders() >= SLIDER_CAP) slot = 'value';
      const m = metricFor((x) => (slot === 'slider' ? !!x.slider : slot === 'value' ? !x.noValue : true));
      if (!m) break;
      q = slot === 'compare' ? compareQ(ctx, m)
        : slot === 'top' ? topQ(ctx, m)
          : slot === 'value' ? valueQ(ctx, m)
            : sliderQ(ctx, m);
      if (q) usedMetrics.add(m.key);
    }
    return q;
  };

  const take = (q: Question | null) => {
    if (!q || out.some((o) => o.id === q.id)) return;
    for (const p of q.points) {
      const place = p.pno ?? p.region;
      if (place) ctx.usedAreas.add(place);
    }
    catCount.set(q.category, (catCount.get(q.category) ?? 0) + 1);
    out.push(q);
  };

  for (let i = 0; i < slots.length; i++) {
    ctx.progress = i / (slots.length - 1);
    take(fill(slots[i]));
  }
  // A small region can starve a slot: top the deck up with whatever it can still ask —
  // after a first round, letting an area turn up in a second question (never the same
  // question twice) — then, nationally, where it never happens, with facts.
  const spare: Slot[] = theme === 'numbers' ? ['compare', 'top', 'value']
    : theme === 'places' ? ['geo'] : theme === 'history' ? ['fact'] : ['compare', 'top', 'value', 'slider', 'geo'];
  for (let i = 0; out.length < QUESTIONS_PER_GAME && i < 24; i++) {
    if (i === 8) ctx.usedAreas.clear();
    if (i === 16) { usedMetrics.clear(); catCount.clear(); }
    take(fill(pick(rng, spare)));
  }
  while (out.length < QUESTIONS_PER_GAME) {
    const f = facts.pop() ?? null;
    if (!f) break;
    take(factQ(ctx, f));
  }
  // A small region's themed game can run out of both: the theme's facts from elsewhere in Finland.
  if (out.length < QUESTIONS_PER_GAME) {
    for (const f of shuffle(rng, FACTS.filter((x) => ofTheme(x) && !out.some((q) => q.id === `fact-${x.id}`)))) {
      if (out.length >= QUESTIONS_PER_GAME) break;
      take(factQ(ctx, f));
    }
  }
  // Never open on a slider: the first question should be the quickest to understand.
  const firstChoice = out.findIndex((q) => q.kind !== 'slider');
  if (firstChoice > 0) [out[0], out[firstChoice]] = [out[firstChoice], out[0]];
  return out.slice(0, QUESTIONS_PER_GAME);
}

/** A game's identity: two deals with the same fingerprint ask the same questions. */
export const fingerprint = (g: Question[]) => hashSeed(g.map((q) => q.id).join('|')).toString(36);

export { METRIC_BY_KEY };
