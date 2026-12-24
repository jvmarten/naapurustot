/**
 * The daily quiz's anonymous statistics: how a score compares with everyone else's today.
 *
 * A finished daily score is posted once (a day and a number, nothing else — no account, no
 * id), with the nine answers given, to the optional API (server/api/src/quiz.ts), which answers with how many played and
 * how many scored lower. Without the API — a dev server, the backend down — the quiz shows
 * no comparison and loses nothing else.
 *
 * Its own tiny fetch rather than src/utils/api.ts: importing that would split a shared
 * chunk onto the map's bundle budget.
 */
import { apiOrigin } from '../utils/site';

const API_BASE: string = import.meta.env.VITE_API_URL || apiOrigin(window.location.hostname);

export interface DailyStats {
  /** Scores counted for the day, this one included. */
  n: number;
  /** Of those, how many were strictly lower. */
  below: number;
  /** Per question, each answer given and how many gave it; -1 = the clock ran out. */
  answers?: [number, number][][];
}

function parse(x: unknown): DailyStats | null {
  const r = x as Partial<DailyStats> | null;
  return r && Number.isInteger(r.n) && Number.isInteger(r.below) && r.n! >= 0 && r.below! >= 0
    ? { n: r.n!, below: r.below!, answers: Array.isArray(r.answers) ? r.answers : undefined } : null;
}

async function call(init: RequestInit, query = ''): Promise<DailyStats | null> {
  try {
    const ctl = new AbortController();
    const timer = window.setTimeout(() => ctl.abort(), 6000);
    const r = await fetch(`${API_BASE}/quiz/daily${query}`, { ...init, signal: ctl.signal, credentials: 'omit' });
    window.clearTimeout(timer);
    return r.ok ? parse(await r.json()) : null;
  } catch {
    return null;
  }
}

export function submitDailyScore(day: string, points: number, answers?: (number | null)[]): Promise<DailyStats | null> {
  return call({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ day, points, answers }) });
}

export function fetchDailyStats(day: string, points: number): Promise<DailyStats | null> {
  return call({ method: 'GET' }, `?day=${encodeURIComponent(day)}&points=${points}`);
}

/** Fewer players than this say nothing about "others". */
const MIN_PLAYERS = 5;

export interface Crowd {
  /** Share of players per option, in whole percent (choices). */
  shares?: number[];
  /** The middle estimate (sliders). */
  median?: number;
}

/** How everyone answered one question, or null while too few have. `options`: 0 for a slider. */
export function crowdOf(dist: [number, number][] | undefined, options: number): Crowd | null {
  const total = (dist ?? []).reduce((s, [, n]) => s + n, 0);
  if (!dist || total < MIN_PLAYERS) return null;
  if (options) return { shares: Array.from({ length: options }, (_, i) => Math.round((100 * (dist.find(([v]) => v === i)?.[1] ?? 0)) / total)) };
  const given = dist.filter(([v]) => v >= 0).sort((a, b) => a[0] - b[0]);
  let left = given.reduce((s, [, n]) => s + n, 0) / 2;
  for (const [v, n] of given) if ((left -= n) <= 0) return { median: v };
  return null;
}

/**
 * The share of the OTHER players this score beat, in whole percent — or null while too few
 * have played for a percentage to mean anything.
 */
export function betterThan(s: DailyStats): number | null {
  if (s.n < MIN_PLAYERS) return null;
  return Math.round((100 * Math.min(s.below, s.n - 1)) / (s.n - 1));
}
