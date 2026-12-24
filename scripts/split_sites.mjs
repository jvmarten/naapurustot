/**
 * Last step of `npm run build:pages`: dist/ becomes two sites in one folder.
 *
 *   - dist/ itself is naapurustot.fi: Finland's pages, and its own copy of the shared ones;
 *   - dist/_global/ is what kindofplace.com answers first: other countries' pages (moved out of
 *     dist/), its own copy of the shared ones, robots.txt, llms.txt and its sitemaps.
 *
 * lib/two-sites.mjs says which page is whose. Caddy (server/caddy/Caddyfile) goes by which of
 * the two folders holds a page, so nothing about single pages is repeated there.
 */
import { readFileSync, writeFileSync, readdirSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GLOBAL_ORIGIN, HOME_ORIGIN } from '../src/utils/site.ts';
import { FINNISH_DIRS, globalPath, twoSites } from './lib/two-sites.mjs';
import { assertHeadIntegrity } from './prerender-lib.mjs';

const DIST = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const GLOBAL = join(DIST, '_global');
const read = (f) => readFileSync(join(DIST, f), 'utf-8');
const { kindOf, forSite } = twoSites(JSON.parse(read('pages-abroad.json')));

// A new top-level folder is either pages (name it in lib/two-sites.mjs) or files.
const FILES = ['_global', 'api', 'assets', 'data', 'en', 'flags', 'oembed', 'og', 'sv'];
const folders = readdirSync(DIST, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
const unknown = folders.filter((d) => !FILES.includes(d) && !FINNISH_DIRS.includes(d));
if (unknown.length) throw new Error(`[split] whose are these folders: ${unknown.join(', ')}? (lib/two-sites.mjs)`);

function write(file, html) {
  if (html.includes('rel="canonical"')) assertHeadIntegrity(html, { context: file });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
}
const count = { home: 0, abroad: 0, shared: 0 };
function walk(dir, lang) {
  for (const e of readdirSync(join(DIST, dir), { withFileTypes: true })) {
    if (e.isDirectory()) { walk(`${dir}/${e.name}`, lang); continue; }
    if (e.name !== 'index.html') continue;
    const path = `/${dir}/`;
    const file = join(DIST, dir, 'index.html');
    const html = readFileSync(file, 'utf-8');
    // The language front pages /en/ and /sv/ are Finland's; kindofplace.com's is the map.
    const kind = dir === lang ? 'home' : kindOf(path);
    count[kind]++;
    if (kind !== 'home') write(join(GLOBAL, globalPath(path), 'index.html'), forSite(html, lang, GLOBAL_ORIGIN));
    if (kind === 'abroad') rmSync(join(DIST, dir), { recursive: true });
    else write(file, forSite(html, lang, HOME_ORIGIN));
  }
}
for (const d of folders) if (FINNISH_DIRS.includes(d)) walk(d, 'fi');
walk('en', 'en');
walk('sv', 'sv');
if (!count.abroad || !count.shared) throw new Error(`[split] nothing to split: ${JSON.stringify(count)}`);
rmSync(join(DIST, 'pages-abroad.json'));

for (const f of ['robots.txt', 'llms.txt', 'llms-full.txt']) {
  if (!existsSync(join(DIST, f))) continue;
  const text = read(f);
  writeFileSync(join(GLOBAL, f), f === 'robots.txt'
    ? text.replaceAll('naapurustot.fi', 'kindofplace.com')
    : forSite(text, 'en', GLOBAL_ORIGIN));
}
console.log(`Split the pages: ${count.home} on naapurustot.fi, ${count.abroad} on kindofplace.com, ${count.shared} on both.`);
