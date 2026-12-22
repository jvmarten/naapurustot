import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { newDb } from 'pg-mem';
import { acceptedDay, validPoints, helsinkiDay, dailyStats, validAnswers, recordAnswers, dailyAnswers, MAX_POINTS } from './quiz.js';

// ── validation (pure) ──

test('helsinkiDay follows the Finnish calendar, not UTC', () => {
  // 22:30 UTC on 20 Dec is already 21 Dec in Helsinki (UTC+2 in winter).
  assert.equal(helsinkiDay(new Date(Date.UTC(2026, 11, 20, 22, 30))), '2026-12-21');
  assert.equal(helsinkiDay(new Date(Date.UTC(2026, 11, 20, 21, 30))), '2026-12-20');
});

test('acceptedDay takes today or yesterday only', () => {
  const now = new Date(Date.UTC(2026, 11, 21, 10));
  assert.equal(acceptedDay('2026-12-21', now), true);
  assert.equal(acceptedDay('2026-12-20', now), true);
  assert.equal(acceptedDay('2026-12-19', now), false);
  assert.equal(acceptedDay('2026-12-22', now), false);
  assert.equal(acceptedDay('2026-1-21', now), false);
  assert.equal(acceptedDay(20261221, now), false);
  // Across a month boundary.
  assert.equal(acceptedDay('2026-12-31', new Date(Date.UTC(2027, 0, 1, 10))), true);
});

test('validPoints takes a whole score between 0 and the maximum', () => {
  assert.equal(validPoints(0), true);
  assert.equal(validPoints(MAX_POINTS), true);
  assert.equal(validPoints(MAX_POINTS + 1), false);
  assert.equal(validPoints(-1), false);
  assert.equal(validPoints(12.5), false);
  assert.equal(validPoints('100'), false);
});

// ── statistics (pg-mem) ──

let pool: import('pg').Pool;

before(async () => {
  const mem = newDb();
  const pgAdapter = mem.adapters.createPg();
  pool = new pgAdapter.Pool();
  const { setPool } = await import('./db.js');
  setPool(pool);
  await pool.query(`CREATE TABLE quiz_daily_scores (
    day VARCHAR(10) NOT NULL,
    points INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE TABLE quiz_daily_answers (
    day VARCHAR(10) NOT NULL,
    question SMALLINT NOT NULL,
    answer DOUBLE PRECISION NOT NULL,
    n INTEGER NOT NULL,
    PRIMARY KEY (day, question, answer)
  )`);
});

beforeEach(async () => {
  await pool.query('DELETE FROM quiz_daily_scores');
});

test('dailyStats counts the day\'s scores and those strictly lower', async () => {
  for (const p of [100, 400, 400, 900, 1200]) {
    await pool.query('INSERT INTO quiz_daily_scores (day, points) VALUES ($1, $2)', ['2026-12-21', p]);
  }
  await pool.query('INSERT INTO quiz_daily_scores (day, points) VALUES ($1, $2)', ['2026-12-20', 50]);
  assert.deepEqual(await dailyStats('2026-12-21', 400), { n: 5, below: 1 });
  assert.deepEqual(await dailyStats('2026-12-21', 1300), { n: 5, below: 5 });
  assert.deepEqual(await dailyStats('2026-12-19', 400), { n: 0, below: 0 });
});

test('validAnswers takes nine option indexes, slider values or timeouts', () => {
  const ok = [0, 3, 12.5, null, 60000, 1, 2, 0, null];
  assert.equal(validAnswers(ok), true);
  assert.equal(validAnswers(ok.slice(1)), false);
  assert.equal(validAnswers([...ok.slice(1), -1]), false);
  assert.equal(validAnswers([...ok.slice(1), '1']), false);
  assert.equal(validAnswers([...ok.slice(1), Infinity]), false);
  assert.equal(validAnswers(undefined), false);
});

test('answers are counted per question, timeouts apart, days apart', async () => {
  await recordAnswers('2026-12-23', [0, 1, 22.5, null, 0, 0, 0, 0, 0]);
  await recordAnswers('2026-12-23', [0, 2, 22.5, 3, 0, 0, 0, 0, 0]);
  await recordAnswers('2026-12-24', [3, 3, 3, 3, 3, 3, 3, 3, 3]);
  const a = await dailyAnswers('2026-12-23');
  assert.deepEqual(a.slice(0, 5), [[[0, 2]], [[1, 1], [2, 1]], [[22.5, 2]], [[-1, 1], [3, 1]], [[0, 2]]]);
  assert.deepEqual(await dailyAnswers('2026-12-25'), Array.from({ length: 9 }, () => []));
});
