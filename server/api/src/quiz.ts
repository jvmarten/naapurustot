/**
 * Naapurustovisa's daily statistics: POST /quiz/daily records one finished daily score,
 * GET /quiz/daily?day&points answers how it compares.
 *
 * With the score come the nine answers given, kept only as counters (day, question, answer
 * → how many), so a player can see how others answered. They are not tied to the score.
 *
 * Anonymous by design. A row is a day and a number of points — no user, no IP, no
 * device id is stored; the per-IP limit lives only in process memory (rateLimit.ts). The
 * client posts each daily game once (it remembers having done so), and a score can only
 * be posted for today or yesterday in Helsinki, so the past cannot be padded. A determined
 * player can still post made-up scores within the limit: the comparison is for fun, and
 * the page says "better than N % of today's players", never a ranking with names.
 */
import { Router, Request, Response } from 'express';
import { getPool } from './db.js';
import { rateLimit } from './rateLimit.js';

/** Nine questions × (100 + a 50-point time bonus): src/quiz/questions.ts MAX_POINTS. */
export const MAX_POINTS = 1350;

/** The quiz's calendar day in Helsinki, YYYY-MM-DD — the same key the client's daily seed uses. */
export function helsinkiDay(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Helsinki', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

function dayBefore(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/** Today or yesterday: a game begun just before midnight is still counted for its day. */
export function acceptedDay(day: unknown, now: Date = new Date()): day is string {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const today = helsinkiDay(now);
  return day === today || day === dayBefore(today);
}

export function validPoints(points: unknown): points is number {
  return typeof points === 'number' && Number.isInteger(points) && points >= 0 && points <= MAX_POINTS;
}

export const QUESTIONS = 9;
/** How a question the clock ran out on is stored: no answer is ever negative. */
export const NO_ANSWER = -1;

/** Nine answers: an option's index, a slider's value, or null when the clock ran out. */
export function validAnswers(x: unknown): x is (number | null)[] {
  return Array.isArray(x) && x.length === QUESTIONS
    && x.every((v) => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e7));
}

export async function recordAnswers(day: string, answers: (number | null)[]): Promise<void> {
  const params: (string | number)[] = [day];
  const rows = answers.map((v, i) => {
    params.push(i, v ?? NO_ANSWER);
    return `($1, $${params.length - 1}, $${params.length}, 1)`;
  });
  await getPool().query(
    `INSERT INTO quiz_daily_answers (day, question, answer, n) VALUES ${rows.join(', ')}
       ON CONFLICT (day, question, answer) DO UPDATE SET n = quiz_daily_answers.n + 1`,
    params,
  );
}

/** Per question, each answer given and how many gave it: `[[[answer, n], …], …]`. */
export async function dailyAnswers(day: string): Promise<[number, number][][]> {
  const { rows } = await getPool().query<{ question: number; answer: number; n: number }>(
    'SELECT question, answer, n FROM quiz_daily_answers WHERE day = $1 ORDER BY question, answer',
    [day],
  );
  const out: [number, number][][] = Array.from({ length: QUESTIONS }, () => []);
  for (const r of rows) out[r.question]?.push([Number(r.answer), Number(r.n)]);
  return out;
}

/** What the page shows for a day. The answers are an extra: failing to read them costs only them. */
async function dayStats(day: string, points: number) {
  const stats = await dailyStats(day, points);
  try {
    return { ...stats, answers: await dailyAnswers(day) };
  } catch (err) {
    console.error('quiz: answers failed:', err);
    return stats;
  }
}

export async function dailyStats(day: string, points: number): Promise<{ n: number; below: number }> {
  const { rows } = await getPool().query<{ n: string | number; below: string | number | null }>(
    `SELECT COUNT(*) AS n, SUM(CASE WHEN points < $2 THEN 1 ELSE 0 END) AS below
       FROM quiz_daily_scores WHERE day = $1`,
    [day, points],
  );
  return { n: Number(rows[0]?.n ?? 0), below: Number(rows[0]?.below ?? 0) };
}

const router = Router();

router.post('/daily', rateLimit(10, 60 * 60 * 1000, 'quiz-post'), async (req: Request, res: Response): Promise<void> => {
  const { day, points, answers } = (req.body ?? {}) as { day?: unknown; points?: unknown; answers?: unknown };
  // The answers are optional: a page loaded before they were collected sends none.
  if (!acceptedDay(day) || !validPoints(points) || (answers !== undefined && !validAnswers(answers))) {
    res.status(400).json({ error: 'Invalid score' });
    return;
  }
  try {
    await getPool().query('INSERT INTO quiz_daily_scores (day, points) VALUES ($1, $2)', [day, points]);
    // The score is counted by now, so a failure here must not answer as if it were not.
    if (answers) await recordAnswers(day, answers).catch((err: unknown) => console.error('quiz: answers not recorded:', err));
    res.json(await dayStats(day, points));
  } catch (err) {
    console.error('quiz: record failed:', err);
    res.status(503).json({ error: 'Statistics are unavailable right now' });
  }
});

router.get('/daily', rateLimit(120, 60_000, 'quiz-get'), async (req: Request, res: Response): Promise<void> => {
  const day = req.query.day;
  const points = Number(req.query.points);
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !validPoints(points)) {
    res.status(400).json({ error: 'Invalid query' });
    return;
  }
  try {
    // A day's figures keep changing until it is over; a minute's cache is plenty.
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json(await dayStats(day, points));
  } catch (err) {
    console.error('quiz: stats failed:', err);
    res.status(503).json({ error: 'Statistics are unavailable right now' });
  }
});

export default router;
