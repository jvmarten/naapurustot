/**
 * Prerender regional hub pages and the all-areas directory as static HTML.
 *
 * These are standalone, self-contained HTML pages (no React, no app bundle):
 * fast, fully crawlable link hubs that connect the ~9,000 neighbourhood
 * profile pages into a clean hierarchy for search engines and language models.
 *
 *   dist/kaupungit/index.html          all-areas directory   (fi)
 *   dist/en/cities/index.html                                (en)
 *   dist/sv/stader/index.html                                (sv)
 *   dist/kaupunki/{region}/index.html  per-region hub        (fi)
 *   dist/en/city/{region}/index.html                         (en)
 *   dist/sv/stad/{region}/index.html                         (sv)
 *   dist/parhaat-asuinalueet/[{kunta}/]index.html "best neighbourhoods" (fi; en/sv alike)
 *
 * Run after `npm run build`:  node scripts/prerender-hubs.mjs
 */

import { readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync, existsSync } from 'fs';
import { loadCountryRegions, loadCountryMunicipalities, buildCountryRegionHub, buildCountryMunicipalityHub, buildCountryDirectorySection } from './prerender-hubs-countries.mjs';
import { ABROAD } from './lib/country-files.mjs';
import { regionCountry } from '../src/utils/countries.ts';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createHash } from 'crypto';
// CF-11: per-region social card (area count + population), so hub/directory previews
// stop using the generic shared image.
import { buildSocialCardSvg } from './social-card.mjs';
// IN-2: shared head-integrity guard — fail the build loudly if a head token
// doubled, the hreflang cluster broke, or a JSON-LD block is unparseable, instead
// of silently shipping corrupted hub/ranking/directory/landing pages. htmlPage()
// is the single choke point every hub builder returns through.
import { assertHeadIntegrity } from './prerender-lib.mjs';
// CF-12: reuse the app's data-processing so ranking pages score quality_index and
// the quick-win metrics (child_ratio etc.) exactly as the map does. Type-only
// imports → Node's TypeScript stripping (22.18+/24) loads them without a build.
import { HOME_ORIGIN } from '../src/utils/site.ts';
import {
  computeQualityIndices, getDefaultWeights, getPersonaWeights, factorProperties, getFactorDimension,
  QUALITY_DIMENSIONS, QUALITY_FACTORS, QUALITY_PERSONAS,
} from '../src/utils/qualityIndex.ts';
import { buildRegionOverview, scoreClass, scoreFifths, OVERVIEW_TEXT } from './region-overview.mjs';
import { mapAssets, regionPageBody, PAGE_HEAD, PAGE_STYLE } from './region-page.mjs';
import { rankHeading, RANK_BASIS, SCORE_TEXT } from './best-areas-text.mjs';
import { computeChangeMetrics, computeQuickWinMetrics } from '../src/utils/metrics.ts';
import { loadCountryRanges } from './lib/countryRanges.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const DIST = join(ROOT, 'dist');
const GEOJSON_PATH = join(ROOT, 'public', 'data', 'metro_neighborhoods.geojson');

// CF-11 / IN-3: make THIS run's card SVGs the authoritative set before emitting any.
//
// `npm run build` empties dist/, but deploy.yml then restores dist/og from a
// prefix-keyed cache (`restore-keys: og-cards-`) that carries both the PNGs and the
// SVGs of the previous deploy. rasterize-cards.mjs prunes a PNG only when no SVG of
// the same (content-hashed) name remains — so a stale SVG kept its stale PNG alive,
// the prune could never collect either, and every deploy layered on one more
// data-version of cards: 32,538 files against ~9,000 real cards, a 2.4 GB upload, and
// finally a Pages deployment that stopped finishing inside deploy-pages' timeout.
//
// Dropping the restored SVGs here means the only SVGs rasterize-cards.mjs sees are the
// ones emitted below, so its orphan prune collects every superseded PNG on the very
// next deploy. Cheap and a no-op outside deploy (a freshly built dist/ has no og/).
const CARD_DIR = join(DIST, 'og');
if (existsSync(CARD_DIR)) {
  let cleared = 0;
  for (const f of readdirSync(CARD_DIR)) {
    if (f.endsWith('.svg')) {
      unlinkSync(join(CARD_DIR, f));
      cleared += 1;
    }
  }
  if (cleared > 0) console.log(`prerender-hubs: cleared ${cleared} cache-restored card SVG(s) from dist/og.`);
}

const geojson = JSON.parse(readFileSync(GEOJSON_PATH, 'utf-8'));
// CF-12: derive computed metrics in place (same order as scripts/prerender.mjs)
// so quality_index and the quick-win props are present on every feature.
// Finland's pages are naapurustot.fi's, so they are scored within Finland, and the other
// countries' on the scale all share, exactly as the app does on each site (getCountryRanges) — so a ranking page and the map one click
// away name the same areas. Scoring the GeoJSON against itself (no ranges) put Punavuori
// on top of Helsinki's page while the map put Paloheinä there.
const HOME_RANGES = loadCountryRanges(ROOT, true);
const COUNTRY_RANGES = loadCountryRanges(ROOT);
computeQualityIndices(geojson.features, undefined, HOME_RANGES);
// The same index under each ready-made weighting ("family", "retiree", …), for the families
// ranking and the "who should weight what" lists. Scored on copies: quality_index stays the
// default's.
const PERSONAS = QUALITY_PERSONAS.filter((p) => !['default', 'balanced'].includes(p.id));
for (const { id } of PERSONAS) {
  const copies = geojson.features.map((f) => ({ ...f, properties: { ...f.properties } }));
  computeQualityIndices(copies, getPersonaWeights(id), HOME_RANGES);
  geojson.features.forEach((f, i) => { f.properties[`_persona_${id}`] = copies[i].properties.quality_index; });
}
computeChangeMetrics(geojson.features);
computeQuickWinMetrics(geojson.features);

// Swedish names of Finnish municipalities (Helsinki → Helsingfors), from Statistics Finland's
// municipality classification (scripts/fetch_fi_municipality_names.mjs), keyed by kunta code.
// Swedish-language pages name a municipality by its Swedish name; URLs and lookups keep the
// Finnish one.
const FI_MUNI_SV = (() => {
  const byCode = JSON.parse(readFileSync(join(ROOT, 'scripts', 'fi_municipality_names_sv.json'), 'utf-8')).names;
  const out = new Map();
  for (const f of geojson.features) {
    const p = f.properties;
    if (!p?.municipality || p.kunta == null) continue;
    const sv = byCode[String(p.kunta).padStart(3, '0')];
    if (sv) out.set(String(p.municipality), sv);
  }
  return out;
})();
/** A Finnish municipality's name in `lang`: Swedish pages use its Swedish name. */
function muniName(name, lang) {
  return lang === 'sv' ? FI_MUNI_SV.get(name) ?? name : name;
}

// CF-11b: data-source registry, for the Dataset JSON-LD on hub pages.
const REGISTRY = JSON.parse(readFileSync(join(ROOT, 'src', 'data', 'data_sources.json'), 'utf-8'));
// PO-4: dataset build date drives the citation year (the data vintage, not page age).
const BUILD_METADATA = (() => {
  try { return JSON.parse(readFileSync(join(ROOT, 'src', 'data', 'build_metadata.json'), 'utf-8')); }
  catch { return { generated: '' }; }
})();
const CITE_YEAR = String(BUILD_METADATA.generated || '').slice(0, 4) || '2026';

const LOCALES = {
  // fi-detail.json holds the names of Sweden's regions.
  fi: { ...JSON.parse(readFileSync(join(ROOT, 'src', 'locales', 'fi.json'), 'utf-8')), ...JSON.parse(readFileSync(join(ROOT, 'src', 'locales', 'fi-detail.json'), 'utf-8')) },
  en: JSON.parse(readFileSync(join(ROOT, 'src', 'locales', 'en.json'), 'utf-8')),
  sv: JSON.parse(readFileSync(join(ROOT, 'src', 'locales', 'sv.json'), 'utf-8')),
};

const LANGS = ['fi', 'en', 'sv'];
const LOCALE_TAG = { fi: 'fi-FI', en: 'en-US', sv: 'sv-SE' };
// og:locale uses underscore-format locale identifiers (not the BCP-47 hyphen
// tags in LOCALE_TAG used for number formatting). Mirrors index.html.
const OG_LOCALE = { fi: 'fi_FI', en: 'en_US', sv: 'sv_FI' };
const AREA_PREFIX = { fi: '/alue', en: '/en/area', sv: '/sv/omrade' };
const CITY_PREFIX = { fi: '/kaupunki', en: '/en/city', sv: '/sv/stad' };
const DIRECTORY_PATH = { fi: '/kaupungit/', en: '/en/cities/', sv: '/sv/stader/' };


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

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtNum(n, lang) {
  return Number(n).toLocaleString(LOCALE_TAG[lang], { maximumFractionDigits: 0 });
}

/**
 * Mirror of src/utils/formatting.ts::formatFineDensity for the static pages.
 *
 * Per-km² densities are stored at 4 decimals so a lone facility in a large rural
 * area is not rounded away; printing them with `Math.round` puts the false zero
 * straight back into a published "best areas" table, under a heading claiming
 * these are the country's best. Below 1, keep two significant digits.
 */
function fmtFineDensity(n, lang) {
  const v = Number(n);
  const abs = Math.abs(v);
  return v.toLocaleString(LOCALE_TAG[lang], abs > 0 && abs < 1
    ? { maximumSignificantDigits: 2 }
    : { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function getRegionName(city, lang) {
  if (!city) return '';
  const key = `city.${city}`;
  return LOCALES[lang]?.[key] || LOCALES.fi[key] || LOCALES.en[key] || city;
}

function getDisplayName(props, lang) {
  if (lang === 'sv' && props.namn) return props.namn;
  return props.nimi;
}

function featureCenter(feature) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const coords = feature.geometry.type === 'Polygon'
    ? [feature.geometry.coordinates]
    : feature.geometry.coordinates;
  for (const poly of coords) {
    for (const ring of poly) {
      for (const [x, y] of ring) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return [(minX + maxX) / 2, (minY + maxY) / 2];
}

// Escape every `<` as the JSON escape so a literal `</script>` cannot break
// out of the inline <script type="application/ld+json"> element.
const safeJson = (obj) => JSON.stringify(obj).replace(/</g, '\\u003c');

/** What the other countries' hubs borrow from this file (a function: some of it is defined below). */
function countryHubHelpers(country) {
  const scopes = () => abroadBestScopes[country];
  return { escapeHtml, fmtNum, getRegionName, toSlug, htmlPage, safeJson, cityUrl, dirUrl,
    muniUrl, LOCALES, LOCALE_TAG, TEXT, AREA_PREFIX, CITY_PREFIX, DIRECTORY_PATH, MUNI_PREFIX,
    bestRegionNav: (region, lang) => buildRegionBestNav(region, lang, scopes(), country),
    bestLink: (name, lang) => buildBestLink(name, lang, scopes(), country) };
}

// CF-11b: localized Dataset name/description for the hub-page Dataset JSON-LD.
const DATASET_TEXT = {
  fi: { name: (r) => `${r} – naapurustojen tilastot`, desc: (r) => `Avoimeen julkiseen dataan perustuvat naapurustojen tilastot alueella ${r}.` },
  en: { name: (r) => `${r} – neighbourhood statistics`, desc: (r) => `Neighbourhood statistics for ${r}, compiled from open public data.` },
  sv: { name: (r) => `${r} – statistik per område`, desc: (r) => `Områdesstatistik för ${r}, sammanställd från öppna offentliga data.` },
};

// PO-10: localized topical keywords for the hub Dataset — the data domains the
// registry actually covers (income, housing, services, safety, environment,
// transport, demographics). Fixed, real descriptors; no fabricated values.
const DATASET_KEYWORDS = {
  fi: ['naapurustot', 'postinumeroalueet', 'väestö', 'tulot', 'asuminen', 'palvelut', 'turvallisuus', 'ympäristö', 'joukkoliikenne'],
  en: ['neighbourhoods', 'postal code areas', 'demographics', 'income', 'housing', 'services', 'safety', 'environment', 'public transport'],
  sv: ['bostadsområden', 'postnummerområden', 'befolkning', 'inkomst', 'boende', 'tjänster', 'säkerhet', 'miljö', 'kollektivtrafik'],
};

// PO-10: temporalCoverage derived from the registry vintages. Every vintage is
// either a single year (number) or an `YYYY–YYYY` range string; pull all 4-digit
// years from all of them and express the span as an ISO 8601 interval `min/max`.
const TEMPORAL_COVERAGE = (() => {
  const years = [];
  for (const m of Object.values(REGISTRY.metrics ?? {})) {
    const matches = String(m.vintage).match(/\d{4}/g);
    if (matches) for (const y of matches) years.push(Number(y));
  }
  if (years.length === 0) return undefined;
  const min = Math.min(...years);
  const max = Math.max(...years);
  return min === max ? String(min) : `${min}/${max}`;
})();

/** CF-11b: Dataset JSON-LD describing the open datasets behind a hub, with each
 *  registry publisher as a creator — strengthens discoverability for answer engines.
 *  PO-10: also carries spatialCoverage (region centre), keywords and temporalCoverage
 *  so each hub Dataset is fully described. `center` is the region's [lon, lat]. */
function buildHubDataset(lang, regionName, url, center) {
  const t = DATASET_TEXT[lang] ?? DATASET_TEXT.en;
  const ds = {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name: t.name(regionName),
    description: t.desc(regionName),
    url,
    inLanguage: lang,
    isAccessibleForFree: true,
    license: 'https://creativecommons.org/licenses/by/4.0/',
    keywords: DATASET_KEYWORDS[lang] ?? DATASET_KEYWORDS.en,
    creator: Object.values(REGISTRY.publishers ?? {}).map((p) => ({ '@type': 'Organization', name: p.name, url: p.url })),
    // PO-10: spatial extent of this hub's datasets — the region itself, located
    // at its computed centroid. Lets answer engines place the data geographically.
    spatialCoverage: {
      '@type': 'Place',
      name: regionName,
      geo: {
        '@type': 'GeoCoordinates',
        latitude: Math.round(center[1] * 1e5) / 1e5,
        longitude: Math.round(center[0] * 1e5) / 1e5,
      },
    },
    // Google's Dataset spec only accepts URL or Dataset for `isPartOf`; a WebSite
    // there triggers "Invalid object type for field 'isPartOf'". Express the
    // catalog membership with `includedInDataCatalog` → DataCatalog instead.
    includedInDataCatalog: { '@type': 'DataCatalog', name: 'naapurustot.fi', url: HOME_ORIGIN },
  };
  if (TEMPORAL_COVERAGE) ds.temporalCoverage = TEMPORAL_COVERAGE;
  return ds;
}

const STYLE = `:root{color-scheme:light dark}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;line-height:1.6;color:#1a2230;background:#f5f6f8}
main{max-width:900px;margin:0 auto;padding:1.5rem 1.25rem 3rem}
a{color:#005ea8;text-decoration:none}
a:hover{text-decoration:underline}
h1{font-size:1.85rem;line-height:1.25;margin:.4rem 0 .6rem}
h2{font-size:1.2rem;margin:2rem 0 .6rem}
p{margin:.5rem 0}
.lead{font-size:1.05rem}
.muted{color:#5a6577}
.note{font-size:.85rem;color:#5a6577;margin:-.5rem 0 1rem}
.crumbs{font-size:.85rem;color:#5a6577;margin:0 0 .25rem}
.summary{display:flex;flex-wrap:wrap;gap:.5rem 1.25rem;margin:.75rem 0 1rem;font-weight:600}
.cta{display:inline-block;margin:.5rem 0;padding:.6rem 1.1rem;background:#005ea8;color:#fff;border-radius:8px;font-weight:600}
.cta:hover{background:#00498a;text-decoration:none}
table{width:100%;border-collapse:collapse;margin:.5rem 0 1rem;font-size:.95rem}
caption{text-align:left;color:#5a6577;font-size:.85rem;padding:.25rem 0}
th,td{text-align:left;padding:.5rem .55rem;border-bottom:1px solid #e2e5ea}
thead th{border-bottom:2px solid #cdd2da;font-size:.82rem;text-transform:uppercase;letter-spacing:.03em;color:#5a6577}
td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
.site-header,.site-footer{padding:.85rem 1.25rem;max-width:900px;margin:0 auto;display:flex;flex-wrap:wrap;gap:.5rem 1rem;align-items:center;justify-content:space-between}
.site-header{border-bottom:1px solid #e2e5ea}
.site-footer{border-top:1px solid #e2e5ea;margin-top:2rem;font-size:.85rem;color:#5a6577}
.brand{font-weight:700;font-size:1.05rem;color:#1a2230}
.brand span{color:#005ea8}
.langs a{margin-left:.6rem;font-size:.85rem}
.langs a[aria-current]{font-weight:700;text-decoration:underline}
@media (prefers-color-scheme:dark){
body{color:#e6e8ec;background:#0f1318}
a{color:#69b4f0}
.muted,.crumbs,.site-footer,thead th,caption{color:#9aa4b2}
th,td{border-bottom-color:#252b34}
thead th{border-bottom-color:#3a424e}
.site-header,.site-footer{border-color:#252b34}
.brand{color:#e6e8ec}
.brand span{color:#69b4f0}
.cta{background:#1f6fb2}
.cta:hover{background:#2a7ec4}
}`;

/** Build a complete standalone HTML page. */
// CF-11: emit a per-region social-card SVG (area name + count + population) under
// dist/og/ and return the PNG sibling URL (rasterized in deploy by rasterize-cards.mjs).
// CARD_DIR is defined at the top, where the cache-restored SVGs are cleared first.
const CARD_LABELS = {
  fi: { areas: 'Postinumeroalueet', pop: 'Asukkaat' },
  en: { areas: 'Postal areas', pop: 'Population' },
  sv: { areas: 'Postnummerområden', pop: 'Invånare' },
};
function emitRegionCard(region, regionName, lang) {
  const L = CARD_LABELS[lang] || CARD_LABELS.fi;
  const svg = buildSocialCardSvg({
    name: regionName,
    quality: null,
    stats: [
      { label: L.areas, value: fmtNum(region.count, lang) },
      { label: L.pop, value: fmtNum(region.totalPop, lang) },
    ],
  });
  mkdirSync(CARD_DIR, { recursive: true });
  const hash = createHash('sha256').update(svg).digest('hex').slice(0, 10);
  writeFileSync(join(CARD_DIR, `region-${region.id}-${lang}.${hash}.svg`), svg);
  return `${HOME_ORIGIN}/og/region-${region.id}-${lang}.${hash}.png`;
}

function htmlPage({ lang, title, description, canonical, alternates, jsonLd, body, ogImage, expectFaq, footer: footerOverride, rights, page }) {
  // `page`: { head, style, body(footerHtml) } replaces this frame's own look and frame.
  // CF-11: per-page social card (PNG) when provided, else the shared static image.
  const ogImg = ogImage || `${HOME_ORIGIN}/og-image.png`;
  const langLinks = LANGS.map((l) => {
    const label = { fi: 'FI', en: 'EN', sv: 'SV' }[l];
    const current = l === lang ? ' aria-current="true"' : '';
    return `<a href="${alternates[l]}" hreflang="${l}"${current}>${label}</a>`;
  }).join('');

  const altLinks = LANGS
    .map((l) => `    <link rel="alternate" hreflang="${l}" href="${alternates[l]}" />`)
    .join('\n');

  // The other countries' hubs name their own sources (prerender-hubs-countries.mjs).
  const footer = footerOverride ?? {
    fi: 'Tiedot: Tilastokeskus (Paavo), HSL, HSY, OpenStreetMap ja muut avoimet julkiset lähteet.',
    en: 'Data: Statistics Finland (Paavo), HSL, HSY, OpenStreetMap and other open public sources.',
    sv: 'Data: Statistikcentralen (Paavo), HSL, HSY, OpenStreetMap och andra öppna offentliga källor.',
  }[lang];

  // QW-6: discovery links — surface the data-sources page + the open-data
  // download corpus from the standalone hub/ranking/landing footers.
  const discovery = {
    fi: { sources: 'Tietolähteet', sourcesUrl: '/tietolahteet/', open: 'Avoin data', score: 'Laatuindeksi' },
    en: { sources: 'Data sources', sourcesUrl: '/en/data-sources/', open: 'Open data', score: 'Quality index' },
    sv: { sources: 'Datakällor', sourcesUrl: '/sv/datakallor/', open: 'Öppna data', score: 'Kvalitetsindex' },
  }[lang];

  // PO-9: localized og:locale (underscore format), its two alternates, and a
  // localized per-page og:image:alt (the page title reads well as alt text).
  const localeAlts = LANGS
    .filter((l) => l !== lang)
    .map((l) => `    <meta property="og:locale:alternate" content="${OG_LOCALE[l]}" />`)
    .join('\n');

  const footerLinks = `      <span>${footer}</span>
      <span><a href="${scorePath(lang)}">${discovery.score}</a> · <a href="${discovery.sourcesUrl}">${discovery.sources}</a> · <a href="/avoin-data/">${discovery.open}</a> · <a href="/">naapurustot.fi</a></span>`;
  const frame = page ? page.body(footerLinks) : `    <header class="site-header">
      <a class="brand" href="/">naapurustot<span>.fi</span></a>
      <nav class="langs" aria-label="Language">${langLinks}</nav>
    </header>
    <main>
${body}
    </main>
    <footer class="site-footer">
${footerLinks}
    </footer>`;

  const html = `<!doctype html>
<html lang="${lang}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <title>${escapeHtml(title)}</title>
    <meta name="description" content="${escapeHtml(description)}" />
    <link rel="canonical" href="${canonical}" />
    <link rel="alternate" type="application/atom+xml" title="naapurustot.fi data updates" href="${HOME_ORIGIN}/data-updates.atom" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <meta name="DC.title" content="${escapeHtml(title)}" />
    <meta name="DC.creator" content="naapurustot.fi" />
    <meta name="DC.publisher" content="naapurustot.fi" />
    <meta name="DC.date" content="${CITE_YEAR}" />
    <meta name="DC.identifier" content="${canonical}" />
    <meta name="DC.language" content="${lang}" />
    <meta name="DC.rights" content="${escapeHtml(rights ?? 'Data: Statistics Finland (CC BY 4.0), OpenStreetMap (ODbL) and other public sources')}" />
    <meta name="robots" content="index, follow, max-image-preview:large" />
    <meta name="theme-color" content="#1e3a5f" />
${altLinks}
    <link rel="alternate" hreflang="x-default" href="${alternates.fi}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="naapurustot.fi" />
    <meta property="og:url" content="${canonical}" />
    <meta property="og:title" content="${escapeHtml(title)}" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    <meta property="og:image" content="${ogImg}" />
    <meta property="og:image:type" content="image/png" />
    <meta property="og:image:alt" content="${escapeHtml(title)}" />
    <meta property="og:locale" content="${OG_LOCALE[lang]}" />
${localeAlts}
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:image" content="${ogImg}" />
${page?.head ?? ''}    <style>${page?.style ?? STYLE}</style>
${jsonLd}
  </head>
  <body>
${frame}
  </body>
</html>
`;
  // IN-2: hubs carry no FAQPage and no profile payload → default flags only
  // (singleton <title>/</head>/canonical, ≤1 og:url, a non-lonely hreflang
  // cluster, all JSON-LD parseable). Throws loudly on a template regression.
  // CF-7: comparison pages DO carry a FAQPage → expectFaq enforces exactly one.
  assertHeadIntegrity(html, { context: canonical, expectFaq });
  return html;
}

/** Uppercase the first letter (metric labels are lowercase for in-sentence use). */
function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

/** "Best areas by metric" link row for a region OR municipality hub (only metrics
 *  with a page). `scope` carries `.rankings` plus the scope identity (kind+id/slug)
 *  that rankPath needs. */
function buildBestAreasNav(scope, lang, opts = {}) {
  let avail = scope.rankings || [];
  // CF-1: optional exclude (the current ranking's own metric) + cap, for the sibling-metric
  // row on ranking pages. Default (no opts) leaves hub-body calls byte-identical.
  if (opts.excludeSlug) avail = avail.filter((m) => m.slug !== opts.excludeSlug);
  if (opts.limit) avail = avail.slice(0, opts.limit);
  if (avail.length === 0) return '';
  const links = avail
    .map((m) => `<a href="${rankPath(m.slug, scope, lang)}">${escapeHtml(cap(m.label[lang]))}</a>`)
    .join(' · ');
  return `      <h2>${escapeHtml(RANK_TEXT[lang].bestHeading)}</h2>\n      <p>${links}</p>`;
}

/** National "best areas by metric" link row for the directory page. */
function buildDirectoryRankingNav(lang, opts = {}) {
  let metrics = RANKING_METRICS;
  if (opts.excludeSlug) metrics = metrics.filter((m) => m.slug !== opts.excludeSlug);
  if (opts.limit) metrics = metrics.slice(0, opts.limit);
  const links = metrics
    .map((m) => `<a href="${rankPath(m.slug, null, lang)}">${escapeHtml(cap(m.label[lang]))}</a>`)
    .join(' · ');
  return `      <h2>${escapeHtml(RANK_TEXT[lang].bestHeading)}</h2>\n      <p>${links}</p>`;
}

/** Region hub → "popular comparisons" nav. Links to the region's own /vertaa/ pages,
 *  reusing region.comparePairs (the same bounded set the pages are generated from) so
 *  every link resolves to a real page. De-orphans the otherwise-unlinked compare mesh. */
function buildCompareNav(region, lang) {
  const pairs = region.comparePairs || [];
  if (pairs.length === 0) return '';
  const links = pairs.map(([lo, hi]) => {
    const fa = compareFeatByPno.get(lo);
    const fb = compareFeatByPno.get(hi);
    if (!fa || !fb) return '';
    const slug = `${toSlug(fa.properties.pno, fa.properties.nimi)}-vs-${toSlug(fb.properties.pno, fb.properties.nimi)}`;
    const label = `${getDisplayName(fa.properties, lang)} vs ${getDisplayName(fb.properties, lang)}`;
    return `<a href="${comparePath(slug, lang)}">${escapeHtml(label)}</a>`;
  }).filter(Boolean).join(' · ');
  if (!links) return '';
  return `      <h2>${escapeHtml(TEXT[lang].compareHeading)}</h2>\n      <p>${links}</p>`;
}

// PO-4: a "Cite this page" section with a ready citation string and a BibTeX @misc
// entry (data vintage as the year), so researchers/journalists can cite a hub.
const CITE_TEXT = {
  fi: { heading: 'Viittaa tähän sivuun', intro: 'Suositeltu viittaus' },
  en: { heading: 'Cite this page', intro: 'Recommended citation' },
  sv: { heading: 'Citera denna sida', intro: 'Rekommenderad hänvisning' },
};
function buildCiteSection(lang, title, url) {
  const T = CITE_TEXT[lang] ?? CITE_TEXT.en;
  const cite = `naapurustot.fi (${CITE_YEAR}). ${title}. ${url}`;
  const key = `naapurustot_${CITE_YEAR}_${url.replace(/^https?:\/\//, '').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '')}`;
  const bib = `@misc{${key},\n  title        = {${title}},\n  author       = {{naapurustot.fi}},\n  year         = {${CITE_YEAR}},\n  howpublished = {\\url{${url}}},\n  note         = {Data: Statistics Finland (Paavo, CC BY 4.0) and other public sources}\n}`;
  return `      <h2>${escapeHtml(T.heading)}</h2>
      <p>${escapeHtml(T.intro)}: ${escapeHtml(cite)}</p>
      <details><summary>BibTeX</summary><pre style="white-space:pre-wrap;font-size:.82rem;overflow-x:auto">${escapeHtml(bib)}</pre></details>`;
}

// --- Localized prose ---
const TEXT = {
  fi: {
    dirTitle: 'Kaikki alueet — Suomen seutukunnat | naapurustot.fi',
    dirH1: 'Kaikki Suomen alueet',
    dirDesc: (regions) =>
      `naapurustot.fi kattaa kaikki ${regions} Suomen seutukuntaa. Selaa seutukuntia ja tutki asuinalueiden tilastoja kartalla.`,
    dirIntro: (areas, regions, pop) =>
      `naapurustot.fi kattaa ${areas} postinumeroaluetta kaikilla ${regions} Suomen seutukunnalla, ` +
      `joissa asuu yhteensä noin ${pop} ihmistä. Valitse seutukunta nähdäksesi sen postinumeroalueet ja tilastot.`,
    dirCrumb: 'Kaikki alueet',
    dirTableCaption: 'Suomen seutukunnat — alue- ja väestömäärät',
    colRegion: 'Seutukunta',
    colAreas: 'Alueita',
    colPopulation: 'Väkiluku',
    colArea: 'Alue',
    colPostal: 'Postinumero',
    colIncome: 'Mediaanitulo',
    cityTitle: (r) => `${r} — postinumeroalueet ja tilastot | naapurustot.fi`,
    cityDesc: (r, n) =>
      `${r} — ${n} postinumeroaluetta ja niiden tilastot naapurustot.fi-palvelussa: tulot, asuminen, palvelut, turvallisuus ja joukkoliikenne.`,
    cityIntro: (r, n, pop) =>
      `${r} on yksi Suomen 69 seutukunnasta. naapurustot.fi kattaa tällä alueella ${n} postinumeroaluetta, ` +
      `joiden yhteenlaskettu väkiluku on noin ${pop}. Vertaile asuinalueita yli 80 mittarilla — ` +
      `tulot, asuminen, palvelut, turvallisuus ja ympäristö.`,
    citySummary: (n, pop) => `${n} postinumeroaluetta · noin ${pop} asukasta`,
    cityAreasHeading: 'Postinumeroalueet',
    cityMapCta: (r) => `Avaa ${r} kartalla`,
    compareHeading: 'Suositut vertailut',
    backToDir: '← Kaikki Suomen alueet',
    missing: '—',
  },
  en: {
    dirTitle: "All areas — Finland's sub-regions | naapurustot.fi",
    dirH1: 'All areas in Finland',
    dirDesc: (regions) =>
      `naapurustot.fi covers all ${regions} Finnish sub-regions. Browse the sub-regions and explore neighbourhood statistics on the map.`,
    dirIntro: (areas, regions, pop) =>
      `naapurustot.fi covers ${areas} postal code areas across all ${regions} Finnish sub-regions, ` +
      `with a combined population of about ${pop}. Choose a sub-region to see its postal code areas and statistics.`,
    dirCrumb: 'All areas',
    dirTableCaption: "Finland's sub-regions — area counts and population",
    colRegion: 'Sub-region',
    colAreas: 'Areas',
    colPopulation: 'Population',
    colArea: 'Area',
    colPostal: 'Postal code',
    colIncome: 'Median income',
    cityTitle: (r) => `${r} — postal code areas & statistics | naapurustot.fi`,
    cityDesc: (r, n) =>
      `${r} — ${n} postal code areas and their statistics on naapurustot.fi: income, housing, services, safety and public transport.`,
    cityIntro: (r, n, pop) =>
      `${r} is one of Finland's 69 sub-regions. naapurustot.fi covers ${n} postal code areas here, ` +
      `with a combined population of about ${pop}. Compare neighbourhoods across 50+ indicators — ` +
      `income, housing, services, safety and environment.`,
    citySummary: (n, pop) => `${n} postal code areas · about ${pop} residents`,
    cityAreasHeading: 'Postal code areas',
    cityMapCta: (r) => `Open ${r} on the map`,
    compareHeading: 'Popular comparisons',
    backToDir: '← All areas in Finland',
    missing: '—',
  },
  sv: {
    dirTitle: 'Alla områden — Finlands regioner | naapurustot.fi',
    dirH1: 'Alla områden i Finland',
    dirDesc: (regions) =>
      `naapurustot.fi täcker alla ${regions} finländska ekonomiska regioner. Bläddra bland regionerna och utforska områdesstatistik på kartan.`,
    dirIntro: (areas, regions, pop) =>
      `naapurustot.fi täcker ${areas} postnummerområden i alla ${regions} finländska regioner, ` +
      `med en sammanlagd befolkning på cirka ${pop}. Välj en region för att se dess postnummerområden och statistik.`,
    dirCrumb: 'Alla områden',
    dirTableCaption: 'Finlands regioner — antal områden och befolkning',
    colRegion: 'Region',
    colAreas: 'Områden',
    colPopulation: 'Folkmängd',
    colArea: 'Område',
    colPostal: 'Postnummer',
    colIncome: 'Medianinkomst',
    cityTitle: (r) => `${r} — postnummerområden & statistik | naapurustot.fi`,
    cityDesc: (r, n) =>
      `${r} — ${n} postnummerområden och deras statistik på naapurustot.fi: inkomst, boende, tjänster, säkerhet och kollektivtrafik.`,
    cityIntro: (r, n, pop) =>
      `${r} är en av Finlands 69 regioner. naapurustot.fi täcker ${n} postnummerområden i denna region, ` +
      `med en sammanlagd befolkning på cirka ${pop}. Jämför bostadsområden med över 80 mätare — ` +
      `inkomst, boende, tjänster, säkerhet och miljö.`,
    citySummary: (n, pop) => `${n} postnummerområden · cirka ${pop} invånare`,
    cityAreasHeading: 'Postnummerområden',
    cityMapCta: (r) => `Öppna ${r} på kartan`,
    compareHeading: 'Populära jämförelser',
    backToDir: '← Alla områden i Finland',
    missing: '—',
  },
};

// --- Group features by region ---
const byRegion = new Map();
for (const f of geojson.features) {
  const p = f.properties;
  if (!p?.pno || !p?.nimi || !p?.city) continue;
  if (!byRegion.has(p.city)) byRegion.set(p.city, []);
  byRegion.get(p.city).push(f);
}

/** Per-region aggregates, sorted by number of areas (largest first). */
const regions = [...byRegion.entries()]
  .map(([id, features]) => {
    let totalPop = 0;
    let cx = 0, cy = 0;
    for (const f of features) {
      if (Number.isFinite(Number(f.properties.he_vakiy))) totalPop += Number(f.properties.he_vakiy);
      const [x, y] = featureCenter(f);
      cx += x;
      cy += y;
    }
    return {
      id,
      features,
      count: features.length,
      totalPop,
      center: [cx / features.length, cy / features.length],
    };
  })
  .sort((a, b) => b.count - a.count);

// The other countries' regions get hub pages too (prerender-hubs-countries.mjs).
const abroadRegions = Object.fromEntries(ABROAD.map((c) => [c, loadCountryRegions(ROOT, c)]));
for (const c of ABROAD) computeQualityIndices(abroadRegions[c].flatMap((r) => r.features), undefined, COUNTRY_RANGES);

const TOTAL_AREAS = regions.reduce((s, r) => s + r.count, 0);
const TOTAL_POP = regions.reduce((s, r) => s + r.totalPop, 0);

// --- Group features by municipality (kunta) for municipality-level hub pages ---
// People search by city/municipality ("Espoo asuinalueet"), but a seutukunta hub
// bundles several municipalities, so cities like Espoo, Vantaa, Kuopio and Lahti had
// no landing page. Build one hub per municipality — EXCEPT where a seutukunta contains
// exactly one municipality (then the region hub already IS that municipality's page, so
// emitting both would be duplicate content). Municipality name is baked onto every
// feature by the pipeline; each municipality belongs to exactly one seutukunta.
const byMunicipality = new Map();
for (const f of geojson.features) {
  const p = f.properties;
  if (!p?.pno || !p?.nimi || !p?.municipality || !p?.city) continue;
  const name = String(p.municipality);
  if (!byMunicipality.has(name)) byMunicipality.set(name, { name, regionId: p.city, features: [] });
  byMunicipality.get(name).features.push(f);
}
// Municipalities per seutukunta → the 1:1 regions whose municipality hub we skip.
const muniCountByRegion = new Map();
for (const m of byMunicipality.values()) {
  muniCountByRegion.set(m.regionId, (muniCountByRegion.get(m.regionId) || 0) + 1);
}
// Detect the (rare) slugify collision so we can disambiguate deterministically with the
// numeric kunta code instead of silently overwriting one municipality's pages.
const muniSlugCounts = new Map();
for (const m of byMunicipality.values()) {
  const base = slugify(m.name);
  muniSlugCounts.set(base, (muniSlugCounts.get(base) || 0) + 1);
}
const municipalities = [...byMunicipality.values()]
  .filter((m) => (muniCountByRegion.get(m.regionId) || 0) > 1)
  .map((m) => {
    let totalPop = 0;
    for (const f of m.features) {
      if (Number.isFinite(Number(f.properties.he_vakiy))) totalPop += Number(f.properties.he_vakiy);
    }
    const base = slugify(m.name);
    const code = String(m.features[0].properties.kunta || '');
    const slug = muniSlugCounts.get(base) > 1 && code ? `${base}-${code}` : base;
    return { name: m.name, regionId: m.regionId, slug, features: m.features, count: m.features.length, totalPop };
  })
  .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'fi'));
// Region id → its municipality hubs, for the "municipalities in this sub-region" nav.
const muniByRegion = new Map();
for (const m of municipalities) {
  if (!muniByRegion.has(m.regionId)) muniByRegion.set(m.regionId, []);
  muniByRegion.get(m.regionId).push(m);
}

const MUNI_PREFIX = { fi: '/kunta', en: '/en/municipality', sv: '/sv/kommun' };
function muniPath(slug, lang) { return `${MUNI_PREFIX[lang]}/${slug}/`; }
function muniUrl(slug, lang) { return `${HOME_ORIGIN}${muniPath(slug, lang)}`; }
function muniAlternates(slug) { return Object.fromEntries(LANGS.map((l) => [l, muniUrl(slug, l)])); }
const MUNI_OUT = {
  fi: (slug) => join(DIST, 'kunta', slug),
  en: (slug) => join(DIST, 'en', 'municipality', slug),
  sv: (slug) => join(DIST, 'sv', 'kommun', slug),
};

// The other countries' municipality pages share the /kunta/ routes; a slug a Finnish
// municipality already uses (or could, before its collision suffix), or one a country before
// it in the registry uses, is never handed out again.
const abroadMunicipalities = {};
{
  const taken = new Set([...muniSlugCounts.keys(), ...municipalities.map((m) => m.slug)]);
  for (const c of ABROAD) {
    abroadMunicipalities[c] = loadCountryMunicipalities(abroadRegions[c], slugify, taken);
    for (const m of abroadMunicipalities[c]) taken.add(m.slug);
  }
}

function cityUrl(id, lang) { return `${HOME_ORIGIN}${CITY_PREFIX[lang]}/${id}/`; }
function dirUrl(lang) { return `${HOME_ORIGIN}${DIRECTORY_PATH[lang]}`; }

// ---------------------------------------------------------------------------
// CF-12: prerendered "best areas by metric" ranking pages.
//
// /kaupunki/{region}/parhaat/{metric}/ (×3 languages) plus national top-50 lists
// for a handful of high-coverage, high-intent metrics. Each is a direction-aware
// ranked table of real values with source/vintage disclosure, ItemList +
// BreadcrumbList JSON-LD, and links into the /alue/ profiles. All page strings
// are inline (locale keys would consume the bundled fi.json budget); zero JS.
//
// The higherIsBetter direction is replicated inline — this .mjs cannot import
// colorScales.ts (its formatting → i18n chain reaches Vite-only `?url` assets).
// ---------------------------------------------------------------------------

function fmtDec(n, lang, d) {
  return Number(n).toLocaleString(LOCALE_TAG[lang], { minimumFractionDigits: d, maximumFractionDigits: d });
}

const RANK_SEGMENT = { fi: 'parhaat', en: 'best', sv: 'basta' };
const MIN_REGION_RANKED = 6; // a region needs this many covered areas for its own page
const MIN_MUNI_RANKED = 8;   // a municipality needs this many covered areas per metric
const NATIONAL_MIN_RANKED = 10; // a sparse metric needs this many to earn a national page
// Residents an area needs before it may carry a "best areas" claim. Matches the
// `minPopulation: 200` floor in src/utils/areaSummary.ts — "a tiny base can't make a
// standing claim" — so the prerendered corpus and the app agree on who is rankable.
// Without it a 7-resident area's 0.0 % unemployment outranks every real town, and the
// pages led with industrial estates, hospital grounds and a mail sorting centre.
const MIN_RANKED_POPULATION = 200;
const REGION_TOP_N = 15;
const NATIONAL_TOP_N = 50;

// `layer` is the app LayerId (from src/utils/colorScales.ts LAYERS) that renders this
// metric's choropleth — used by the ranking page's into-app CTA (/?layer=<id>). Note 7
// of 10 layer ids differ from the geojson property (e.g. hr_mtu→median_income,
// crime_index→crime_rate); each is verified against colorScales.ts LAYERS.
const RANKING_METRICS = [
  { slug: 'quality-index', property: 'quality_index', higherIsBetter: true, layer: 'quality_index',
    label: { fi: 'elämänlaatu', en: 'quality of life', sv: 'livskvalitet' },
    col: { fi: 'Laatuindeksi', en: 'Quality index', sv: 'Kvalitetsindex' },
    fmt: (v, lang) => fmtNum(Math.round(v), lang) },
  { slug: 'income', property: 'hr_mtu', higherIsBetter: true, layer: 'median_income',
    label: { fi: 'mediaanitulot', en: 'median income', sv: 'medianinkomst' },
    col: { fi: 'Mediaanitulo', en: 'Median income', sv: 'Medianinkomst' },
    fmt: (v, lang) => `${fmtNum(Math.round(v), lang)} €` },
  { slug: 'safety', property: 'crime_index', higherIsBetter: false, layer: 'crime_rate',
    label: { fi: 'turvallisuus', en: 'safety', sv: 'säkerhet' },
    col: { fi: 'Rikollisuusindeksi', en: 'Crime index', sv: 'Brottsindex' },
    fmt: (v, lang) => fmtDec(v, lang, 1) },
  { slug: 'families', property: '_persona_family', higherIsBetter: true, layer: 'quality_index&qp=family',
    registry: 'quality_index',
    label: { fi: 'lapsiperheet', en: 'families with children', sv: 'barnfamiljer' },
    col: { fi: 'Pisteet lapsiperheelle', en: 'Family score', sv: 'Poäng för barnfamiljer' },
    fmt: (v, lang) => fmtDec(v, lang, 1) },
  // Cheap alone is no recommendation, so only areas scoring at least the scope's median compete.
  { slug: 'value', property: 'property_price_sqm', higherIsBetter: false, layer: 'property_price',
    label: { fi: 'hinta-laatusuhde', en: 'value for money', sv: 'prisvärdhet' },
    col: { fi: 'Neliöhinta', en: 'Price per m²', sv: 'Pris per m²' },
    pool: atLeastMedianQuality,
    fmt: (v, lang) => `${fmtNum(Math.round(v), lang)} €/m²` },
  { slug: 'transit', property: 'transit_stop_density', higherIsBetter: true, layer: 'transit_access',
    label: { fi: 'joukkoliikenne', en: 'public transport access', sv: 'kollektivtrafik' },
    col: { fi: 'Pysäkkitiheys', en: 'Stop density', sv: 'Hållplatstäthet' },
    fmt: (v, lang) => fmtFineDensity(v, lang) },
  { slug: 'air-quality', property: 'air_quality_index', higherIsBetter: false, layer: 'air_quality',
    label: { fi: 'ilmanlaatu', en: 'air quality', sv: 'luftkvalitet' },
    col: { fi: 'Ilmanlaatuindeksi', en: 'Air quality index', sv: 'Luftkvalitetsindex' },
    fmt: (v, lang) => fmtDec(v, lang, 1) },
  // CF-12 (expanded): four more high-coverage, objective-direction axes. All have
  // real registry entries and ≥97% national coverage; per-region/muni coverage gates
  // (MIN_REGION_RANKED / MIN_MUNI_RANKED) keep sparse scopes from emitting thin pages.
  { slug: 'walkability', property: 'walkability_index', higherIsBetter: true, layer: 'walkability',
    label: { fi: 'käveltävyys', en: 'walkability', sv: 'gångvänlighet' },
    col: { fi: 'Käveltävyysindeksi', en: 'Walkability index', sv: 'Gångvänlighetsindex' },
    fmt: (v, lang) => fmtNum(Math.round(v), lang) },
  { slug: 'education', property: 'higher_education_rate', higherIsBetter: true, layer: 'education',
    label: { fi: 'koulutustaso', en: 'higher education', sv: 'utbildningsnivå' },
    col: { fi: 'Korkeakoulutetut', en: 'Higher education', sv: 'Högutbildade' },
    fmt: (v, lang) => `${fmtDec(v, lang, 1)} %` },
  { slug: 'students', property: 'student_share', higherIsBetter: true, layer: 'student_share',
    label: { fi: 'opiskelijat', en: 'students', sv: 'studerande' },
    col: { fi: 'Opiskelijaosuus', en: 'Student share', sv: 'Studerandeandel' },
    fmt: (v, lang) => `${fmtDec(v, lang, 1)} %` },
  { slug: 'employment', property: 'unemployment_rate', higherIsBetter: false, layer: 'unemployment',
    label: { fi: 'matala työttömyys', en: 'low unemployment', sv: 'låg arbetslöshet' },
    col: { fi: 'Työttömyysaste', en: 'Unemployment rate', sv: 'Arbetslöshet' },
    fmt: (v, lang) => `${fmtDec(v, lang, 1)} %` },
];

const RANK_TEXT = {
  fi: {
    desc: (h, top, n) => `${h}: ${top}. Vertailussa ${n} parasta postinumeroaluetta avoimella julkisella datalla.`,
    intro: (top, basis) => `Kärjessä ovat ${top}. Järjestysperuste: ${basis}.`,
    proxy: 'Luku on koko kunnan luku, joten saman kunnan alueilla on sama arvo.',
    colRank: 'Sija', colArea: 'Alue', colRegion: 'Seutukunta',
    source: (s, v) => `Lähde: ${s} (${v}). Kaikki arvot perustuvat avoimeen, todennettavaan julkiseen dataan.`,
    crumbBest: 'Parhaat alueet', crumbAll: 'Kaikki alueet',
    bestHeading: 'Parhaat alueet mittareittain',
    nationalLink: 'Koko Suomen lista',
    mapCta: (m, r) => `Katso ${m} kartalla${r ? ` – ${r}` : ''}`,
    minPopNote: (n) => `Mukana vain alueet, joilla on vähintään ${n} asukasta ja mitattu arvo tälle mittarille.`,
  },
  en: {
    desc: (h, top, n) => `${h}: ${top}. The top ${n} postal code areas compared with open public data.`,
    intro: (top, basis) => `At the top: ${top}. Ordered by ${basis}.`,
    proxy: 'The figure is for the whole municipality, so areas of the same municipality share a value.',
    colRank: 'Rank', colArea: 'Area', colRegion: 'Sub-region',
    source: (s, v) => `Source: ${s} (${v}). Every value is based on open, verifiable public data.`,
    crumbBest: 'Best areas', crumbAll: 'All areas',
    bestHeading: 'Best areas by metric',
    nationalLink: 'Nationwide list',
    mapCta: (m, r) => `See ${m} on the map${r ? ` – ${r}` : ''}`,
    minPopNote: (n) => `Only areas with at least ${n} residents and a measured value for this metric are listed.`,
  },
  sv: {
    desc: (h, top, n) => `${h}: ${top}. De ${n} främsta postnummerområdena jämförda med öppna offentliga data.`,
    intro: (top, basis) => `I topp: ${top}. Ordnade efter ${basis}.`,
    proxy: 'Siffran gäller hela kommunen, så områden i samma kommun har samma värde.',
    colRank: 'Plats', colArea: 'Område', colRegion: 'Region',
    source: (s, v) => `Källa: ${s} (${v}). Alla värden bygger på öppna, verifierbara offentliga data.`,
    crumbBest: 'Bästa områden', crumbAll: 'Alla områden',
    bestHeading: 'Bästa områden per mätare',
    nationalLink: 'Lista för hela Finland',
    mapCta: (m, r) => `Se ${m} på kartan${r ? ` – ${r}` : ''}`,
    minPopNote: (n) => `Endast områden med minst ${n} invånare och ett uppmätt värde för denna mätare listas.`,
  },
};

/** Path (no origin) to a ranking page, per scope and language.
 *  scope: null = national | { kind:'region', id } | { kind:'muni', slug }. */
function rankPath(metricSlug, scope, lang) {
  if (!scope) return `/${[lang === 'fi' ? null : lang, RANK_SEGMENT[lang], metricSlug].filter(Boolean).join('/')}/`;
  if (scope.kind === 'muni') return `${MUNI_PREFIX[lang]}/${scope.slug}/${RANK_SEGMENT[lang]}/${metricSlug}/`;
  return `${CITY_PREFIX[lang]}/${scope.id}/${RANK_SEGMENT[lang]}/${metricSlug}/`;
}
function rankAlternates(metricSlug, scope) {
  return Object.fromEntries(LANGS.map((l) => [l, `${HOME_ORIGIN}${rankPath(metricSlug, scope, l)}`]));
}

/**
 * May this feature carry a ranked claim for `metric`?
 *
 * Two gates, both of which the app already applies and this file used to skip.
 *
 * 1. A REAL value. The old test was `Number.isFinite(Number(p[metric.property]))`, and
 *    `Number(null) === 0`, which is finite — the GeoJSON stores explicit nulls, so every
 *    missing value entered the ranking as a measured zero and, for a `higherIsBetter:false`
 *    metric, sorted straight to rank 1. `RankingTable.tsx` gets this right with a
 *    `typeof === 'number'` test; this mirrors it.
 * 2. A population base. See MIN_RANKED_POPULATION.
 *
 * Used for the ranked rows AND for the page-existence gates, so a page cannot exist on a
 * count of areas that would not survive the ranking itself.
 */
function isRankable(f, metric) {
  const v = f.properties[metric.property];
  if (typeof v !== 'number' || !Number.isFinite(v)) return false;
  const pop = f.properties.he_vakiy;
  return typeof pop === 'number' && pop >= MIN_RANKED_POPULATION;
}

/**
 * May `features` carry a ranking page for `metric` — at least `min` rankable areas whose
 * values are NOT all identical?
 *
 * A municipality-level value distributed to its postal codes (`is_proxy` in the registry —
 * crime is one) gives every area of a municipality the same number, so a municipality's
 * "safest areas" list was a tie of 84 identical values sorted in file order: a ranked claim
 * that nothing measured. Requiring a spread keeps such scopes from emitting a page at all.
 */
function hasRankableSpread(features, metric, min) {
  const values = poolOf(features, metric).filter((f) => isRankable(f, metric)).map((f) => f.properties[metric.property]);
  return values.length >= min && new Set(values).size > 1;
}

/** The features a metric lets compete within a scope (all of them unless it says otherwise). */
function poolOf(features, metric) { return metric.pool ? metric.pool(features) : features; }

/** The scope's areas whose quality index is at least the scope's own median. */
function atLeastMedianQuality(features) {
  const scored = features.filter((f) => isRankable(f, QI_METRIC));
  if (!scored.length) return [];
  const sorted = scored.map((f) => f.properties.quality_index).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  return scored.filter((f) => f.properties.quality_index >= median);
}

/** Rank a feature list by a metric (direction-aware); returns the top-N covered. */
function rankFeatures(features, metric, topN) {
  const covered = poolOf(features, metric).filter((f) => isRankable(f, metric));
  covered.sort((a, b) => {
    const av = Number(a.properties[metric.property]);
    const bv = Number(b.properties[metric.property]);
    return metric.higherIsBetter ? bv - av : av - bv;
  });
  return covered.slice(0, topN);
}

/** Build one ranking page. `scope` is null (national) |
 *  { kind:'region', id } | { kind:'muni', slug, regionId, name }. */
function buildRankingPage(metric, lang, scope, ranked) {
  const T = RANK_TEXT[lang];
  const label = metric.label[lang];
  const national = !scope;
  const isMuni = !!scope && scope.kind === 'muni';
  const locationName = national ? '' : (isMuni ? muniName(scope.name, lang) : getRegionName(scope.id, lang));
  const alternates = rankAlternates(metric.slug, scope);
  const reg = REGISTRY.metrics?.[metric.registry ?? metric.property] ?? {};
  const h1 = rankHeading(metric.slug, lang, national ? null : locationName, isMuni ? FI_GENITIVE[scope.name] : null);
  const topNames = joinNames(ranked.slice(0, 3).map((f) => `${getDisplayName(f.properties, lang)} (${f.properties.pno})`), lang);
  const basis = RANK_BASIS[metric.slug]?.[lang] ?? metric.col[lang].toLowerCase();

  const rows = ranked.map((f, i) => {
    const p = f.properties;
    const name = escapeHtml(getDisplayName(p, lang));
    const href = `${AREA_PREFIX[lang]}/${escapeHtml(toSlug(p.pno, p.nimi))}/`;
    const value = escapeHtml(metric.fmt(Number(p[metric.property]), lang));
    // The sub-region column only makes sense nationally; region/muni scopes share one.
    const regionCell = national
      ? `<td>${escapeHtml(getRegionName(p.city, lang))}</td>`
      : '';
    // Population is shown so the reader can weigh a ranked value against the base it
    // was measured on — a rate over a few hundred residents moves on single households.
    // isRankable guarantees it is a number, so there is no missing case to render.
    const popCell = `<td class="num">${escapeHtml(fmtNum(Math.round(p.he_vakiy), lang))}</td>`;
    return `        <tr><td class="num">${i + 1}</td><td><a href="${href}">${name}</a></td>` +
      `<td>${escapeHtml(p.pno)}</td>${regionCell}${popCell}<td class="num">${value}</td></tr>`;
  }).join('\n');

  const regionColHead = national ? `<th scope="col">${escapeHtml(T.colRegion)}</th>` : '';
  const popColHead = `<th scope="col" class="num">${escapeHtml(TEXT[lang].colPopulation)}</th>`;

  // Breadcrumb trail + hub back-link deepen with the scope (national → region → muni).
  const hubPath = national ? DIRECTORY_PATH[lang]
    : isMuni ? muniPath(scope.slug, lang)
    : `${CITY_PREFIX[lang]}/${escapeHtml(scope.id)}/`;
  let crumbs;
  if (national) {
    crumbs = `<p class="crumbs"><a href="/">naapurustot.fi</a> / ${escapeHtml(T.crumbBest)}</p>`;
  } else if (isMuni) {
    const regionName = getRegionName(scope.regionId, lang);
    crumbs = `<p class="crumbs"><a href="/">naapurustot.fi</a> / <a href="${DIRECTORY_PATH[lang]}">${escapeHtml(T.crumbAll)}</a> / <a href="${CITY_PREFIX[lang]}/${escapeHtml(scope.regionId)}/">${escapeHtml(regionName)}</a> / <a href="${muniPath(scope.slug, lang)}">${escapeHtml(locationName)}</a> / ${escapeHtml(T.crumbBest)}</p>`;
  } else {
    crumbs = `<p class="crumbs"><a href="/">naapurustot.fi</a> / <a href="${DIRECTORY_PATH[lang]}">${escapeHtml(T.crumbAll)}</a> / <a href="${CITY_PREFIX[lang]}/${escapeHtml(scope.id)}/">${escapeHtml(locationName)}</a> / ${escapeHtml(T.crumbBest)}</p>`;
  }

  const nationalCta = !national
    ? `\n      <p><a href="${rankPath(metric.slug, null, lang)}">${escapeHtml(T.nationalLink)} →</a></p>`
    : '';

  // Into-app CTA: open the interactive map already showing this metric's choropleth for
  // this scope, so a cold-search visitor lands on the ramp they searched for (not the
  // default view). National → the all-Finland default (?layer=); region/muni → ?city=
  // (a muni has no city filter of its own, so it falls back to its owning region).
  const mapCityId = national ? null : (isMuni ? scope.regionId : scope.id);
  const mapHref = mapCityId
    ? `/?city=${escapeHtml(mapCityId)}&amp;layer=${escapeHtml(metric.layer)}`
    : `/?layer=${escapeHtml(metric.layer)}`;
  const mapCta = `\n      <p><a class="cta" href="${mapHref}">${escapeHtml(T.mapCta(label, locationName))}</a></p>`;

  // CF-1: sibling-metric row so a ranking page is not a leaf — links this scope's other
  // rankings (national → the directory metrics), capped at 8, excluding the current metric.
  const siblingNav = national
    ? buildDirectoryRankingNav(lang, { limit: 8, excludeSlug: metric.slug })
    : buildBestAreasNav(scope, lang, { limit: 8, excludeSlug: metric.slug });

  const body = `      ${crumbs}
      <h1>${escapeHtml(h1)}</h1>
      <p class="lead">${escapeHtml(T.intro(topNames, basis))}${reg.is_proxy ? ` ${escapeHtml(T.proxy)}` : ''}</p>
      <table>
        <caption>${escapeHtml(T.source(reg.source ?? 'naapurustot.fi', reg.vintage ?? ''))}</caption>
        <thead><tr><th scope="col" class="num">${escapeHtml(T.colRank)}</th><th scope="col">${escapeHtml(T.colArea)}</th><th scope="col">${escapeHtml(TEXT[lang].colPostal)}</th>${regionColHead}${popColHead}<th scope="col" class="num">${escapeHtml(metric.col[lang])}</th></tr></thead>
        <tbody>
${rows}
        </tbody>
      </table>
      <p class="note">${escapeHtml(T.minPopNote(fmtNum(MIN_RANKED_POPULATION, lang)))}</p>${mapCta}${nationalCta}
      ${scoreLink(lang)}${siblingNav ? '\n' + siblingNav : ''}
      <p><a href="${hubPath}">← ${escapeHtml(national ? T.crumbAll : locationName)}</a></p>`;

  const itemList = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: h1,
    numberOfItems: ranked.length,
    itemListElement: ranked.map((f, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: getDisplayName(f.properties, lang),
      url: `${HOME_ORIGIN}${AREA_PREFIX[lang]}/${toSlug(f.properties.pno, f.properties.nimi)}/`,
    })),
  };
  let crumbList;
  if (national) {
    crumbList = [
      { '@type': 'ListItem', position: 1, name: 'naapurustot.fi', item: `${HOME_ORIGIN}/` },
      { '@type': 'ListItem', position: 2, name: T.crumbBest },
    ];
  } else if (isMuni) {
    crumbList = [
      { '@type': 'ListItem', position: 1, name: 'naapurustot.fi', item: `${HOME_ORIGIN}/` },
      { '@type': 'ListItem', position: 2, name: T.crumbAll, item: dirUrl(lang) },
      { '@type': 'ListItem', position: 3, name: getRegionName(scope.regionId, lang), item: cityUrl(scope.regionId, lang) },
      { '@type': 'ListItem', position: 4, name: locationName, item: muniUrl(scope.slug, lang) },
      { '@type': 'ListItem', position: 5, name: T.crumbBest },
    ];
  } else {
    crumbList = [
      { '@type': 'ListItem', position: 1, name: 'naapurustot.fi', item: `${HOME_ORIGIN}/` },
      { '@type': 'ListItem', position: 2, name: T.crumbAll, item: dirUrl(lang) },
      { '@type': 'ListItem', position: 3, name: locationName, item: cityUrl(scope.id, lang) },
      { '@type': 'ListItem', position: 4, name: T.crumbBest },
    ];
  }
  const breadcrumb = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbList };
  const jsonLd = [itemList, breadcrumb]
    .map((o) => `    <script type="application/ld+json">${safeJson(o)}</script>`)
    .join('\n');

  return htmlPage({
    lang,
    title: `${h1} ${CITE_YEAR} | naapurustot.fi`,
    description: T.desc(h1, topNames, ranked.length),
    canonical: alternates[lang],
    alternates,
    jsonLd,
    body,
  });
}

// ---------------------------------------------------------------------------
// "Parhaat asuinalueet" pages: /parhaat-asuinalueet/ and /parhaat-asuinalueet/{kunta}/.
//
// The per-metric ranking pages above answer "best areas for <metric> in <scope>". People
// (and the assistants answering for them) ask the plain question instead — "Helsingin
// parhaat asuinalueet", "paras asuinalue Espoossa" — and those words appeared on no page.
// One page per municipality (and one for Finland) answers it in the searcher's own
// phrasing: a quotable lead sentence naming the top areas, the quality-index top ten, short
// lists for families / transit / walkability, and a visible FAQ mirrored in FAQPage JSON-LD.
//
// Every number is a value the map already shows. Nothing ranks on a metric whose values
// are all identical within the scope (hasRankableSpread) — crime is a municipality-level
// proxy, so there is deliberately no "safest area in <kunta>" claim here.
// ---------------------------------------------------------------------------

const BEST_PREFIX = { fi: '/parhaat-asuinalueet', en: '/en/best-neighbourhoods', sv: '/sv/basta-bostadsomraden' };
const BEST_TOP_N = 10;
const BEST_NATIONAL_TOP_N = 25;
const BEST_SIDE_TOP_N = 3;
const BEST_MIN_RANKED = 5;
const BEST_SIDE_SLUGS = ['families', 'transit', 'value', 'walkability'];
// The "most families with children" question keeps its own measured figure.
const CHILD_SHARE = { slug: 'children', property: 'child_ratio', higherIsBetter: true, fmt: (v, lang) => `${fmtDec(v, lang, 1)} %` };

function bestPath(slug, lang) { return slug ? `${BEST_PREFIX[lang]}/${slug}/` : `${BEST_PREFIX[lang]}/`; }
function bestUrl(slug, lang) { return `${HOME_ORIGIN}${bestPath(slug, lang)}`; }
function bestAlternates(slug) { return Object.fromEntries(LANGS.map((l) => [l, bestUrl(slug, l)])); }

// Finnish genitive of each municipality name, for "Helsingin parhaat asuinalueet" — the form
// people type. Inflection is not derivable by rule (Lahti → Lahden, Uusikaupunki →
// Uudenkaupungin, Parainen → Paraisten), so it is a table; a municipality missing from it
// falls back to "… kunnassa X", which is grammatical for every name.
const FI_GENITIVE = {
  Helsinki: 'Helsingin', Espoo: 'Espoon', Tampere: 'Tampereen', Vantaa: 'Vantaan', Oulu: 'Oulun',
  Turku: 'Turun', Jyväskylä: 'Jyväskylän', Kuopio: 'Kuopion', Lahti: 'Lahden', Pori: 'Porin',
  Joensuu: 'Joensuun', Kouvola: 'Kouvolan', Vaasa: 'Vaasan', Hämeenlinna: 'Hämeenlinnan',
  Seinäjoki: 'Seinäjoen', Rovaniemi: 'Rovaniemen', Lappeenranta: 'Lappeenrannan', Mikkeli: 'Mikkelin',
  Porvoo: 'Porvoon', Salo: 'Salon', Kotka: 'Kotkan', Kokkola: 'Kokkolan', Hyvinkää: 'Hyvinkään',
  Järvenpää: 'Järvenpään', Lohja: 'Lohjan', Nurmijärvi: 'Nurmijärven', Tuusula: 'Tuusulan',
  Kirkkonummi: 'Kirkkonummen', Rauma: 'Rauman', Kaarina: 'Kaarinan', Kerava: 'Keravan',
  Kajaani: 'Kajaanin', Nokia: 'Nokian', Kangasala: 'Kangasalan', Ylöjärvi: 'Ylöjärven',
  Savonlinna: 'Savonlinnan', Riihimäki: 'Riihimäen', Vihti: 'Vihdin', Raasepori: 'Raaseporin',
  Raisio: 'Raision', Imatra: 'Imatran', Lempäälä: 'Lempäälän', Raahe: 'Raahen', Sastamala: 'Sastamalan',
  Sipoo: 'Sipoon', Pietarsaari: 'Pietarsaaren', Hollola: 'Hollolan', Siilinjärvi: 'Siilinjärven',
  Pirkkala: 'Pirkkalan', Valkeakoski: 'Valkeakosken', Tornio: 'Tornion', Iisalmi: 'Iisalmen',
  Naantali: 'Naantalin', Mustasaari: 'Mustasaaren', Varkaus: 'Varkauden', Kurikka: 'Kurikan',
  Kempele: 'Kempeleen', Hamina: 'Haminan', Kemi: 'Kemin', Laukaa: 'Laukaan', Jämsä: 'Jämsän',
  Mäntsälä: 'Mäntsälän', Lieto: 'Liedon', Forssa: 'Forssan', Heinola: 'Heinolan',
  Äänekoski: 'Äänekosken', Pieksämäki: 'Pieksämäen', Akaa: 'Akaan', Taipalsaari: 'Taipalsaaren',
  Janakkala: 'Janakkalan', Orimattila: 'Orimattilan', Ylivieska: 'Ylivieskan', Loimaa: 'Loimaan',
  Kauhava: 'Kauhavan', Kontiolahti: 'Kontiolahden', Uusikaupunki: 'Uudenkaupungin',
  Parainen: 'Paraisten', Kuusamo: 'Kuusamon', Loviisa: 'Loviisan', Lapua: 'Lapuan',
  Kauhajoki: 'Kauhajoen', Kankaanpää: 'Kankaanpään', Ilmajoki: 'Ilmajoen', Ulvila: 'Ulvilan',
  Kalajoki: 'Kalajoen', Liperi: 'Liperin', Paimio: 'Paimion', Eura: 'Euran', Hämeenkyrö: 'Hämeenkyrön',
  Alavus: 'Alavuden', Nivala: 'Nivalan', Muurame: 'Muuramen', Kauniainen: 'Kauniaisten',
  Liminka: 'Limingan', Sotkamo: 'Sotkamon', Lieksa: 'Lieksan', 'Mänttä-Vilppula': 'Mänttä-Vilppulan',
  Ii: 'Iin', Huittinen: 'Huittisten', Kitee: 'Kiteen', Närpiö: 'Närpiön', Masku: 'Maskun',
  Keuruu: 'Keuruun', Hattula: 'Hattulan', Alajärvi: 'Alajärven', Eurajoki: 'Eurajoen',
  Nurmes: 'Nurmeksen', Leppävirta: 'Leppävirran', Saarijärvi: 'Saarijärven', Orivesi: 'Oriveden',
  Muhos: 'Muhoksen', Lapinlahti: 'Lapinlahden', Karkkila: 'Karkkilan', Somero: 'Someron',
  Laitila: 'Laitilan', Sodankylä: 'Sodankylän', Pöytyä: 'Pöytyän', Asikkala: 'Asikkalan',
  Keminmaa: 'Keminmaan', Hanko: 'Hangon', Laihia: 'Laihian', Loppi: 'Lopen',
  Uusikaarlepyy: 'Uudenkaarlepyyn', Kuhmo: 'Kuhmon', Mynämäki: 'Mynämäen', Kiuruvesi: 'Kiuruveden',
  Pudasjärvi: 'Pudasjärven', Suomussalmi: 'Suomussalmen', Mäntyharju: 'Mäntyharjun', Inari: 'Inarin',
  Kemijärvi: 'Kemijärven', Hausjärvi: 'Hausjärven', Suonenjoki: 'Suonenjoen', Oulainen: 'Oulaisten',
  Ikaalinen: 'Ikaalisten', Harjavalta: 'Harjavallan', Kokemäki: 'Kokemäen', Haapajärvi: 'Haapajärven',
  Askola: 'Askolan', Hankasalmi: 'Hankasalmen', Iitti: 'Iitin', Inkoo: 'Inkoon', Kemiönsaari: 'Kemiönsaaren',
  Kittilä: 'Kittilän', Kristiinankaupunki: 'Kristiinankaupungin', Kuortane: 'Kuortaneen',
  Lapinjärvi: 'Lapinjärven', Maalahti: 'Maalahden', Pälkäne: 'Pälkäneen', Pyhtää: 'Pyhtään',
  Säkylä: 'Säkylän', Sievi: 'Sievin', Siikajoki: 'Siikajoen', Tammela: 'Tammelan', Teuva: 'Teuvan',
  Urjala: 'Urjalan', Uurainen: 'Uuraisten', Virrat: 'Virtain', Vöyri: 'Vöyrin',
  'Pedersören kunta': 'Pedersören kunnan',
};

/** "A, B ja C" / "A, B and C" / "A, B och C". */
function joinNames(names, lang) {
  if (names.length <= 1) return names.join('');
  const and = { fi: 'ja', en: 'and', sv: 'och' }[lang];
  return `${names.slice(0, -1).join(', ')} ${and} ${names[names.length - 1]}`;
}

// `place` is null for Finland, else the municipality name. Finnish phrasings take the
// genitive where the table has one, else the "kunnassa X" form.
const BEST_TEXT = {
  fi: {
    best: (place) => !place ? 'Suomen parhaat asuinalueet'
      : FI_GENITIVE[place] ? `${FI_GENITIVE[place]} parhaat asuinalueet` : `Parhaat asuinalueet kunnassa ${place}`,
    bestLower: (place) => !place ? 'Suomen parhaat asuinalueet'
      : FI_GENITIVE[place] ? `${FI_GENITIVE[place]} parhaat asuinalueet` : `parhaat asuinalueet kunnassa ${place}`,
    title: (h, y) => `${h} ja postinumeroalueet ${y} | naapurustot.fi`,
    postal: (place) => !place ? 'Suomen parhaat postinumeroalueet'
      : FI_GENITIVE[place] ? `${FI_GENITIVE[place]} parhaat postinumeroalueet` : `Parhaat postinumeroalueet kunnassa ${place}`,
    desc: (place, top, n) => `${BEST_TEXT.fi.best(place)} naapurustot.fi:n laatuindeksin mukaan: ${top}. ${n} postinumeroaluetta vertailtuna – turvallisuus, ympäristö, työ ja tulot, arjen sujuvuus.`,
    lead: (place, top) => `naapurustot.fi:n laatuindeksin mukaan ${BEST_TEXT.fi.bestLower(place)} ovat ${top}.`,
    method: (n, pop) => `Laatuindeksi (0–100) yhdistää neljä asiaa: turvallisuuden, terveellisen ja rauhallisen ympäristön (ilmanlaatu, puusto, melu, vesistöt), työn ja toimeentulon sekä arjen sujuvuuden (käveltävyys, joukkoliikenne, palvelut). Vertailussa on ${n} postinumeroaluetta, joilla on vähintään ${pop} asukasta. Kaikki luvut ovat avointa julkista dataa, pääosin Tilastokeskuksen Paavo-aineistosta.`,
    scope: (n, pop) => `Vertailussa on ${n} postinumeroaluetta, joilla on vähintään ${pop} asukasta. Kaikki luvut ovat avointa julkista dataa, pääosin Tilastokeskuksen Paavo-aineistosta – laskentatapa on kerrottu alempana.`,
    unit: { transit: ' pysäkkiä/km²' },
    tableCaption: (place) => !place ? 'Suomen parhaat postinumeroalueet laatuindeksillä' : `${BEST_TEXT.fi.best(place)} laatuindeksillä`,
    colIndex: 'Laatuindeksi', colMuni: 'Kunta',
    sideHeading: 'Parhaat alueet sen mukaan, mitä arvostat',
    side: {
      families: 'Lapsiperheille – suurin pienten lasten (0–6 v.) osuus',
      transit: 'Joukkoliikenne – tihein pysäkkiverkko',
      walkability: 'Käveltävyys – korkein käveltävyysindeksi',
    },
    fullList: 'Koko lista →',
    faqHeading: 'Usein kysyttyä',
    qBest: (place) => !place ? 'Mikä on Suomen paras asuinalue?'
      : FI_GENITIVE[place] ? `Mikä on ${FI_GENITIVE[place]} paras asuinalue?` : `Mikä on paras asuinalue kunnassa ${place}?`,
    aBest: (name, pno, qi, second) => `naapurustot.fi:n laatuindeksillä mitattuna paras on ${name} (${pno}), indeksi ${qi}/100.${second ? ` Seuraavina tulevat ${second}.` : ''} "Paras" riippuu kuitenkin siitä, mitä arvostat – kartalla voit painottaa mittareita itse.`,
    qFamilies: (place) => !place ? 'Millä Suomen asuinalueilla on eniten lapsiperheitä?'
      : FI_GENITIVE[place] ? `Millä ${FI_GENITIVE[place]} asuinalueella asuu eniten lapsiperheitä?` : `Millä asuinalueella kunnassa ${place} asuu eniten lapsiperheitä?`,
    aFamilies: (name, pno, v) => `Pienten lasten (0–6 v.) osuus väestöstä on suurin alueella ${name} (${pno}): ${v}.`,
    qMethod: 'Miten parhaat asuinalueet on laskettu?',
    aMethod: (n, pop) => BEST_TEXT.fi.method(n, pop),
    mapCta: (place) => place ? `Avaa ${place} kartalla` : 'Avaa Suomen kartta',
    hubLink: (place) => `${place}: kaikki postinumeroalueet →`,
    muniHeading: 'Parhaat asuinalueet kunnittain',
    crumb: 'Parhaat asuinalueet',
  },
  en: {
    best: (place) => place ? `Best neighbourhoods in ${place}` : 'Best neighbourhoods in Finland',
    bestLower: (place) => place ? `the best neighbourhoods in ${place}` : 'the best neighbourhoods in Finland',
    title: (h, y) => `${h.replace('neighbourhoods', 'neighbourhoods and postal codes')} (${y}) | naapurustot.fi`,
    postal: (place) => `Best postal codes in ${place || 'Finland'}`,
    desc: (place, top, n) => `${BEST_TEXT.en.best(place)} by the naapurustot.fi quality index: ${top}. ${n} postal code areas compared on safety, environment, work and income, and everyday ease.`,
    lead: (place, top) => `By the naapurustot.fi quality index, ${BEST_TEXT.en.bestLower(place)} are ${top}.`,
    method: (n, pop) => `The quality index (0–100) combines four things: safety, a healthy and calm environment (air quality, tree canopy, noise, water), work and livelihood, and everyday ease (walkability, public transport, services). ${n} postal code areas with at least ${pop} residents are compared. Every figure is open public data, mostly Statistics Finland's Paavo dataset.`,
    scope: (n, pop) => `${n} postal code areas with at least ${pop} residents are compared. Every figure is open public data, mostly from Statistics Finland's Paavo dataset – the method is explained below.`,
    unit: { transit: ' stops/km²' },
    tableCaption: (place) => place ? `Best postal code areas in ${place} by quality index` : 'Best postal code areas in Finland by quality index',
    colIndex: 'Quality index', colMuni: 'Municipality',
    sideHeading: 'Best areas for what you value',
    side: {
      families: 'Families – highest share of young children (0–6)',
      transit: 'Public transport – densest stop network',
      walkability: 'Walkability – highest walkability index',
    },
    fullList: 'Full list →',
    faqHeading: 'Frequently asked questions',
    qBest: (place) => place ? `What is the best neighbourhood in ${place}?` : 'What is the best neighbourhood in Finland?',
    aBest: (name, pno, qi, second) => `By the naapurustot.fi quality index, the best is ${name} (${pno}), scoring ${qi}/100.${second ? ` Next come ${second}.` : ''} What counts as "best" depends on what you value – the map lets you weight the indicators yourself.`,
    qFamilies: (place) => place ? `Which neighbourhood in ${place} has the most families with children?` : 'Which neighbourhoods in Finland have the most families with children?',
    aFamilies: (name, pno, v) => `The share of young children (0–6) in the population is highest in ${name} (${pno}): ${v}.`,
    qMethod: 'How are the best neighbourhoods calculated?',
    aMethod: (n, pop) => BEST_TEXT.en.method(n, pop),
    mapCta: (place) => place ? `Open ${place} on the map` : 'Open the map of Finland',
    hubLink: (place) => `${place}: all postal code areas →`,
    muniHeading: 'Best neighbourhoods by municipality',
    crumb: 'Best neighbourhoods',
  },
  sv: {
    best: (place) => place ? `Bästa bostadsområdena i ${place}` : 'Bästa bostadsområdena i Finland',
    bestLower: (place) => place ? `de bästa bostadsområdena i ${place}` : 'de bästa bostadsområdena i Finland',
    title: (h, y) => `${h.replace('bostadsområdena', 'bostadsområdena och postnumren')} ${y} | naapurustot.fi`,
    postal: (place) => `Bästa postnumren i ${place || 'Finland'}`,
    desc: (place, top, n) => `${BEST_TEXT.sv.best(place)} enligt naapurustot.fi:s kvalitetsindex: ${top}. ${n} postnummerområden jämförda på säkerhet, miljö, arbete och inkomst samt vardagens smidighet.`,
    lead: (place, top) => `Enligt naapurustot.fi:s kvalitetsindex är ${BEST_TEXT.sv.bestLower(place)} ${top}.`,
    method: (n, pop) => `Kvalitetsindexet (0–100) kombinerar fyra saker: säkerhet, en hälsosam och lugn miljö (luftkvalitet, trädtäckning, buller, vatten), arbete och försörjning samt vardagens smidighet (gångvänlighet, kollektivtrafik, tjänster). ${n} postnummerområden med minst ${pop} invånare jämförs. Alla siffror är öppna offentliga data, främst Statistikcentralens Paavo-data.`,
    scope: (n, pop) => `${n} postnummerområden med minst ${pop} invånare jämförs. Alla siffror är öppna offentliga data, främst Statistikcentralens Paavo-data – beräkningen förklaras nedan.`,
    unit: { transit: ' hållplatser/km²' },
    tableCaption: (place) => place ? `Bästa postnummerområdena i ${place} enligt kvalitetsindex` : 'Bästa postnummerområdena i Finland enligt kvalitetsindex',
    colIndex: 'Kvalitetsindex', colMuni: 'Kommun',
    sideHeading: 'Bästa områdena efter vad du värdesätter',
    side: {
      families: 'Barnfamiljer – största andelen småbarn (0–6 år)',
      transit: 'Kollektivtrafik – tätast hållplatsnät',
      walkability: 'Gångvänlighet – högst gångvänlighetsindex',
    },
    fullList: 'Hela listan →',
    faqHeading: 'Vanliga frågor',
    qBest: (place) => place ? `Vilket är det bästa bostadsområdet i ${place}?` : 'Vilket är det bästa bostadsområdet i Finland?',
    aBest: (name, pno, qi, second) => `Mätt med naapurustot.fi:s kvalitetsindex är det bästa ${name} (${pno}), med ${qi}/100.${second ? ` Därefter kommer ${second}.` : ''} Vad som är "bäst" beror på vad du värdesätter – på kartan kan du vikta mätarna själv.`,
    qFamilies: (place) => place ? `Vilket bostadsområde i ${place} har flest barnfamiljer?` : 'Vilka bostadsområden i Finland har flest barnfamiljer?',
    aFamilies: (name, pno, v) => `Andelen småbarn (0–6 år) av befolkningen är störst i ${name} (${pno}): ${v}.`,
    qMethod: 'Hur har de bästa bostadsområdena räknats fram?',
    aMethod: (n, pop) => BEST_TEXT.sv.method(n, pop),
    mapCta: (place) => place ? `Öppna ${place} på kartan` : 'Öppna Finlandskartan',
    hubLink: (place) => `${place}: alla postnummerområden →`,
    muniHeading: 'Bästa bostadsområdena per kommun',
    crumb: 'Bästa bostadsområden',
  },
};

const QI_METRIC = RANKING_METRICS.find((m) => m.slug === 'quality-index');
const BEST_SIDE_METRICS = BEST_SIDE_SLUGS.map((s) => RANKING_METRICS.find((m) => m.slug === s));

// The other countries' pages: the same layout over their own figures. What differs is a
// table — the area code, the income column (SCB's median economic standard, SSB's median
// household income), the families measure (households with children: under 25 and living at
// home in Sweden, under 18 in Norway, any age in the Netherlands and Ireland, dependent children in the UK; Finland's is the share of children 0–6) and the prose
// naming the sources. They have no per-metric ranking pages, so the side lists carry no
// "full list" link.
const ABROAD_SIDE_METRICS = [
  { slug: 'families', property: 'families_with_children_pct', higherIsBetter: true, fmt: (v, lang) => `${fmtDec(v, lang, 1)} %` },
  { slug: 'transit', property: 'transit_stop_density', higherIsBetter: true, fmt: (v, lang) => fmtFineDensity(v, lang) },
  { slug: 'walkability', property: 'walkability_index', higherIsBetter: true, fmt: (v, lang) => fmtNum(Math.round(v), lang) },
];
// Finnish exonyms where Finnish has one in everyday use, for the Finnish-language pages.
const ABROAD_FI_NAME = { Stockholm: 'Tukholma', "'s-Gravenhage": 'Haag', Paris: 'Pariisi', Nice: 'Nizza' };
const ABROAD_FI_GENITIVE = { Tukholma: 'Tukholman', Göteborg: 'Göteborgin', Malmö: 'Malmön', Uppsala: 'Uppsalan',
  Oslo: 'Oslon', Bergen: 'Bergenin', Trondheim: 'Trondheimin', Stavanger: 'Stavangerin',
  Amsterdam: 'Amsterdamin', Rotterdam: 'Rotterdamin', Haag: 'Haagin', Utrecht: 'Utrechtin', Eindhoven: 'Eindhovenin', Groningen: 'Groningenin',
  'Dublin City': 'Dublinin', 'Cork City': 'Corkin', 'Galway City': 'Galwayn',
  Birmingham: 'Birminghamin', Manchester: 'Manchesterin', Liverpool: 'Liverpoolin', Leeds: 'Leedsin', Sheffield: 'Sheffieldin',
  'Glasgow City': 'Glasgow’n', 'City of Edinburgh': 'Edinburghin', Cardiff: 'Cardiffin', Belfast: 'Belfastin',
  Madrid: 'Madridin', Barcelona: 'Barcelonan', Valencia: 'Valencian', Sevilla: 'Sevillan', Zaragoza: 'Zaragozan', Málaga: 'Málagan',
  Pariisi: 'Pariisin', Marseille: 'Marseillen', Lyon: 'Lyonin', Toulouse: 'Toulousen', Nizza: 'Nizzan', Nantes: 'Nantesin', Bordeaux: 'Bordeaux’n', Lille: 'Lillen', Strasbourg: 'Strasbourgin' };

/** Headings and questions, the same in every country but for its name. */
const abroadBestText = (country) => ({
  fi: {
    country: country.fi,
    best: (place) => !place ? `${country.fiGen} parhaat asuinalueet`
      : ABROAD_FI_GENITIVE[place] ? `${ABROAD_FI_GENITIVE[place]} parhaat asuinalueet` : `Parhaat asuinalueet kunnassa ${place}`,
    bestLower: (place) => !place ? `${country.fiGen} parhaat asuinalueet`
      : ABROAD_FI_GENITIVE[place] ? `${ABROAD_FI_GENITIVE[place]} parhaat asuinalueet` : `parhaat asuinalueet kunnassa ${place}`,
    qBest: (place) => !place ? `Mikä on ${country.fiGen} paras asuinalue?`
      : ABROAD_FI_GENITIVE[place] ? `Mikä on ${ABROAD_FI_GENITIVE[place]} paras asuinalue?` : `Mikä on paras asuinalue kunnassa ${place}?`,
    qFamilies: (place) => !place ? `Millä ${country.fiGen} asuinalueilla on eniten lapsiperheitä?`
      : ABROAD_FI_GENITIVE[place] ? `Millä ${ABROAD_FI_GENITIVE[place]} asuinalueella asuu eniten lapsiperheitä?` : `Millä asuinalueella kunnassa ${place} asuu eniten lapsiperheitä?`,
    side: {
      families: 'Lapsiperheille – suurin lapsiperheiden osuus kotitalouksista',
      transit: 'Joukkoliikenne – tihein pysäkkiverkko',
      walkability: 'Käveltävyys – korkein käveltävyysindeksi',
    },
    muniHeading: 'Parhaat asuinalueet kunnittain',
    countryLink: `${country.fiGen} parhaat asuinalueet →`,
    lead: (b, top) => `naapurustot.fi:n laatuindeksin mukaan ${b} ovat ${top}.`,
  },
  en: {
    country: country.en.replace(/^the /, ''),
    best: (place) => `Best neighbourhoods in ${place || country.en}`,
    bestLower: (place) => `the best neighbourhoods in ${place || country.en}`,
    qBest: (place) => `What is the best neighbourhood in ${place || country.en}?`,
    qFamilies: (place) => place ? `Which neighbourhood in ${place} has the most families with children?` : `Which neighbourhoods in ${country.en} have the most families with children?`,
    side: {
      families: 'Families – highest share of households with children',
      transit: 'Public transport – densest stop network',
      walkability: 'Walkability – highest walkability index',
    },
    muniHeading: 'Best neighbourhoods by municipality',
    countryLink: `Best neighbourhoods in ${country.en} →`,
    lead: (b, top) => `By the naapurustot.fi quality index, ${b} are ${top}.`,
  },
  sv: {
    country: country.sv,
    best: (place) => `Bästa bostadsområdena i ${place || country.sv}`,
    bestLower: (place) => `de bästa bostadsområdena i ${place || country.sv}`,
    qBest: (place) => `Vilket är det bästa bostadsområdet i ${place || country.sv}?`,
    qFamilies: (place) => place ? `Vilket bostadsområde i ${place} har flest barnfamiljer?` : `Vilka bostadsområden i ${country.sv} har flest barnfamiljer?`,
    side: {
      families: 'Barnfamiljer – största andelen hushåll med barn',
      transit: 'Kollektivtrafik – tätast hållplatsnät',
      walkability: 'Gångvänlighet – högst gångvänlighetsindex',
    },
    muniHeading: 'Bästa bostadsområdena per kommun',
    countryLink: `Bästa bostadsområdena i ${country.sv} →`,
    lead: (b, top) => `Enligt naapurustot.fi:s kvalitetsindex är ${b} ${top}.`,
  },
});

const BEST_SE_TEXT = {
  fi: {
    scope: (n) => `Vertailussa on ${n} RegSO-tilastoaluetta. Luvut ovat Ruotsin tilastokeskuksen SCB:n ja muiden avoimien julkisten lähteiden dataa – laskentatapa on kerrottu alempana.`,
    method: (n) => `Laatuindeksi (0–100) yhdistää neljä asiaa: turvallisuuden, terveellisen ja rauhallisen ympäristön (ilmanlaatu, puusto, melu, vesistöt), työn ja toimeentulon sekä arjen sujuvuuden (käveltävyys, joukkoliikenne, palvelut). Pisteet lasketaan kaikille maille samalla asteikolla, jossa 50 on kaikkien maiden tyypillisen asukkaan alue, joten ne ovat vertailukelpoisia rajan yli. Eri tavoin tilastoiduissa mittareissa maan taso on Eurostatin. Vertailussa on ${n} RegSO-tilastoaluetta; lähteet ovat SCB, Brå, Trafikanalys, Eurostat, EEA, Copernicus ja OpenStreetMap.`,
    tableCaption: (place) => `${abroadBestText(BEST_NAMES.se).fi.best(place)} laatuindeksillä`,
    colCode: 'Aluekoodi', colIncome: 'Taloudellinen standardi (mediaani)',
    aFamilies: (name, code, v) => `Lapsiperheiden osuus kotitalouksista on suurin alueella ${name} (${code}): ${v}. SCB laskee lapsiksi kotona asuvat alle 25-vuotiaat.`,
    footer: 'Tiedot: Statistiska centralbyrån (SCB), Brå, Trafikanalys, EEA, Copernicus, OpenStreetMap ja muut avoimet julkiset lähteet.',
  },
  en: {
    scope: (n) => `${n} RegSO statistical areas are compared. The figures are open public data from Statistics Sweden (SCB) and other sources – the method is explained below.`,
    method: (n) => `The quality index (0–100) combines four things: safety, a healthy and calm environment (air quality, tree canopy, noise, water), work and livelihood, and everyday ease (walkability, public transport, services). Every country is scored on one scale, where 50 is the area of the typical resident of all of them, so scores compare across the border. Where the countries count a thing differently, the country's level is Eurostat's. ${n} RegSO statistical areas are compared; sources are SCB, Brå, Trafikanalys, Eurostat, the EEA, Copernicus and OpenStreetMap.`,
    tableCaption: (place) => `Best RegSO areas in ${place || 'Sweden'} by quality index`,
    colCode: 'Area code', colIncome: 'Economic standard (median)',
    aFamilies: (name, code, v) => `The share of households with children is highest in ${name} (${code}): ${v}. SCB counts children under 25 living at home.`,
    footer: 'Data: Statistics Sweden (SCB), Brå, Trafikanalys, EEA, Copernicus, OpenStreetMap and other open public sources.',
  },
  sv: {
    scope: (n) => `${n} RegSO-områden jämförs. Siffrorna är öppna offentliga data från Statistiska centralbyrån (SCB) och andra källor – beräkningen förklaras nedan.`,
    method: (n) => `Kvalitetsindexet (0–100) kombinerar fyra saker: säkerhet, en hälsosam och lugn miljö (luftkvalitet, trädtäckning, buller, vatten), arbete och försörjning samt vardagens smidighet (gångvänlighet, kollektivtrafik, service). Alla länder poängsätts på samma skala, där 50 är området för den typiska invånaren i dem alla, så att poängen går att jämföra över gränsen. Där länderna räknar olika kommer landets nivå från Eurostat. ${n} RegSO-områden jämförs; källorna är SCB, Brå, Trafikanalys, Eurostat, EEA, Copernicus och OpenStreetMap.`,
    tableCaption: (place) => `Bästa RegSO-områdena i ${place || 'Sverige'} enligt kvalitetsindex`,
    colCode: 'Områdeskod', colIncome: 'Ekonomisk standard (median)',
    aFamilies: (name, code, v) => `Andelen hushåll med barn är störst i ${name} (${code}): ${v}. SCB räknar hemmaboende barn under 25 år.`,
    footer: 'Data: Statistiska centralbyrån (SCB), Brå, Trafikanalys, EEA, Copernicus, OpenStreetMap och andra öppna offentliga källor.',
  },
};

const BEST_NO_TEXT = {
  fi: {
    scope: (n) => `Vertailussa on ${n} tilastoaluetta. Luvut ovat Norjan tilastokeskuksen SSB:n ja muiden avoimien julkisten lähteiden dataa – laskentatapa on kerrottu alempana.`,
    method: (n) => `Laatuindeksi (0–100) yhdistää neljä asiaa: turvallisuuden, terveellisen ja rauhallisen ympäristön (ilmanlaatu, puusto, melu, vesistöt), työn ja toimeentulon sekä arjen sujuvuuden (käveltävyys, joukkoliikenne, palvelut). Pisteet lasketaan kaikille maille samalla asteikolla, jossa 50 on kaikkien maiden tyypillisen asukkaan alue, joten ne ovat vertailukelpoisia rajan yli. Eri tavoin tilastoiduissa mittareissa maan taso on Eurostatin. Norjan tulotaso on niin korkea, että useimmat alueet saavat tuloista täydet pisteet. Rikokset, onnettomuudet, työllisyys ja koulutus ovat Norjassa kunnan tai kaupunginosan lukuja, joten ne eivät erottele saman kunnan alueita yhtä tarkasti kuin tulot, palvelut ja ympäristö. Vertailussa on ${n} tilastoaluetta; lähteet ovat SSB, Eurostat, Utdanningsdirektoratet, Miljødirektoratet, Copernicus, Ilmatieteen laitos ja OpenStreetMap.`,
    tableCaption: (place) => `${abroadBestText(BEST_NAMES.no).fi.best(place)} laatuindeksillä`,
    colCode: 'Aluekoodi', colIncome: 'Kotitalouden tulot verojen jälkeen (mediaani)',
    aFamilies: (name, code, v) => `Lapsiperheiden osuus kotitalouksista on suurin alueella ${name} (${code}): ${v}. SSB laskee lapsiksi alle 18-vuotiaat.`,
    footer: 'Tiedot: Statistisk sentralbyrå (SSB), Utdanningsdirektoratet, Miljødirektoratet, Copernicus, OpenStreetMap ja muut avoimet julkiset lähteet.',
  },
  en: {
    scope: (n) => `${n} statistical tracts are compared. The figures are open public data from Statistics Norway (SSB) and other sources – the method is explained below.`,
    method: (n) => `The quality index (0–100) combines four things: safety, a healthy and calm environment (air quality, tree canopy, noise, water), work and livelihood, and everyday ease (walkability, public transport, services). Every country is scored on one scale, where 50 is the area of the typical resident of all of them, so scores compare across the border. Where the countries count a thing differently, the country's level is Eurostat's. Norway's incomes are so high that most areas get full points for income. In Norway crime, accidents, employment and education are the municipality's or city district's figures, so they tell areas of one municipality apart less sharply than income, services and the environment do. ${n} statistical tracts are compared; sources are SSB, Eurostat, Utdanningsdirektoratet, Miljødirektoratet, Copernicus, the Finnish Meteorological Institute and OpenStreetMap.`,
    tableCaption: (place) => `Best areas in ${place || 'Norway'} by quality index`,
    colCode: 'Tract code', colIncome: 'Household income after tax (median)',
    aFamilies: (name, code, v) => `The share of households with children is highest in ${name} (${code}): ${v}. SSB counts children under 18.`,
    footer: 'Data: Statistics Norway (SSB), Utdanningsdirektoratet, Miljødirektoratet, Copernicus, OpenStreetMap and other open public sources.',
  },
  sv: {
    scope: (n) => `${n} statistikområden jämförs. Siffrorna är öppna offentliga data från Statistisk sentralbyrå (SSB) och andra källor – beräkningen förklaras nedan.`,
    method: (n) => `Kvalitetsindexet (0–100) kombinerar fyra saker: säkerhet, en hälsosam och lugn miljö (luftkvalitet, trädtäckning, buller, vatten), arbete och försörjning samt vardagens smidighet (gångvänlighet, kollektivtrafik, service). Alla länder poängsätts på samma skala, där 50 är området för den typiska invånaren i dem alla, så att poängen går att jämföra över gränsen. Där länderna räknar olika kommer landets nivå från Eurostat. Norges inkomster är så höga att de flesta områden får full poäng för inkomst. Brott, olyckor, sysselsättning och utbildning är i Norge kommunens eller stadsdelens siffror, så de skiljer områden i samma kommun åt mindre tydligt än inkomst, service och miljö gör. ${n} statistikområden jämförs; källorna är SSB, Eurostat, Utdanningsdirektoratet, Miljødirektoratet, Copernicus, Meteorologiska institutet och OpenStreetMap.`,
    tableCaption: (place) => `Bästa områdena i ${place || 'Norge'} enligt kvalitetsindex`,
    colCode: 'Områdeskod', colIncome: 'Hushållsinkomst efter skatt (median)',
    aFamilies: (name, code, v) => `Andelen hushåll med barn är störst i ${name} (${code}): ${v}. SSB räknar barn under 18 år.`,
    footer: 'Data: Statistisk sentralbyrå (SSB), Utdanningsdirektoratet, Miljødirektoratet, Copernicus, OpenStreetMap och andra öppna offentliga källor.',
  },
};

const BEST_NL_TEXT = {
  fi: {
    scope: (n) => `Vertailussa on ${n} kaupunginosaa (wijk). Luvut ovat Alankomaiden tilastokeskuksen CBS:n ja muiden avoimien julkisten lähteiden dataa – laskentatapa on kerrottu alempana.`,
    method: (n) => `Laatuindeksi (0–100) yhdistää neljä asiaa: turvallisuuden, terveellisen ja rauhallisen ympäristön (ilmanlaatu, puusto, melu, vesistöt), työn ja toimeentulon sekä arjen sujuvuuden (käveltävyys, joukkoliikenne, palvelut). Pisteet lasketaan kaikille maille samalla asteikolla, jossa 50 on kaikkien maiden tyypillisen asukkaan alue, joten ne ovat vertailukelpoisia rajan yli. Eri tavoin tilastoiduissa mittareissa maan taso on Eurostatin. Rikokset, onnettomuudet, tulot ja koulutus ovat alueen omia lukuja, työttömyys kunnan. Vertailussa on ${n} kaupunginosaa; lähteet ovat CBS, Eurostat, Politie, Rijkswaterstaat, RIVM, DUO, Copernicus, Ilmatieteen laitos ja OpenStreetMap.`,
    tableCaption: (place) => `${abroadBestText(BEST_NAMES.nl).fi.best(place)} laatuindeksillä`,
    colCode: 'Aluekoodi', colIncome: 'Kotitalouden tulot (vakioitu keskiarvo)',
    aFamilies: (name, code, v) => `Lapsiperheiden osuus kotitalouksista on suurin alueella ${name} (${code}): ${v}. CBS laskee mukaan kaikki kotona asuvat lapset iästä riippumatta.`,
    footer: 'Tiedot: Centraal Bureau voor de Statistiek (CBS), Politie, Rijkswaterstaat, RIVM, Copernicus, OpenStreetMap ja muut avoimet julkiset lähteet.',
  },
  en: {
    scope: (n) => `${n} districts (wijken) are compared. The figures are open public data from Statistics Netherlands (CBS) and other sources – the method is explained below.`,
    method: (n) => `The quality index (0–100) combines four things: safety, a healthy and calm environment (air quality, tree canopy, noise, water), work and livelihood, and everyday ease (walkability, public transport, services). Every country is scored on one scale, where 50 is the area of the typical resident of all of them, so scores compare across the border. Where the countries count a thing differently, the country's level is Eurostat's. Crime, accidents, income and education are the district's own figures; unemployment is the municipality's. ${n} districts are compared; sources are CBS, Eurostat, Politie, Rijkswaterstaat, RIVM, DUO, Copernicus, the Finnish Meteorological Institute and OpenStreetMap.`,
    tableCaption: (place) => `Best areas in ${place || 'the Netherlands'} by quality index`,
    colCode: 'Area code', colIncome: 'Household income (standardised mean)',
    aFamilies: (name, code, v) => `The share of households with children is highest in ${name} (${code}): ${v}. CBS counts children living at home, of any age.`,
    footer: 'Data: Statistics Netherlands (CBS), Politie, Rijkswaterstaat, RIVM, Copernicus, OpenStreetMap and other open public sources.',
  },
  sv: {
    scope: (n) => `${n} stadsdelar (wijken) jämförs. Siffrorna är öppna offentliga data från Nederländernas statistikbyrå CBS och andra källor – beräkningen förklaras nedan.`,
    method: (n) => `Kvalitetsindexet (0–100) kombinerar fyra saker: säkerhet, en hälsosam och lugn miljö (luftkvalitet, trädtäckning, buller, vatten), arbete och försörjning samt vardagens smidighet (gångvänlighet, kollektivtrafik, service). Alla länder poängsätts på samma skala, där 50 är området för den typiska invånaren i dem alla, så att poängen går att jämföra över gränsen. Där länderna räknar olika kommer landets nivå från Eurostat. Brott, olyckor, inkomst och utbildning är områdets egna siffror, arbetslösheten kommunens. ${n} stadsdelar jämförs; källorna är CBS, Eurostat, Politie, Rijkswaterstaat, RIVM, DUO, Copernicus, Meteorologiska institutet och OpenStreetMap.`,
    tableCaption: (place) => `Bästa områdena i ${place || 'Nederländerna'} enligt kvalitetsindex`,
    colCode: 'Områdeskod', colIncome: 'Hushållsinkomst (standardiserat medelvärde)',
    aFamilies: (name, code, v) => `Andelen hushåll med barn är störst i ${name} (${code}): ${v}. CBS räknar hemmaboende barn oavsett ålder.`,
    footer: 'Data: Centraal Bureau voor de Statistiek (CBS), Politie, Rijkswaterstaat, RIVM, Copernicus, OpenStreetMap och andra öppna offentliga källor.',
  },
};

const BEST_IE_TEXT = {
  fi: {
    scope: (n) => `Vertailussa on ${n} tilastoaluetta (Electoral Division). Luvut ovat Irlannin tilastokeskuksen CSO:n ja muiden avoimien julkisten lähteiden dataa – laskentatapa on kerrottu alempana.`,
    method: (n) => `Laatuindeksi (0–100) yhdistää neljä asiaa: turvallisuuden, terveellisen ja rauhallisen ympäristön (ilmanlaatu, puusto, melu, vesistöt), työn ja toimeentulon sekä arjen sujuvuuden (käveltävyys, joukkoliikenne, palvelut). Pisteet lasketaan kaikille maille samalla asteikolla, jossa 50 on kaikkien maiden tyypillisen asukkaan alue, joten ne ovat vertailukelpoisia rajan yli. Eri tavoin tilastoiduissa mittareissa maan taso on Eurostatin. Tulot, koulutus ja työttömyys ovat alueen omia lukuja, rikokset poliisiaseman alueen ja onnettomuudet kreivikunnan. Vertailussa on ${n} aluetta; lähteet ovat CSO, Eurostat, An Garda Síochána, EPA Ireland, National Transport Authority, Copernicus, Ilmatieteen laitos ja OpenStreetMap.`,
    tableCaption: (place) => `${abroadBestText(BEST_NAMES.ie).fi.best(place)} laatuindeksillä`,
    colCode: 'Aluekoodi', colIncome: 'Kotitalouden tulot (mediaani)',
    aFamilies: (name, code, v) => `Lapsiperheiden osuus kotitalouksista on suurin alueella ${name} (${code}): ${v}. CSO laskee mukaan kaikki kotona asuvat lapset iästä riippumatta.`,
    footer: 'Tiedot: Central Statistics Office (CSO), An Garda Síochána, EPA Ireland, Copernicus, OpenStreetMap ja muut avoimet julkiset lähteet.',
  },
  en: {
    scope: (n) => `${n} Electoral Divisions are compared. The figures are open public data from the Central Statistics Office (CSO) and other sources – the method is explained below.`,
    method: (n) => `The quality index (0–100) combines four things: safety, a healthy and calm environment (air quality, tree canopy, noise, water), work and livelihood, and everyday ease (walkability, public transport, services). Every country is scored on one scale, where 50 is the area of the typical resident of all of them, so scores compare across borders. For figures counted differently, the country's level is Eurostat's. Income, education and unemployment are the area's own figures; crime is the Garda station area's and road collisions the county's. ${n} areas are compared; sources are the CSO, Eurostat, An Garda Síochána, EPA Ireland, the National Transport Authority, Copernicus, the Finnish Meteorological Institute and OpenStreetMap.`,
    tableCaption: (place) => `Best areas in ${place || 'Ireland'} by quality index`,
    colCode: 'Area code', colIncome: 'Household income (median)',
    aFamilies: (name, code, v) => `The share of households with children is highest in ${name} (${code}): ${v}. The CSO counts children living at home, of any age.`,
    footer: 'Data: Central Statistics Office (CSO), An Garda Síochána, EPA Ireland, Copernicus, OpenStreetMap and other open public sources.',
  },
  sv: {
    scope: (n) => `${n} statistikområden (Electoral Divisions) jämförs. Siffrorna är öppna offentliga data från Irlands statistikbyrå CSO och andra källor – beräkningen förklaras nedan.`,
    method: (n) => `Kvalitetsindexet (0–100) kombinerar fyra saker: säkerhet, en hälsosam och lugn miljö (luftkvalitet, trädtäckning, buller, vatten), arbete och försörjning samt vardagens smidighet (gångvänlighet, kollektivtrafik, service). Alla länder poängsätts på samma skala, där 50 är området för den typiska invånaren i dem alla, så att poängen går att jämföra över gränserna. För mått som räknas olika är landets nivå Eurostats. Inkomst, utbildning och arbetslöshet är områdets egna siffror, brotten polisstationens områdes och olyckorna grevskapets. ${n} områden jämförs; källorna är CSO, Eurostat, An Garda Síochána, EPA Ireland, National Transport Authority, Copernicus, Meteorologiska institutet och OpenStreetMap.`,
    tableCaption: (place) => `Bästa områdena i ${place || 'Irland'} enligt kvalitetsindex`,
    colCode: 'Områdeskod', colIncome: 'Hushållsinkomst (median)',
    aFamilies: (name, code, v) => `Andelen hushåll med barn är störst i ${name} (${code}): ${v}. CSO räknar hemmaboende barn oavsett ålder.`,
    footer: 'Data: Central Statistics Office (CSO), An Garda Síochána, EPA Ireland, Copernicus, OpenStreetMap och andra öppna offentliga källor.',
  },
};

const BEST_UK_TEXT = {
  fi: {
    scope: (n) => `Vertailussa on ${n} väestölaskennan pienaluetta. Luvut ovat maan tilastoviranomaisten (ONS, NRS, NISRA) ja muiden avoimien julkisten lähteiden dataa – laskentatapa on kerrottu alempana.`,
    method: (n) => `Laatuindeksi (0–100) yhdistää neljä asiaa: turvallisuuden, terveellisen ja rauhallisen ympäristön (ilmanlaatu, puusto, vesistöt), työn ja toimeentulon sekä arjen sujuvuuden (käveltävyys, joukkoliikenne, palvelut). Pisteet lasketaan kaikille maille samalla asteikolla, jossa 50 on kaikkien maiden tyypillisen asukkaan alue, joten ne ovat vertailukelpoisia rajan yli. Eri tavoin tilastoiduissa mittareissa maan taso on Eurostatin, jonka brittiluvut päättyvät vuosiin 2018–2019. Tulot, koulutus, työttömyys ja rikokset ovat alueen omia lukuja; Skotlannissa ja Suur-Manchesterissa rikokset ja kaikkialla onnettomuudet ovat paikallishallintoalueen. Poliisit tilastoivat väkivallan eri osissa maata eri tavoin, ja indeksi tasaa eron. Vertailussa on ${n} aluetta; lähteet ovat ONS, NRS, NISRA, data.police.uk, Department for Transport, Eurostat, Copernicus, Ilmatieteen laitos ja OpenStreetMap.`,
    tableCaption: (place) => `${abroadBestText(BEST_NAMES.uk).fi.best(place)} laatuindeksillä`,
    colCode: 'Aluekoodi', colIncome: 'Tulo asukasta kohti',
    aFamilies: (name, code, v) => `Lapsiperheiden osuus kotitalouksista on suurin alueella ${name} (${code}): ${v}. Lapsiksi lasketaan alle 16-vuotiaat ja 16–18-vuotiaat opiskelijat.`,
    footer: 'Tiedot: ONS, NRS, NISRA, data.police.uk, Department for Transport, Copernicus, OpenStreetMap ja muut avoimet julkiset lähteet.',
  },
  en: {
    scope: (n) => `${n} small census areas are compared. The figures are open public data from the UK's statistics offices (ONS, NRS, NISRA) and other sources – the method is explained below.`,
    method: (n) => `The quality index (0–100) combines four things: safety, a healthy and calm environment (air quality, tree canopy, water), work and livelihood, and everyday ease (walkability, public transport, services). Every country is scored on one scale, where 50 is the area of the typical resident of all of them, so scores compare across borders. For figures counted differently, the country's level is Eurostat's, whose UK figures end in 2018–2019. Income, education, unemployment and crime are the area's own figures; road collisions, and crime in Scotland and Greater Manchester, are the local authority's. The police record violence differently in the UK's nations, and the index evens that out. ${n} areas are compared; sources are the ONS, NRS, NISRA, data.police.uk, the Department for Transport, Eurostat, Copernicus, the Finnish Meteorological Institute and OpenStreetMap.`,
    tableCaption: (place) => `Best areas in ${place || 'the United Kingdom'} by quality index`,
    colCode: 'Area code', colIncome: 'Income per resident',
    aFamilies: (name, code, v) => `The share of households with children is highest in ${name} (${code}): ${v}. Children are those under 16, and 16–18 if in full-time education.`,
    footer: 'Data: ONS, NRS, NISRA, data.police.uk, Department for Transport, Copernicus, OpenStreetMap and other open public sources.',
  },
  sv: {
    scope: (n) => `${n} småområden i folkräkningen jämförs. Siffrorna är öppna offentliga data från landets statistikmyndigheter (ONS, NRS, NISRA) och andra källor – beräkningen förklaras nedan.`,
    method: (n) => `Kvalitetsindexet (0–100) kombinerar fyra saker: säkerhet, en hälsosam och lugn miljö (luftkvalitet, trädtäckning, vatten), arbete och försörjning samt vardagens smidighet (gångvänlighet, kollektivtrafik, service). Alla länder poängsätts på samma skala, där 50 är området för den typiska invånaren i dem alla, så att poängen går att jämföra över gränserna. För mått som räknas olika är landets nivå Eurostats, vars brittiska siffror slutar 2018–2019. Inkomst, utbildning, arbetslöshet och brott är områdets egna siffror; trafikolyckorna, och brotten i Skottland och Stormanchester, är lokalförvaltningens. Polisen registrerar våld olika i landets delar, och indexet jämnar ut skillnaden. ${n} områden jämförs; källorna är ONS, NRS, NISRA, data.police.uk, Department for Transport, Eurostat, Copernicus, Meteorologiska institutet och OpenStreetMap.`,
    tableCaption: (place) => `Bästa områdena i ${place || 'Storbritannien'} enligt kvalitetsindex`,
    colCode: 'Områdeskod', colIncome: 'Inkomst per invånare',
    aFamilies: (name, code, v) => `Andelen hushåll med barn är störst i ${name} (${code}): ${v}. Som barn räknas de under 16 år och studerande 16–18 år.`,
    footer: 'Data: ONS, NRS, NISRA, data.police.uk, Department for Transport, Copernicus, OpenStreetMap och andra öppna offentliga källor.',
  },
};

const BEST_ES_TEXT = {
  fi: {
    scope: (n) => `Vertailussa on ${n} kuntaa ja kaupunginosaa. Luvut ovat tilastokeskus INE:n ja muiden avoimien julkisten lähteiden dataa – laskentatapa on kerrottu alempana.`,
    method: (n) => `Laatuindeksi (0–100) yhdistää neljä asiaa: turvallisuuden, terveellisen ja rauhallisen ympäristön (ilmanlaatu, puusto, vesistöt), työn ja toimeentulon sekä arjen sujuvuuden (käveltävyys, joukkoliikenne, palvelut). Pisteet lasketaan kaikille maille samalla asteikolla, jossa 50 on kaikkien maiden tyypillisen asukkaan alue, joten ne ovat vertailukelpoisia rajan yli. Eri tavoin tilastoiduissa mittareissa maan taso on Eurostatin. Tulot, koulutus ja työttömyys ovat alueen omia lukuja; rikokset ovat yli 20 000 asukkaan kunnan tai maakunnan muun osan. Liikenneonnettomuuksia ei ole mukana. Vertailussa on ${n} aluetta; lähteet ovat INE, asuntoministeriö, sisäministeriö, Eurostat, Copernicus, Ilmatieteen laitos ja OpenStreetMap.`,
    tableCaption: (place) => `${abroadBestText(BEST_NAMES.es).fi.best(place)} laatuindeksillä`,
    colCode: 'Aluekoodi', colIncome: 'Tulot kulutusyksikköä kohti',
    aFamilies: (name, code, v) => `Lapsiperheiden osuus kotitalouksista on suurin alueella ${name} (${code}): ${v}. Lapsiksi lasketaan kotona asuvat alle 25-vuotiaat.`,
    footer: 'Tiedot: INE, Copernicus, OpenStreetMap ja muut avoimet julkiset lähteet.',
  },
  en: {
    scope: (n) => `${n} municipalities and parts of towns are compared. The figures are open public data from the statistics institute INE and other sources – the method is explained below.`,
    method: (n) => `The quality index (0–100) combines four things: safety, a healthy and calm environment (air quality, tree canopy, water), work and livelihood, and everyday ease (walkability, public transport, services). Every country is scored on one scale, where 50 is the area of the typical resident of all of them, so scores compare across borders. For figures counted differently, the country's level is Eurostat's. Income, education and unemployment are the area's own figures; crime is that of the municipality if over 20,000 residents, else of the rest of its province. Road accidents are not included. ${n} areas are compared; sources are INE, the Ministries of Housing and of the Interior, Eurostat, Copernicus, the Finnish Meteorological Institute and OpenStreetMap.`,
    tableCaption: (place) => `Best areas in ${place || 'Spain'} by quality index`,
    colCode: 'Area code', colIncome: 'Income per consumption unit',
    aFamilies: (name, code, v) => `The share of households with children is highest in ${name} (${code}): ${v}. Children are those under 25 living at home.`,
    footer: 'Data: INE, Copernicus, OpenStreetMap and other open public sources.',
  },
  sv: {
    scope: (n) => `${n} kommuner och stadsdelar jämförs. Siffrorna är öppna offentliga data från statistikinstitutet INE och andra källor – beräkningen förklaras nedan.`,
    method: (n) => `Kvalitetsindexet (0–100) kombinerar fyra saker: säkerhet, en hälsosam och lugn miljö (luftkvalitet, trädtäckning, vatten), arbete och försörjning samt vardagens smidighet (gångvänlighet, kollektivtrafik, service). Alla länder poängsätts på samma skala, där 50 är området för den typiska invånaren i dem alla, så att poängen går att jämföra över gränserna. För mått som räknas olika är landets nivå Eurostats. Inkomst, utbildning och arbetslöshet är områdets egna siffror; brotten gäller kommunen om den har över 20 000 invånare, annars resten av provinsen. Trafikolyckor ingår inte. ${n} områden jämförs; källorna är INE, bostads- och inrikesministeriet, Eurostat, Copernicus, Meteorologiska institutet och OpenStreetMap.`,
    tableCaption: (place) => `Bästa områdena i ${place || 'Spanien'} enligt kvalitetsindex`,
    colCode: 'Områdeskod', colIncome: 'Inkomst per konsumtionsenhet',
    aFamilies: (name, code, v) => `Andelen hushåll med barn är störst i ${name} (${code}): ${v}. Som barn räknas hemmaboende under 25 år.`,
    footer: 'Data: INE, Copernicus, OpenStreetMap och andra öppna offentliga källor.',
  },
};

const BEST_FR_TEXT = {
  fi: {
    scope: (n) => `Vertailussa on ${n} postinumeroaluetta ja kaupunginosaa. Luvut ovat tilastokeskus INSEEn ja muiden avoimien julkisten lähteiden dataa – laskentatapa on kerrottu alempana.`,
    method: (n) => `Laatuindeksi (0–100) yhdistää neljä asiaa: turvallisuuden, terveellisen ja rauhallisen ympäristön (ilmanlaatu, puusto, vesistöt), työn ja toimeentulon sekä arjen sujuvuuden (käveltävyys, joukkoliikenne, palvelut). Pisteet lasketaan kaikille maille samalla asteikolla, jossa 50 on kaikkien maiden tyypillisen asukkaan alue, joten ne ovat vertailukelpoisia rajan yli. Eri tavoin tilastoiduissa mittareissa maan taso on Eurostatin. Tulot, koulutus, työttömyys ja onnettomuudet ovat alueen omia lukuja, rikokset kunnan. Vertailussa on ${n} aluetta; lähteet ovat INSEE, sisäministeriö, ONISR, transport.data.gouv.fr, Eurostat, Copernicus, Ilmatieteen laitos ja OpenStreetMap.`,
    tableCaption: (place) => `${abroadBestText(BEST_NAMES.fr).fi.best(place)} laatuindeksillä`,
    colCode: 'Aluekoodi', colIncome: 'Tulot kulutusyksikköä kohti',
    aFamilies: (name, code, v) => `Lapsiperheiden osuus kotitalouksista on suurin alueella ${name} (${code}): ${v}. Lapsiksi lasketaan kotona asuvat alle 25-vuotiaat.`,
    footer: 'Tiedot: INSEE, Copernicus, OpenStreetMap ja muut avoimet julkiset lähteet.',
  },
  en: {
    scope: (n) => `${n} postal codes and city districts are compared. The figures are open public data from the statistics institute INSEE and other sources – the method is explained below.`,
    method: (n) => `The quality index (0–100) combines four things: safety, a healthy and calm environment (air quality, tree canopy, water), work and livelihood, and everyday ease (walkability, public transport, services). Every country is scored on one scale, where 50 is the area of the typical resident of all of them, so scores compare across borders. For figures counted differently, the country's level is Eurostat's. Income, education, unemployment and road accidents are the area's own figures, crime the commune's. ${n} areas are compared; sources are INSEE, the Ministry of the Interior, ONISR, transport.data.gouv.fr, Eurostat, Copernicus, the Finnish Meteorological Institute and OpenStreetMap.`,
    tableCaption: (place) => `Best areas in ${place || 'France'} by quality index`,
    colCode: 'Area code', colIncome: 'Income per consumption unit',
    aFamilies: (name, code, v) => `The share of households with children is highest in ${name} (${code}): ${v}. Children are those under 25 living at home.`,
    footer: 'Data: INSEE, Copernicus, OpenStreetMap and other open public sources.',
  },
  sv: {
    scope: (n) => `${n} postnummerområden och stadsdelar jämförs. Siffrorna är öppna offentliga data från statistikinstitutet INSEE och andra källor – beräkningen förklaras nedan.`,
    method: (n) => `Kvalitetsindexet (0–100) kombinerar fyra saker: säkerhet, en hälsosam och lugn miljö (luftkvalitet, trädtäckning, vatten), arbete och försörjning samt vardagens smidighet (gångvänlighet, kollektivtrafik, service). Alla länder poängsätts på samma skala, där 50 är området för den typiska invånaren i dem alla, så att poängen går att jämföra över gränserna. För mått som räknas olika är landets nivå Eurostats. Inkomst, utbildning, arbetslöshet och trafikolyckor är områdets egna siffror, brotten kommunens. ${n} områden jämförs; källorna är INSEE, inrikesministeriet, ONISR, transport.data.gouv.fr, Eurostat, Copernicus, Meteorologiska institutet och OpenStreetMap.`,
    tableCaption: (place) => `Bästa områdena i ${place || 'Frankrike'} enligt kvalitetsindex`,
    colCode: 'Områdeskod', colIncome: 'Inkomst per konsumtionsenhet',
    aFamilies: (name, code, v) => `Andelen hushåll med barn är störst i ${name} (${code}): ${v}. Som barn räknas hemmaboende under 25 år.`,
    footer: 'Data: INSEE, Copernicus, OpenStreetMap och andra öppna offentliga källor.',
  },
};

const BEST_NAMES = {
  se: { fi: 'Ruotsi', fiGen: 'Ruotsin', en: 'Sweden', sv: 'Sverige' },
  no: { fi: 'Norja', fiGen: 'Norjan', en: 'Norway', sv: 'Norge' },
  nl: { fi: 'Alankomaat', fiGen: 'Alankomaiden', en: 'the Netherlands', sv: 'Nederländerna' },
  ie: { fi: 'Irlanti', fiGen: 'Irlannin', en: 'Ireland', sv: 'Irland' },
  es: { fi: 'Espanja', fiGen: 'Espanjan', en: 'Spain', sv: 'Spanien' },
  fr: { fi: 'Ranska', fiGen: 'Ranskan', en: 'France', sv: 'Frankrike' },
  uk: { fi: 'Yhdistynyt kuningaskunta', fiGen: 'Yhdistyneen kuningaskunnan', en: 'the United Kingdom', sv: 'Storbritannien' },
};

/** One other country's entry in BEST_COUNTRY: its own words, income column and scopes. */
function abroadBest(id, { slug, ownText, incomeProp, unit = 'kr', rights }) {
  const text = Object.fromEntries(LANGS.map((lang) => {
    const own = { ...abroadBestText(BEST_NAMES[id])[lang], ...ownText[lang] };
    const lead = (place, top) => own.lead(own.bestLower(place), top);
    return [lang, { ...BEST_TEXT[lang], ...own, lead, desc: lead, aMethod: (n) => own.method(n), unit: { transit: BEST_TEXT[lang].unit.transit } }];
  }));
  return {
    slug,
    mapCity: id,
    text: (lang) => text[lang],
    side: ABROAD_SIDE_METRICS,
    title: (h, y) => `${h} ${y} | naapurustot.fi`,
    codeCol: (lang) => text[lang].colCode,
    incomeCol: (lang) => text[lang].colIncome,
    income: (p, lang) => (typeof p[incomeProp] === 'number' && p[incomeProp] > 0 ? (unit === '£' ? `£${fmtNum(p[incomeProp], lang)}` : `${fmtNum(p[incomeProp], lang)} ${unit}`) : null),
    scopes: () => abroadBestScopes[id],
    fullList: () => null,
    footer: (lang) => text[lang].footer,
    rights,
  };
}

/**
 * Per-country page config. `scopes` is read lazily (the scope lists are built further down).
 * The countries' pages share one builder; nothing here puts another country's figure on a
 * Finnish scale except the quality index, which is one scale for every country.
 */
const BEST_COUNTRY = {
  fi: {
    slug: null,
    mapCity: 'fi',
    text: (lang) => BEST_TEXT[lang],
    side: BEST_SIDE_METRICS,
    codeCol: (lang) => TEXT[lang].colPostal,
    incomeCol: (lang) => TEXT[lang].colIncome,
    income: (p, lang) => (typeof p.hr_mtu === 'number' && p.hr_mtu > 0 ? `${fmtNum(Math.round(p.hr_mtu), lang)} €` : null),
    scopes: () => bestScopes,
    fullList: (scope, metric, lang) => (scope ? scope.rankPathFor(metric, lang) : rankPath(metric.slug, null, lang)),
  },
  se: abroadBest('se', { slug: 'sverige', ownText: BEST_SE_TEXT, incomeProp: 'economic_standard_median', rights: 'Data: Statistics Sweden (SCB), CC0, and other public sources' }),
  no: abroadBest('no', { slug: 'norge', ownText: BEST_NO_TEXT, incomeProp: 'household_income_nok', rights: 'Data: Statistics Norway (SSB), CC BY 4.0, and other public sources' }),
  nl: abroadBest('nl', { slug: 'nederland', ownText: BEST_NL_TEXT, incomeProp: 'household_income_eur', unit: '€', rights: 'Data: Statistics Netherlands (CBS), CC BY 4.0, and other public sources' }),
  uk: abroadBest('uk', { slug: 'united-kingdom', ownText: BEST_UK_TEXT, incomeProp: 'disposable_income_gbp', unit: '£', rights: 'Data: ONS, NRS, NISRA and other UK public sources, Open Government Licence v3.0' }),
  ie: abroadBest('ie', { slug: 'ireland', ownText: BEST_IE_TEXT, incomeProp: 'household_income_eur', unit: '€', rights: 'Data: Central Statistics Office (CSO), CC BY 4.0, and other public sources' }),
  es: abroadBest('es', { slug: 'spain', ownText: BEST_ES_TEXT, incomeProp: 'household_income_eur', unit: '€', rights: 'Data: Instituto Nacional de Estadística (INE), CC BY 4.0, and other public sources' }),
  fr: abroadBest('fr', { slug: 'france', ownText: BEST_FR_TEXT, incomeProp: 'household_income_eur', unit: '€', rights: 'Data: INSEE, Licence Ouverte 2.0, and other public sources' }),
};

/**
 * Build one "parhaat asuinalueet" page. `scope` is null (the country) or a best-scope:
 * { name, label(lang), slug, regionId, features, hubPath(lang), rankPathFor(metric, lang) }.
 */
function buildBestPage(lang, countryId, scope, features, ranked, rankableCount) {
  const C = BEST_COUNTRY[countryId];
  const T = C.text(lang);
  const place = scope ? scope.label(lang) : null;
  const national = !scope;
  const countryPath = bestPath(C.slug, lang);
  const alternates = bestAlternates(scope ? scope.slug : C.slug);
  const canonical = alternates[lang];
  const heading = T.best(place);
  const title = (C.title ?? T.title)(heading, CITE_YEAR);
  const fi = countryId === 'fi';
  const qi = (f) => QI_METRIC.fmt(Number(f.properties.quality_index), lang);
  const nameOf = (f) => getDisplayName(f.properties, lang);
  const topNames = joinNames(ranked.slice(0, 3).map((f) => `${nameOf(f)} (${f.properties.pno})`), lang);
  const popFloor = fmtNum(MIN_RANKED_POPULATION, lang);
  const areaHref = (f) => `${AREA_PREFIX[lang]}/${escapeHtml(toSlug(f.properties.pno, f.properties.nimi))}/`;
  const muniLabelOf = (p) => (countryId === 'fi' ? muniName(p.municipality || '', lang) : abroadMuniLabel(p.municipality || '', lang));

  const muniCol = national ? `<th scope="col">${escapeHtml(T.colMuni)}</th>` : '';
  const rows = ranked.map((f, i) => {
    const p = f.properties;
    const income = C.income(p, lang) ?? TEXT[lang].missing;
    const muniCell = national ? `<td>${escapeHtml(muniLabelOf(p))}</td>` : '';
    return `        <tr><td class="num">${i + 1}</td><td><a href="${areaHref(f)}">${escapeHtml(nameOf(f))}</a></td>` +
      `<td>${escapeHtml(p.pno)}</td>${muniCell}<td class="num">${escapeHtml(fmtNum(Math.round(p.he_vakiy), lang))}</td>` +
      `<td class="num">${escapeHtml(income)}</td><td class="num">${escapeHtml(qi(f))}</td></tr>`;
  }).join('\n');

  // Short lists for the other things people choose a neighbourhood by — only where the
  // scope has a real spread of values to rank.
  const sides = [];
  for (const metric of C.side) {
    if (!hasRankableSpread(features, metric, BEST_MIN_RANKED)) continue;
    const top = rankFeatures(features, metric, BEST_SIDE_TOP_N);
    const href = C.fullList(scope, metric, lang);
    const items = top.map((f) => `<li><a href="${areaHref(f)}">${escapeHtml(nameOf(f))}</a> <span class="muted">${escapeHtml(f.properties.pno)} · ${escapeHtml(metric.fmt(Number(f.properties[metric.property]), lang) + (T.unit[metric.slug] || ''))}</span></li>`).join('');
    const h3 = fi ? rankHeading(metric.slug, lang, place, scope ? FI_GENITIVE[scope.name] : null) : T.side[metric.slug];
    const basis = fi ? `\n      <p class="muted">${escapeHtml(cap(RANK_BASIS[metric.slug]?.[lang] ?? metric.col[lang]))}.</p>` : '';
    sides.push({ metric, top, html: `      <h3>${escapeHtml(h3)}</h3>${basis}\n      <ul>${items}</ul>${href ? `\n      <p><a href="${href}">${escapeHtml(T.fullList)}</a></p>` : ''}` });
  }

  // FAQ — the visible answers and the FAQPage JSON-LD carry the same strings.
  const first = ranked[0];
  const second = joinNames(ranked.slice(1, 3).map((f) => `${nameOf(f)} (${f.properties.pno})`), lang);
  const faqs = [{ q: T.qBest(place), a: T.aBest(nameOf(first), first.properties.pno, qi(first), second) }];
  const fam = fi
    ? hasRankableSpread(features, CHILD_SHARE, BEST_MIN_RANKED) && { metric: CHILD_SHARE, top: rankFeatures(features, CHILD_SHARE, 1) }
    : sides.find((x) => x.metric.slug === 'families');
  if (fam) {
    const f = fam.top[0];
    faqs.push({ q: T.qFamilies(place), a: T.aFamilies(nameOf(f), f.properties.pno, fam.metric.fmt(Number(f.properties[fam.metric.property]), lang)) });
  }
  faqs.push({ q: T.qMethod, a: T.aMethod(fmtNum(rankableCount, lang), popFloor) });
  const faqHtml = faqs.map((x) => `      <h3>${escapeHtml(x.q)}</h3>\n      <p>${escapeHtml(x.a)}</p>`).join('\n');

  const mapHref = `/?city=${escapeHtml(national ? C.mapCity : scope.regionId)}&amp;layer=quality_index`;
  // Finland's national page is the family's root; the other countries' sit under it.
  const rootCrumb = `<a href="${bestPath(null, lang)}">${escapeHtml(BEST_TEXT[lang].crumb)}</a>`;
  const countryCrumb = countryId === 'fi' ? '' : (national ? ` / ${escapeHtml(T.country)}` : ` / <a href="${countryPath}">${escapeHtml(T.country)}</a>`);
  const crumbs = national && countryId === 'fi'
    ? `<p class="crumbs"><a href="/">naapurustot.fi</a> / ${escapeHtml(T.crumb)}</p>`
    : `<p class="crumbs"><a href="/">naapurustot.fi</a> / ${rootCrumb}${countryCrumb}${national ? '' : ` / ${escapeHtml(place)}`}</p>`;

  // A country page indexes every municipality page (the internal-link hub for the family);
  // Finland's also links the other countries'.
  const scopes = C.scopes();
  const muniIndex = national
    ? `      <h2>${escapeHtml(T.muniHeading)}</h2>\n      <p>${scopes.map((x) => `<a href="${bestPath(x.slug, lang)}">${escapeHtml(x.label(lang))}</a>`).join(' · ')}</p>` +
      (countryId === 'fi' ? ABROAD.map((c) => `\n      <p><a href="${bestPath(BEST_COUNTRY[c].slug, lang)}">${escapeHtml(BEST_COUNTRY[c].text(lang).countryLink)}</a></p>`).join('') : '')
    : `      <p><a href="${scope.hubPath(lang)}">${escapeHtml(T.hubLink(place))}</a> · <a href="${countryPath}">${escapeHtml(T.best(null))} →</a></p>`;

  const body = `      ${crumbs}
      <h1>${escapeHtml(heading)}</h1>
      <p class="lead">${escapeHtml(T.lead(place, topNames))}</p>
      <p>${escapeHtml(T.scope(fmtNum(rankableCount, lang), popFloor))}</p>
${fi ? `      <h2>${escapeHtml(T.postal(place))}</h2>\n` : ''}      <table>
        <caption>${escapeHtml(T.tableCaption(place))}</caption>
        <thead><tr><th scope="col" class="num">${escapeHtml(RANK_TEXT[lang].colRank)}</th><th scope="col">${escapeHtml(RANK_TEXT[lang].colArea)}</th><th scope="col">${escapeHtml(C.codeCol(lang))}</th>${muniCol}<th scope="col" class="num">${escapeHtml(TEXT[lang].colPopulation)}</th><th scope="col" class="num">${escapeHtml(C.incomeCol(lang))}</th><th scope="col" class="num">${escapeHtml(T.colIndex)}</th></tr></thead>
        <tbody>
${rows}
        </tbody>
      </table>
      <p><a class="cta" href="${mapHref}">${escapeHtml(T.mapCta(place))}</a></p>
${sides.length ? `      <h2>${escapeHtml(T.sideHeading)}</h2>\n${sides.map((x) => x.html).join('\n')}\n` : ''}      <h2>${escapeHtml(T.faqHeading)}</h2>
${faqHtml}
${fi ? buildScoreSections(lang, features, national ? 'fi' : scope.regionId) : `      ${scoreLink(lang)}`}
${muniIndex}
${buildCiteSection(lang, title, canonical)}`;

  const itemList = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: heading,
    numberOfItems: ranked.length,
    itemListElement: ranked.map((f, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: nameOf(f),
      url: `${HOME_ORIGIN}${AREA_PREFIX[lang]}/${toSlug(f.properties.pno, f.properties.nimi)}/`,
    })),
  };
  const crumbList = [{ '@type': 'ListItem', position: 1, name: 'naapurustot.fi', item: `${HOME_ORIGIN}/` }];
  if (countryId === 'fi') {
    crumbList.push(national ? { '@type': 'ListItem', position: 2, name: T.crumb } : { '@type': 'ListItem', position: 2, name: T.crumb, item: bestUrl(null, lang) });
  } else {
    crumbList.push({ '@type': 'ListItem', position: 2, name: BEST_TEXT[lang].crumb, item: bestUrl(null, lang) });
    crumbList.push(national ? { '@type': 'ListItem', position: 3, name: T.country } : { '@type': 'ListItem', position: 3, name: T.country, item: bestUrl(C.slug, lang) });
  }
  if (!national) crumbList.push({ '@type': 'ListItem', position: crumbList.length + 1, name: place });
  const breadcrumb = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbList };
  const faq = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map((x) => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } })),
  };
  const jsonLd = [itemList, breadcrumb, faq]
    .map((o) => `    <script type="application/ld+json">${safeJson(o)}</script>`)
    .join('\n');

  return htmlPage({
    lang,
    title,
    description: T.desc(place, topNames, fmtNum(rankableCount, lang)),
    canonical,
    alternates,
    jsonLd,
    body,
    expectFaq: true,
    footer: C.footer?.(lang),
    rights: C.rights,
  });
}

// ---------------------------------------------------------------------------
// How the score is made: a short version on every Finnish "best" page (with that place's own
// answer to "who should weight what") and the full one at /laatuindeksi/, /en/quality-index/,
// /sv/kvalitetsindex/. Weights, sources and years are read from the index and the registry,
// so the prose cannot fall behind them.
// ---------------------------------------------------------------------------

const scorePath = (lang) => `${lang === 'fi' ? '' : `/${lang}`}/${SCORE_TEXT[lang].slug}/`;
const scoreLink = (lang) => `<p><a href="${scorePath(lang)}">${escapeHtml(SCORE_TEXT[lang].more)}</a></p>`;
const SCORE_FACTORS = (() => {
  const w = getDefaultWeights();
  return QUALITY_FACTORS.filter((f) => w[f.id]).map((f) => ({ f, weight: Math.abs(w[f.id]) })).sort((a, b) => b.weight - a.weight);
})();

/** "turvallisuus ja mielenrauha 23 %, …", from the factors' own weights. */
function dimensionShares(lang) {
  return QUALITY_DIMENSIONS
    .map((d) => ({ d, share: SCORE_FACTORS.filter((x) => getFactorDimension(x.f.id) === d.id).reduce((s, x) => s + x.weight, 0) }))
    .filter((x) => x.share > 0).sort((a, b) => b.share - a.share)
    .map((x) => `${x.d.label[lang].toLowerCase()} ${x.share} %`).join(', ');
}

function scoreSourcesTable(lang) {
  const S = SCORE_TEXT[lang];
  const rows = SCORE_FACTORS.map(({ f, weight }) => {
    const reg = REGISTRY.metrics?.[factorProperties(f, 'fi')[0]] ?? {};
    return `          <tr><td>${escapeHtml(f.label[lang])}</td><td class="num">${weight} %</td><td>${escapeHtml(reg.source ?? '')}</td><td class="num">${escapeHtml(String(reg.vintage ?? ''))}</td></tr>`;
  }).join('\n');
  const date = new Date(BUILD_METADATA.generated).toLocaleDateString(LOCALE_TAG[lang], { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return `      <h2>${escapeHtml(S.sources)}</h2>
      <p>${escapeHtml(S.sourcesNote(date))}</p>
      <table>
        <thead><tr><th scope="col">${escapeHtml(S.colFactor)}</th><th scope="col" class="num">${escapeHtml(S.colWeight)}</th><th scope="col">${escapeHtml(S.colSource)}</th><th scope="col" class="num">${escapeHtml(S.colYear)}</th></tr></thead>
        <tbody>
${rows}
        </tbody>
      </table>`;
}

/** Each ready-made weighting's top `n` areas among `features`, linked to the map with it on. */
function personaList(lang, features, mapCity, n) {
  const S = SCORE_TEXT[lang];
  const rows = PERSONAS.map((p) => {
    const top = rankFeatures(features, { property: `_persona_${p.id}`, higherIsBetter: true }, n)
      .map((f) => `<a href="${AREA_PREFIX[lang]}/${escapeHtml(toSlug(f.properties.pno, f.properties.nimi))}/">${escapeHtml(getDisplayName(f.properties, lang))}</a>`).join(', ');
    return `          <tr><td><a href="/?city=${escapeHtml(mapCity)}&amp;layer=quality_index&amp;qp=${p.id}">${escapeHtml(p.label[lang])}</a><br><span class="muted">${escapeHtml(p.description[lang])}</span></td><td>${top}</td></tr>`;
  }).join('\n');
  return `      <h2>${escapeHtml(S.why)}</h2>
      <p>${escapeHtml(S.whyLead)}</p>
      <table>
        <thead><tr><th scope="col">${escapeHtml(S.persona)}</th><th scope="col">${escapeHtml(n > 1 ? S.topThree : S.top)}</th></tr></thead>
        <tbody>
${rows}
        </tbody>
      </table>`;
}

function buildScoreSections(lang, features, mapCity) {
  const S = SCORE_TEXT[lang];
  return `${personaList(lang, features, mapCity, 1)}
      <h2>${escapeHtml(S.how)}</h2>
      <p>${escapeHtml(S.lead(dimensionShares(lang)))} ${escapeHtml(S.steps)}</p>
${scoreSourcesTable(lang)}
      ${scoreLink(lang)}`;
}

/** The standalone methodology page. */
function buildScorePage(lang) {
  const S = SCORE_TEXT[lang];
  const alternates = Object.fromEntries(LANGS.map((l) => [l, `${HOME_ORIGIN}${scorePath(l)}`]));
  const lead = S.lead(dimensionShares(lang));
  const jsonLd = [
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'naapurustot.fi', item: `${HOME_ORIGIN}/` },
      { '@type': 'ListItem', position: 2, name: S.h1 },
    ] },
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: [[S.how, `${lead} ${S.steps}`], [S.why, S.whyLead.replace(/:$/, '.')]]
      .map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
  ].map((o) => `    <script type="application/ld+json">${safeJson(o)}</script>`).join('\n');
  const body = `      <p class="crumbs"><a href="/">naapurustot.fi</a> / ${escapeHtml(S.h1)}</p>
      <h1>${escapeHtml(S.h1)}</h1>
      <p class="lead">${escapeHtml(lead)}</p>
      <h2>${escapeHtml(S.how)}</h2>
      <p>${escapeHtml(S.steps)}</p>
      <p>${escapeHtml(S.limits)}</p>
${scoreSourcesTable(lang)}
${personaList(lang, RANKABLE, 'fi', 3)}
      <p>${escapeHtml(S.ownNote)}</p>
      <p><a class="cta" href="/?city=fi&amp;layer=quality_index">${escapeHtml(S.own)}</a></p>
      <p><a href="${bestPath(null, lang)}">${escapeHtml(S.best)} →</a> · <a href="${{ fi: '/tietolahteet/', en: '/en/data-sources/', sv: '/sv/datakallor/' }[lang]}">${escapeHtml(S.allSources)} →</a></p>
${buildCiteSection(lang, S.title, alternates[lang])}`;
  return htmlPage({ lang, title: `${S.title} | naapurustot.fi`, description: S.desc(SCORE_FACTORS.length), canonical: alternates[lang], alternates, jsonLd, body, expectFaq: true });
}

/** Another country's municipality's name in `lang` (Finnish pages use a Finnish exonym where one exists). */
function abroadMuniLabel(name, lang) {
  return lang === 'fi' ? ABROAD_FI_NAME[name] ?? name : name;
}

/** Link to a municipality's "parhaat asuinalueet" page, for hubs (empty when it has none).
 *  `key` is the municipality's own name. */
function buildBestLink(key, lang, scopes = bestScopes, countryId = 'fi') {
  const s = scopes.find((x) => x.name === key);
  if (!s) return '';
  return `      <p><a href="${bestPath(s.slug, lang)}">${escapeHtml(BEST_COUNTRY[countryId].text(lang).best(s.label(lang)))} →</a></p>`;
}

/** Region hub → its municipalities' "parhaat asuinalueet" pages. */
function buildRegionBestNav(region, lang, scopes = bestScopes, countryId = 'fi') {
  const list = scopes.filter((s) => s.regionId === region.id);
  if (list.length === 0) return '';
  if (list.length === 1) return buildBestLink(list[0].name, lang, scopes, countryId);
  const links = list.map((s) => `<a href="${bestPath(s.slug, lang)}">${escapeHtml(s.label(lang))}</a>`).join(' · ');
  return `      <h2>${escapeHtml(BEST_COUNTRY[countryId].text(lang).muniHeading)}</h2>\n      <p>${links}</p>`;
}

// --- Directory page ---
function buildDirectory(lang) {
  const T = TEXT[lang];
  const alternates = { fi: dirUrl('fi'), en: dirUrl('en'), sv: dirUrl('sv') };

  const rows = regions.map((r) => {
    const name = escapeHtml(getRegionName(r.id, lang));
    const href = `${CITY_PREFIX[lang]}/${escapeHtml(r.id)}/`;
    return `        <tr><td><a href="${href}">${name}</a></td>` +
      `<td class="num">${fmtNum(r.count, lang)}</td>` +
      `<td class="num">${fmtNum(r.totalPop, lang)}</td></tr>`;
  }).join('\n');

  const body = `      <p class="crumbs"><a href="/">naapurustot.fi</a> / ${escapeHtml(T.dirCrumb)}</p>
      <h1>${escapeHtml(T.dirH1)}</h1>
      <p class="lead">${escapeHtml(T.dirIntro(fmtNum(TOTAL_AREAS, lang), regions.length, fmtNum(TOTAL_POP, lang)))}</p>
      <table>
        <caption>${escapeHtml(T.dirTableCaption)}</caption>
        <thead><tr><th scope="col">${escapeHtml(T.colRegion)}</th><th scope="col" class="num">${escapeHtml(T.colAreas)}</th><th scope="col" class="num">${escapeHtml(T.colPopulation)}</th></tr></thead>
        <tbody>
${rows}
        </tbody>
      </table>
<!--abroad-->${ABROAD.map((c) => buildCountryDirectorySection(abroadRegions[c], lang, countryHubHelpers(c))).join('\n')}<!--/abroad-->
      <p><a href="${bestPath(null, lang)}">${escapeHtml(BEST_TEXT[lang].best(null))} →</a></p>
${buildDirectoryRankingNav(lang)}
${buildCiteSection(lang, T.dirTitle, alternates[lang])}`;

  const itemList = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: T.dirH1,
    numberOfItems: regions.length,
    itemListElement: regions.map((r, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: getRegionName(r.id, lang),
      url: cityUrl(r.id, lang),
    })),
  };
  const collection = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: T.dirH1,
    description: T.dirDesc(regions.length),
    url: alternates[lang],
    inLanguage: lang,
    isPartOf: { '@type': 'WebSite', name: 'naapurustot.fi', url: HOME_ORIGIN },
  };
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'naapurustot.fi', item: `${HOME_ORIGIN}/` },
      { '@type': 'ListItem', position: 2, name: T.dirCrumb },
    ],
  };
  const jsonLd = [collection, breadcrumb, itemList]
    .map((o) => `    <script type="application/ld+json">${safeJson(o)}</script>`)
    .join('\n');

  return htmlPage({
    lang,
    title: T.dirTitle,
    description: T.dirDesc(regions.length),
    canonical: alternates[lang],
    alternates,
    jsonLd,
    body,
  });
}

// --- Region hub page ---
// Finland's regions alone: the overview ranks a region among them.
const REGION_AGGREGATES = JSON.parse(readFileSync(join(ROOT, 'src', 'data', 'region_aggregates.json'), 'utf-8'));
// `quality_index` in the file is the score between countries; the areas on these pages, and the
// map on this site, carry the one within Finland (`quality_index_own`).
const ownScore = ({ quality_index_own: own, ...record }) => ({ ...record, quality_index: own });
const OVERVIEW_CONTEXT = {
  aggregates: Object.fromEntries(Object.entries(REGION_AGGREGATES.regions).filter(([id]) => regionCountry(id) === 'fi').map(([id, r]) => [id, ownScore(r)])),
  national: { ...REGION_AGGREGATES.national, quality_index: REGION_AGGREGATES.countries.fi.quality_index_own },
  registry: REGISTRY.metrics,
  minPopulation: MIN_RANKED_POPULATION,
  cuts: scoreFifths(geojson.features),
};
const OVERVIEW_HELPERS = {
  escapeHtml, fmtNum, fmtDec, fmtFineDensity, muniName, regionName: getRegionName, text: TEXT,
  areaName: (f, lang) => getDisplayName(f.properties, lang),
  areaHref: (f, lang) => `${AREA_PREFIX[lang]}/${toSlug(f.properties.pno, f.properties.nimi)}/`,
  muniHref: (m, lang) => muniPath(m.slug, lang),
};
function buildOverview(region, lang) {
  const metric = region.rankings.find((m) => m.slug === 'value');
  return buildRegionOverview(region, lang, OVERVIEW_HELPERS, {
    ...OVERVIEW_CONTEXT,
    municipalities: muniByRegion.get(region.id),
    value: metric && {
      features: rankFeatures(region.features, metric, 3),
      href: (l) => rankPath(metric.slug, { kind: 'region', id: region.id }, l),
    },
  });
}

// src/utils/basemap.ts's BASEMAP_ATTRIBUTION; that module reads Vite's env, so Node cannot import it.
const BASEMAP_CREDIT = /BASEMAP_ATTRIBUTION =\s*((?:'[^']*'[\s+]*)+);/
  .exec(readFileSync(join(ROOT, 'src', 'utils', 'basemap.ts'), 'utf-8'))[1]
  .match(/'[^']*'/g).map((s) => s.slice(1, -1)).join('');
/** The map's two-finger / Ctrl hints, in the area profile's words. */
const COOP_TEXT = Object.fromEntries(Object.entries({ fi: 'fi-extra', en: 'en', sv: 'sv' }).map(([lang, file]) => {
  const words = JSON.parse(readFileSync(join(ROOT, 'src', 'locales', `${file}.json`), 'utf-8'));
  return [lang, { 'coop-windows': words['explorer.coop_desktop'], 'coop-mac': words['explorer.coop_mac'], 'coop-mobile': words['explorer.coop_mobile'] }];
}));
function buildCityHub(region, lang) {
  const T = TEXT[lang];
  const regionName = getRegionName(region.id, lang);
  const alternates = {
    fi: cityUrl(region.id, 'fi'),
    en: cityUrl(region.id, 'en'),
    sv: cityUrl(region.id, 'sv'),
  };

  // Neighbourhoods sorted by population (largest first).
  const sorted = [...region.features].sort(
    (a, b) => (Number(b.properties.he_vakiy) || 0) - (Number(a.properties.he_vakiy) || 0),
  );

  const rows = sorted.map((f) => {
    const p = f.properties;
    const pop = Number.isFinite(Number(p.he_vakiy)) ? fmtNum(p.he_vakiy, lang) : T.missing;
    const income = Number.isFinite(Number(p.hr_mtu)) && Number(p.hr_mtu) > 0
      ? `${fmtNum(p.hr_mtu, lang)} €`
      : T.missing;
    const dot = `<svg viewBox="0 0 9 9" width="9" height="9" aria-hidden="true"><circle class="${scoreClass(p.quality_index, OVERVIEW_CONTEXT.cuts)}" cx="4.5" cy="4.5" r="4.5"/></svg>`;
    return `<tr data-area="${escapeHtml(p.pno)}"><td><a href="${escapeHtml(OVERVIEW_HELPERS.areaHref(f, lang))}">${escapeHtml(getDisplayName(p, lang))}</a><small>${escapeHtml(p.pno)}</small></td>` +
      `<td class="num">${pop}</td>` +
      `<td class="num">${income}</td>` +
      `<td class="num">${typeof p.quality_index === 'number' ? `${dot} ${fmtDec(p.quality_index, lang, 1)}` : T.missing}</td>` +
      `<td class="num">${typeof p.property_price_sqm === 'number' ? `${fmtNum(p.property_price_sqm, lang)} €` : T.missing}</td></tr>`;
  }).join('\n');
  const num = (label) => `<th scope="col" class="num">${escapeHtml(label)}</th>`;
  const areaTable = `<table>
<thead><tr><th scope="col">${escapeHtml(T.colArea)}</th>${num(T.colPopulation)}${num(T.colIncome)}${num(OVERVIEW_TEXT[lang].colQuality)}${num(OVERVIEW_TEXT[lang].colPrice)}</tr></thead>
<tbody>
${rows}
</tbody>
</table>`;

  const collection = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: regionName,
    description: T.cityDesc(regionName, region.count),
    url: alternates[lang],
    inLanguage: lang,
    isPartOf: { '@type': 'WebSite', name: 'naapurustot.fi', url: HOME_ORIGIN },
    about: {
      '@type': 'Place',
      name: regionName,
      address: { '@type': 'PostalAddress', addressCountry: 'FI' },
      geo: {
        '@type': 'GeoCoordinates',
        latitude: Math.round(region.center[1] * 1e5) / 1e5,
        longitude: Math.round(region.center[0] * 1e5) / 1e5,
      },
    },
  };
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'naapurustot.fi', item: `${HOME_ORIGIN}/` },
      { '@type': 'ListItem', position: 2, name: T.dirCrumb, item: dirUrl(lang) },
      { '@type': 'ListItem', position: 3, name: regionName },
    ],
  };
  const dataset = buildHubDataset(lang, regionName, alternates[lang], region.center);
  const jsonLd = [collection, breadcrumb, dataset]
    .map((o) => `    <script type="application/ld+json">${safeJson(o)}</script>`)
    .join('\n');

  return htmlPage({
    lang,
    title: T.cityTitle(regionName),
    description: T.cityDesc(regionName, region.count),
    canonical: alternates[lang],
    alternates,
    jsonLd,
    ogImage: emitRegionCard(region, regionName, lang),
    page: {
      head: PAGE_HEAD,
      style: PAGE_STYLE,
      body: (footer) => regionPageBody({
        lang, regionName, alternates, footer, areaTable, h: OVERVIEW_HELPERS,
        lead: T.cityIntro(regionName, region.count, fmtNum(region.totalPop, lang)),
        mapCta: T.cityMapCta(regionName),
        mapHref: `/?city=${region.id}`,
        parts: buildOverview(region, lang),
        lists: [
          buildRegionBestNav(region, lang),
          buildBestAreasNav({ kind: 'region', id: region.id, rankings: region.rankings }, lang),
          buildCompareNav(region, lang),
          buildPlanningNav(region, lang),
        ],
        cite: buildCiteSection(lang, T.cityTitle(regionName), alternates[lang]),
        crumbs: { href: DIRECTORY_PATH[lang], label: T.dirCrumb },
        map: {
          ...mapAssets(DIST, region.id),
          light: process.env.VITE_BASEMAP_STYLE_LIGHT_URL || 'https://tiles.openfreemap.org/styles/positron',
          dark: process.env.VITE_BASEMAP_STYLE_DARK_URL || 'https://tiles.openfreemap.org/styles/dark',
          credit: BASEMAP_CREDIT,
          ...COOP_TEXT[lang],
        },
      }),
    },
  });
}

// --- Municipality (kunta) hub page ----------------------------------------
// Inline localized prose (no bundled locale keys), mirroring the region hub.
const MUNI_TEXT = {
  fi: {
    title: (m) => `${m} — asuinalueet, postinumerot ja tilastot | naapurustot.fi`,
    desc: (m, n) => `${m}: ${n} postinumeroaluetta ja niiden tilastot naapurustot.fi-palvelussa — tulot, asuminen, palvelut, turvallisuus ja joukkoliikenne.`,
    intro: (m, n, pop) =>
      `${m} on suomalainen kunta. naapurustot.fi kattaa kunnassa ${n} postinumeroaluetta, ` +
      `joiden yhteenlaskettu väkiluku on noin ${pop}. Vertaile kunnan asuinalueita yli 80 mittarilla — ` +
      `tulot, asuminen, palvelut, turvallisuus ja ympäristö.`,
    tableCaption: (m) => `${m} — postinumeroalueet`,
    mapCta: (m) => `Avaa ${m} kartalla`,
    regionLabel: 'Seutukunta',
  },
  en: {
    title: (m) => `${m} — neighbourhoods, postal codes & statistics | naapurustot.fi`,
    desc: (m, n) => `${m}: ${n} postal code areas and their statistics on naapurustot.fi — income, housing, services, safety and public transport.`,
    intro: (m, n, pop) =>
      `${m} is a Finnish municipality. naapurustot.fi covers ${n} postal code areas in ${m}, ` +
      `with a combined population of about ${pop}. Compare the municipality's neighbourhoods across 50+ ` +
      `indicators — income, housing, services, safety and environment.`,
    tableCaption: (m) => `${m} — postal code areas`,
    mapCta: (m) => `Open ${m} on the map`,
    regionLabel: 'Sub-region',
  },
  sv: {
    title: (m) => `${m} — bostadsområden, postnummer & statistik | naapurustot.fi`,
    desc: (m, n) => `${m}: ${n} postnummerområden och deras statistik på naapurustot.fi — inkomst, boende, tjänster, säkerhet och kollektivtrafik.`,
    intro: (m, n, pop) =>
      `${m} är en finländsk kommun. naapurustot.fi täcker ${n} postnummerområden i ${m}, ` +
      `med en sammanlagd befolkning på cirka ${pop}. Jämför kommunens bostadsområden med över 80 mätare — ` +
      `inkomst, boende, tjänster, säkerhet och miljö.`,
    tableCaption: (m) => `${m} — postnummerområden`,
    mapCta: (m) => `Öppna ${m} på kartan`,
    regionLabel: 'Region',
  },
};

function buildMunicipalityHub(muni, lang) {
  const muniLabel = muniName(muni.name, lang);
  const T = TEXT[lang];
  const M = MUNI_TEXT[lang];
  const regionName = getRegionName(muni.regionId, lang);
  const alternates = muniAlternates(muni.slug);

  const sorted = [...muni.features].sort(
    (a, b) => (Number(b.properties.he_vakiy) || 0) - (Number(a.properties.he_vakiy) || 0),
  );
  const rows = sorted.map((f) => {
    const p = f.properties;
    const name = escapeHtml(getDisplayName(p, lang));
    const href = `${AREA_PREFIX[lang]}/${escapeHtml(toSlug(p.pno, p.nimi))}/`;
    const pop = Number.isFinite(Number(p.he_vakiy)) ? fmtNum(p.he_vakiy, lang) : T.missing;
    const income = Number.isFinite(Number(p.hr_mtu)) && Number(p.hr_mtu) > 0
      ? `${fmtNum(p.hr_mtu, lang)} €`
      : T.missing;
    return `        <tr><td><a href="${href}">${name}</a></td>` +
      `<td>${escapeHtml(p.pno)}</td>` +
      `<td class="num">${pop}</td>` +
      `<td class="num">${income}</td></tr>`;
  }).join('\n');

  const muniEsc = escapeHtml(muniLabel);
  const regionEsc = escapeHtml(regionName);
  const regionHref = `${CITY_PREFIX[lang]}/${escapeHtml(muni.regionId)}/`;
  const body = `      <p class="crumbs"><a href="/">naapurustot.fi</a> / <a href="${DIRECTORY_PATH[lang]}">${escapeHtml(T.dirCrumb)}</a> / <a href="${regionHref}">${regionEsc}</a> / ${muniEsc}</p>
      <h1>${muniEsc}</h1>
      <p class="lead">${escapeHtml(M.intro(muniLabel, muni.count, fmtNum(muni.totalPop, lang)))}</p>
      <p class="summary"><span>${escapeHtml(T.citySummary(fmtNum(muni.count, lang), fmtNum(muni.totalPop, lang)))}</span></p>
      <p><a class="cta" href="/?pno=${escapeHtml(String(sorted[0].properties.pno))}">${escapeHtml(M.mapCta(muniLabel))}</a></p>
      <p>${escapeHtml(M.regionLabel)}: <a href="${regionHref}">${regionEsc}</a></p>
      <h2>${escapeHtml(T.cityAreasHeading)}</h2>
      <table>
        <caption>${escapeHtml(M.tableCaption(muniLabel))}</caption>
        <thead><tr><th scope="col">${escapeHtml(T.colArea)}</th><th scope="col">${escapeHtml(T.colPostal)}</th><th scope="col" class="num">${escapeHtml(T.colPopulation)}</th><th scope="col" class="num">${escapeHtml(T.colIncome)}</th></tr></thead>
        <tbody>
${rows}
        </tbody>
      </table>
${buildBestLink(muni.name, lang)}
${buildBestAreasNav({ kind: 'muni', slug: muni.slug, rankings: muni.rankings }, lang)}
${buildCompareNav(muni, lang)}
${buildMuniPlanningNav(muni, lang)}
${buildCiteSection(lang, M.title(muniLabel), alternates[lang])}
      <p><a href="${DIRECTORY_PATH[lang]}">${escapeHtml(T.backToDir)}</a></p>`;

  const collection = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: muniLabel,
    description: M.desc(muniLabel, muni.count),
    url: alternates[lang],
    inLanguage: lang,
    isPartOf: { '@type': 'WebSite', name: 'naapurustot.fi', url: HOME_ORIGIN },
    about: {
      '@type': 'Place',
      name: muniLabel,
      address: { '@type': 'PostalAddress', addressLocality: muniLabel, addressCountry: 'FI' },
    },
  };
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'naapurustot.fi', item: `${HOME_ORIGIN}/` },
      { '@type': 'ListItem', position: 2, name: T.dirCrumb, item: dirUrl(lang) },
      { '@type': 'ListItem', position: 3, name: regionName, item: cityUrl(muni.regionId, lang) },
      { '@type': 'ListItem', position: 4, name: muniLabel },
    ],
  };
  const jsonLd = [collection, breadcrumb]
    .map((o) => `    <script type="application/ld+json">${safeJson(o)}</script>`)
    .join('\n');

  return htmlPage({
    lang,
    title: M.title(muniLabel),
    description: M.desc(muniLabel, muni.count),
    canonical: alternates[lang],
    alternates,
    jsonLd,
    body,
  });
}

// --- CF-10: localized EN/SV landing pages ---------------------------------
// The SPA index.html (served at /) is the Finnish landing. EN/SV visitors had no
// language-matched entry page, so the home hreflang cluster pointed all three
// locales at the same Finnish URL. These standalone landings give /en/ and /sv/
// real, crawlable, translated entry points that link into the localized directory,
// the top regional hubs, and the interactive map. All strings inline (no bundle).
const LANDING_TEXT = {
  en: {
    title: 'naapurustot.fi — compare Finnish neighbourhoods, districts and suburbs on a map',
    description: "A free map tool for comparing and exploring Finland's neighbourhoods, districts and suburbs across 50+ indicators — income, housing, services, safety, public transport and environment.",
    h1: 'Compare Finnish neighbourhoods on a map',
    intro: (areas, regions, pop) =>
      `naapurustot.fi covers ${areas} postal code areas across all ${regions} Finnish sub-regions, with a combined population of about ${pop}. Explore each area's statistics — income, housing, services, safety and environment.`,
    mapCta: 'Open the interactive map',
    regionsHeading: 'Browse sub-regions',
    directoryLink: 'All areas in Finland',
    sourcesNote: 'Every figure comes from open, verifiable public data: Statistics Finland (Paavo), HSL, HSY, OpenStreetMap, the Finnish Police, Traficom and others.',
  },
  sv: {
    title: 'naapurustot.fi — jämför finländska bostadsområden och stadsdelar på en karta',
    description: 'Ett gratis kartverktyg för att jämföra och utforska Finlands bostadsområden, stadsdelar och förorter med över 80 mätare — inkomst, boende, tjänster, säkerhet, kollektivtrafik och miljö.',
    h1: 'Jämför finländska bostadsområden på en karta',
    intro: (areas, regions, pop) =>
      `naapurustot.fi täcker ${areas} postnummerområden i alla ${regions} finländska regioner, med en sammanlagd befolkning på cirka ${pop}. Utforska varje områdes statistik — inkomst, boende, tjänster, säkerhet och miljö.`,
    mapCta: 'Öppna den interaktiva kartan',
    regionsHeading: 'Bläddra bland regioner',
    directoryLink: 'Alla områden i Finland',
    sourcesNote: 'Alla uppgifter bygger på öppna, verifierbara offentliga data: Statistikcentralen (Paavo), HSL, HSY, OpenStreetMap, polisen, Traficom med flera.',
  },
};

function buildLanding(lang) {
  const L = LANDING_TEXT[lang];
  const alternates = { fi: `${HOME_ORIGIN}/`, en: `${HOME_ORIGIN}/en/`, sv: `${HOME_ORIGIN}/sv/` };
  const topRegions = regions.slice(0, 8);
  const hubLinks = topRegions
    .map((r) => `<li><a href="${CITY_PREFIX[lang]}/${escapeHtml(r.id)}/">${escapeHtml(getRegionName(r.id, lang))}</a></li>`)
    .join('\n        ');

  const body = `      <h1>${escapeHtml(L.h1)}</h1>
      <p class="lead">${escapeHtml(L.intro(fmtNum(TOTAL_AREAS, lang), regions.length, fmtNum(TOTAL_POP, lang)))}</p>
      <p><a class="cta" href="/?lang=${lang}">${escapeHtml(L.mapCta)}</a></p>
      <h2>${escapeHtml(L.regionsHeading)}</h2>
      <ul>
        ${hubLinks}
      </ul>
      <p><a href="${DIRECTORY_PATH[lang]}">${escapeHtml(L.directoryLink)} →</a></p>
      <p><a href="${bestPath(null, lang)}">${escapeHtml(BEST_TEXT[lang].best(null))} →</a></p>
      <p class="muted">${escapeHtml(L.sourcesNote)}</p>
${buildCiteSection(lang, L.title, alternates[lang])}`;

  const collection = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: L.h1,
    description: L.description,
    url: alternates[lang],
    inLanguage: lang,
    isPartOf: { '@type': 'WebSite', name: 'naapurustot.fi', url: HOME_ORIGIN },
  };
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [{ '@type': 'ListItem', position: 1, name: 'naapurustot.fi', item: alternates[lang] }],
  };
  const jsonLd = [collection, breadcrumb]
    .map((o) => `    <script type="application/ld+json">${safeJson(o)}</script>`)
    .join('\n');

  return htmlPage({ lang, title: L.title, description: L.description, canonical: alternates[lang], alternates, jsonLd, body });
}

// --- CF-4: per-municipality planning hubs (/kaavoitus/{kunta}/) -------------
// A dedicated, indexable planning-hub page family. For every municipality that
// has any kaavat & hankkeet content (scripts/area_planning.json), emit a
// trilingual trio listing that municipality's in-progress plans + Väylä projects,
// linking OUT to the source URLs (rel="noopener nofollow") and IN to the affected
// /alue/ profiles, with CollectionPage + ItemList JSON-LD. Honest coverage:
// national Väylä projects everywhere + vireillä asemakaava for the participating
// cities only — NOT nationwide zoning data. All strings inline (zero bundle).
const AREA_PLANNING = JSON.parse(readFileSync(join(ROOT, 'scripts', 'area_planning.json'), 'utf-8'));
const PLANNING_MANIFEST = (() => {
  try { return JSON.parse(readFileSync(join(ROOT, 'src', 'data', 'planning_manifest.json'), 'utf-8')); }
  catch { return {}; }
})();
const PLANNING_SNAPSHOT = PLANNING_MANIFEST.snapshot || CITE_YEAR;
const PLANNING_CITIES = (PLANNING_MANIFEST.plans?.cities || []).join(', ');

const PLANNING_PREFIX = { fi: '/kaavoitus', en: '/en/planning', sv: '/sv/planlaggning' };
function planningPath(slug, lang) { return `${PLANNING_PREFIX[lang]}/${slug}/`; }
function planningUrl(slug, lang) { return `${HOME_ORIGIN}${planningPath(slug, lang)}`; }
function planningAlternates(slug) {
  return Object.fromEntries(LANGS.map((l) => [l, planningUrl(slug, l)]));
}
const PLANNING_OUT = {
  fi: (slug) => join(DIST, 'kaavoitus', slug),
  en: (slug) => join(DIST, 'en', 'planning', slug),
  sv: (slug) => join(DIST, 'sv', 'planlaggning', slug),
};

// Localized prose + value labels for the planning hubs (inline; no locale keys).
const PLANNING_TEXT = {
  fi: {
    title: (m) => `Kaavoitus ja hankkeet — ${m} | naapurustot.fi`,
    h1: (m) => `Kaavoitus ja hankkeet — ${m}`,
    desc: (m, n) => `${m}: käynnissä olevat kaavat ja hankkeet — ${n} kohdetta. Lähdelinkit ja vaikutusalueet naapurustot.fi-palvelussa.`,
    intro: (m, n) => `${m}n alueen kaavat ja hankkeet, joita seurataan naapurustot.fi-palvelussa — yhteensä ${n} kohdetta lähdelinkeineen ja vaikutusalueineen.`,
    coverage: (cities, snap) => `Kansalliset Väylä-hankkeet sekä osallistuvien kaupunkien (${cities}) vireillä olevat asemakaavat tilanteessa ${snap}. Tämä ei ole valtakunnallinen kaavoitusaineisto.`,
    entriesHeading: 'Kaavat ja hankkeet',
    areasHeading: 'Vaikutusalueet',
    crumb: 'Kaavoitus ja hankkeet',
    crossHeading: 'Kaavoitus ja hankkeet',
    kindLabel: { project: 'Hanke', plan: 'Kaava' },
    statusLabel: { kaynnissa: 'käynnissä', vireilla: 'vireillä', hyvaksytty: 'hyväksytty' },
  },
  en: {
    title: (m) => `Planning and projects — ${m} | naapurustot.fi`,
    h1: (m) => `Planning and projects — ${m}`,
    desc: (m, n) => `${m}: in-progress plans and infrastructure projects — ${n} items. Source links and affected areas on naapurustot.fi.`,
    intro: (m, n) => `Plans and infrastructure projects in ${m} tracked on naapurustot.fi — ${n} items in total, with source links and the areas they affect.`,
    coverage: (cities, snap) => `National Väylä infrastructure projects plus in-progress local plans for participating cities (${cities}) as of ${snap}. This is not nationwide zoning data.`,
    entriesHeading: 'Plans and projects',
    areasHeading: 'Affected areas',
    crumb: 'Planning and projects',
    crossHeading: 'Planning and projects',
    kindLabel: { project: 'Project', plan: 'Plan' },
    statusLabel: { kaynnissa: 'ongoing', vireilla: 'in progress', hyvaksytty: 'approved' },
  },
  sv: {
    title: (m) => `Planläggning och projekt — ${m} | naapurustot.fi`,
    h1: (m) => `Planläggning och projekt — ${m}`,
    desc: (m, n) => `${m}: pågående planer och projekt — ${n} objekt. Källänkar och berörda områden på naapurustot.fi.`,
    intro: (m, n) => `Planer och infrastrukturprojekt i ${m} som följs på naapurustot.fi — totalt ${n} objekt med källänkar och berörda områden.`,
    coverage: (cities, snap) => `Nationella Väylä-infrastrukturprojekt samt pågående detaljplaner i deltagande städer (${cities}) per ${snap}. Detta är inte rikstäckande planläggningsdata.`,
    entriesHeading: 'Planer och projekt',
    areasHeading: 'Berörda områden',
    crumb: 'Planläggning och projekt',
    crossHeading: 'Planläggning och projekt',
    kindLabel: { project: 'Projekt', plan: 'Plan' },
    statusLabel: { kaynnissa: 'pågående', vireilla: 'under beredning', hyvaksytty: 'godkänd' },
  },
};

// Aggregate area_planning.json by municipality (the municipality of each pno comes
// from its geojson feature). Each entry of a Väylä project repeats across many pnos,
// so dedupe entries by name|url|date. Only municipalities with ≥1 entry get a hub.
const propsByPno = new Map();
for (const f of geojson.features) {
  const p = f.properties;
  if (p?.pno) propsByPno.set(String(p.pno), p);
}

const planningByMuni = new Map();
for (const [pno, list] of Object.entries(AREA_PLANNING)) {
  if (!Array.isArray(list) || list.length === 0) continue;
  const p = propsByPno.get(String(pno));
  if (!p || !p.municipality) continue;
  if (!planningByMuni.has(p.municipality)) {
    planningByMuni.set(p.municipality, {
      municipality: p.municipality,
      regionId: p.city || null,
      areas: [],
      entries: [],
      _seen: new Set(),
    });
  }
  const agg = planningByMuni.get(p.municipality);
  agg.areas.push(p);
  for (const e of list) {
    const key = `${e.name}|${e.url}|${e.date || ''}`;
    if (agg._seen.has(key)) continue;
    agg._seen.add(key);
    agg.entries.push(e);
  }
}

// region id → its planning municipalities (for the region-hub cross-link row).
const planningMunisByRegion = new Map();
for (const agg of planningByMuni.values()) {
  if (!agg.regionId) continue;
  if (!planningMunisByRegion.has(agg.regionId)) planningMunisByRegion.set(agg.regionId, []);
  planningMunisByRegion.get(agg.regionId).push(agg);
}
for (const list of planningMunisByRegion.values()) {
  list.sort((a, b) => b.areas.length - a.areas.length || a.municipality.localeCompare(b.municipality, 'fi'));
}

/** Region-hub cross-link row to its municipalities' kaavoitus hubs (CF-4). */
function buildPlanningNav(region, lang) {
  const munis = planningMunisByRegion.get(region.id);
  if (!munis || munis.length === 0) return '';
  const links = munis
    .map((a) => `<a href="${planningPath(slugify(a.municipality), lang)}">${escapeHtml(muniName(a.municipality, lang))}</a>`)
    .join(' · ');
  return `      <h2>${escapeHtml(PLANNING_TEXT[lang].crossHeading)}</h2>\n      <p>${links}</p>`;
}

/** CF-1: municipality hub → its own /kaavoitus/ planning page, when that municipality
 *  publishes planning data (a real generated page, so no 404). */
function buildMuniPlanningNav(muni, lang) {
  if (!planningByMuni.has(muni.name)) return '';
  return `      <h2>${escapeHtml(PLANNING_TEXT[lang].crossHeading)}</h2>\n      <p><a href="${planningPath(slugify(muni.name), lang)}">${escapeHtml(muniName(muni.name, lang))}</a></p>`;
}

/** Build one municipality planning hub page. */
function buildPlanningHub(agg, slug, lang) {
  const T = PLANNING_TEXT[lang];
  const muni = muniName(agg.municipality, lang);
  const alternates = planningAlternates(slug);
  const regionName = agg.regionId ? getRegionName(agg.regionId, lang) : '';
  const n = agg.entries.length;

  const entryItems = agg.entries.map((e) => {
    const name = escapeHtml(e.name);
    const url = escapeHtml(e.url);
    const meta = [T.kindLabel[e.kind] ?? e.kind, T.statusLabel[e.status] ?? e.status, e.date, e.source]
      .filter(Boolean)
      .map(escapeHtml)
      .join(' · ');
    return `        <li><a href="${url}" rel="noopener nofollow" target="_blank">${name}</a> <span class="muted">— ${meta}</span></li>`;
  }).join('\n');

  const areaItems = agg.areas.map((p) => {
    const name = escapeHtml(getDisplayName(p, lang));
    const href = `${AREA_PREFIX[lang]}/${escapeHtml(toSlug(p.pno, p.nimi))}/`;
    return `        <li><a href="${href}">${name}</a> <span class="muted">${escapeHtml(p.pno)}</span></li>`;
  }).join('\n');

  const crumbs = regionName
    ? `<p class="crumbs"><a href="/">naapurustot.fi</a> / <a href="${CITY_PREFIX[lang]}/${escapeHtml(agg.regionId)}/">${escapeHtml(regionName)}</a> / ${escapeHtml(T.crumb)}</p>`
    : `<p class="crumbs"><a href="/">naapurustot.fi</a> / ${escapeHtml(T.crumb)}</p>`;
  const backLink = regionName
    ? `\n      <p><a href="${CITY_PREFIX[lang]}/${escapeHtml(agg.regionId)}/">← ${escapeHtml(regionName)}</a></p>`
    : '';

  const body = `      ${crumbs}
      <h1>${escapeHtml(T.h1(muni))}</h1>
      <p class="lead">${escapeHtml(T.intro(muni, n))}</p>
      <p class="muted">${escapeHtml(T.coverage(PLANNING_CITIES, PLANNING_SNAPSHOT))}</p>
      <h2>${escapeHtml(T.entriesHeading)} (${n})</h2>
      <ul>
${entryItems}
      </ul>
      <h2>${escapeHtml(T.areasHeading)} (${agg.areas.length})</h2>
      <ul>
${areaItems}
      </ul>${backLink}`;

  const itemList = {
    '@type': 'ItemList',
    numberOfItems: n,
    itemListElement: agg.entries.map((e, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: e.name,
      url: e.url,
    })),
  };
  const collection = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: T.h1(muni),
    description: T.desc(muni, n),
    url: alternates[lang],
    inLanguage: lang,
    isPartOf: { '@type': 'WebSite', name: 'naapurustot.fi', url: HOME_ORIGIN },
    about: { '@type': 'Place', name: muni, address: { '@type': 'PostalAddress', addressCountry: 'FI' } },
    mainEntity: itemList,
  };
  const crumbList = regionName
    ? [
        { '@type': 'ListItem', position: 1, name: 'naapurustot.fi', item: `${HOME_ORIGIN}/` },
        { '@type': 'ListItem', position: 2, name: regionName, item: cityUrl(agg.regionId, lang) },
        { '@type': 'ListItem', position: 3, name: T.crumb },
      ]
    : [
        { '@type': 'ListItem', position: 1, name: 'naapurustot.fi', item: `${HOME_ORIGIN}/` },
        { '@type': 'ListItem', position: 2, name: T.crumb },
      ];
  const breadcrumb = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbList };
  const jsonLd = [collection, breadcrumb]
    .map((o) => `    <script type="application/ld+json">${safeJson(o)}</script>`)
    .join('\n');

  return htmlPage({
    lang,
    title: T.title(muni),
    description: T.desc(muni, n),
    canonical: alternates[lang],
    alternates,
    jsonLd,
    body,
  });
}

// --- Main ---
console.log('Prerendering regional hub pages...');

const DIR_OUT = {
  fi: join(DIST, 'kaupungit'),
  en: join(DIST, 'en', 'cities'),
  sv: join(DIST, 'sv', 'stader'),
};
const CITY_OUT = {
  fi: (id) => join(DIST, 'kaupunki', id),
  en: (id) => join(DIST, 'en', 'city', id),
  sv: (id) => join(DIST, 'sv', 'stad', id),
};

// --- Comparison-pair infrastructure. Bounded, deterministic per-region pairs shared by
// BOTH the region hubs' "popular comparisons" nav (buildCompareNav) and the /vertaa/
// page generation below — one source of truth, so hubs never link to a missing page.
// Defined here (above the hub write loop) so buildCityHub can reach it at render time.
const COMPARE_PREFIX = { fi: '/vertaa', en: '/en/compare', sv: '/sv/jamfor' };
const COMPARE_TOP_N = 12; // per-region most-populated areas eligible for pairing
const compareFeatByPno = new Map();
for (const f of geojson.features) {
  const p = f.properties;
  if (p?.pno && p?.nimi && p?.city) compareFeatByPno.set(String(p.pno), f);
}
const ADJACENCY = (() => {
  try { return JSON.parse(readFileSync(join(ROOT, 'src', 'data', 'adjacency.json'), 'utf-8')); }
  catch { return {}; }
})();
/** [lo,hi] pno pairs for one region: adjacency ∩ its top-N most-populated areas, same
 *  region only, deduped, stably sorted. Same-region means no pair spans two regions, so
 *  flattening these across regions reproduces the old global list exactly. */
function computeRegionComparePairs(region) {
  const top = [...region.features]
    .sort((x, y) => (Number(y.properties.he_vakiy) || 0) - (Number(x.properties.he_vakiy) || 0))
    .slice(0, COMPARE_TOP_N);
  const topPnos = new Set(top.map((f) => String(f.properties.pno)));
  const seen = new Set();
  const pairs = [];
  for (const f of top) {
    const pnoA = String(f.properties.pno);
    for (const nb of ADJACENCY[pnoA] || []) {
      const pnoB = String(nb);
      if (!topPnos.has(pnoB)) continue; // same-region pairs only, both in the top-N
      const [lo, hi] = pnoA < pnoB ? [pnoA, pnoB] : [pnoB, pnoA];
      const key = `${lo}-vs-${hi}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push([lo, hi]);
    }
  }
  pairs.sort((p, q) => (p[0] === q[0] ? p[1].localeCompare(q[1]) : p[0].localeCompare(q[0])));
  return pairs;
}

// CF-12: which metrics earn a per-region ranking page (enough covered areas to
// rank meaningfully) — attached to each region so its hub can cross-link them.
// Also precompute each region's compare pairs so the hub can link them.
for (const region of regions) {
  region.rankings = RANKING_METRICS.filter((m) => hasRankableSpread(region.features, m, MIN_REGION_RANKED));
  region.comparePairs = computeRegionComparePairs(region);
}
// CF-12 (muni scope): same coverage gate per municipality, so each /kunta/{slug}/parhaat/
// page is backed by ≥MIN_MUNI_RANKED real values and the muni hub can cross-link them.
// Must run before the municipality hubs are written (buildBestAreasNav reads muni.rankings).
for (const muni of municipalities) {
  muni.rankings = RANKING_METRICS.filter((m) => hasRankableSpread(muni.features, m, MIN_MUNI_RANKED));
  // CF-1: bounded compare set for the muni hub's /vertaa/ links.
  // Only pairs the region also generated: /vertaa/ pages are written from the REGION's
  // pairs, and a municipality's own top-N differs from its region's, so an unfiltered list
  // linked thousands of pages that were never built.
  const regionPairs = new Set((regions.find((r) => r.id === muni.regionId)?.comparePairs || []).map(([a, b]) => `${a}|${b}`));
  muni.comparePairs = computeRegionComparePairs(muni).filter(([a, b]) => regionPairs.has(`${a}|${b}`));
}

// "Parhaat asuinalueet" scopes: every Finnish municipality with enough rankable areas whose
// quality index actually varies. Computed before any hub is written, so hub links resolve.
const muniHubByName = new Map(municipalities.map((m) => [m.name, m]));
const regionById = new Map(regions.map((r) => [r.id, r]));
const bestScopes = [...byMunicipality.values()]
  .filter((m) => hasRankableSpread(m.features, QI_METRIC, BEST_MIN_RANKED))
  .map((m) => {
    const hub = muniHubByName.get(m.name);
    const base = slugify(m.name);
    const code = String(m.features[0].properties.kunta || '');
    const slug = hub ? hub.slug : (muniSlugCounts.get(base) > 1 && code ? `${base}-${code}` : base);
    const region = regionById.get(m.regionId);
    const soleMuni = (muniCountByRegion.get(m.regionId) || 0) === 1;
    let totalPop = 0;
    for (const f of m.features) if (typeof f.properties.he_vakiy === 'number') totalPop += f.properties.he_vakiy;
    return {
      name: m.name,
      label: (lang) => muniName(m.name, lang),
      slug,
      regionId: m.regionId,
      features: m.features,
      totalPop,
      hubPath: (lang) => (hub ? muniPath(hub.slug, lang) : `${CITY_PREFIX[lang]}/${m.regionId}/`),
      // The full per-metric list, only where that page is actually generated.
      rankPathFor: (metric, lang) => {
        if (hub && hub.rankings.includes(metric)) return rankPath(metric.slug, { kind: 'muni', slug: hub.slug }, lang);
        if (!hub && soleMuni && region?.rankings.includes(metric)) return rankPath(metric.slug, { kind: 'region', id: m.regionId }, lang);
        return null;
      },
    };
  })
  .sort((a, b) => b.totalPop - a.totalPop || a.name.localeCompare(b.name, 'fi'));
{
  const slugs = new Set(bestScopes.map((s) => s.slug));
  if (slugs.size !== bestScopes.length) throw new Error('prerender-hubs: duplicate parhaat-asuinalueet slug');
}

// The other countries': every kommun with enough areas whose score varies. A kommun with its
// own /kunta/ page keeps that page's slug; any other takes the same rule as kommun pages (the
// kommun code on a slug two kommuner share, or one an earlier country already uses).
const usedBestSlugs = new Set([...bestScopes.map((x) => x.slug), ...muniSlugCounts.keys(),
  ...ABROAD.map((c) => BEST_COUNTRY[c].slug), ...ABROAD.flatMap((c) => abroadMunicipalities[c].map((m) => m.slug))]);
const abroadBestScopes = Object.fromEntries(ABROAD.map((country) => {
  const pageByName = new Map(abroadMunicipalities[country].map((m) => [m.name, m]));
  const byName = new Map();
  for (const region of abroadRegions[country]) {
    for (const f of region.features) {
      const n = f.properties.municipality;
      if (!n) continue;
      if (!byName.has(n)) byName.set(n, { name: n, regionId: region.id, features: [] });
      byName.get(n).features.push(f);
    }
  }
  const baseCounts = new Map();
  for (const n of byName.keys()) baseCounts.set(slugify(n), (baseCounts.get(slugify(n)) || 0) + 1);
  const scopes = [...byName.values()]
    .filter((m) => hasRankableSpread(m.features, QI_METRIC, BEST_MIN_RANKED))
    .map((m) => {
      const page = pageByName.get(m.name);
      const base = slugify(m.name);
      const code = String(m.features[0].properties.kunta || '');
      const slug = page ? page.slug : ((baseCounts.get(base) > 1 || usedBestSlugs.has(base)) && code ? `${base}-${code}` : base);
      let totalPop = 0;
      for (const f of m.features) if (typeof f.properties.he_vakiy === 'number') totalPop += f.properties.he_vakiy;
      return {
        name: m.name,
        label: (lang) => abroadMuniLabel(m.name, lang),
        slug,
        regionId: m.regionId,
        features: m.features,
        totalPop,
        hubPath: (lang) => (page ? muniPath(page.slug, lang) : `${CITY_PREFIX[lang]}/${m.regionId}/`),
        rankPathFor: () => null,
      };
    })
    .sort((a, b) => b.totalPop - a.totalPop || a.name.localeCompare(b.name, 'sv'));
  for (const s of scopes) usedBestSlugs.add(s.slug);
  return [country, scopes];
}));
{
  const all = [...bestScopes.map((x) => x.slug), ...ABROAD.flatMap((c) => [BEST_COUNTRY[c].slug, ...abroadBestScopes[c].map((x) => x.slug)])];
  if (new Set(all).size !== all.length) throw new Error('prerender-hubs: duplicate parhaat-asuinalueet slug across countries');
}

// The other countries' pages move to kindofplace.com (split_sites.mjs). An area's or a region's page says so
// in its address; for these the list does.
writeFileSync(join(DIST, 'pages-abroad.json'), JSON.stringify([
  ...ABROAD.flatMap((c) => abroadMunicipalities[c]).map((m) => LANGS.map((l) => muniPath(m.slug, l))),
  ...ABROAD.flatMap((c) => [BEST_COUNTRY[c], ...abroadBestScopes[c]]).map((m) => LANGS.map((l) => bestPath(m.slug, l))),
].flat()));

for (const lang of LANGS) {
  mkdirSync(DIR_OUT[lang], { recursive: true });
  writeFileSync(join(DIR_OUT[lang], 'index.html'), buildDirectory(lang));
}

// CF-10: localized EN/SV landing pages at /en/ and /sv/ (FI landing is the SPA at /).
for (const lang of ['en', 'sv']) {
  const dir = join(DIST, lang);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), buildLanding(lang));
}
console.log('Prerendered 2 localized landing pages (/en/, /sv/).');

let cityCount = 0;
for (const region of regions) {
  for (const lang of LANGS) {
    const dir = CITY_OUT[lang](region.id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), buildCityHub(region, lang));
  }
  cityCount++;
}

console.log(`Prerendered ${cityCount} regional hubs + 3 directory pages (${cityCount * 3 + 3} HTML files).`);

for (const country of ABROAD) for (const region of abroadRegions[country]) {
  for (const lang of LANGS) {
    const dir = CITY_OUT[lang](region.id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), buildCountryRegionHub(region, lang, countryHubHelpers(country)));
  }
}
console.log(`Prerendered regional hubs abroad: ${ABROAD.map((c) => `${abroadRegions[c].length} ${c}`).join(', ')} (×3 HTML files).`);

// Municipality (kunta) hubs (×3 languages). People search by municipality, but a
// seutukunta hub bundles several — so each multi-municipality region's municipalities
// get their own landing page. Emits a {fi,en,sv} alternates manifest so the sitemap
// lists exactly the pages written.
let muniCount = 0;
const muniManifest = [];
for (const muni of municipalities) {
  for (const lang of LANGS) {
    const dir = MUNI_OUT[lang](muni.slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), buildMunicipalityHub(muni, lang));
  }
  muniManifest.push(muniAlternates(muni.slug));
  muniCount++;
}
console.log(`Prerendered ${muniCount} municipality hubs (${muniCount * 3} HTML files).`);

const muniPagesAbroad = ABROAD.flatMap((c) => abroadMunicipalities[c]);
for (const muni of muniPagesAbroad) {
  for (const lang of LANGS) {
    const dir = MUNI_OUT[lang](muni.slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), buildCountryMunicipalityHub(muni, lang, countryHubHelpers(regionCountry(muni.regionId))));
  }
  muniManifest.push(muniAlternates(muni.slug));
}
writeFileSync(join(DIST, 'kunnat-pages.json'), JSON.stringify(muniManifest));
console.log(`Prerendered ${muniPagesAbroad.length} municipality pages abroad (${muniPagesAbroad.length * 3} HTML files; manifest → dist/kunnat-pages.json).`);

// CF-12: ranking pages — national top-50 + per-region top-15 per metric (×3 langs).
// Emits a manifest of {fi,en,sv} alternates so generate-sitemap.mjs lists exactly
// the pages that were written (single source of truth — no gating drift).
const RANKABLE = geojson.features.filter((f) => f.properties?.pno && f.properties?.nimi);
const rankingManifest = [];

function writeRankingSet(metric, scope, ranked) {
  for (const lang of LANGS) {
    const dir = join(DIST, ...rankPath(metric.slug, scope, lang).split('/').filter(Boolean));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), buildRankingPage(metric, lang, scope, ranked));
  }
  rankingManifest.push(rankAlternates(metric.slug, scope));
}

for (const metric of RANKING_METRICS) {
  const ranked = rankFeatures(RANKABLE, metric, NATIONAL_TOP_N);
  if (ranked.length >= NATIONAL_MIN_RANKED) writeRankingSet(metric, null, ranked);
}
for (const region of regions) {
  for (const metric of region.rankings) {
    // CF-1: pass region.rankings so the ranking page can render a sibling-metric row.
    writeRankingSet(metric, { kind: 'region', id: region.id, rankings: region.rankings }, rankFeatures(region.features, metric, REGION_TOP_N));
  }
}
let muniRankingSets = 0;
for (const muni of municipalities) {
  for (const metric of muni.rankings) {
    writeRankingSet(
      metric,
      { kind: 'muni', slug: muni.slug, regionId: muni.regionId, name: muni.name, rankings: muni.rankings },
      rankFeatures(muni.features, metric, REGION_TOP_N),
    );
    muniRankingSets++;
  }
}

writeFileSync(join(DIST, 'ranking-pages.json'), JSON.stringify(rankingManifest));

// "Parhaat asuinalueet": each country + one page per municipality (×3 languages).
const bestManifest = [];
function writeBestSet(countryId, scope, features, topN) {
  const ranked = rankFeatures(features, QI_METRIC, topN);
  const count = features.filter((f) => isRankable(f, QI_METRIC)).length;
  const slug = scope ? scope.slug : BEST_COUNTRY[countryId].slug;
  for (const lang of LANGS) {
    const dir = join(DIST, ...bestPath(slug, lang).split('/').filter(Boolean));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), buildBestPage(lang, countryId, scope, features, ranked, count));
  }
  bestManifest.push(bestAlternates(slug));
}
writeBestSet('fi', null, RANKABLE, BEST_NATIONAL_TOP_N);
for (const lang of LANGS) {
  const dir = join(DIST, ...scorePath(lang).split('/').filter(Boolean));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), buildScorePage(lang));
}
for (const scope of bestScopes) writeBestSet('fi', scope, scope.features, BEST_TOP_N);
for (const c of ABROAD) {
  writeBestSet(c, null, abroadRegions[c].flatMap((r) => r.features), BEST_NATIONAL_TOP_N);
  for (const scope of abroadBestScopes[c]) writeBestSet(c, scope, scope.features, BEST_TOP_N);
}
writeFileSync(join(DIST, 'parhaat-asuinalueet-pages.json'), JSON.stringify(bestManifest));
console.log(`Prerendered ${bestManifest.length} "parhaat asuinalueet" page sets (${bestManifest.length * 3} HTML files; manifest → dist/parhaat-asuinalueet-pages.json).`);
console.log(`Prerendered ${rankingManifest.length} ranking page sets (${rankingManifest.length * 3} HTML files; ${muniRankingSets} municipality-scoped; manifest → dist/ranking-pages.json).`);

// ---------------------------------------------------------------------------
// CF-7: bounded "{A} vs {B}" comparison pages.
//
// High-intent "area X vs area Y" queries currently dead-end in the app's
// non-indexable ?compare= URLs. Emit a static, direction-aware comparison page
// for ADJACENT area pairs within each region's most-populated areas — reusing the
// in-app comparison stat set (replicated inline; the .tsx can't be imported here
// — its formatting→i18n chain reaches Vite-only `?url` assets). Bounded by
// adjacency ∩ each region's top-N by population so the page count stays sane.
// All strings are inline trilingual / panel.* locale lookups → zero JS bundle.
// ---------------------------------------------------------------------------

// COMPARE_PREFIX and COMPARE_TOP_N are defined earlier (above the hub write loop) so the
// region hubs can build compare links; COMPARE_OUT/paths stay here with the page writers.
const COMPARE_OUT = {
  fi: (slug) => join(DIST, 'vertaa', slug),
  en: (slug) => join(DIST, 'en', 'compare', slug),
  sv: (slug) => join(DIST, 'sv', 'jamfor', slug),
};
function comparePath(slug, lang) { return `${COMPARE_PREFIX[lang]}/${slug}/`; }
function compareUrl(slug, lang) { return `${HOME_ORIGIN}${comparePath(slug, lang)}`; }
function compareAlternates(slug) { return Object.fromEntries(LANGS.map((l) => [l, compareUrl(slug, l)])); }

// Comparison stats — inline mirror of src/utils/comparisonStats.ts ALL_STATS (keys +
// directions kept in sync). Labels reuse the panel.* locale strings (free in a build
// script). higherIsBetter: null = no objective winner (price/tenure/foreign-lang).
const COMPARE_STATS = [
  { key: 'quality_index', labelKey: 'panel.quality_index', higherIsBetter: true, fmt: (v, lang) => fmtNum(Math.round(v), lang) },
  { key: 'he_vakiy', labelKey: 'panel.population', higherIsBetter: true, fmt: (v, lang) => fmtNum(Math.round(v), lang) },
  { key: 'hr_mtu', labelKey: 'panel.median_income', higherIsBetter: true, fmt: (v, lang) => `${fmtNum(Math.round(v), lang)} €` },
  { key: 'unemployment_rate', labelKey: 'panel.unemployment', higherIsBetter: false, fmt: (v, lang) => `${fmtDec(v, lang, 1)} %` },
  { key: 'foreign_language_est_pct', labelKey: 'panel.foreign_lang', higherIsBetter: null, fmt: (v, lang) => `${fmtDec(v, lang, 1)} %` },
  { key: 'ownership_rate', labelKey: 'panel.ownership_rate', higherIsBetter: null, fmt: (v, lang) => `${fmtDec(v, lang, 1)} %` },
  { key: 'rental_rate', labelKey: 'panel.rental_rate', higherIsBetter: null, fmt: (v, lang) => `${fmtDec(v, lang, 1)} %` },
  { key: 'ra_as_kpa', labelKey: 'panel.avg_apt_size', higherIsBetter: true, fmt: (v, lang) => `${fmtDec(v, lang, 1)} m²` },
  { key: 'detached_house_share', labelKey: 'panel.detached_houses', higherIsBetter: true, fmt: (v, lang) => `${fmtDec(v, lang, 1)} %` },
  { key: 'population_density', labelKey: 'panel.population_density', higherIsBetter: true, fmt: (v, lang) => `${fmtNum(Math.round(v), lang)} /km²` },
  { key: 'child_ratio', labelKey: 'panel.child_ratio', higherIsBetter: true, fmt: (v, lang) => `${fmtDec(v, lang, 1)} %` },
  { key: 'student_share', labelKey: 'panel.student_share', higherIsBetter: true, fmt: (v, lang) => `${fmtDec(v, lang, 1)} %` },
  { key: 'property_price_sqm', labelKey: 'panel.property_price', higherIsBetter: null, fmt: (v, lang) => `${fmtNum(Math.round(v), lang)} €/m²` },
  { key: 'crime_index', labelKey: 'panel.crime_rate', higherIsBetter: false, fmt: (v, lang) => fmtDec(v, lang, 1) },
  { key: 'walkability_index', labelKey: 'panel.walkability', higherIsBetter: true, fmt: (v, lang) => fmtNum(Math.round(v), lang) },
  { key: 'transit_stop_density', labelKey: 'panel.transit_access', higherIsBetter: true, fmt: (v, lang) => `${fmtDec(v, lang, 1)} /km²` },
  { key: 'air_quality_index', labelKey: 'panel.air_quality', higherIsBetter: false, fmt: (v, lang) => fmtDec(v, lang, 1) },
];

const COMPARE_TEXT = {
  fi: {
    title: (a, b) => `${a} vai ${b}? — alueiden vertailu | naapurustot.fi`,
    h1: (a, b) => `${a} vai ${b}?`,
    desc: (a, b) => `${a} ja ${b} vierekkäin: tulot, asuminen, turvallisuus, palvelut ja joukkoliikenne. Todelliset arvot avoimesta julkisesta datasta.`,
    intro: (a, b) => `${a} ja ${b} vertailtuna yli 15 mittarilla, todellisilla arvoilla. "Parempi"-sarake näyttää kumpi alue voittaa mittareilla, joilla on selkeä suunta.`,
    colMetric: 'Mittari', colBetter: 'Parempi', same: 'Tasan', neither: '—',
    crumbCompare: 'Alueiden vertailu',
    mapCta: (a, b) => `Vertaa ${a} ja ${b} kartalla`,
    faqQ: (a, b) => `Kumpi on parempi, ${a} vai ${b}?`,
    faqA: (a, b) => `Se riippuu siitä, mikä on sinulle tärkeää. Tällä sivulla ${a} ja ${b} on vertailtu yli 15 todellisella mittarilla (tulot, asuminen, turvallisuus, palvelut ja joukkoliikenne), joten voit painottaa juuri sinulle tärkeitä asioita.`,
  },
  en: {
    title: (a, b) => `${a} vs ${b} — neighbourhood comparison | naapurustot.fi`,
    h1: (a, b) => `${a} vs ${b}`,
    desc: (a, b) => `${a} and ${b} side by side: income, housing, safety, services and public transport. Real values from open public data.`,
    intro: (a, b) => `${a} and ${b} compared across 15+ indicators with real values. The "Better" column shows which area wins on metrics that have an objective direction.`,
    colMetric: 'Metric', colBetter: 'Better', same: 'Tie', neither: '—',
    crumbCompare: 'Compare areas',
    mapCta: (a, b) => `Compare ${a} and ${b} on the map`,
    faqQ: (a, b) => `Which is better, ${a} or ${b}?`,
    faqA: (a, b) => `It depends on what matters to you. This page compares ${a} and ${b} across 15+ real indicators (income, housing, safety, services and public transport) so you can weigh the things that matter to you.`,
  },
  sv: {
    title: (a, b) => `${a} eller ${b}? — jämförelse av områden | naapurustot.fi`,
    h1: (a, b) => `${a} eller ${b}?`,
    desc: (a, b) => `${a} och ${b} sida vid sida: inkomst, boende, säkerhet, tjänster och kollektivtrafik. Verkliga värden från öppna offentliga data.`,
    intro: (a, b) => `${a} och ${b} jämförda med över 15 mätare och verkliga värden. Kolumnen "Bättre" visar vilket område som vinner på mätare med en objektiv riktning.`,
    colMetric: 'Mätare', colBetter: 'Bättre', same: 'Lika', neither: '—',
    crumbCompare: 'Jämför områden',
    mapCta: (a, b) => `Jämför ${a} och ${b} på kartan`,
    faqQ: (a, b) => `Vilket är bättre, ${a} eller ${b}?`,
    faqA: (a, b) => `Det beror på vad som är viktigt för dig. Den här sidan jämför ${a} och ${b} med över 15 verkliga mätare (inkomst, boende, säkerhet, tjänster och kollektivtrafik) så att du kan väga det som är viktigt för dig.`,
  },
};

function buildComparePage(fa, fb, lang) {
  const T = COMPARE_TEXT[lang];
  const a = fa.properties, b = fb.properties;
  const nameA = getDisplayName(a, lang);
  const nameB = getDisplayName(b, lang);
  const hrefA = `${AREA_PREFIX[lang]}/${escapeHtml(toSlug(a.pno, a.nimi))}/`;
  const hrefB = `${AREA_PREFIX[lang]}/${escapeHtml(toSlug(b.pno, b.nimi))}/`;
  const slug = `${toSlug(a.pno, a.nimi)}-vs-${toSlug(b.pno, b.nimi)}`;
  const alternates = compareAlternates(slug);

  const rows = COMPARE_STATS.map((s) => {
    const va = Number(a[s.key]);
    const vb = Number(b[s.key]);
    const hasA = Number.isFinite(va);
    const hasB = Number.isFinite(vb);
    const cellA = hasA ? escapeHtml(s.fmt(va, lang)) : '—';
    const cellB = hasB ? escapeHtml(s.fmt(vb, lang)) : '—';
    let better = T.neither;
    if (s.higherIsBetter !== null && hasA && hasB) {
      if (va === vb) better = escapeHtml(T.same);
      else better = escapeHtml((s.higherIsBetter ? va > vb : va < vb) ? nameA : nameB);
    }
    const label = escapeHtml(LOCALES[lang]?.[s.labelKey] || LOCALES.fi[s.labelKey] || s.key);
    return `        <tr><td>${label}</td><td class="num">${cellA}</td><td class="num">${cellB}</td><td>${better}</td></tr>`;
  }).join('\n');

  const body = `      <p class="crumbs"><a href="/">naapurustot.fi</a> / <a href="${DIRECTORY_PATH[lang]}">${escapeHtml(TEXT[lang].dirCrumb)}</a> / <a href="${CITY_PREFIX[lang]}/${escapeHtml(a.city)}/">${escapeHtml(getRegionName(a.city, lang))}</a> / ${escapeHtml(T.crumbCompare)}</p>
      <h1>${escapeHtml(T.h1(nameA, nameB))}</h1>
      <p class="lead">${escapeHtml(T.intro(nameA, nameB))}</p>
      <table>
        <thead><tr><th scope="col">${escapeHtml(T.colMetric)}</th><th scope="col" class="num"><a href="${hrefA}">${escapeHtml(nameA)}</a></th><th scope="col" class="num"><a href="${hrefB}">${escapeHtml(nameB)}</a></th><th scope="col">${escapeHtml(T.colBetter)}</th></tr></thead>
        <tbody>
${rows}
        </tbody>
      </table>
      <p><a class="cta" href="/?compare=${escapeHtml(a.pno)},${escapeHtml(b.pno)}&amp;city=${escapeHtml(a.city)}">${escapeHtml(T.mapCta(nameA, nameB))}</a></p>
      <p><a href="${hrefA}">${escapeHtml(nameA)} →</a> · <a href="${hrefB}">${escapeHtml(nameB)} →</a></p>`;

  const itemList = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: T.h1(nameA, nameB),
    numberOfItems: 2,
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: nameA, url: `${HOME_ORIGIN}${AREA_PREFIX[lang]}/${toSlug(a.pno, a.nimi)}/` },
      { '@type': 'ListItem', position: 2, name: nameB, url: `${HOME_ORIGIN}${AREA_PREFIX[lang]}/${toSlug(b.pno, b.nimi)}/` },
    ],
  };
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'naapurustot.fi', item: `${HOME_ORIGIN}/` },
      { '@type': 'ListItem', position: 2, name: TEXT[lang].dirCrumb, item: `${HOME_ORIGIN}${DIRECTORY_PATH[lang]}` },
      { '@type': 'ListItem', position: 3, name: getRegionName(a.city, lang), item: `${HOME_ORIGIN}${CITY_PREFIX[lang]}/${a.city}/` },
      { '@type': 'ListItem', position: 4, name: T.h1(nameA, nameB) },
    ],
  };
  const faq = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [
      { '@type': 'Question', name: T.faqQ(nameA, nameB), acceptedAnswer: { '@type': 'Answer', text: T.faqA(nameA, nameB) } },
    ],
  };
  const jsonLd = [itemList, breadcrumb, faq]
    .map((o) => `    <script type="application/ld+json">${safeJson(o)}</script>`)
    .join('\n');

  return htmlPage({
    lang,
    title: T.title(nameA, nameB),
    description: T.desc(nameA, nameB),
    canonical: alternates[lang],
    alternates,
    jsonLd,
    body,
    expectFaq: true,
  });
}

// Bounded pair list: flattened from each region's precomputed pairs (computed above with
// computeRegionComparePairs). Pairs are same-region, so flattening + a stable global sort
// reproduces the old single-pass list byte-for-byte — and it's the exact set the region
// hubs link to (buildCompareNav), so no hub link can point at a page that isn't generated.
const comparePairs = regions
  .flatMap((r) => r.comparePairs || [])
  .sort((p, q) => (p[0] === q[0] ? p[1].localeCompare(q[1]) : p[0].localeCompare(q[0])));

const compareManifest = [];
for (const [lo, hi] of comparePairs) {
  const fa = compareFeatByPno.get(lo);
  const fb = compareFeatByPno.get(hi);
  if (!fa || !fb) continue;
  const slug = `${toSlug(fa.properties.pno, fa.properties.nimi)}-vs-${toSlug(fb.properties.pno, fb.properties.nimi)}`;
  for (const lang of LANGS) {
    const dir = COMPARE_OUT[lang](slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), buildComparePage(fa, fb, lang));
  }
  compareManifest.push(compareAlternates(slug));
}
writeFileSync(join(DIST, 'vertaa-pages.json'), JSON.stringify(compareManifest));
console.log(`Prerendered ${compareManifest.length} comparison page sets (${compareManifest.length * 3} HTML files; manifest → dist/vertaa-pages.json).`);

// CF-4: per-municipality planning hubs (×3 languages). Sort entries (plans before
// projects, then by name) and affected areas (largest population first) for a
// stable, readable page. Emits a {fi,en,sv} alternates manifest so the sitemap
// lists exactly the pages written.
const planningManifest = [];
const planningMunis = [...planningByMuni.values()]
  .sort((a, b) => b.areas.length - a.areas.length || a.municipality.localeCompare(b.municipality, 'fi'));
for (const agg of planningMunis) {
  const slug = slugify(agg.municipality);
  agg.areas.sort((a, b) => (Number(b.he_vakiy) || 0) - (Number(a.he_vakiy) || 0));
  agg.entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'plan' ? -1 : 1;
    return String(a.name).localeCompare(String(b.name), 'fi');
  });
  for (const lang of LANGS) {
    const dir = PLANNING_OUT[lang](slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), buildPlanningHub(agg, slug, lang));
  }
  planningManifest.push(planningAlternates(slug));
}

writeFileSync(join(DIST, 'kaavoitus-pages.json'), JSON.stringify(planningManifest));
console.log(`Prerendered ${planningManifest.length} planning hub sets (${planningManifest.length * 3} HTML files; manifest → dist/kaavoitus-pages.json).`);

// CF-1: per-pno reverse-nav manifest — the mechanism that de-orphans the ranking/compare/
// municipality/planning mesh from the profile pages (the main SEO entry points). Each entry
// is assembled from the EXACT structures that generated the hub pages (rankFeatures, the
// bounded comparePairs, planningByMuni, the muni feature sets), so every href points at a
// page that was actually written — zero 404 drift. Written to scripts/ (gitignored, read by
// prerender.mjs within the same build:pages run), NOT to dist/, so it never ships.
const NAV_CAP = 8;
const areaNav = {};
function navFor(pno, lang) {
  const key = String(pno);
  if (!areaNav[key]) areaNav[key] = {};
  if (!areaNav[key][lang]) areaNav[key][lang] = { rankings: [], compares: [] };
  return areaNav[key][lang];
}
// Municipality hub per pno.
for (const muni of municipalities) {
  for (const f of muni.features) {
    for (const lang of LANGS) navFor(f.properties.pno, lang).muni = { href: muniPath(muni.slug, lang), label: muniName(muni.name, lang) };
  }
}
// Planning hub per pno (its municipality publishes planning data).
for (const p of propsByPno.values()) {
  if (p.municipality && planningByMuni.has(p.municipality)) {
    for (const lang of LANGS) navFor(p.pno, lang).planning = { href: planningPath(slugify(p.municipality), lang), label: muniName(p.municipality, lang) };
  }
}
// Rankings per pno — national + region + muni, mirroring the exact pages written above.
function addRankingsToNav(scope, metrics, features, topN) {
  for (const metric of metrics) {
    const ranked = rankFeatures(features, metric, topN);
    for (const lang of LANGS) {
      const href = rankPath(metric.slug, scope, lang);
      const label = cap(metric.label[lang]);
      for (const f of ranked) {
        const nav = navFor(f.properties.pno, lang);
        if (nav.rankings.length < NAV_CAP) nav.rankings.push({ href, label });
      }
    }
  }
}
for (const metric of RANKING_METRICS) {
  const ranked = rankFeatures(RANKABLE, metric, NATIONAL_TOP_N);
  if (ranked.length < NATIONAL_MIN_RANKED) continue; // only metrics that earned a national page
  for (const lang of LANGS) {
    const href = rankPath(metric.slug, null, lang);
    const label = cap(metric.label[lang]);
    for (const f of ranked) {
      const nav = navFor(f.properties.pno, lang);
      if (nav.rankings.length < NAV_CAP) nav.rankings.push({ href, label });
    }
  }
}
for (const region of regions) addRankingsToNav({ kind: 'region', id: region.id }, region.rankings, region.features, REGION_TOP_N);
for (const muni of municipalities) addRankingsToNav({ kind: 'muni', slug: muni.slug, regionId: muni.regionId, name: muni.name }, muni.rankings, muni.features, REGION_TOP_N);
// Compares per pno — both members of each generated /vertaa/ pair.
for (const [lo, hi] of comparePairs) {
  const fa = compareFeatByPno.get(lo);
  const fb = compareFeatByPno.get(hi);
  if (!fa || !fb) continue;
  const slug = `${toSlug(fa.properties.pno, fa.properties.nimi)}-vs-${toSlug(fb.properties.pno, fb.properties.nimi)}`;
  for (const lang of LANGS) {
    const href = comparePath(slug, lang);
    const label = `${getDisplayName(fa.properties, lang)} vs ${getDisplayName(fb.properties, lang)}`;
    const na = navFor(lo, lang); if (na.compares.length < NAV_CAP) na.compares.push({ href, label });
    const nb = navFor(hi, lang); if (nb.compares.length < NAV_CAP) nb.compares.push({ href, label });
  }
}
writeFileSync(join(ROOT, 'scripts', 'area_nav.generated.json'), JSON.stringify(areaNav));
console.log(`Wrote per-pno reverse-nav manifest (${Object.keys(areaNav).length} pnos → scripts/area_nav.generated.json).`);
