#!/usr/bin/env node
/**
 * Which daily questions nearly everybody got right, or nearly nobody did — read from the
 * anonymous answer counts of the days played so far. Changes nothing: a person decides
 * whether to reword or drop a fact (src/quiz/facts.json) or adjust a question type.
 *
 *   npm run quiz:review                    questions with at least 20 answers
 *   npm run quiz:review -- --min 50        … or 50
 *
 * Reaches the network (the public GET /quiz/daily), so it is no part of any build.
 */
import { registerHooks } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

registerHooks({ resolve: (s, c, next) => next(s.startsWith('.') && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const ROOT = resolve(import.meta.dirname, '..');
const { dailyKey, closeness } = await import('../src/quiz/questions.ts');
const { thawDay } = await import('../src/quiz/daily.ts');

const API = process.env.QUIZ_API ?? 'https://api.naapurustot.fi';
const args = process.argv.slice(2);
const MIN = args.includes('--min') ? Number(args[args.indexOf('--min') + 1]) : 20;
if (!Number.isInteger(MIN) || MIN < 1) throw new Error('--min needs a positive whole number');
const EASY = 0.9;

const DIR = join(ROOT, 'public', 'data', 'quiz_daily');
const today = dailyKey();
const days = readdirSync(DIR).map((f) => f.slice(0, 10)).filter((d) => d < today).sort();

/** Question (a fact comes back, so its days are pooled) → answers and how many were right. */
const seen = new Map();
for (const day of days) {
  const r = await fetch(`${API}/quiz/daily?day=${day}&points=0`);
  if (!r.ok) throw new Error(`${day}: HTTP ${r.status}`);
  const { answers = [] } = await r.json();
  const questions = thawDay(JSON.parse(readFileSync(join(DIR, `${day}.json`), 'utf-8')), 'fi');
  questions.forEach((q, i) => {
    const e = seen.get(q.id) ?? { id: q.id, prompt: q.prompt, n: 0, right: 0, chance: q.kind === 'slider' ? 0.1 : 1 / q.options.length };
    for (const [v, n] of answers[i] ?? []) {
      e.n += n;
      // As on the page: a slider guess is right when it is a "hit".
      if (v >= 0 && (q.kind === 'slider' ? closeness(q, v) >= 0.8 : v === q.correct)) e.right += n;
    }
    seen.set(q.id, e);
  });
}
const judged = [...seen.values()].filter((e) => e.n >= MIN).sort((a, b) => a.right / a.n - b.right / b.n);
const show = (title, list) => {
  console.log(`\n${title}: ${list.length}`);
  for (const e of list) console.log(`  ${String(Math.round((100 * e.right) / e.n)).padStart(3)} %  n=${e.n}  ${e.id}  ${e.prompt}`);
};
console.log(`${days.length} days, ${seen.size} questions, ${judged.length} with at least ${MIN} answers`);
show('No better than a guess', judged.filter((e) => e.right / e.n <= e.chance));
show('Nearly everybody right', judged.filter((e) => e.right / e.n >= EASY));
