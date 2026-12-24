import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { solveChallenge, type Challenge } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';

process.env.JWT_SECRET = 'test-jwt-secret-for-altcha';

const mod = import('./altcha.js');

async function solve(challenge: Challenge): Promise<string> {
  return JSON.stringify({ challenge, solution: await solveChallenge({ challenge, deriveKey }) });
}

test('a solved challenge passes once and never again', async () => {
  const { newChallenge, verifyAnswer } = await mod;
  const answer = await solve((await newChallenge())!);
  assert.equal(await verifyAnswer(answer), true);
  assert.equal(await verifyAnswer(answer), false);
});

test('a wrong, altered, unsigned or malformed answer fails', async () => {
  const { newChallenge, verifyAnswer } = await mod;
  const challenge = (await newChallenge())!;
  const solved = JSON.parse(await solve(challenge));

  // The published prefix alone is not the answer.
  const guess = { counter: 1, derivedKey: challenge.parameters.keyPrefix.padEnd(64, '0'), time: 1 };
  assert.equal(await verifyAnswer(JSON.stringify({ challenge, solution: guess })), false);
  // Made easier, or valid for longer, than it was signed.
  for (const change of [{ cost: 1 }, { expiresAt: 9_999_999_999 }]) {
    const altered = { ...solved, challenge: { ...challenge, parameters: { ...challenge.parameters, ...change } } };
    assert.equal(await verifyAnswer(JSON.stringify(altered)), false);
  }
  assert.equal(await verifyAnswer(JSON.stringify({ ...solved, challenge: { parameters: challenge.parameters } })), false);
  for (const junk of ['', 'null', '{}', '[]', 'x', 42, null, undefined, {}, 'a'.repeat(5000)]) {
    assert.equal(await verifyAnswer(junk), false);
  }
  // None of that used the challenge up.
  assert.equal(await verifyAnswer(JSON.stringify(solved)), true);
});

test('an expired challenge fails even when solved', async () => {
  const { newChallenge, verifyAnswer } = await mod;
  assert.equal(await verifyAnswer(await solve((await newChallenge(Date.now() - 31 * 60 * 1000))!)), false);
});

test('production refuses a form with no answer, and any form with the hidden field filled', async () => {
  const { isHuman, newChallenge } = await mod;
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    assert.equal(await isHuman({}), false);
    assert.equal(await isHuman(undefined), false);
    const altcha = await solve((await newChallenge())!);
    assert.equal(await isHuman({ altcha, website: 'https://spam.example' }), false);
    assert.equal(await isHuman({ altcha, website: '' }), true);
  } finally {
    if (before === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = before;
  }
});

test('GET /altcha serves an uncached challenge that signup and feedback accept', async () => {
  const { createApp } = await import('./app.js');
  const app = createApp();
  const res = await request(app).get('/altcha');
  assert.equal(res.status, 200);
  assert.equal(res.headers['cache-control'], 'no-store');

  const send = (altcha: string) => request(app).post('/feedback')
    .set('Origin', 'https://kindofplace.com').send({ message: 'hi', altcha });
  const altcha = await solve(res.body);
  // 503: past the bot check, and no mail key to send with in a test.
  assert.equal((await send(altcha)).status, 503);
  assert.equal((await send(altcha)).status, 403);
});
