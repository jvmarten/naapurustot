/**
 * The quiz's question generator and scoring — pure functions over the area table, so a
 * seed reproduces a game exactly (the daily quiz is the same nine questions for
 * everybody) and the tests can pin every template.
 *
 * Every number a question states or asks for is a measured value from quiz_areas.json
 * (or a hand-checked fact from facts.ts). Distractors are the one thing invented here,
 * and they are only ever WRONG answers, offered as such.
 */
import { areaLabel, type QuizArea } from './quizArea';
import { FACTS, type Fact, type YearFact } from './facts';

// ── timing & scoring ─────────────────────────────────────────────────────────

/** Time to read the question — the time bonus does not start shrinking until it passes. */
export const READ_MS = 3_000;
/** Time to think once the question has been read. */
export const THINK_MS = 13_000;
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

export function scoreSlider(q: SliderQuestion, guess: number | null, elapsedMs: number): Outcome {
  if (guess === null) return { grade: 'miss', points: 0 };
  const c = closeness(q, guess);
  const points = Math.round(c * (BASE_POINTS + TIME_POINTS * timeFraction(elapsedMs)));
  return { grade: c >= 0.8 ? 'hit' : c >= 0.4 ? 'near' : 'miss', points };
}

// ── question shapes ──────────────────────────────────────────────────────────

export type Category = 'talous' | 'asuminen' | 'ihmiset' | 'palvelut' | 'luonto' | 'maantieto' | 'historia' | 'hauska';

export const CATEGORY_LABEL: Record<Category, string> = {
  talous: 'Talous',
  asuminen: 'Asuminen',
  ihmiset: 'Ihmiset',
  palvelut: 'Palvelut',
  luonto: 'Luonto',
  maantieto: 'Maantieto',
  historia: 'Historia',
  hauska: 'Hauska',
};

/** A place the map marks for a question. `tag` is the option letter it answers to. */
export interface MapPoint {
  pno?: string;
  lon: number;
  lat: number;
  tag?: string;
  label: string;
}

interface QuestionBase {
  id: string;
  category: Category;
  prompt: string;
  points: MapPoint[];
  /** The map would give the answer away: draw it only once the question is answered. */
  mapAfter: boolean;
  explain: string;
  source: string;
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

export function formatNumber(v: number, decimals = 0): string {
  return new Intl.NumberFormat('fi-FI', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(v);
}

export function formatValue(v: number, unit: string, decimals: number, yearStep?: 1 | 10 | 100): string {
  if (yearStep) return yearStep === 1 ? String(Math.round(v)) : `${Math.round(v)}-luku`;
  const n = formatNumber(v, decimals);
  if (!unit) return n;
  return unit === '%' ? `${n} %` : `${n} ${unit}`;
}

// ── metrics ──────────────────────────────────────────────────────────────────

interface Metric {
  key: string;
  category: Category;
  unit: string;
  decimals: number;
  source: string;
  /** "Kummalla alueella …" — completes to a question with `more` or `less`. */
  cmp: [more: string, less: string];
  /** "Millä näistä alueista …" */
  top: [most: string, least: string];
  /** Question about one area's value. */
  value: (area: string) => string;
  /** The figure in a sentence: "mediaanitulo 34 408 €". */
  noun: string;
  /** Smallest gap between two areas worth asking about, in the metric's units. */
  gap: number;
  /** Distractor spacing for value questions: ratio (×) or absolute units. */
  spread: { mode: 'ratio' | 'abs'; step: number };
  slider?: { min: number; max: number; step: number; scoring: 'ratio' | 'abs'; tolerance: number };
  lo?: number;
  hi?: number;
}

const PAAVO = 'Tilastokeskus, Paavo';

export const METRICS: Metric[] = [
  {
    key: 'income', category: 'talous', unit: '€', decimals: 0, source: PAAVO,
    cmp: ['Kummalla alueella asukkaiden mediaanitulo on suurempi?', 'Kummalla alueella asukkaiden mediaanitulo on pienempi?'],
    top: ['Millä näistä alueista asukkaiden mediaanitulo on suurin?', 'Millä näistä alueista asukkaiden mediaanitulo on pienin?'],
    value: (a) => `Mikä on asukkaiden vuotuinen mediaanitulo alueella ${a}?`,
    noun: 'mediaanitulo', gap: 3000, spread: { mode: 'ratio', step: 0.2 },
    slider: { min: 10000, max: 60000, step: 500, scoring: 'ratio', tolerance: 0.5 },
  },
  {
    key: 'price', category: 'asuminen', unit: '€/m²', decimals: 0, source: 'Tilastokeskus, osakeasuntojen hinnat',
    cmp: ['Kummalla alueella vanhojen osakeasuntojen neliöhinta on korkeampi?', 'Kummalla alueella vanhojen osakeasuntojen neliöhinta on matalampi?'],
    top: ['Millä näistä alueista asuntojen neliöhinta on korkein?', 'Millä näistä alueista asuntojen neliöhinta on matalin?'],
    value: (a) => `Paljonko vanhan osakeasunnon neliö maksaa keskimäärin alueella ${a}?`,
    noun: 'neliöhinta', gap: 600, spread: { mode: 'ratio', step: 0.25 },
    slider: { min: 500, max: 10000, step: 100, scoring: 'ratio', tolerance: 0.6 },
  },
  {
    key: 'age', category: 'ihmiset', unit: 'v', decimals: 0, source: PAAVO,
    cmp: ['Kummalla alueella asukkaiden keski-ikä on korkeampi?', 'Kummalla alueella asukkaiden keski-ikä on matalampi?'],
    top: ['Millä näistä alueista asukkaiden keski-ikä on korkein?', 'Millä näistä alueista asukkaat ovat keskimäärin nuorimpia?'],
    value: (a) => `Mikä on asukkaiden keski-ikä alueella ${a}?`,
    noun: 'keski-ikä', gap: 5, spread: { mode: 'abs', step: 6 },
    slider: { min: 20, max: 65, step: 1, scoring: 'abs', tolerance: 12 }, lo: 15, hi: 80,
  },
  {
    key: 'unemp', category: 'talous', unit: '%', decimals: 1, source: PAAVO,
    cmp: ['Kummalla alueella työttömyysaste on korkeampi?', 'Kummalla alueella työttömyysaste on matalampi?'],
    top: ['Millä näistä alueista työttömyysaste on korkein?', 'Millä näistä alueista työttömyysaste on matalin?'],
    value: (a) => `Mikä on työttömyysaste alueella ${a}?`,
    noun: 'työttömyysaste', gap: 3, spread: { mode: 'abs', step: 4 },
    slider: { min: 0, max: 30, step: 0.5, scoring: 'abs', tolerance: 8 }, lo: 0, hi: 60,
  },
  {
    key: 'edu', category: 'ihmiset', unit: '%', decimals: 1, source: PAAVO,
    cmp: ['Kummalla alueella korkeakoulutettujen osuus aikuisista on suurempi?', 'Kummalla alueella korkeakoulutettujen osuus aikuisista on pienempi?'],
    top: ['Millä näistä alueista on suhteessa eniten korkeakoulutettuja?', 'Millä näistä alueista on suhteessa vähiten korkeakoulutettuja?'],
    value: (a) => `Kuinka suuri osa yli 18-vuotiaista on suorittanut korkeakoulututkinnon alueella ${a}?`,
    noun: 'korkeakoulutettujen osuus', gap: 8, spread: { mode: 'abs', step: 10 },
    slider: { min: 0, max: 80, step: 1, scoring: 'abs', tolerance: 20 }, lo: 0, hi: 100,
  },
  {
    key: 'foreign', category: 'ihmiset', unit: '%', decimals: 1, source: PAAVO,
    cmp: ['Kummalla alueella vieraskielisten osuus on suurempi?', 'Kummalla alueella vieraskielisten osuus on pienempi?'],
    top: ['Millä näistä alueista asuu suhteessa eniten vieraskielisiä?', 'Millä näistä alueista asuu suhteessa vähiten vieraskielisiä?'],
    value: (a) => `Kuinka suuri osa alueen ${a} asukkaista puhuu äidinkielenään muuta kuin suomea, ruotsia tai saamea?`,
    noun: 'vieraskielisten osuus', gap: 5, spread: { mode: 'abs', step: 6 },
    slider: { min: 0, max: 50, step: 1, scoring: 'abs', tolerance: 12 }, lo: 0, hi: 100,
  },
  {
    key: 'canopy', category: 'luonto', unit: '%', decimals: 1, source: 'Copernicus, Tree Cover Density',
    cmp: ['Kummalla alueella puiden latvusto peittää suuremman osan maasta?', 'Kummalla alueella puiden latvusto peittää pienemmän osan maasta?'],
    top: ['Mikä näistä alueista on vehrein (eniten puiden latvuspeittoa)?', 'Millä näistä alueista on vähiten puiden latvuspeittoa?'],
    value: (a) => `Kuinka suuren osan alueen ${a} maapinta-alasta puiden latvusto peittää?`,
    noun: 'latvuspeitto', gap: 10, spread: { mode: 'abs', step: 12 },
    slider: { min: 0, max: 90, step: 1, scoring: 'abs', tolerance: 25 }, lo: 0, hi: 100,
  },
  {
    key: 'detached', category: 'asuminen', unit: '%', decimals: 1, source: PAAVO,
    cmp: ['Kummalla alueella pientaloasuntojen osuus asunnoista on suurempi?', 'Kummalla alueella pientaloasuntojen osuus asunnoista on pienempi?'],
    top: ['Millä näistä alueista on suhteessa eniten pientaloasuntoja?', 'Millä näistä alueista on suhteessa vähiten pientaloasuntoja?'],
    value: (a) => `Kuinka suuri osa alueen ${a} asunnoista on pientaloissa?`,
    noun: 'pientaloasuntojen osuus', gap: 15, spread: { mode: 'abs', step: 15 },
    slider: { min: 0, max: 100, step: 1, scoring: 'abs', tolerance: 30 }, lo: 0, hi: 100,
  },
  {
    key: 'owner', category: 'asuminen', unit: '%', decimals: 1, source: PAAVO,
    cmp: ['Kummalla alueella suurempi osa talouksista asuu omistusasunnossa?', 'Kummalla alueella pienempi osa talouksista asuu omistusasunnossa?'],
    top: ['Millä näistä alueista omistusasuminen on yleisintä?', 'Millä näistä alueista vuokra-asuminen on yleisintä?'],
    value: (a) => `Kuinka suuri osa alueen ${a} talouksista asuu omistusasunnossa?`,
    noun: 'omistusasujien osuus', gap: 12, spread: { mode: 'abs', step: 12 }, lo: 0, hi: 100,
  },
  {
    key: 'families', category: 'ihmiset', unit: '%', decimals: 1, source: PAAVO,
    cmp: ['Kummalla alueella lapsiperheiden osuus talouksista on suurempi?', 'Kummalla alueella lapsiperheiden osuus talouksista on pienempi?'],
    top: ['Millä näistä alueista on suhteessa eniten lapsiperheitä?', 'Millä näistä alueista on suhteessa vähiten lapsiperheitä?'],
    value: (a) => `Kuinka suuri osa alueen ${a} talouksista on lapsiperheitä?`,
    noun: 'lapsiperheiden osuus', gap: 6, spread: { mode: 'abs', step: 7 }, lo: 0, hi: 100,
  },
  {
    key: 'single', category: 'ihmiset', unit: '%', decimals: 1, source: 'Tilastokeskus',
    cmp: ['Kummalla alueella yksinasuvien talouksien osuus on suurempi?', 'Kummalla alueella yksinasuvien talouksien osuus on pienempi?'],
    top: ['Millä näistä alueista yksin asuminen on yleisintä?', 'Millä näistä alueista yksin asuminen on harvinaisinta?'],
    value: (a) => `Kuinka suuri osa alueen ${a} talouksista on yhden hengen talouksia?`,
    noun: 'yksinasuvien osuus', gap: 8, spread: { mode: 'abs', step: 9 }, lo: 0, hi: 100,
  },
  {
    key: 'pension', category: 'ihmiset', unit: '%', decimals: 1, source: PAAVO,
    cmp: ['Kummalla alueella eläkeläisten osuus asukkaista on suurempi?', 'Kummalla alueella eläkeläisten osuus asukkaista on pienempi?'],
    top: ['Millä näistä alueista asuu suhteessa eniten eläkeläisiä?', 'Millä näistä alueista asuu suhteessa vähiten eläkeläisiä?'],
    value: (a) => `Kuinka suuri osa alueen ${a} asukkaista on eläkeläisiä?`,
    noun: 'eläkeläisten osuus', gap: 6, spread: { mode: 'abs', step: 7 },
    slider: { min: 0, max: 60, step: 1, scoring: 'abs', tolerance: 14 }, lo: 0, hi: 100,
  },
  {
    key: 'pop', category: 'ihmiset', unit: '', decimals: 0, source: PAAVO,
    cmp: ['Kummalla alueella asuu enemmän ihmisiä?', 'Kummalla alueella asuu vähemmän ihmisiä?'],
    top: ['Millä näistä alueista asuu eniten ihmisiä?', 'Millä näistä alueista asuu vähiten ihmisiä?'],
    value: (a) => `Montako asukasta alueella ${a} on?`,
    noun: 'asukkaita', gap: 1500, spread: { mode: 'ratio', step: 0.45 },
  },
  {
    key: 'jobs', category: 'talous', unit: '', decimals: 0, source: PAAVO,
    cmp: ['Kummalla alueella on enemmän työpaikkoja?', 'Kummalla alueella on vähemmän työpaikkoja?'],
    top: ['Millä näistä alueista on eniten työpaikkoja?', 'Millä näistä alueista on vähiten työpaikkoja?'],
    value: (a) => `Montako työpaikkaa alueella ${a} on?`,
    noun: 'työpaikkoja', gap: 1500, spread: { mode: 'ratio', step: 0.5 },
  },
  {
    key: 'restaurants', category: 'hauska', unit: '', decimals: 0, source: 'OpenStreetMap',
    cmp: ['Kummalla alueella on enemmän ravintoloita ja kahviloita?', 'Kummalla alueella on vähemmän ravintoloita ja kahviloita?'],
    top: ['Millä näistä alueista on eniten ravintoloita ja kahviloita?', 'Millä näistä alueista on vähiten ravintoloita ja kahviloita?'],
    value: (a) => `Montako ravintolaa tai kahvilaa alueella ${a} on OpenStreetMapin mukaan?`,
    noun: 'ravintoloita ja kahviloita', gap: 10, spread: { mode: 'ratio', step: 0.5 },
  },
  {
    key: 'groceries', category: 'palvelut', unit: '', decimals: 0, source: 'OpenStreetMap',
    cmp: ['Kummalla alueella on enemmän ruokakauppoja?', 'Kummalla alueella on vähemmän ruokakauppoja?'],
    top: ['Millä näistä alueista on eniten ruokakauppoja?', 'Millä näistä alueista on vähiten ruokakauppoja?'],
    value: (a) => `Montako ruokakauppaa alueella ${a} on OpenStreetMapin mukaan?`,
    noun: 'ruokakauppoja', gap: 3, spread: { mode: 'ratio', step: 0.5 },
  },
];

const METRIC_BY_KEY = Object.fromEntries(METRICS.map((m) => [m.key, m]));

const num = (a: QuizArea, key: string): number | null => {
  const v = a[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

function point(a: QuizArea, tag?: string): MapPoint {
  return { pno: a.pno, lon: a.lon, lat: a.lat, label: areaLabel(a), tag };
}

const LETTERS = ['A', 'B', 'C', 'D'];

// ── the deck ─────────────────────────────────────────────────────────────────

interface Ctx {
  rng: Rng;
  areas: QuizArea[];
  weights: number[];
  total: number;
  byMuni: Map<string, QuizArea[]>;
  /** 0 for the first question, 1 for the last: margins shrink as the game goes on. */
  progress: number;
  usedAreas: Set<string>;
  nameCount: Map<string, number>;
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
const gapFor = (m: Metric, ctx: Ctx) => m.gap * (1.8 - 0.8 * ctx.progress);

function compareQ(ctx: Ctx, m: Metric): Question | null {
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
  const f = (v: number) => formatValue(v, m.unit, m.decimals);
  return {
    kind: 'compare', id: `cmp-${m.key}-${a.pno}-${b.pno}`, category: m.category,
    prompt: m.cmp[more ? 0 : 1],
    options: [areaLabel(a), areaLabel(b)], correct,
    points: [point(a, 'A'), point(b, 'B')], mapAfter: false,
    check: { key: m.key, want: more ? 'max' : 'min' },
    explain: `${m.noun[0].toUpperCase()}${m.noun.slice(1)}: ${areaLabel(a)} ${f(va)}, ${areaLabel(b)} ${f(vb)}.`,
    source: m.source,
  };
}

function topQ(ctx: Ctx, m: Metric): Question | null {
  const has = (x: QuizArea) => num(x, m.key) !== null;
  const first = draw(ctx, has);
  if (!first) return null;
  const chosen = [first];
  for (let i = 0; i < 3; i++) {
    const next = drawPartner(ctx, first, (x) => has(x) && !chosen.some((c) => c.pno === x.pno || areaLabel(c) === areaLabel(x)));
    if (!next) return null;
    chosen.push(next);
  }
  const most = ctx.rng() < 0.5;
  const sorted = chosen.slice().sort((p, q) => (num(q, m.key)! - num(p, m.key)!) * (most ? 1 : -1));
  if (Math.abs(num(sorted[0], m.key)! - num(sorted[1], m.key)!) < gapFor(m, ctx) * 0.7) return null;
  const order = shuffle(ctx.rng, chosen);
  const f = (v: number) => formatValue(v, m.unit, m.decimals);
  return {
    kind: 'choice', id: `top-${m.key}-${order.map((x) => x.pno).join('-')}`, category: m.category,
    prompt: m.top[most ? 0 : 1],
    options: order.map(areaLabel), correct: order.indexOf(sorted[0]), tagged: true,
    points: order.map((x, i) => point(x, LETTERS[i])), mapAfter: false,
    check: { key: m.key, want: most ? 'max' : 'min' },
    explain: sorted.map((x) => `${areaLabel(x)} ${f(num(x, m.key)!)}`).join(' · '),
    source: m.source,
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

function valueQ(ctx: Ctx, m: Metric): Question | null {
  const a = draw(ctx, (x) => num(x, m.key) !== null && num(x, m.key)! > 0);
  if (!a) return null;
  const truth = num(a, m.key)!;
  const shown = roundNice(truth, m);
  const offsets = shuffle(ctx.rng, [-3, -2, -1, 1, 2, 3]);
  const values: number[] = [shown];
  for (const o of offsets) {
    if (values.length === 4) break;
    const raw = m.spread.mode === 'ratio' ? truth * (1 + m.spread.step) ** o : truth + o * m.spread.step;
    const v = roundNice(raw, m);
    if (m.lo !== undefined && v < m.lo) continue;
    if (m.hi !== undefined && v > m.hi) continue;
    if (v <= 0 && m.spread.mode === 'ratio') continue;
    if (values.some((x) => formatValue(x, m.unit, m.decimals) === formatValue(v, m.unit, m.decimals))) continue;
    values.push(v);
  }
  if (values.length < 4) return null;
  values.sort((p, q) => p - q);
  const label = areaLabel(a);
  return {
    kind: 'choice', id: `val-${m.key}-${a.pno}`, category: m.category,
    prompt: m.value(label),
    options: values.map((v) => formatValue(v, m.unit, m.decimals)),
    correct: values.indexOf(shown), tagged: false,
    points: [point(a)], mapAfter: false,
    explain: `${label}: ${m.noun} ${formatValue(truth, m.unit, m.decimals)}.`,
    source: m.source,
  };
}

function sliderQ(ctx: Ctx, m: Metric): Question | null {
  const s = m.slider;
  if (!s) return null;
  const a = draw(ctx, (x) => {
    const v = num(x, m.key);
    return v !== null && v >= s.min && v <= s.max;
  });
  if (!a) return null;
  const v = num(a, m.key)!;
  const label = areaLabel(a);
  return {
    kind: 'slider', id: `sld-${m.key}-${a.pno}`, category: m.category,
    prompt: m.value(label),
    min: s.min, max: s.max, step: s.step, answer: v, unit: m.unit, decimals: m.decimals,
    scoring: s.scoring, tolerance: s.tolerance,
    points: [point(a)], mapAfter: false,
    explain: `${label}: ${m.noun} ${formatValue(v, m.unit, m.decimals)}.`,
    source: m.source,
  };
}

const dist2 = (p: QuizArea, q: QuizArea) => {
  const kx = Math.cos((p.lat * Math.PI) / 180);
  return ((p.lon - q.lon) * kx) ** 2 + (p.lat - q.lat) ** 2;
};

/** "Missä kunnassa sijaitsee Tapanila?" — wrong answers are the nearest other municipalities. */
function muniQ(ctx: Ctx): Question | null {
  // A name that recurs elsewhere ("Keskus", "Kirkonkylä") has no single right answer.
  const a = draw(ctx, (x) => !x.name.toLowerCase().includes(x.muni.toLowerCase()) && ctx.nameCount.get(x.name) === 1);
  if (!a) return null;
  const nearest = new Map<string, number>();
  for (const x of ctx.areas) {
    if (x.muni === a.muni) continue;
    const d = dist2(a, x);
    if (!nearest.has(x.muni) || d < nearest.get(x.muni)!) nearest.set(x.muni, d);
  }
  const close = [...nearest.entries()].sort((p, q) => p[1] - q[1]).slice(0, 6).map(([k]) => k);
  if (close.length < 3) return null;
  const options = shuffle(ctx.rng, [a.muni, ...shuffle(ctx.rng, close).slice(0, 3)]);
  return {
    kind: 'choice', id: `muni-${a.pno}`, category: 'maantieto',
    prompt: `Missä kunnassa sijaitsee alue ${a.name}?`,
    options, correct: options.indexOf(a.muni), tagged: false,
    points: [point(a)], mapAfter: true,
    explain: `${a.name} (${a.pno}) kuuluu kuntaan ${a.muni}.`,
    source: 'Tilastokeskus, postinumeroalueet',
  };
}

/** "Mikä alue on postinumero 33100?" — options from the same municipality when it has them. */
function postalQ(ctx: Ctx): Question | null {
  const a = draw(ctx, (x) => (ctx.byMuni.get(x.muni)?.length ?? 0) >= 4);
  if (!a) return null;
  const others = shuffle(ctx.rng, (ctx.byMuni.get(a.muni) ?? []).filter((x) => x.pno !== a.pno && x.name !== a.name)).slice(0, 3);
  if (others.length < 3) return null;
  const order = shuffle(ctx.rng, [a, ...others]);
  return {
    kind: 'choice', id: `pno-${a.pno}`, category: 'maantieto',
    prompt: `Minkä alueen postinumero on ${a.pno}?`,
    options: order.map(areaLabel), correct: order.indexOf(a), tagged: true,
    points: order.map((x, i) => point(x, LETTERS[i])), mapAfter: true,
    explain: `${a.pno} on ${areaLabel(a)}. ${order.filter((x) => x !== a).map((x) => `${x.pno} ${x.name}`).join(', ')}.`,
    source: 'Tilastokeskus, postinumeroalueet',
  };
}

const DIRECTIONS = [
  { word: 'pohjoisin', key: 'lat', sign: 1 },
  { word: 'eteläisin', key: 'lat', sign: -1 },
  { word: 'itäisin', key: 'lon', sign: 1 },
  { word: 'läntisin', key: 'lon', sign: -1 },
] as const;

function compassQ(ctx: Ctx): Question | null {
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
    kind: 'choice', id: `dir-${dir.word}-${chosen.map((x) => x.pno).join('-')}`, category: 'maantieto',
    prompt: `Mikä näistä alueista on ${dir.word}?`,
    options: chosen.map(areaLabel), correct: chosen.indexOf(sorted[0]), tagged: true,
    points: chosen.map((x, i) => point(x, LETTERS[i])), mapAfter: true,
    explain: `Järjestyksessä: ${sorted.map(areaLabel).join(' → ')}.`,
    source: 'Tilastokeskus, postinumeroalueet',
  };
}

function sizeQ(ctx: Ctx): Question | null {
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
    prompt: 'Mikä näistä postinumeroalueista on pinta-alaltaan suurin?',
    options: chosen.map(areaLabel), correct: chosen.indexOf(sorted[0]), tagged: true,
    points: chosen.map((x, i) => point(x, LETTERS[i])), mapAfter: true,
    explain: sorted.map((x) => `${areaLabel(x)} ${formatNumber(x.km2 ?? 0, 1)} km²`).join(' · '),
    source: 'Tilastokeskus, postinumeroalueet',
  };
}

/** Municipal income tax is a municipality's own figure, so this asks about municipalities. */
function taxQ(ctx: Ctx): Question | null {
  const a = draw(ctx, (x) => num(x, 'tax') !== null);
  if (!a) return null;
  const b = draw(ctx, (x) => x.muni !== a.muni && num(x, 'tax') !== null && Math.abs(num(x, 'tax')! - num(a, 'tax')!) >= 0.75);
  if (!b) return null;
  const ta = num(a, 'tax')!;
  const tb = num(b, 'tax')!;
  const more = ctx.rng() < 0.5;
  const correct: 0 | 1 = (more ? ta > tb : ta < tb) ? 0 : 1;
  const f = (v: number) => formatValue(v, '%', 2);
  return {
    kind: 'compare', id: `tax-${a.muni}-${b.muni}`, category: 'talous',
    prompt: `Kummassa kunnassa kunnallisvero on vuonna 2026 ${more ? 'korkeampi' : 'matalampi'}?`,
    options: [a.muni, b.muni], correct,
    points: [{ lon: a.lon, lat: a.lat, label: a.muni, tag: 'A' }, { lon: b.lon, lat: b.lat, label: b.muni, tag: 'B' }],
    mapAfter: false,
    explain: `${a.muni} ${f(ta)}, ${b.muni} ${f(tb)}.`,
    source: 'Verohallinto, kuntien tuloveroprosentit 2026',
  };
}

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
  const points: MapPoint[] = fact.at ? [{ lon: fact.at[0], lat: fact.at[1], label: '' }] : [];
  if (fact.kind === 'year') {
    const step = YEAR_STEP[fact.precision ?? 'year'];
    return {
      kind: 'slider', id: `fact-${fact.id}`, category: fact.category, prompt: fact.prompt,
      min: fact.min, max: fact.max, step, answer: Math.floor(fact.year / step) * step,
      unit: '', decimals: 0, yearStep: step,
      scoring: 'abs', tolerance: yearTolerance(fact),
      points, mapAfter: true, explain: fact.explain, source: fact.source,
    };
  }
  const options = shuffle(ctx.rng, fact.options);
  return {
    kind: 'choice', id: `fact-${fact.id}`, category: fact.category, prompt: fact.prompt,
    options, correct: options.indexOf(fact.options[0]), tagged: false,
    points, mapAfter: true, explain: fact.explain, source: fact.source,
  };
}

// ── the game ─────────────────────────────────────────────────────────────────

type Slot = 'compare' | 'top' | 'value' | 'slider' | 'geo' | 'fact' | 'extra';

/**
 * Nine slots, so a game always mixes the three question styles and reaches beyond the
 * map's numbers: two comparisons, two pick-of-four, a value, two sliders, a geography
 * question and a history/fun fact. The order is shuffled, but never opens on a slider.
 */
const SLOTS: Slot[] = ['compare', 'top', 'slider', 'geo', 'compare', 'fact', 'value', 'slider', 'extra'];

export function buildGame(areas: QuizArea[], seed: number): Question[] {
  const rng = makeRng(seed);
  const pool = areas.filter((a) => a.pop >= 300);
  const weights = pool.map((a) => Math.sqrt(a.pop));
  const byMuni = new Map<string, QuizArea[]>();
  for (const a of pool) {
    const list = byMuni.get(a.muni);
    if (list) list.push(a);
    else byMuni.set(a.muni, [a]);
  }
  const nameCount = new Map<string, number>();
  for (const a of areas) nameCount.set(a.name, (nameCount.get(a.name) ?? 0) + 1);
  const ctx: Ctx = {
    rng, areas: pool, weights, total: weights.reduce((s, w) => s + w, 0), byMuni, progress: 0, usedAreas: new Set(), nameCount,
  };

  const slots = shuffle(rng, SLOTS);
  const usedMetrics = new Set<string>();
  const facts = shuffle(rng, FACTS);
  const out: Question[] = [];

  const metricFor = (ok: (m: Metric) => boolean) => {
    const choices = METRICS.filter((m) => !usedMetrics.has(m.key) && ok(m));
    return choices.length ? pick(rng, choices) : null;
  };

  for (let i = 0; i < slots.length; i++) {
    ctx.progress = i / (slots.length - 1);
    let q: Question | null = null;
    for (let attempt = 0; attempt < 30 && !q; attempt++) {
      const slot = slots[i];
      if (slot === 'fact' || (slot === 'extra' && rng() < 0.5)) {
        const f = facts.pop();
        if (f) q = factQ(ctx, f);
        continue;
      }
      if (slot === 'geo' || slot === 'extra') {
        const t = pick(rng, [muniQ, postalQ, compassQ, sizeQ, taxQ]);
        q = t(ctx);
        continue;
      }
      const m = metricFor((x) => slot !== 'slider' || !!x.slider);
      if (!m) break;
      q = slot === 'compare' ? compareQ(ctx, m)
        : slot === 'top' ? topQ(ctx, m)
          : slot === 'value' ? valueQ(ctx, m)
            : sliderQ(ctx, m);
      if (q) usedMetrics.add(m.key);
    }
    if (q) {
      for (const p of q.points) if (p.pno) ctx.usedAreas.add(p.pno);
      out.push(q);
    }
  }
  // Defensive: a pathological table could starve a slot; facts always fill the deck.
  while (out.length < QUESTIONS_PER_GAME) {
    const f = facts.pop();
    if (!f) break;
    out.push(factQ(ctx, f));
  }
  // Never open on a slider: the first question should be the quickest to understand.
  const firstChoice = out.findIndex((q) => q.kind !== 'slider');
  if (firstChoice > 0) [out[0], out[firstChoice]] = [out[firstChoice], out[0]];
  return out.slice(0, QUESTIONS_PER_GAME);
}

export { METRIC_BY_KEY };
