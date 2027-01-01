/**
 * How much of the AI assistant each visitor has used, and how much money it has cost.
 *
 *  - Signed in: counted per account and day in `assist_usage`. A monthly cap on top for PRO.
 *  - Not signed in: counted per IP address in memory alone, so no address is ever stored. A
 *    restart forgets it, which the spending cap below makes harmless.
 *  - Every model call's cost is added to the month's total in `assist_spend`. At the cap the
 *    assistant rests until the month changes: a runaway bill is not possible, whatever fails.
 *
 * Questions themselves are never stored or logged. Days and months are UTC.
 */
import { getPool } from './db.js';
import { getSupporterStatus } from './billing.js';
import { isAdminUsername } from './admin.js';

export type Tier = 'visitor' | 'free' | 'pro';

export const DAILY_LIMIT: Record<Tier, number> = { visitor: 1, free: 3, pro: 50 };
export const PRO_MONTHLY_LIMIT = 500;

const DEFAULT_BUDGET_USD = 20;
/** The month's spending cap in US dollars. Anything unreadable falls back to the default, never to no cap. */
export function monthlyBudgetUsd(): number {
  const raw = process.env.ASSIST_MONTHLY_BUDGET_USD?.trim();
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_BUDGET_USD;
}

const dayOf = (now: Date): string => now.toISOString().slice(0, 10);
const monthOf = (now: Date): string => now.toISOString().slice(0, 7);

export interface Asker { userId: string | null; ip: string; tier: Tier }

export async function askerFor(userId: string | null, ip: string): Promise<Asker> {
  if (!userId) return { userId: null, ip, tier: 'visitor' };
  const { rows } = await getPool().query('SELECT username FROM users WHERE id = $1', [userId]);
  const pro = isAdminUsername(rows[0]?.username) || (await getSupporterStatus(userId)).supporter;
  return { userId, ip, tier: pro ? 'pro' : 'free' };
}

const visitors = { day: '', used: new Map<string, number>() };
function visitorsToday(now: Date): Map<string, number> {
  if (visitors.day !== dayOf(now)) { visitors.day = dayOf(now); visitors.used.clear(); }
  return visitors.used;
}

async function usedBy(userId: string, now: Date): Promise<{ day: number; month: number }> {
  const { rows } = await getPool().query('SELECT day, questions FROM assist_usage WHERE user_id = $1 AND day >= $2', [userId, `${monthOf(now)}-01`]);
  return {
    day: Number(rows.find((r) => r.day === dayOf(now))?.questions ?? 0),
    month: rows.reduce((s, r) => s + Number(r.questions), 0),
  };
}

function left(tier: Tier, used: { day: number; month: number }): number {
  const today = DAILY_LIMIT[tier] - used.day;
  return Math.max(0, tier === 'pro' ? Math.min(today, PRO_MONTHLY_LIMIT - used.month) : today);
}

/** Questions the asker still has today. */
export async function remaining(asker: Asker, now: Date = new Date()): Promise<number> {
  if (!asker.userId) return left('visitor', { day: visitorsToday(now).get(asker.ip) ?? 0, month: 0 });
  return left(asker.tier, await usedBy(asker.userId, now));
}

async function add(userId: string, day: string, n: number): Promise<void> {
  await getPool().query(
    `INSERT INTO assist_usage (user_id, day, questions) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, day) DO UPDATE SET questions = assist_usage.questions + EXCLUDED.questions`,
    [userId, day, n],
  );
}

/**
 * Take one question from the asker's allowance before any model call. Counting first and
 * checking after means questions sent at the same moment cannot share the last one.
 * Returns what is left, and `refund` for a question the service failed to answer; null when
 * the allowance is spent.
 */
export async function takeQuestion(asker: Asker, now: Date = new Date()): Promise<{ remaining: number; refund: () => Promise<void> } | null> {
  const { userId, ip, tier } = asker;
  if (!userId) {
    const used = visitorsToday(now);
    const n = (used.get(ip) ?? 0) + 1;
    if (n > DAILY_LIMIT.visitor) return null;
    used.set(ip, n);
    return { remaining: DAILY_LIMIT.visitor - n, refund: async () => { used.set(ip, Math.max(0, (used.get(ip) ?? 0) - 1)); } };
  }
  const day = dayOf(now);
  await add(userId, day, 1);
  const used = await usedBy(userId, now);
  if (used.day > DAILY_LIMIT[tier] || (tier === 'pro' && used.month > PRO_MONTHLY_LIMIT)) {
    await add(userId, day, -1);
    return null;
  }
  return { remaining: left(tier, used), refund: () => add(userId, day, -1) };
}

// ── Money ──

/** US dollars per million tokens, input and output. An unknown model is priced as the dearest. */
const PRICES: [prefix: string, input: number, output: number][] = [
  ['claude-haiku-5-5', 0.1, 0.5],
  ['claude-haiku-4-5', 1, 5],
  ['claude-sonnet-5', 2, 10],
  ['claude-opus-5-', 4, 20],
  ['claude-opus-5', 5, 25],
];
const DEAREST: [number, number] = [10, 50];

interface TokenUsage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

/** The cost of one model call in millionths of a dollar. */
export function costMicroUsd(model: string, usage: TokenUsage): number {
  const [, input, output] = PRICES.find(([prefix]) => model.startsWith(prefix)) ?? ['', ...DEAREST];
  // A dollar per million tokens is one millionth of a dollar per token.
  return Math.ceil(
    (usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) * 1.25 + (usage.cache_read_input_tokens ?? 0) * 0.1) * input
    + usage.output_tokens * output,
  );
}

export async function addSpend(microUsd: number, now: Date = new Date()): Promise<void> {
  await getPool().query(
    `INSERT INTO assist_spend (month, micro_usd) VALUES ($1, $2)
     ON CONFLICT (month) DO UPDATE SET micro_usd = assist_spend.micro_usd + EXCLUDED.micro_usd`,
    [monthOf(now), microUsd],
  );
}

export async function budgetLeft(now: Date = new Date()): Promise<boolean> {
  const { rows } = await getPool().query('SELECT micro_usd FROM assist_spend WHERE month = $1', [monthOf(now)]);
  return Number(rows[0]?.micro_usd ?? 0) < monthlyBudgetUsd() * 1e6;
}
