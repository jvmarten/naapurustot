import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { newDb } from 'pg-mem';

/**
 * The AI assistant over the real app, the shipped data and the shipped migrations. Only the
 * model is a stand-in: each test scripts its turns, and everything around them is the code
 * that runs in production.
 */
const JWT_SECRET = randomBytes(32).toString('hex');
process.env.JWT_SECRET = JWT_SECRET;
process.env.NODE_ENV = 'test';
process.env.ADMIN_USERNAMES = 'admin';
process.env.ANTHROPIC_API_KEY = 'test';
delete process.env.ASSIST_MODEL;
delete process.env.ASSIST_MONTHLY_BUDGET_USD;

const PLAIN = '22222222-2222-2222-2222-222222222222';
const PRO = '33333333-3333-3333-3333-333333333333';
const ORIGIN = 'https://naapurustot.fi';
const cookie = (userId: string) => `token=${jwt.sign({ userId }, JWT_SECRET, { expiresIn: '7d' })}`;

let app: ReturnType<typeof import('./app.js').createApp>;
let pool: import('pg').Pool;
let assist: typeof import('./assist.js');
let data: typeof import('./assistData.js');
let usage: typeof import('./assistUsage.js');

type Create = import('./assist.js').CreateMessage;
type Reply = Awaited<ReturnType<Create>>;
const tokens = { input_tokens: 1000, output_tokens: 100 } as Reply['usage'];
const say = (text: string): Reply => ({ stop_reason: 'end_turn', usage: tokens, content: [{ type: 'text', text, citations: null }] as Reply['content'] });
const call = (name: string, input: unknown, id = 'call_1'): Reply => ({ stop_reason: 'tool_use', usage: tokens, content: [{ type: 'tool_use', id, name, input }] as unknown as Reply['content'] });

/** Play these replies in order, keeping a copy of every request. */
function script(...replies: (Reply | Error)[]) {
  const bodies: Parameters<Create>[0][] = [];
  assist.setCreateMessage(async (body) => {
    bodies.push(structuredClone(body));
    const next = replies.length > 1 ? replies.shift() : replies[0];
    if (next instanceof Error) throw next;
    return next as Reply;
  });
  return bodies;
}

before(async () => {
  const mem = newDb();
  mem.public.registerFunction({ name: 'pg_advisory_lock', args: ['bigint' as never], returns: 'bool' as never, implementation: () => true });
  mem.public.registerFunction({ name: 'pg_advisory_unlock', args: ['bigint' as never], returns: 'bool' as never, implementation: () => true });
  mem.public.registerFunction({ name: 'gen_random_uuid', returns: 'uuid' as never, implementation: () => crypto.randomUUID(), impure: true });
  pool = new (mem.adapters.createPg().Pool)();
  const { setPool, initDb } = await import('./db.js');
  setPool(pool);
  await initDb();
  assist = await import('./assist.js');
  data = await import('./assistData.js');
  usage = await import('./assistUsage.js');
});

beforeEach(async () => {
  // A new app would share the router's rate limiters, so tests stay under ten questions a minute
  // by using takeQuestion directly where they need many.
  app = (await import('./app.js')).createApp();
  await pool.query('DELETE FROM assist_usage');
  await pool.query('DELETE FROM assist_spend');
  await pool.query('DELETE FROM users');
  await pool.query(
    'INSERT INTO users (id, username, password, comp_supporter) VALUES ($1, \'regular\', \'x\', FALSE), ($2, \'prouser\', \'x\', TRUE)',
    [PLAIN, PRO],
  );
});

const ask = (user: string | null, body: object = { query: 'Missä asua?', lang: 'fi' }, origin = ORIGIN) => {
  const r = request(app).post('/assist/query').set('Origin', origin);
  return (user ? r.set('Cookie', cookie(user)) : r).send(body);
};
const status = async (user: string | null) => {
  const r = request(app).get('/assist');
  return (await (user ? r.set('Cookie', cookie(user)) : r)).body;
};
const result = (name: string, input: unknown) => data.runTool(name, input, 'home').result as Record<string, never>;

// ── The lookups ──

test('a search obeys its limits, and areas without a measured value are counted, not guessed', () => {
  const out = result('search_areas', { place: 'Tampere', filters: [{ metric: 'price_sqm', max: 2500 }], rank_by: [{ metric: 'tree_canopy_pct', want: 'high' }], limit: 10 }) as unknown as {
    areas_considered: number; matching: number; left_out_for_no_measured_value?: Record<string, number>;
    best: { municipality: string; figures: Record<string, { value: number }> }[];
  };
  assert.ok(out.best.length > 1);
  for (const a of out.best) {
    assert.equal(a.municipality, 'Tampere');
    assert.ok(a.figures.price_sqm.value <= 2500);
  }
  const canopy = out.best.map((a) => a.figures.tree_canopy_pct.value);
  assert.deepEqual(canopy, [...canopy].sort((x, y) => y - x), 'greenest first');
  assert.ok(out.matching <= out.areas_considered - (out.left_out_for_no_measured_value?.price_sqm ?? 0));
});

test('"low" ranks the lowest first', () => {
  const { best } = result('search_areas', { place: 'Helsinki', rank_by: [{ metric: 'noise_db', want: 'low' }], limit: 5 }) as unknown as { best: { figures: { noise_db: { value: number } } }[] };
  const noise = best.map((a) => a.figures.noise_db.value);
  assert.deepEqual(noise, [...noise].sort((x, y) => x - y));
});

test('distances are measured from the place', () => {
  const { best } = result('search_areas', { near: { place: 'Kallio, Helsinki', max_km: 3 }, limit: 10 }) as unknown as { best: { km: number }[] };
  assert.ok(best.length > 3);
  assert.ok(best.every((a) => a.km <= 3));
});

test('places are found in Finnish and Swedish, by code and by region', () => {
  const considered = (place: string) => (result('search_areas', { place }) as unknown as { areas_considered: number }).areas_considered;
  assert.equal(considered('Helsingfors'), considered('helsinki'));
  assert.ok(considered('Helsingin seutu') > considered('Helsinki'));
  const names = (areas: string[]) => (result('get_areas', { areas }) as unknown as { areas: { postal_code: string }[] }).areas.map((a) => a.postal_code);
  assert.deepEqual(names(['Berghäll', '00100']), ['00530', '00100']);
});

test('an unclear or unknown name comes back as words the model can act on', () => {
  const fails = (name: string, input: unknown) => { try { data.runTool(name, input, 'home'); } catch (e) { return e as Error; } return null; };
  for (const [name, input, words] of [
    ['get_areas', { areas: ['Vallila'] }, /could mean.*00510.*00550/],
    ['get_areas', { areas: ['Helsinki'] }, /search_areas/],
    ['get_areas', { areas: ['Atlantis'] }, /No area/],
    ['search_areas', { filters: [{ metric: 'origin_africa_pct', max: 1 }] }, /Invalid input/],
    ['drop_tables', {}, /no tool/],
  ] as const) {
    const err = fails(name, input);
    assert.ok(err instanceof data.LookupError, `${name} ${JSON.stringify(input)}`);
    assert.match(err.message, words);
  }
});

test('an estimate is marked as one, and never decides who matches', () => {
  const areas = (result('search_areas', { limit: 10, rank_by: [{ metric: 'quality', want: 'high' }] }) as unknown as { best: { postal_code: string; figures: { rent_sqm: { estimate?: number } | null } }[] }).best;
  const estimated = areas.find((a) => a.figures.rent_sqm?.estimate);
  assert.ok(estimated, 'the data still has an area with an estimated rent among the best');
  const byRent = result('search_areas', { place: estimated.postal_code, rank_by: [{ metric: 'rent_sqm', want: 'low' }] }) as unknown as { matching: number };
  assert.equal(byRent.matching, 0);
  const area = data.areaByPno(estimated.postal_code)!;
  assert.equal(data.areaCard(area, ['rent_sqm'], 'en', 'home').figures[0].estimated, true);
});

test('similar areas leave out the area itself', () => {
  const out = result('similar_areas', { area: '00530', place: 'Turku' }) as unknown as { compared_on: string[]; most_similar_first: { municipality: string; postal_code: string }[] };
  assert.equal(out.most_similar_first.length, 5);
  assert.ok(out.most_similar_first.every((a) => a.municipality === 'Turku'));
});

test('nothing about origin, language, gender or votes can be looked up', () => {
  for (const m of data.METRICS) assert.doesNotMatch(`${m.id} ${m.about}`, /foreign|language|origin|gender|party|vote|politic/i);
});

test('the prompt says which figures exist only for a whole town, crime among them', () => {
  assert.match(assist.SYSTEM_PROMPT, /- crime: .*whole municipality/);
  assert.doesNotMatch(assist.SYSTEM_PROMPT, /- price_sqm: .*whole municipality/);
});

// ── A question ──

test('looks up, answers, and shows figures taken from the data', async () => {
  const bodies = script(call('get_areas', { areas: ['Kallio, Helsinki'], metrics: ['tree_canopy_pct'] }), say('[Kallio](00530) on tiivis.'));
  const res = await ask(PLAIN);
  assert.equal(res.status, 200);
  assert.equal(res.body.answer, '[Kallio](00530) on tiivis.');
  assert.equal(res.body.remaining, 2);
  const [card] = res.body.areas;
  assert.equal(card.pno, '00530');
  assert.equal(card.figures[0].value, data.valueOf(data.areaByPno('00530')!, 'tree_canopy_pct', 'home'));
  assert.ok(card.figures[0].label);
  // The second request repeats the first one's turns unchanged and adds to them.
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[1].messages.slice(0, 1), bodies[0].messages);
  assert.equal(bodies[1].messages.length, 3);
  assert.equal(bodies[0].model, 'claude-haiku-5-5');
});

test('a link to an area that was never looked up becomes plain text', async () => {
  script(call('get_areas', { areas: ['00530'] }), say('[Kallio](00530), [Keksitty](99999) tai [Ullanlinna](00140).'));
  const res = await ask(PLAIN);
  assert.equal(res.body.answer, '[Kallio](00530), Keksitty tai Ullanlinna.');
  assert.deepEqual(res.body.areas.map((a: { pno: string }) => a.pno), ['00530']);
});

test('a follow-up carries the earlier exchange, and may name its areas again', async () => {
  const bodies = script(say('[Kallio](00530) on lähempänä.'));
  const res = await ask(PLAIN, { query: 'Kumpi on lähempänä?', lang: 'fi', pno: '00100', history: [{ question: 'Missä?', answer: '[Kallio](00530).' }] });
  assert.equal(res.body.areas.length, 1);
  assert.deepEqual(bodies[0].messages.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.match(String(bodies[0].messages[2].content), /00100/);
});

test('a wrong lookup goes back to the model as an error it can correct', async () => {
  const bodies = script(call('get_areas', { areas: ['Atlantis'] }), say('En löytänyt aluetta.'));
  assert.equal((await ask(PLAIN)).status, 200);
  const [block] = bodies[1].messages[2].content as { is_error?: boolean }[];
  assert.equal(block.is_error, true);
});

test('a model that only looks things up is stopped, and the question given back', async () => {
  const bodies = script(call('search_areas', {}));
  assert.equal((await ask(PLAIN)).status, 502);
  assert.equal(bodies.length, 6);
  assert.deepEqual(bodies.at(-1)?.tool_choice, { type: 'none' });
  assert.equal((await status(PLAIN)).remaining, 3);
  // The calls were still paid for.
  const { rows } = await pool.query('SELECT micro_usd FROM assist_spend');
  assert.equal(Number(rows[0].micro_usd), 6 * usage.costMicroUsd('claude-haiku-5-5', tokens));
});

test('a failed call gives the question back; a declined one does not', async () => {
  script(new Error('down'));
  assert.equal((await ask(PLAIN)).status, 502);
  assert.equal((await status(PLAIN)).remaining, 3);
  script({ stop_reason: 'refusal', usage: tokens, content: [] });
  assert.equal((await ask(PLAIN)).status, 422);
  assert.equal((await status(PLAIN)).remaining, 2);
});

test('the quality index is the one the asking site shows', () => {
  const area = data.areaByPno('00530')!;
  assert.notEqual(data.valueOf(area, 'quality', 'home'), data.valueOf(area, 'quality', 'global'));
});

test('parseQuestion refuses what is not a question', () => {
  for (const body of [null, {}, { query: '  ' }, { query: 'x'.repeat(501) }, { query: 'x', history: [{ question: 'a' }] }]) assert.equal(assist.parseQuestion(body), null);
  const long = assist.parseQuestion({ query: 'x', lang: 'de', history: Array.from({ length: 9 }, () => ({ question: 'a', answer: 'b' })) });
  assert.equal(long?.history.length, 3);
  assert.equal(long?.lang, 'fi');
});

// ── Allowances ──

test('one question without an account, three with one', async () => {
  assert.deepEqual(await status(null), { configured: true, tier: 'visitor', limit: 1, remaining: 1 });
  const ip = '203.0.113.9';
  const visitor = await usage.askerFor(null, ip);
  assert.equal((await usage.takeQuestion(visitor))?.remaining, 0);
  assert.equal(await usage.takeQuestion(visitor), null);
  assert.equal(await usage.remaining({ ...visitor, ip: '203.0.113.10' }), 1, 'another address has its own');
  const tomorrow = new Date(Date.now() + 86_400_000);
  assert.equal(await usage.remaining(visitor, tomorrow), 1);

  const free = await usage.askerFor(PLAIN, ip);
  assert.equal(free.tier, 'free');
  for (const left of [2, 1, 0]) assert.equal((await usage.takeQuestion(free))?.remaining, left);
  script(say('never reached'));
  const res = await ask(PLAIN);
  assert.equal(res.status, 429);
  assert.equal(res.body.error, 'No questions left');
  assert.equal((await status(PLAIN)).remaining, 0);
});

test('PRO gets fifty a day within a monthly cap, and a refused question is not counted', async () => {
  const pro = await usage.askerFor(PRO, '');
  assert.equal(pro.tier, 'pro');
  const now = new Date('2027-03-20T12:00:00Z');
  await pool.query('INSERT INTO assist_usage (user_id, day, questions) VALUES ($1, \'2027-02-28\', 400), ($1, \'2027-03-01\', $2)', [PRO, usage.PRO_MONTHLY_LIMIT - 2]);
  assert.equal(await usage.remaining(pro, now), 2);
  assert.equal((await usage.takeQuestion(pro, now))?.remaining, 1);
  const second = await usage.takeQuestion(pro, now);
  assert.equal(second?.remaining, 0);
  assert.equal(await usage.takeQuestion(pro, now), null);
  await second?.refund();
  assert.equal(await usage.remaining(pro, now), 1);
});

test('at the spending cap nobody is answered and no question is used', async () => {
  await usage.addSpend(usage.monthlyBudgetUsd() * 1e6);
  const bodies = script(say('no'));
  const res = await ask(PRO);
  assert.equal(res.status, 503);
  assert.equal(res.body.error, 'Assistant resting');
  assert.equal(bodies.length, 0);
  assert.equal((await status(PRO)).remaining, 50);
});

test('an unreadable cap is the default one, and an unknown model the dearest', () => {
  for (const v of ['', 'lots', '-5']) { process.env.ASSIST_MONTHLY_BUDGET_USD = v; assert.equal(usage.monthlyBudgetUsd(), 20); }
  process.env.ASSIST_MONTHLY_BUDGET_USD = '0';
  assert.equal(usage.monthlyBudgetUsd(), 0);
  delete process.env.ASSIST_MONTHLY_BUDGET_USD;
  const u = { input_tokens: 1e6, output_tokens: 1e6 };
  assert.equal(usage.costMicroUsd('claude-haiku-5-5', u), 600_000);
  assert.equal(usage.costMicroUsd('claude-opus-5-6', u), 24e6);
  assert.equal(usage.costMicroUsd('claude-opus-5', u), 30e6);
  assert.equal(usage.costMicroUsd('something-new', u), 60e6);
});

test('without a key it is off, and another site cannot spend it', async () => {
  assert.equal((await ask(null, undefined, 'https://evil.example')).status, 403);
  delete process.env.ANTHROPIC_API_KEY;
  assert.deepEqual(await status(null), { configured: false });
  assert.equal((await ask(null)).status, 503);
  process.env.ANTHROPIC_API_KEY = 'test';
});
