import { test } from 'node:test';
import assert from 'node:assert/strict';
import { siteFor, SITE_ORIGINS } from './sites.js';
import { ALLOWED_ORIGINS } from './app.js';
import { renderResetEmail } from './mailer.js';

test('a request is answered with links to the site it came from', () => {
  assert.equal(siteFor('https://kindofplace.com').origin, 'https://kindofplace.com');
  assert.equal(siteFor('https://www.kindofplace.com').origin, 'https://kindofplace.com');
  assert.equal(siteFor('https://naapurustot.fi').origin, 'https://naapurustot.fi');
  assert.equal(siteFor(undefined).origin, 'https://naapurustot.fi');
});

test('an unknown or look-alike origin never reaches a link', () => {
  for (const bad of ['https://evil.example', 'https://kindofplace.com.evil.example', 'http://kindofplace.com', 'null']) {
    assert.equal(siteFor(bad).origin, 'https://naapurustot.fi', bad);
  }
});

test('APP_BASE_URL moves the home site only', () => {
  process.env.APP_BASE_URL = 'https://staging.example/';
  try {
    assert.equal(siteFor('https://naapurustot.fi').origin, 'https://staging.example');
    assert.equal(siteFor('https://kindofplace.com').origin, 'https://kindofplace.com');
  } finally {
    delete process.env.APP_BASE_URL;
  }
});

test('every site origin may call the API', () => {
  for (const o of SITE_ORIGINS) assert.ok(ALLOWED_ORIGINS.includes(o), o);
});

test('the reset email names the site it was asked for on', () => {
  const home = renderResetEmail('https://naapurustot.fi/x', 'u', 'en');
  assert.equal(home.subject, 'Password reset – naapurustot.fi');
  const other = renderResetEmail('https://kindofplace.com/x', 'u', 'en', 'Kind of Place');
  assert.equal(other.subject, 'Password reset – Kind of Place');
  assert.ok(!other.html.includes('naapurustot') && !other.text.includes('naapurustot'));
});
