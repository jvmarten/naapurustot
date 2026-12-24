/**
 * Last step of `npm run build:pages`: dist/ becomes two sites in one folder.
 *
 *   - every page gets its own site's addresses and name (lib/two-sites.mjs);
 *   - dist/_global/ holds what kindofplace.com answers differently at the same address:
 *     robots.txt, llms.txt, and the sitemaps generate-sitemap.mjs put there.
 *
 * dist/_global/robots.txt is also the sign Caddy looks for: a release that has it gets the
 * redirects between the sites, an older one is served as before.
 */
import { readFileSync, writeFileSync, readdirSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FINNISH_DIRS, forItsSite } from './lib/two-sites.mjs';
import { assertHeadIntegrity } from './prerender-lib.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const read = (f) => readFileSync(join(DIST, f), 'utf-8');

// A new folder of pages must be told apart here and in the Caddyfile, or it answers on both sites.
const SHARED = ['_global', 'api', 'assets', 'data', 'en', 'flags', 'oembed', 'og', 'sv', 'uusi-salasana'];
const folders = readdirSync(DIST, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
const unknown = folders.filter((d) => !SHARED.includes(d) && !FINNISH_DIRS.includes(d));
if (unknown.length) throw new Error(`[split] whose are these folders: ${unknown.join(', ')}? (lib/two-sites.mjs)`);
const caddy = readFileSync(join(ROOT, 'server', 'caddy', 'Caddyfile'), 'utf-8').match(/path_regexp fi \^\/\(([^)]*)\)/)?.[1].split('|') ?? [];
const missing = FINNISH_DIRS.filter((d) => d !== 'live' && !caddy.includes(d));
if (missing.length) throw new Error(`[split] the Caddyfile's @finnish lacks ${missing.join(', ')}`);

let pages = 0;
function convert(file, lang) {
  const before = read(file);
  const after = forItsSite(before, lang);
  if (file.endsWith('.html') && after.includes('rel="canonical"')) assertHeadIntegrity(after, { context: file });
  if (after !== before) writeFileSync(join(DIST, file), after);
  pages++;
}
function walk(dir, lang) {
  for (const e of readdirSync(join(DIST, dir), { withFileTypes: true })) {
    const f = join(dir, e.name);
    if (e.isDirectory()) walk(f, lang);
    else if (e.name.endsWith('.html')) convert(f, lang);
  }
}

// kindofplace.com's English front page is the map itself (index.global.html).
rmSync(join(DIST, 'en', 'index.html'), { force: true });
for (const d of folders) if (FINNISH_DIRS.includes(d)) walk(d, 'fi');
walk('en', 'en');
walk('sv', 'sv');
walk('uusi-salasana', 'fi'); // the password page of both sites
convert('index.html', 'fi');
if (existsSync(join(DIST, 'oembed'))) {
  for (const f of readdirSync(join(DIST, 'oembed'))) convert(join('oembed', f), f.match(/\.(fi|en|sv)\.json$/)[1]);
}

mkdirSync(join(DIST, '_global'), { recursive: true });
for (const f of ['robots.txt', 'llms.txt', 'llms-full.txt']) {
  const text = read(f);
  writeFileSync(join(DIST, f), forItsSite(text, 'fi'));
  const own = forItsSite(text, 'en');
  writeFileSync(join(DIST, '_global', f), f === 'robots.txt'
    ? own.replaceAll('https://naapurustot.fi', 'https://kindofplace.com')
    : own);
}
console.log(`Split ${pages} pages between naapurustot.fi and kindofplace.com.`);
