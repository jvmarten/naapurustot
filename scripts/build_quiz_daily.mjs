#!/usr/bin/env node
/**
 * Deal the daily quizzes ahead of time: public/data/quiz_daily/<YYYY-MM-DD>.json
 * (format and reasons in src/quiz/daily.ts).
 *
 *   node scripts/build_quiz_daily.mjs             add the missing days up to HORIZON_DAYS ahead
 *   node scripts/build_quiz_daily.mjs --refresh   also re-deal the days still to come
 *   … --until 2027-06-30                          a given last day instead of the horizon
 *   … --print 2027-01-05                          read a day's quiz (in Finnish) and stop
 *
 * Run it with --refresh after changing questions, facts or quiz_areas.json (the quarterly
 * data refresh does). It never rewrites a day that has come: today is already being
 * played, tomorrow has begun by the time a deploy lands, and an old day's shared links
 * must keep dealing the same questions. NOT part of build:data, which may not read a clock.
 *
 * Beyond freezing, it can look back, which a seed cannot: facts are dealt longest-unasked
 * first, and of several deals the one repeating the fewest recent questions is kept.
 */
import { registerHooks } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// The quiz's own modules import each other without extensions.
registerHooks({ resolve: (s, c, next) => next(s.startsWith('.') && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const ROOT = resolve(import.meta.dirname, '..');
const { buildGame, dailyKey, dailySeed, hashSeed } = await import('../src/quiz/questions.ts');
const { decodeAreas } = await import('../src/quiz/quizArea.ts');
const { decodeFacts } = await import('../src/quiz/facts.ts');
const { freezeDay, thawDay } = await import('../src/quiz/daily.ts');

const HORIZON_DAYS = 200;
/** A question asked within this many days counts as a repeat; an area within AREA_DAYS. */
const REPEAT_DAYS = 90;
const AREA_DAYS = 10;
/** A municipal tax comparison comes up at most this often. */
const TAX_DAYS = 21;
const DEALS = 40;

const DIR = join(ROOT, 'public', 'data', 'quiz_daily');
const fileOf = (day) => join(DIR, `${day}.json`);
const read = (p) => JSON.parse(readFileSync(p, 'utf-8'));
const args = process.argv.slice(2);
const argOf = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? '');
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const dayNo = (day) => Date.parse(`${day}T00:00:00Z`) / 864e5;

if (args.includes('--print')) {
  const day = argOf('--print');
  if (!isDay(day)) throw new Error('--print needs a day, YYYY-MM-DD');
  for (const q of thawDay(read(fileOf(day)), 'fi')) {
    console.log(`${q.prompt}\n   ${q.kind === 'slider' ? `${q.min}–${q.max}, vastaus ${q.answer}` : q.options.map((o, i) => (i === q.correct ? `[${o}]` : o)).join(' / ')}`);
  }
  process.exit(0);
}

const raw = read(join(ROOT, 'src', 'data', 'quiz_areas.json'));
const deck = {
  areas: decodeAreas(raw), facts: decodeFacts(read(join(ROOT, 'src', 'quiz', 'facts.json'))),
  regions: raw.regions, wide: raw.wide,
};
const LOCS = Object.fromEntries(['fi', 'en', 'sv'].map((lang) => [lang, { lang, s: read(join(ROOT, 'src', 'quiz', 'locales', `${lang}.json`)) }]));

mkdirSync(DIR, { recursive: true });
const today = dailyKey();
const until = argOf('--until') ?? addDays(today, HORIZON_DAYS);
if (!isDay(until)) throw new Error('--until needs a day, YYYY-MM-DD');
const refresh = args.includes('--refresh');
/** The first day --refresh may re-deal. */
const open = addDays(today, 2);

/** What a repeat is judged on: "how many schools in Finland" is one question however it is asked. */
const topicOf = (id) => id.startsWith('tax-') ? 'tax' : id.replace(/^(n)(val|sld)-/, '$1-').replace(/^(val|sld)-/, 'v-');
const lastAsked = new Map();
const lastFact = new Map();
const lastArea = new Map();
const remember = (day, questions) => {
  for (const { id, points } of questions) {
    lastAsked.set(topicOf(id), dayNo(day));
    if (id.startsWith('fact-')) lastFact.set(id.slice(5), dayNo(day));
    for (const p of points) if (p.pno) lastArea.set(p.pno, dayNo(day));
  }
};
for (const f of readdirSync(DIR).sort()) {
  const day = f.slice(0, 10);
  if (isDay(day) && day < today) remember(day, read(join(DIR, f)).questions.map((x) => x.q));
}

let written = 0;
let kept = 0;
for (let day = today; day <= until; day = addDays(day, 1)) {
  if (existsSync(fileOf(day)) && !(refresh && day >= open)) {
    remember(day, read(fileOf(day)).questions.map((x) => x.q));
    kept++;
    continue;
  }
  const n = dayNo(day);
  const penalty = (g) => g.reduce((s, q) => s
    + (n - (lastAsked.get(topicOf(q.id)) ?? -Infinity) <= (q.id.startsWith('tax-') ? TAX_DAYS : REPEAT_DAYS) ? (q.id.startsWith('tax-') ? 1000 : 10) : 0)
    + q.points.filter((p) => p.pno && n - (lastArea.get(p.pno) ?? -Infinity) <= AREA_DAYS).length, 0);
  let best = null;
  for (let k = 0; k < DEALS && best?.cost !== 0; k++) {
    const seed = k ? hashSeed(`naapurustovisa:${day}:${k}`) : dailySeed(day);
    const g = buildGame(deck, seed, LOCS.fi, { factRank: lastFact });
    const cost = penalty(g);
    if (!best || cost < best.cost) best = { seed, g, cost };
  }
  const deal = (lang) => buildGame(deck, best.seed, LOCS[lang], { factRank: lastFact });
  const frozen = freezeDay(day, { fi: best.g, en: deal('en'), sv: deal('sv') });
  writeFileSync(fileOf(day), `${JSON.stringify(frozen)}\n`);
  remember(day, best.g);
  written++;
}
console.log(`quiz daily: ${written} days written, ${kept} kept, through ${until}`);
