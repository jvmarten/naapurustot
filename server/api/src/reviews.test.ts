import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { newDb } from 'pg-mem';

/** Area reviews (reviews.ts) over the real app and the shipped migrations. */
const JWT_SECRET = randomBytes(32).toString('hex');
process.env.JWT_SECRET = JWT_SECRET;
process.env.NODE_ENV = 'test';
process.env.ADMIN_USERNAMES = 'admin';
delete process.env.RESEND_API_KEY;

const ADMIN = '11111111-1111-1111-1111-111111111111';
const PLAIN = '22222222-2222-2222-2222-222222222222';
const PRO = '33333333-3333-3333-3333-333333333333';
const ORIGIN = 'https://naapurustot.fi';
const cookie = (userId: string) => `token=${jwt.sign({ userId }, JWT_SECRET, { expiresIn: '7d' })}`;

let app: ReturnType<typeof import('./app.js').createApp>;
let pool: import('pg').Pool;
let parseReview: typeof import('./reviews.js').parseReview;

before(async () => {
  const mem = newDb();
  mem.public.registerFunction({ name: 'pg_advisory_lock', args: ['bigint' as never], returns: 'bool' as never, implementation: () => true });
  mem.public.registerFunction({ name: 'pg_advisory_unlock', args: ['bigint' as never], returns: 'bool' as never, implementation: () => true });
  mem.public.registerFunction({ name: 'gen_random_uuid', returns: 'uuid' as never, implementation: () => crypto.randomUUID(), impure: true });
  pool = new (mem.adapters.createPg().Pool)();
  const { setPool, initDb } = await import('./db.js');
  setPool(pool);
  await initDb();
  ({ parseReview } = await import('./reviews.js'));
  app = (await import('./app.js')).createApp();
});

beforeEach(async () => {
  await pool.query('DELETE FROM area_reviews');
  await pool.query('DELETE FROM users');
  await pool.query(
    `INSERT INTO users (id, username, password, display_name, comp_supporter) VALUES
       ($1, 'admin', 'x', NULL, FALSE), ($2, 'regular', 'x', NULL, FALSE), ($3, 'prouser', 'x', 'Pro Käyttäjä', TRUE)`,
    [ADMIN, PLAIN, PRO],
  );
});

const put = (user: string | null, body: unknown) => {
  const r = request(app).put('/auth/reviews').set('Origin', ORIGIN);
  return (user ? r.set('Cookie', cookie(user)) : r).send(body as object);
};
const list = async (pno = '00530') => (await request(app).get(`/reviews?pno=${pno}`)).body;

test('supporters and admins write; others and visitors cannot', async () => {
  assert.equal((await put(null, { pno: '00530', rating: 5 })).status, 401);
  assert.equal((await put(PLAIN, { pno: '00530', rating: 5 })).status, 403);
  assert.equal((await put(PRO, { pno: '00530', rating: 5, comment: 'Hyvä' })).status, 200);
  assert.equal((await put(ADMIN, { pno: '00530', rating: 2 })).status, 200);
  const all = await list();
  assert.equal(all.count, 2);
  assert.equal(all.average, 3.5);
});

test('everyone reads them, with a name and nothing else about the writer', async () => {
  await put(PRO, { pno: '0180C1090', rating: 4, comment: '<b>Hei</b>' });
  const { reviews } = await list('0180C1090');
  assert.deepEqual(Object.keys(reviews[0]).sort(), ['comment', 'id', 'name', 'rating', 'updatedAt']);
  assert.equal(reviews[0].name, 'Pro Käyttäjä');
  assert.equal((await list('03010800')).average, null);
  assert.equal((await list('00100')).average, null);
});

test('ratings go from 0 to 5 in half stars', async () => {
  assert.equal((await put(PRO, { pno: '00530', rating: 0 })).status, 200);
  assert.equal((await put(ADMIN, { pno: '00530', rating: 4.5 })).status, 200);
  const all = await list();
  assert.deepEqual(all.reviews.map((r: { rating: unknown }) => r.rating).sort(), [0, 4.5]);
  assert.equal(all.average, 2.3);
});

test('writing again replaces the review', async () => {
  await put(PRO, { pno: '00530', rating: 5, comment: 'Eka' });
  await put(PRO, { pno: '00530', rating: 1 });
  const { count, reviews } = await list();
  assert.equal(count, 1);
  assert.equal(reviews[0].rating, 1);
  assert.equal(reviews[0].comment, null);
});

test("a reader's own review, name and rights", async () => {
  await put(PRO, { pno: '00530', rating: 3 });
  const mine = (await request(app).get('/auth/reviews?pno=00530').set('Cookie', cookie(PRO))).body;
  assert.equal(mine.mine.rating, 3);
  assert.equal(mine.canReview, true);
  assert.equal(mine.admin, false);
  assert.equal(mine.name, 'Pro Käyttäjä');
  assert.equal((await request(app).get('/auth/reviews?pno=00530').set('Cookie', cookie(PLAIN))).body.canReview, false);
});

test('a lapsed supporter can still delete, and only their own', async () => {
  await put(PRO, { pno: '00530', rating: 3 });
  await put(ADMIN, { pno: '00530', rating: 4 });
  await pool.query('UPDATE users SET comp_supporter = FALSE WHERE id = $1', [PRO]);
  assert.equal((await put(PRO, { pno: '00530', rating: 1 })).status, 403);
  assert.equal((await request(app).delete('/auth/reviews?pno=00530').set('Origin', ORIGIN).set('Cookie', cookie(PRO))).status, 200);
  const { count, reviews } = await list();
  assert.equal(count, 1);
  assert.equal(reviews[0].rating, 4);
});

test('an admin removes any review; a supporter cannot use that route', async () => {
  await put(PRO, { pno: '00530', rating: 1, comment: 'x' });
  const { id } = (await list()).reviews[0];
  const del = (u: string) => request(app).delete(`/auth/admin/reviews/${id}`).set('Origin', ORIGIN).set('Cookie', cookie(u));
  assert.equal((await del(PRO)).status, 403);
  assert.equal((await del(ADMIN)).status, 200);
  assert.equal((await list()).count, 0);
  assert.equal((await del(ADMIN)).status, 404);
});

test('bad input is refused', async () => {
  for (const bad of [null, {}, { pno: 'x', rating: 3 }, { pno: '00530', rating: -0.5 }, { pno: '00530', rating: 5.5 }, { pno: '00530', rating: 2.3 }, { pno: '00530', rating: NaN }, { pno: '00530' },
    { pno: '00530', rating: '3' }, { pno: '00530', rating: 3, comment: 'a'.repeat(1001) }, { pno: '00530', rating: 3, comment: 5 }]) {
    assert.equal(parseReview(bad), null, JSON.stringify(bad)?.slice(0, 60));
  }
  assert.equal(parseReview({ pno: '00530', rating: 3, comment: '  a\r\nb\u0000\u202e ' })?.comment, 'a\nb');
  assert.equal(parseReview({ pno: '00530', rating: 3, comment: '   ' })?.comment, null);
  assert.equal((await request(app).get("/reviews?pno=00530'--")).status, 400);
});

test('the export carries them', async () => {
  await put(PRO, { pno: '00530', rating: 4, comment: 'Oma' });
  const res = await request(app).get('/auth/export').set('Cookie', cookie(PRO));
  assert.equal(res.status, 200);
  assert.equal(res.body.reviews[0].comment, 'Oma');
});
