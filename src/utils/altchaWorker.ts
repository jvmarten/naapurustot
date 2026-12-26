/** Solves the bot check's proof of work off the main thread (src/hooks/useBotCheck.tsx). */
import { solveChallenge, type Challenge } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/web/pbkdf2';

self.onmessage = async (e: MessageEvent<Challenge>) => {
  if (e.origin && e.origin !== self.origin) return; // a worker's own page sends ''
  const challenge = e.data;
  self.postMessage(await solveChallenge({ challenge, deriveKey }).catch(() => null));
};
