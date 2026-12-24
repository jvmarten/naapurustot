/**
 * Bot check for signup and feedback: ALTCHA proof of work, on our own server.
 *
 * GET /altcha hands out a signed challenge; the visitor's browser spends a moment of
 * background work on it (src/utils/altchaWorker.ts) and sends the answer with the form.
 * No third party, no puzzle, and nothing tied to a domain name, so a new site address
 * needs no setup. It makes bulk abuse cost something and turns away form bots that run
 * no JavaScript; the per-IP limits on both routes are what bound the rest.
 */
import { createHmac, randomInt } from 'node:crypto';
import { Router, Request, Response } from 'express';
import { createChallenge, verifySolution, type Challenge, type Solution } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';
import { rateLimit } from './rateLimit.js';

/**
 * PBKDF2 rounds per try, and the range the answer is drawn from. The answer is drawn, not
 * left to luck, so the wait has a ceiling: at most MAX_COUNTER tries of COST rounds.
 */
const COST = 5_000;
const MIN_COUNTER = 40;
const MAX_COUNTER = 120;
/** Mirrored by src/hooks/useBotCheck.tsx, which solves again before this runs out. */
const TTL_MS = 30 * 60 * 1000;

/**
 * The signing keys come from JWT_SECRET, so there is no second secret to set and forget
 * (a missing one used to close signup). Domain-separated: neither key reveals the other.
 */
function signingKey(purpose: string): string | null {
  const secret = process.env.JWT_SECRET;
  return secret ? createHmac('sha256', secret).update(`altcha:${purpose}`).digest('hex') : null;
}

/** Answers already used, by challenge signature, until they would have expired anyway. */
const used = new Map<string, number>();
setInterval(() => {
  const now = Date.now();
  for (const [signature, until] of used) if (until <= now) used.delete(signature);
}, 60 * 1000).unref();

export async function newChallenge(now = Date.now()): Promise<Challenge | null> {
  const key = signingKey('challenge');
  const answerKey = signingKey('answer');
  if (!key || !answerKey) return null;
  return createChallenge({
    algorithm: 'PBKDF2/SHA-256',
    cost: COST,
    counter: randomInt(MIN_COUNTER, MAX_COUNTER + 1),
    deriveKey,
    expiresAt: new Date(now + TTL_MS),
    hmacSignatureSecret: key,
    hmacKeySignatureSecret: answerKey,
  });
}

/** True once per solved challenge. Anything malformed, expired, altered or reused is false. */
export async function verifyAnswer(payload: unknown): Promise<boolean> {
  const key = signingKey('challenge');
  const answerKey = signingKey('answer');
  if (!key || !answerKey || typeof payload !== 'string' || payload.length > 4096) return false;
  try {
    const { challenge, solution } = JSON.parse(payload) as { challenge: Challenge; solution: Solution };
    const signature = challenge.signature;
    if (typeof signature !== 'string') return false;
    const result = await verifySolution({
      challenge, solution, deriveKey, hmacSignatureSecret: key, hmacKeySignatureSecret: answerKey,
    });
    // Only an exact signature verifies, so it is a safe key for "seen before".
    if (!result.verified || used.has(signature)) return false;
    used.set(signature, Date.now() + TTL_MS);
    return true;
  } catch {
    return false;
  }
}

/**
 * The check both forms run. `website` is a field no person sees (useBotCheck.tsx); a bot
 * that fills in everything fills it too. Outside production a request with no answer
 * passes, so the API can be tried by hand.
 */
export async function isHuman(body: unknown): Promise<boolean> {
  const { altcha, website } = (body ?? {}) as { altcha?: unknown; website?: unknown };
  if (website) return false;
  if (altcha === undefined && process.env.NODE_ENV !== 'production') return true;
  return verifyAnswer(altcha);
}

const router = Router();

router.get('/', rateLimit(120, 60 * 60 * 1000, 'altcha'), async (_req: Request, res: Response): Promise<void> => {
  res.setHeader('Cache-Control', 'no-store');
  const challenge = await newChallenge();
  if (!challenge) { res.status(503).json({ error: 'Bot verification is unavailable' }); return; }
  res.json(challenge);
});

export default router;
