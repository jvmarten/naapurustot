import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { newDb } from 'pg-mem';

/** The listings pilot through the real app: who may read and write it, and what it accepts. */
const JWT_SECRET = 'test-jwt-secret-for-listings';
process.env.JWT_SECRET = JWT_SECRET;
process.env.NODE_ENV = 'test';
process.env.ADMIN_USERNAMES = 'admin';
const TOKEN = 'test-import-token-that-is-long-enough';
process.env.LISTINGS_IMPORT_TOKEN = TOKEN;

const ADMIN_ID = '11111111-1111-1111-1111-111111111111';
const USER_ID = '22222222-2222-2222-2222-222222222222';
const PATH = '/auth/admin/listings';
const cookie = (userId: string) => `token=${jwt.sign({ userId }, JWT_SECRET, { expiresIn: '7d' })}`;

// Not a real home: test input only.
const home = (n: number) => ({
  url: `https://asunnot.oikotie.fi/myytavat-asunnot/helsinki/${n}`, address: `Testikatu ${n}`,
  price: 250000 + n, size: 38.5, rooms: 1, lon: 24.95, lat: 60.184,
  photo: `https://cdn.asunnot.oikotie.fi/a-_=/full-fit-in/708x444/filters:background_color(white):quality(60)/source/${n}` as string | null,
});

let app: ReturnType<typeof import('./app.js').createApp>;
let pool: import('pg').Pool;

before(async () => {
  const mem = newDb();
  mem.public.registerFunction({ name: 'pg_advisory_lock', args: ['bigint' as never], returns: 'bool' as never, implementation: () => true });
  mem.public.registerFunction({ name: 'pg_advisory_unlock', args: ['bigint' as never], returns: 'bool' as never, implementation: () => true });
  mem.public.registerFunction({ name: 'gen_random_uuid', returns: 'uuid' as never, implementation: () => crypto.randomUUID(), impure: true });
  pool = new (mem.adapters.createPg().Pool)();
  const { setPool, initDb } = await import('./db.js');
  setPool(pool);
  await initDb(); // the shipped schema and migrations, not a copy of them
  await pool.query(`INSERT INTO users (id, username, password) VALUES ($1, 'admin', 'x'), ($2, 'regular', 'x')`, [ADMIN_ID, USER_ID]);
  app = (await import('./app.js')).createApp();
});

beforeEach(async () => { await pool.query('DELETE FROM listings'); });

const put = (listings: unknown, auth = `Bearer ${TOKEN}`, pno = '00530') =>
  request(app).put('/listings').set('Authorization', auth).send({ pno, listings });
const list = (user = ADMIN_ID) => request(app).get(`${PATH}?pno=00530`).set('Cookie', cookie(user));

test('only an admin reads the list', async () => {
  await put([home(1)]);
  assert.equal((await request(app).get(`${PATH}?pno=00530`)).status, 401);
  assert.equal((await list(USER_ID)).status, 403);
  const res = await list();
  assert.equal(res.headers['cache-control'], 'no-store');
  const { importedAt, ...rest } = res.body.listings[0];
  assert.deepEqual(rest, home(1));
  assert.ok(importedAt);
});

test('only the import token writes, and an unset or short one admits nobody', async () => {
  assert.equal((await put([home(1)], '')).status, 401);
  assert.equal((await put([home(1)], 'Bearer wrong')).status, 401);
  assert.equal((await request(app).put('/listings').set('Cookie', cookie(ADMIN_ID)).send({ pno: '00530', listings: [home(1)] })).status, 401);
  const { importAllowed } = await import('./listings.js');
  assert.equal(importAllowed('Bearer ', ''), false);
  assert.equal(importAllowed('Bearer short', 'short'), false);
});

test('an import replaces the whole list', async () => {
  await put([home(1), home(2)]);
  assert.deepEqual((await put([home(2), home(3)])).body, { saved: 2 });
  assert.deepEqual((await list()).body.listings.map((l: { address: string }) => l.address), ['Testikatu 2', 'Testikatu 3']);
});

test('rentals go in beside homes for sale, and a photo is optional', async () => {
  const rental = { ...home(5), url: 'https://asunnot.oikotie.fi/vuokra-asunnot/helsinki/5', price: 678, photo: null };
  assert.deepEqual((await put([home(1), rental])).body, { saved: 2 });
  const [first] = (await list()).body.listings;
  assert.equal(first.url, rental.url);
  assert.equal(first.photo, null);
});

test('a rent is no sale price, and only a photo of Oikotie\'s passes', async () => {
  const { parseListing } = await import('./listings.js');
  assert.ok(parseListing(home(2)));
  for (const d of [{ price: 678 }, { photo: 1 }, { photo: 'https://example.com/1.jpg' }, { photo: 'https://cdn.asunnot.oikotie.fi/" onerror=' }]) {
    assert.equal(parseListing({ ...home(2), ...d }), null, JSON.stringify(d));
  }
});

test('a bad import is refused and leaves the list alone', async () => {
  await put([home(1)]);
  const bad: unknown[] = [
    [], 'x', [home(2), home(2)], [{ ...home(2), url: 'javascript:alert(1)' }], [{ ...home(2), url: 'https://example.com/1' }],
    [{ ...home(2), price: '1' }], [{ ...home(2), size: 0 }], [{ ...home(2), address: ' ' }], [{ ...home(2), rooms: 1.5 }], [{ ...home(2), lat: 0 }],
  ];
  for (const b of bad) assert.equal((await put(b)).status, 400, JSON.stringify(b));
  assert.equal((await put([home(2)], undefined, '00100')).status, 400);
  assert.equal((await list()).body.listings.length, 1);
});

test('a full-size import fits the body limit', async () => {
  assert.deepEqual((await put(Array.from({ length: 700 }, (_, n) => home(n)))).body, { saved: 700 });
});
