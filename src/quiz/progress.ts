/**
 * The player's own record, kept on this device only: each daily quiz played, the daily
 * streak, and the free-play best. No account, nothing sent anywhere — the one thing that
 * leaves the device is a daily score and its answers, anonymously, for the comparison with
 * other players (stats.ts).
 */
import type { Grade, Outcome } from './questions';

export interface Answer extends Outcome {
  /** Option index, slider value, or null when the clock ran out. */
  given: number | null;
}

export interface DailyRecord {
  points: number;
  grades: Grade[];
  /** The score has been counted in the day's anonymous statistics. */
  sent?: boolean;
  /** What was answered, and the fingerprint of the questions it answers. */
  answers?: Answer[];
  h?: string;
}

const DAILY_PREFIX = 'quiz-daily-';
const BEST_FREE_KEY = 'quiz-best-free';

function storage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

export function readDaily(day: string): DailyRecord | null {
  try {
    const raw = storage()?.getItem(DAILY_PREFIX + day);
    if (!raw) return null;
    const r = JSON.parse(raw) as DailyRecord;
    return typeof r.points === 'number' && Array.isArray(r.grades) ? r : null;
  } catch {
    return null;
  }
}

export function writeDaily(day: string, rec: DailyRecord) {
  try { storage()?.setItem(DAILY_PREFIX + day, JSON.stringify(rec)); } catch { /* private mode */ }
}

const LATE_PREFIX = 'quiz-late-';

/** An earlier day's quiz played afterwards: its score, kept apart so it neither mends a streak nor sets a daily record. */
export function readLate(day: string): number | null {
  try {
    const v = storage()?.getItem(LATE_PREFIX + day);
    return v && /^\d+$/.test(v) ? Number(v) : null;
  } catch {
    return null;
  }
}

/** The first go counts; playing the same day again does not improve it. */
export function writeLate(day: string, points: number) {
  if (readLate(day) !== null || readDaily(day)) return;
  try { storage()?.setItem(LATE_PREFIX + day, String(points)); } catch { /* private mode */ }
}

const PROGRESS_KEY = 'quiz-progress';

/** Today's unfinished quiz, saved after every answer so that a reload is not a second try. */
export function readProgress(day: string, h: string): Answer[] {
  try {
    const p = JSON.parse(storage()?.getItem(PROGRESS_KEY) ?? 'null') as { day: string; h: string; answers: Answer[] } | null;
    return p?.day === day && p.h === h && Array.isArray(p.answers) ? p.answers : [];
  } catch {
    return [];
  }
}

export function writeProgress(day: string, h: string, answers: Answer[]) {
  try { storage()?.setItem(PROGRESS_KEY, JSON.stringify({ day, h, answers })); } catch { /* private mode */ }
}

/** The calendar day before `day` (YYYY-MM-DD), by the calendar, not by 24 hours. */
export function previousDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/** The first day with a frozen game (public/data/quiz_daily/). */
export const FIRST_DAY = '2026-12-22';

/** The `n` days before `today` that have a daily quiz to go back to, newest first. */
export function pastDays(today: string, n = 7): string[] {
  const out: string[] = [];
  for (let d = previousDay(today); out.length < n && d >= FIRST_DAY; d = previousDay(d)) out.push(d);
  return out;
}

/**
 * Days in a row with a daily quiz played, ending today — or yesterday, so a streak is not
 * shown as broken in the morning before today's quiz has been played.
 */
export function dailyStreak(today: string, read: (day: string) => DailyRecord | null = readDaily): number {
  let day = read(today) ? today : previousDay(today);
  let n = 0;
  while (read(day) && n < 3660) {
    n++;
    day = previousDay(day);
  }
  return n;
}

/** The best daily score this device has played, or null. */
export function bestDaily(): number | null {
  const s = storage();
  if (!s) return null;
  let best: number | null = null;
  try {
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (!k?.startsWith(DAILY_PREFIX)) continue;
      const r = readDaily(k.slice(DAILY_PREFIX.length));
      if (r && (best === null || r.points > best)) best = r.points;
    }
  } catch { /* unreadable storage: no record */ }
  return best;
}

export function bestFree(): number | null {
  try {
    const v = Number(storage()?.getItem(BEST_FREE_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

/** Record a free game's score; true when it beat the previous best. */
export function recordFree(points: number): boolean {
  const prev = bestFree();
  if (prev !== null && points <= prev) return false;
  try { storage()?.setItem(BEST_FREE_KEY, String(points)); } catch { /* private mode */ }
  return prev !== null;
}
