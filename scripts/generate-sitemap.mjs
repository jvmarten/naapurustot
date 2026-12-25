/**
 * Generate a sitemap INDEX from the GeoJSON dataset (IN-3).
 *
 * Outputs:
 *   - dist/sitemap.xml            — a <sitemapindex> referencing the children below
 *   - dist/sitemap-<family>.xml.gz — one gzipped <urlset> per URL family
 *
 * Families:
 *   - pages    : home + directory + data-sources + open-data + privacy (fi/en/sv)
 *   - alue     : every neighbourhood profile page (fi/en/sv)
 *   - kaupunki : every regional hub page (fi/en/sv)
 *   - parhaat  : every "best areas by metric" ranking page (national/region/muni)
 *   - kaavoitus: every per-municipality planning hub
 *   - kunta    : every municipality hub
 *   - vertaa   : every "{A} vs {B}" comparison page
 *   - parhaat-asuinalueet : the national + per-municipality "best neighbourhoods" pages
 *
 * Why an index of gzipped children (was: one flat urlset of ~19,927 URLs / ~10 MB):
 * the sitemaps.org protocol caps a single sitemap at 50,000 URLs / 50 MB uncompressed.
 * A single flat file was ~40% of the way there and had no guard, so a combinatorial
 * page family (a new ranking metric ≈ +600 URLs/locale) could silently push it over
 * the limit and get the whole sitemap rejected. The index + per-family split keeps every
 * child far under the cap, and a hard ceiling guard (throws past 45,000 URLs / 45 MB per
 * child — headroom under the 50k/50MB limits) fails the build loudly if a family ever
 * approaches it. Gzipped children (sitemaps.org supports .gz) also cut the served/on-disk
 * bytes; the index itself stays uncompressed at /sitemap.xml (what robots.txt advertises
 * and health-check.yml pings).
 *
 * Each <url> carries xhtml:link hreflang alternates so search engines map the locales
 * correctly — the xhtml namespace is declared on every child <urlset> (NOT the index).
 * The slug logic is kept identical to scripts/prerender.mjs so every <loc> resolves to a
 * file that prerendering actually wrote.
 *
 * Run after prerendering:  node scripts/generate-sitemap.mjs
 */

import { GLOBAL_ORIGIN, HOME_ORIGIN } from '../src/utils/site.ts';
import { globalPath, twoSites } from './lib/two-sites.mjs';
import { ABROAD, loadCountryFeatures } from './lib/country-files.mjs';
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { gzipSync } from 'zlib';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const DIST = join(ROOT, 'dist');
const GEOJSON_PATH = join(ROOT, 'public', 'data', 'metro_neighborhoods.geojson');
const BUILD_METADATA_PATH = join(ROOT, 'src', 'data', 'build_metadata.json');

// Ceiling guard — headroom under the sitemaps.org 50,000-URL / 50 MB-per-file limits.
const MAX_URLS_PER_CHILD = 45000;
const MAX_CHILD_BYTES = 45 * 1024 * 1024;

const geojson = JSON.parse(readFileSync(GEOJSON_PATH, 'utf-8'));
const today = new Date().toISOString().split('T')[0];

// Stable per-area lastmod driven by the data-refresh date (PO-12).
// Stamping a fresh build timestamp on every URL each deploy trains crawlers to
// ignore lastmod, so profile/hub/directory URLs use the dataset's `generated`
// date instead. It only changes when the underlying data is actually rebuilt.
// The home page may keep the build date since it changes every deploy.
function readDataLastmod() {
  try {
    const meta = JSON.parse(readFileSync(BUILD_METADATA_PATH, 'utf-8'));
    const date = new Date(meta.generated).toISOString().split('T')[0];
    // Guard against a malformed `generated` value yielding "Invalid Date".
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  } catch {
    // Fall through to the build date if metadata is missing/unparseable.
  }
  return today;
}

const dataLastmod = readDataLastmod();

// Slug logic — must stay identical to scripts/prerender.mjs.
function slugify(text) {
  return text
    .toLowerCase()
    .replace(/ä/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/å/g, 'a')
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function toSlug(pno, nimi) {
  // Lower-case: a Swedish DeSO id carries a letter (0180C1090 → 0180c1090), as src/utils/slug.ts does.
  return `${String(pno).toLowerCase()}-${slugify(nimi)}`;
}

// --- Family: static pages -------------------------------------------------
const pagesUrls = [];

// Home pages — one per language (CF-10: the EN/SV landings at /en/ and /sv/ are
// now real prerendered pages, so each gets its own sitemap entry and the hreflang
// cluster maps the three locales to distinct URLs). Keeps the build date since the
// landing content changes every deploy.
const homeAlts = { fi: `${HOME_ORIGIN}/`, en: `${HOME_ORIGIN}/en/`, sv: `${HOME_ORIGIN}/sv/` };
pagesUrls.push({ loc: homeAlts.fi, priority: '1.0', changefreq: 'weekly', lastmod: today, alternates: homeAlts });
pagesUrls.push({ loc: homeAlts.en, priority: '0.9', changefreq: 'weekly', lastmod: today, alternates: homeAlts });
pagesUrls.push({ loc: homeAlts.sv, priority: '0.9', changefreq: 'weekly', lastmod: today, alternates: homeAlts });

// All-areas directory.
const directory = {
  fi: `${HOME_ORIGIN}/kaupungit/`,
  en: `${HOME_ORIGIN}/en/cities/`,
  sv: `${HOME_ORIGIN}/sv/stader/`,
};
pagesUrls.push({ loc: directory.fi, priority: '0.9', changefreq: 'weekly', alternates: directory });
pagesUrls.push({ loc: directory.en, priority: '0.8', changefreq: 'weekly', alternates: directory });
pagesUrls.push({ loc: directory.sv, priority: '0.8', changefreq: 'weekly', alternates: directory });

// The /live/ realtime surface. `changefreq: daily` is honest here in a way it
// would not be for the static pages above — the page's whole content is the
// current sun position and today's shadows.
const live = {
  fi: `${HOME_ORIGIN}/live/`,
  en: `${HOME_ORIGIN}/en/live/`,
  sv: `${HOME_ORIGIN}/sv/live/`,
};
pagesUrls.push({ loc: live.fi, priority: '0.7', changefreq: 'daily', alternates: live });
pagesUrls.push({ loc: live.en, priority: '0.6', changefreq: 'daily', alternates: live });
pagesUrls.push({ loc: live.sv, priority: '0.6', changefreq: 'daily', alternates: live });
// /live/uv/ — the theoretical-UV year view. Computed, so its content changes
// only with the code: monthly.
const liveUv = {
  fi: `${HOME_ORIGIN}/live/uv/`,
  en: `${HOME_ORIGIN}/en/live/uv/`,
  sv: `${HOME_ORIGIN}/sv/live/uv/`,
};
pagesUrls.push({ loc: liveUv.fi, priority: '0.5', changefreq: 'monthly', alternates: liveUv });
pagesUrls.push({ loc: liveUv.en, priority: '0.4', changefreq: 'monthly', alternates: liveUv });
pagesUrls.push({ loc: liveUv.sv, priority: '0.4', changefreq: 'monthly', alternates: liveUv });

// How the quality index is made (prerender-hubs.mjs, buildScorePage).
const score = { fi: `${HOME_ORIGIN}/laatuindeksi/`, en: `${HOME_ORIGIN}/en/quality-index/`, sv: `${HOME_ORIGIN}/sv/kvalitetsindex/` };
pagesUrls.push({ loc: score.fi, priority: '0.8', changefreq: 'monthly', alternates: score });
pagesUrls.push({ loc: score.en, priority: '0.7', changefreq: 'monthly', alternates: score });
pagesUrls.push({ loc: score.sv, priority: '0.7', changefreq: 'monthly', alternates: score });

// /visa/ — Naapurustovisa, in three languages; a new daily quiz every day.
const quiz = {
  fi: `${HOME_ORIGIN}/visa/`,
  en: `${HOME_ORIGIN}/en/quiz/`,
  sv: `${HOME_ORIGIN}/sv/fragesport/`,
};
pagesUrls.push({ loc: quiz.fi, priority: '0.6', changefreq: 'daily', alternates: quiz });
pagesUrls.push({ loc: quiz.en, priority: '0.5', changefreq: 'daily', alternates: quiz });
pagesUrls.push({ loc: quiz.sv, priority: '0.5', changefreq: 'daily', alternates: quiz });

// CF-9: data sources & methodology page. CF-10: trailing slash to match the
// prerendered canonical (served as a directory index).
const dataSources = {
  fi: `${HOME_ORIGIN}/tietolahteet/`,
  en: `${HOME_ORIGIN}/en/data-sources/`,
  sv: `${HOME_ORIGIN}/sv/datakallor/`,
};
pagesUrls.push({ loc: dataSources.fi, priority: '0.5', changefreq: 'monthly', alternates: dataSources });
pagesUrls.push({ loc: dataSources.en, priority: '0.4', changefreq: 'monthly', alternates: dataSources });
pagesUrls.push({ loc: dataSources.sv, priority: '0.4', changefreq: 'monthly', alternates: dataSources });

// CF-14: open-data download/API landing page (single language, crawlable).
pagesUrls.push({ loc: `${HOME_ORIGIN}/avoin-data/`, priority: '0.6', changefreq: 'monthly' });

// PO-14: privacy & data-handling notice page. CF-10: trailing slash (directory index).
const privacy = {
  fi: `${HOME_ORIGIN}/tietosuoja/`,
  en: `${HOME_ORIGIN}/en/privacy/`,
  sv: `${HOME_ORIGIN}/sv/integritet/`,
};
pagesUrls.push({ loc: privacy.fi, priority: '0.4', changefreq: 'yearly', alternates: privacy });
pagesUrls.push({ loc: privacy.en, priority: '0.3', changefreq: 'yearly', alternates: privacy });
pagesUrls.push({ loc: privacy.sv, priority: '0.3', changefreq: 'yearly', alternates: privacy });

const features = geojson.features.filter((f) => f.properties?.pno && f.properties?.nimi);

// --- Family: regional hub pages -------------------------------------------
const kaupunkiUrls = [];
const regionIds = [...new Set(features.map((f) => f.properties.city).filter(Boolean))].sort();
for (const id of regionIds) {
  const alt = {
    fi: `${HOME_ORIGIN}/kaupunki/${id}/`,
    en: `${HOME_ORIGIN}/en/city/${id}/`,
    sv: `${HOME_ORIGIN}/sv/stad/${id}/`,
  };
  kaupunkiUrls.push({ loc: alt.fi, priority: '0.8', changefreq: 'monthly', alternates: alt });
  kaupunkiUrls.push({ loc: alt.en, priority: '0.7', changefreq: 'monthly', alternates: alt });
  kaupunkiUrls.push({ loc: alt.sv, priority: '0.7', changefreq: 'monthly', alternates: alt });
}

// --- Family: neighbourhood profile pages ----------------------------------
const alueUrls = [];
for (const feature of features) {
  const slug = toSlug(feature.properties.pno, feature.properties.nimi);
  const alt = {
    fi: `${HOME_ORIGIN}/alue/${slug}/`,
    en: `${HOME_ORIGIN}/en/area/${slug}/`,
    sv: `${HOME_ORIGIN}/sv/omrade/${slug}/`,
  };
  alueUrls.push({ loc: alt.fi, priority: '0.7', changefreq: 'monthly', alternates: alt });
  alueUrls.push({ loc: alt.en, priority: '0.6', changefreq: 'monthly', alternates: alt });
  alueUrls.push({ loc: alt.sv, priority: '0.6', changefreq: 'monthly', alternates: alt });
}

// --- Families: the other countries' profile pages (scripts/prerender-countries.mjs) ------
const alueAbroadUrls = {};
for (const country of ABROAD) {
  const urls = alueAbroadUrls[country] = [];
  const countryFeatures = loadCountryFeatures(ROOT, country);
  for (const feature of countryFeatures) {
    const slug = toSlug(feature.properties.pno, feature.properties.nimi);
    const alt = {
      fi: `${HOME_ORIGIN}/alue/${slug}/`,
      en: `${HOME_ORIGIN}/en/area/${slug}/`,
      sv: `${HOME_ORIGIN}/sv/omrade/${slug}/`,
    };
    urls.push({ loc: alt.fi, priority: '0.5', changefreq: 'monthly', alternates: alt });
    urls.push({ loc: alt.en, priority: '0.5', changefreq: 'monthly', alternates: alt });
    urls.push({ loc: alt.sv, priority: '0.6', changefreq: 'monthly', alternates: alt });
  }
  // The country's region hubs (prerender-hubs-countries.mjs), in the same family as Finland's.
  const regionIds = [...new Set(countryFeatures.map((f) => f.properties.city).filter(Boolean))].sort();
  for (const id of regionIds) {
    const alt = { fi: `${HOME_ORIGIN}/kaupunki/${id}/`, en: `${HOME_ORIGIN}/en/city/${id}/`, sv: `${HOME_ORIGIN}/sv/stad/${id}/` };
    kaupunkiUrls.push({ loc: alt.fi, priority: '0.6', changefreq: 'monthly', alternates: alt });
    kaupunkiUrls.push({ loc: alt.en, priority: '0.6', changefreq: 'monthly', alternates: alt });
    kaupunkiUrls.push({ loc: alt.sv, priority: '0.7', changefreq: 'monthly', alternates: alt });
  }
}

// --- Manifest-driven families ---------------------------------------------
// prerender-hubs.mjs writes a manifest of {fi,en,sv} alternates for exactly the pages
// it generated (coverage gating lives there) — read it so every <loc> resolves to a real
// file. A missing manifest (hubs not yet prerendered) yields an empty family, which is
// simply omitted from the index rather than crashing the build.
function loadManifestFamily(file, priorities) {
  const urls = [];
  try {
    const manifest = JSON.parse(readFileSync(join(DIST, file), 'utf-8'));
    for (const alt of manifest) {
      urls.push({ loc: alt.fi, priority: priorities.fi, changefreq: 'monthly', alternates: alt });
      urls.push({ loc: alt.en, priority: priorities.en, changefreq: 'monthly', alternates: alt });
      urls.push({ loc: alt.sv, priority: priorities.sv, changefreq: 'monthly', alternates: alt });
    }
  } catch {
    // Manifest absent — this family is omitted from the sitemap.
  }
  return urls;
}

// CF-12: "best areas by metric" ranking pages (national + region + municipality).
const parhaatUrls = loadManifestFamily('ranking-pages.json', { fi: '0.6', en: '0.5', sv: '0.5' });
// CF-4: per-municipality planning hubs (/kaavoitus/{kunta}/).
const kaavoitusUrls = loadManifestFamily('kaavoitus-pages.json', { fi: '0.6', en: '0.5', sv: '0.5' });
// Municipality (kunta) hubs (/kunta/{slug}/).
const kuntaUrls = loadManifestFamily('kunnat-pages.json', { fi: '0.7', en: '0.6', sv: '0.6' });
// CF-7: "{A} vs {B}" comparison pages (/vertaa/{a}-vs-{b}/).
const vertaaUrls = loadManifestFamily('vertaa-pages.json', { fi: '0.5', en: '0.4', sv: '0.4' });
// "Parhaat asuinalueet" pages (/parhaat-asuinalueet/[{kunta}/]).
const parhaatAsuinalueetUrls = loadManifestFamily('parhaat-asuinalueet-pages.json', { fi: '0.8', en: '0.6', sv: '0.6' });

const families = [
  { name: 'pages', urls: pagesUrls },
  { name: 'alue', urls: alueUrls },
  ...ABROAD.map((country) => ({ name: `alue-${country}`, urls: alueAbroadUrls[country] })),
  { name: 'kaupunki', urls: kaupunkiUrls },
  { name: 'parhaat', urls: parhaatUrls },
  { name: 'kaavoitus', urls: kaavoitusUrls },
  { name: 'kunta', urls: kuntaUrls },
  { name: 'vertaa', urls: vertaaUrls },
  { name: 'parhaat-asuinalueet', urls: parhaatAsuinalueetUrls },
];

// --- Ceiling guard --------------------------------------------------------
// The sitemaps.org 50k-URL limit is per <urlset> file, and this is an index of
// children, so the ceiling applies to each family's child, not to the sum.
for (const family of families) {
  if (family.urls.length > MAX_URLS_PER_CHILD) {
    throw new Error(
      `Sitemap child "${family.name}" exceeds ${MAX_URLS_PER_CHILD} URLs (${family.urls.length}). Split it ` +
        `into more children or it risks the sitemaps.org 50k-URL limit.`,
    );
  }
}

// --- XML rendering --------------------------------------------------------
function renderAlternates(alternates) {
  if (!alternates) return '';
  return Object.entries(alternates)
    .map(([lang, href]) => `\n    <xhtml:link rel="alternate" hreflang="${lang}" href="${href}" />`)
    .join('');
}

function renderUrlset(urls) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls
  .map(
    (u) => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${u.lastmod ?? dataLastmod}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>${renderAlternates(u.alternates)}
  </url>`,
  )
  .join('\n')}
</urlset>
`;
}

// --- Emit children + index ------------------------------------------------
// One set per site: a sitemap may only list pages of its own domain (lib/two-sites.mjs says
// whose a page is). kindofplace.com's lies in dist/_global/, which Caddy looks in first there.
const { kindOf } = twoSites(JSON.parse(readFileSync(join(DIST, 'pages-abroad.json'), 'utf-8')));
const pathOf = (url) => new URL(url).pathname;
const GLOBAL_HOME = { fi: `${GLOBAL_ORIGIN}/?lang=fi`, en: `${GLOBAL_ORIGIN}/`, sv: `${GLOBAL_ORIGIN}/?lang=sv` };
function onGlobal(u) {
  if (u.alternates === homeAlts) {
    const lang = Object.keys(homeAlts).find((l) => homeAlts[l] === u.loc);
    return { ...u, loc: GLOBAL_HOME[lang], alternates: GLOBAL_HOME };
  }
  const move = (url) => GLOBAL_ORIGIN + globalPath(pathOf(url));
  return { ...u, loc: move(u.loc), alternates: u.alternates && Object.fromEntries(Object.entries(u.alternates).map(([l, url]) => [l, move(url)])) };
}
function emit(origin, dir) {
  const other = origin === HOME_ORIGIN ? 'abroad' : 'home';
  mkdirSync(dir, { recursive: true });
  const indexEntries = [];
  for (const family of families) {
    const urls = family.urls.filter((u) => kindOf(pathOf(u.loc)) !== other).map((u) => (origin === GLOBAL_ORIGIN ? onGlobal(u) : u));
    if (urls.length === 0) continue; // omit empty families (e.g. a manifest absent)
    const xml = renderUrlset(urls);
    const bytes = Buffer.byteLength(xml, 'utf-8');
    if (bytes > MAX_CHILD_BYTES) {
      throw new Error(
        `Sitemap child sitemap-${family.name}.xml is ${(bytes / 1048576).toFixed(1)} MB uncompressed ` +
          `(> ${MAX_CHILD_BYTES / 1048576} MB). Split this family so each child stays under the ` +
          `sitemaps.org 50 MB limit.`,
      );
    }
    const childFile = `sitemap-${family.name}.xml.gz`;
    writeFileSync(join(dir, childFile), gzipSync(Buffer.from(xml, 'utf-8')));
    // Child lastmod = the newest lastmod among its URLs (today for the home in `pages`,
    // dataLastmod for everything else) so the index reflects when the child last changed.
    const lastmod = urls.reduce((max, u) => ((u.lastmod ?? dataLastmod) > max ? u.lastmod : max), dataLastmod);
    indexEntries.push({ file: childFile, lastmod, count: urls.length });
  }
  writeFileSync(join(dir, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${indexEntries
  .map(
    (e) => `  <sitemap>
    <loc>${origin}/${e.file}</loc>
    <lastmod>${e.lastmod}</lastmod>
  </sitemap>`,
  )
  .join('\n')}
</sitemapindex>
`);
  console.log(`Sitemap of ${origin}: ${indexEntries.length} children, ${indexEntries.reduce((n, e) => n + e.count, 0)} URLs.`);
  for (const e of indexEntries) console.log(`  ${e.file} — ${e.count} URLs`);
}
emit(HOME_ORIGIN, DIST);
emit(GLOBAL_ORIGIN, join(DIST, '_global'));
