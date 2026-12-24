import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../utils/api';

/** Solve again before the server's 30 minutes (server/api/src/altcha.ts) run out. */
const MAX_AGE_MS = 25 * 60 * 1000;

/** Fetch a challenge and solve it in a worker. Null when either step fails. */
async function solve(): Promise<string | null> {
  const { data: challenge } = await api.altchaChallenge();
  if (!challenge) return null;
  return new Promise((resolve) => {
    const worker = new Worker(new URL('../utils/altchaWorker.ts', import.meta.url), { type: 'module' });
    const done = (solution: unknown) => {
      worker.terminate();
      resolve(solution ? JSON.stringify({ challenge, solution }) : null);
    };
    worker.onmessage = (e) => done(e.data);
    worker.onerror = () => done(null);
    worker.postMessage(challenge);
  });
}

export interface BotCheckFields { altcha: string; website: string }

/**
 * The bot check of the signup and feedback forms (server/api/src/altcha.ts). The work starts
 * when the form opens (`active`), so it is normally done before the visitor has finished
 * typing. `take()` waits for it and gives the fields to send, or null if it failed; an answer
 * works once, so the next call solves a new one.
 */
export function useBotCheck(active: boolean) {
  const pending = useRef<{ at: number; answer: Promise<string | null> } | null>(null);
  const [website, setWebsite] = useState('');

  const start = useCallback(() => {
    if (!pending.current || Date.now() - pending.current.at > MAX_AGE_MS) {
      pending.current = { at: Date.now(), answer: solve().catch(() => null) };
    }
    return pending.current.answer;
  }, []);

  useEffect(() => { if (active) void start(); }, [active, start]);

  const take = useCallback(async (): Promise<BotCheckFields | null> => {
    const answer = await start();
    pending.current = null;
    return answer ? { altcha: answer, website } : null;
  }, [start, website]);

  // A field no person sees or reaches; bots that fill in every field give themselves away.
  const trap = (
    <div aria-hidden="true" className="absolute w-px h-px overflow-hidden opacity-0 pointer-events-none">
      <input type="text" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
    </div>
  );

  return { take, trap };
}
