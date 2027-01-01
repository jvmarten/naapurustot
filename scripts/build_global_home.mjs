/**
 * dist/index.global.html: the page kindofplace.com answers with on `/` and on unknown paths
 * (server/caddy/Caddyfile). The same app as dist/index.html under an English head, because
 * link previews and search engines read the head without running the app, and the Finnish
 * one belongs to naapurustot.fi. First step of `npm run build:pages`.
 */
import { GLOBAL_ANALYTICS_ID, HOME_ANALYTICS_ID, TAKE_OVER_SCRIPT } from './lib/two-sites.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GLOBAL_ORIGIN, brandFor, rebrand } from '../src/utils/site.ts';
import { assertHeadIntegrity } from './prerender-lib.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const brand = brandFor(new URL(GLOBAL_ORIGIN).hostname);
const en = JSON.parse(readFileSync(join(ROOT, 'src', 'locales', 'en.json'), 'utf-8'));
const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

const url = `${GLOBAL_ORIGIN}/`;
const image = `${GLOBAL_ORIGIN}/og-image-global.png`;
const title = esc(brand.title);
const description = esc(rebrand(en['meta.site_description'], brand).replace('neighbourhoods', 'neighbourhoods in Finland, Sweden, Norway, the Netherlands, Ireland, the United Kingdom, Spain and France'));

let html = readFileSync(join(ROOT, 'dist', 'index.html'), 'utf-8');
/** Replace the one match; a head that no longer has it must fail the build. */
function put(pattern, replacement) {
  const n = (html.match(new RegExp(pattern.source, `${pattern.flags}g`)) ?? []).length;
  if (n !== 1) throw new Error(`[global home] ${pattern} matches ${n} times in dist/index.html`);
  html = html.replace(pattern, () => replacement);
}
const meta = (attr, key, content) =>
  put(new RegExp(`<meta ${attr}="${key}" content="[^"]*" \\/>`), `<meta ${attr}="${key}" content="${content}" />`);

put(new RegExp(HOME_ANALYTICS_ID), GLOBAL_ANALYTICS_ID);
put(/<html lang="fi">/, '<html lang="en">');
put(/<title>[^<]*<\/title>/, `<title>${title}</title>`);
meta('name', 'description', description);
put(/\s*<meta name="keywords" content="[^"]*" \/>/, '');
put(/\s*<meta name="geo\.region" content="[^"]*" \/>/, '');
put(/\s*<meta name="geo\.placename" content="[^"]*" \/>/, '');
put(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${url}" />`);
put(/title="naapurustot\.fi data updates"/, `title="${brand.name} data updates"`);
put(/<link rel="icon" type="image\/svg\+xml" href="[^"]*" \/>/, `<link rel="icon" type="image/svg+xml" href="${brand.icon}" />`);
put(/href="\/manifest\.webmanifest"/, 'href="/manifest-global.webmanifest"');
for (const [attr, prefix] of [['property', 'og'], ['name', 'twitter']]) {
  meta(attr, `${prefix}:title`, title);
  meta(attr, `${prefix}:description`, description);
  meta(attr, `${prefix}:image`, image);
}
meta('property', 'og:url', url);
meta('property', 'og:site_name', brand.name);
meta('property', 'og:image:alt', `${brand.name} — the areas of Finland, Sweden, Norway, the Netherlands, Ireland, the United Kingdom, Spain and France on a map, coloured by quality index`);
meta('property', 'og:locale', 'en_US');
put(/<meta property="og:locale:alternate" content="en_US" \/>/, '<meta property="og:locale:alternate" content="fi_FI" />');

// The Finnish structured data goes; what replaces it says only what the site is.
html = html.replace(/\s*(?:<!-- Structured Data[^>]*-->\s*)?<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '');
const site = { '@context': 'https://schema.org', '@type': 'WebSite', name: brand.name, url, inLanguage: ['en', 'fi', 'sv'] };
for (const [l, href] of [['fi', `${url}?lang=fi`], ['en', url], ['sv', `${url}?lang=sv`], ['x-default', url]])
  put(new RegExp(`<link rel="alternate" hreflang="${l}" href="[^"]*" \\/>`), `<link rel="alternate" hreflang="${l}" href="${href}" />`);

put(/<meta charset="UTF-8" \/>/, `<meta charset="UTF-8" />\n    ${TAKE_OVER_SCRIPT}`);

put(/<\/head>/, `  <script type="application/ld+json">${JSON.stringify(site)}</script>\n  </head>`);

put(/<a class="skip-link" href="#main" lang="fi">[^<]*<\/a>/, '<a class="skip-link" href="#main">Skip to content</a>');
put(/<div class="app-boot__mark">[\s\S]*?<\/div>/, `<div class="app-boot__mark">${brand.logo[0]}<span>${brand.logo[1]}</span></div>`);
put(/<noscript>[\s\S]*?<\/noscript>/, `<noscript>
      <div style="max-width:800px;margin:2rem auto;padding:1rem;font-family:sans-serif">
        <h1>${title}</h1>
        <p>${description}</p>
        <ul>
          <li><a href="/cities/">All areas in Finland, Sweden, Norway, the Netherlands, Ireland, the United Kingdom, Spain and France</a></li>
          <li><a href="/quality-index/">How the quality index is made</a></li>
          <li><a href="/data-sources/">Data sources</a></li>
        </ul>
        <p>The map needs JavaScript.</p>
      </div>
    </noscript>`);

assertHeadIntegrity(html, { context: 'index.global.html', expectThemeGuard: true });
writeFileSync(join(ROOT, 'dist', 'index.global.html'), html);
console.log('Wrote dist/index.global.html (kindofplace.com front page).');
