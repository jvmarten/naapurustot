/**
 * The site-wide social cards, 1200×630: naapurustot.fi's (public/og-image.png), which is
 * Finland alone, and kindofplace.com's (public/og-image-global.png), which is every country
 * (docs/TWO_DOMAINS.md). Each has the wordmark and what the site is beside a quality-index map
 * of the areas that site covers, coloured by the score the map computes (computeQualityIndices
 * with the app's own per-country ranges and calibration), on the app's quality ramp stretched
 * over the 2nd–98th percentile of those scores — the map's "winsorized" display scale — so
 * the legend says worse / better, not numbers. Areas and
 * regions are counted from the data; `layers` is typed in (layerInCountry in colorScales.ts,
 * which plain Node cannot load).
 * Nothing on it is decorative stand-in data.
 *
 * Run by hand when the coverage or the wording changes (it reads the build
 * inputs, ~40 MB each, so it is not part of build:data):
 *   node scripts/build_og_image.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import { computeQualityIndices } from '../src/utils/qualityIndex.ts';
import { loadCountryRanges } from './lib/countryRanges.mjs';
import { ABROAD, loadCountryFeatures } from './lib/country-files.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const W = 1200, H = 630;

const read = (f) => JSON.parse(readFileSync(join(ROOT, 'public', 'data', f), 'utf-8'));
const fi = read('metro_neighborhoods.geojson').features;
const abroad = ABROAD.flatMap((c) => loadCountryFeatures(ROOT, c));
// Each site's own scale: Finland within itself, and every country on the one they share.
const everywhere = [...fi, ...abroad].map((f) => ({ ...f, properties: { ...f.properties } }));
computeQualityIndices(fi, undefined, loadCountryRanges(ROOT, true));
computeQualityIndices(everywhere, undefined, loadCountryRanges(ROOT));

const BOX = { x: 660, y: 28, w: 500, h: 574 };
const RAMP = ['#991b1b', '#dc2626', '#ea580c', '#f59e0b', '#facc15', '#a3e635', '#22c55e', '#15803d'];
const merc = ([lon, lat]) => [lon * Math.PI / 180, Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360))];

/** The areas as SVG paths, in Web Mercator, fitted into the map box on the card's right. */
function drawMap(features) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const eachRing = (g, fn) => {
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    for (const p of polys) for (const r of p) fn(r);
  };
  for (const f of features) eachRing(f.geometry, (r) => {
    for (const c of r) {
      const [x, y] = merc(c);
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  });
  const k = Math.min(BOX.w / (maxX - minX), BOX.h / (maxY - minY));
  const offX = BOX.x + (BOX.w - (maxX - minX) * k) / 2;
  const offY = BOX.y + (BOX.h - (maxY - minY) * k) / 2;
  const px = (c) => {
    const [x, y] = merc(c);
    return [offX + (x - minX) * k, offY + (maxY - y) * k];
  };

  // The quality ramp (LAYERS.quality_index in src/utils/colorScales.ts), interpolated, over
  // the 2nd–98th percentile; quantised to 32 steps so each step is one path.
  const scores = features.map((f) => f.properties.quality_index).filter(Number.isFinite).sort((a, b) => a - b);
  const lo = scores[Math.floor(scores.length * 0.02)], hi = scores[Math.floor(scores.length * 0.98)];
  const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const STEPS = 32;
  const colourOf = (q) => {
    const t = Math.round(Math.min(1, Math.max(0, (q - lo) / (hi - lo))) * STEPS) / STEPS;
    const pos = t * (RAMP.length - 1), i = Math.min(RAMP.length - 2, Math.floor(pos)), f = pos - i;
    const [a, b] = [hex(RAMP[i]), hex(RAMP[i + 1])];
    return '#' + a.map((v, j) => Math.round(v + (b[j] - v) * f).toString(16).padStart(2, '0')).join('');
  };

  // One path per colour step; rings snapped to a quarter pixel with repeats dropped.
  const byColour = new Map();
  for (const f of features) {
    const q = f.properties.quality_index;
    if (q == null || !Number.isFinite(q)) continue;
    const colour = colourOf(q);
    let d = byColour.get(colour) ?? '';
    eachRing(f.geometry, (r) => {
      let last = '', pts = 0, s = '';
      for (const c of r) {
        const [x, y] = px(c).map((v) => Math.round(v * 4) / 4);
        const key = `${x},${y}`;
        if (key === last) continue;
        s += (pts ? 'L' : 'M') + key;
        last = key; pts++;
      }
      if (pts >= 3) d += s + 'Z';
    });
    byColour.set(colour, d);
  }
  return [...byColour].map(([c, d]) =>
    `    <path d="${d}" fill="${c}" stroke="${c}" stroke-width="0.6" stroke-linejoin="round"/>`).join('\n');
}

/** What a site covers: its areas drawn, and how many areas and regions they are. */
const cover = (features, locale) => ({
  map: drawMap(features.filter((f) => f.geometry)),
  areas: features.length.toLocaleString(locale).replace(/\u00a0/g, '\u2009'),
  regions: new Set(features.map((f) => f.properties.city).filter(Boolean)).size,
});
const FONT = "Inter, 'Segoe UI', system-ui, sans-serif";

// The ramp again, as the legend under the headline figures.
const rampStops = RAMP.map((c, i) => `<stop offset="${(i / (RAMP.length - 1)).toFixed(3)}" stop-color="${c}"/>`).join('');

const stat = (x, value, label) =>
  `  <text x="${x}" y="432" font-family="${FONT}" font-weight="700" font-size="40" fill="#f8fafc">${value}</text>\n` +
  `  <text x="${x}" y="462" font-family="${FONT}" font-weight="500" font-size="19" fill="#94a3b8">${label}</text>`;

const card = (c) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="${W}" y2="${H}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#0b1a30"/>
      <stop offset="1" stop-color="#060e1c"/>
    </linearGradient>
    <radialGradient id="glow" cx="910" cy="320" r="420" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#0c93e7" stop-opacity="0.22"/>
      <stop offset="1" stop-color="#0c93e7" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="ramp" x1="72" y1="0" x2="344" y2="0" gradientUnits="userSpaceOnUse">${rampStops}</linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <rect width="${W}" height="${H}" fill="url(#glow)"/>

  <g>
${c.map}
  </g>

  <text x="72" y="118" font-family="${FONT}" font-weight="800" font-size="46" letter-spacing="-1"><tspan fill="#ffffff">${c.logo[0]}</tspan><tspan fill="#36adf6">${c.logo[1]}</tspan></text>

  <text font-family="${FONT}" font-weight="700" font-size="58" letter-spacing="-1.5" fill="#ffffff">
    <tspan x="72" y="228">${c.headline[0]}</tspan>
    <tspan x="72" y="296">${c.headline[1]}</tspan>
  </text>
  <text x="72" y="346" font-family="${FONT}" font-weight="500" font-size="23" fill="#cbd5e1">${c.line}</text>

${stat(72, c.areas, c.labels[0])}
${stat(290, c.layers, c.labels[1])}
${stat(470, c.regions, c.labels[2])}

  <text x="72" y="522" font-family="${FONT}" font-weight="600" font-size="16" letter-spacing="1.5" fill="#94a3b8">${c.index}</text>
  <rect x="72" y="536" width="272" height="10" rx="5" fill="url(#ramp)"/>
  <text x="72" y="570" font-family="${FONT}" font-weight="500" font-size="15" fill="#64748b">${c.worse}</text>
  <text x="344" y="570" font-family="${FONT}" font-weight="500" font-size="15" fill="#64748b" text-anchor="end">${c.better}</text>
</svg>
`;

const CARDS = {
  'og-image.png': {
    logo: ['naapurustot', '.fi'], headline: ['Löydä paras', 'asuinalue kartalta'],
    line: 'Hinnat, palvelut, koulut, turvallisuus – koko Suomi', layers: '80+', ...cover(fi, 'fi-FI'),
    labels: ['aluetta', 'karttatasoa', 'seutua'], index: 'LAATUINDEKSI', worse: 'heikompi', better: 'parempi',
  },
  'og-image-global.png': {
    logo: ['kindof', '.place'], headline: ['Find the best', 'place to live'],
    line: 'Prices, services and safety, area by area', layers: '100+', ...cover(everywhere, 'en-GB'),
    labels: ['areas', 'map layers', 'regions'], index: 'QUALITY INDEX', worse: 'lower', better: 'higher',
  },
};

for (const [file, c] of Object.entries(CARDS)) {
  const svg = card(c);
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: W }, font: { loadSystemFonts: true, defaultFontFamily: 'Inter' } }).render().asPng();
  writeFileSync(join(ROOT, 'public', file), png);
  console.log(`${file}: svg ${(svg.length / 1024).toFixed(0)} kB, png ${(png.length / 1024).toFixed(0)} kB`);
}
