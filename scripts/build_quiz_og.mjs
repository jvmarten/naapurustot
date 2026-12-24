#!/usr/bin/env node
/**
 * The quiz's social cards (public/og-quiz-{fi,en,sv}.png, 1200×630): its name, its
 * invitation and Finland's seutukunnat with four of them lettered like a question's
 * options. The regions are the map's own outlines; the letters answer nothing.
 *
 * Run by hand when the wording or the look changes: node scripts/build_quiz_og.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { feature } from 'topojson-client';
import { Resvg } from '@resvg/resvg-js';

const ROOT = resolve(import.meta.dirname, '..');
const W = 1200, H = 630;
const TEXT = {
  fi: { lines: ['Kuinka hyvin', 'tunnet Suomen?'], sub: 'Yhdeksän kysymystä · uusi visa joka päivä' },
  en: { lines: ['How well do you', 'know Finland?'], sub: 'Nine questions · a new quiz every day' },
  sv: { lines: ['Hur väl känner', 'du Finland?'], sub: 'Nio frågor · ett nytt quiz varje dag' },
};
const PICKED = { rovaniemi: ['A', '#0c93e7'], oulu: ['B', '#f59e0b'], tampere: ['C', '#22c55e'], joensuu: ['D', '#e11d48'] };

const topo = JSON.parse(readFileSync(join(ROOT, 'src', 'data', 'seutukunnat.topojson'), 'utf-8'));
const feats = feature(topo, topo.objects.seutukunnat).features;
const merc = ([lon, lat]) => [lon * Math.PI / 180, Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360))];
const ringsOf = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map((p) => p[0].map(merc));
const shapes = feats.map((f) => ({ id: f.properties.region, rings: ringsOf(f.geometry) }));
const missing = Object.keys(PICKED).filter((id) => !shapes.some((s) => s.id === id));
if (missing.length) throw new Error(`no such region: ${missing}`);
const pts = shapes.flatMap((s) => s.rings.flat());
const span = (i) => pts.reduce(([a, b], p) => [Math.min(a, p[i]), Math.max(b, p[i])], [Infinity, -Infinity]);
const [x0, x1] = span(0), [y0, y1] = span(1);
const BOX = { x: 760, y: 30, w: 400, h: 570 };
const k = Math.min(BOX.w / (x1 - x0), BOX.h / (y1 - y0));
const ox = BOX.x + (BOX.w - (x1 - x0) * k) / 2;
const px = ([x, y]) => [(ox + (x - x0) * k).toFixed(1), (BOX.y + (y1 - y) * k).toFixed(1)];
const FONT = 'Inter, system-ui, sans-serif';

const paths = shapes.map((s) => {
  const fill = PICKED[s.id]?.[1] ?? '#1e3a5f';
  return `<path d="${s.rings.map((r) => `M${r.map((p) => px(p).join(',')).join('L')}Z`).join('')}" fill="${fill}" stroke="#0b1a30" stroke-width="1.2"/>`;
}).join('\n');
const badges = Object.entries(PICKED).map(([id, [letter]]) => {
  const ring = shapes.find((s) => s.id === id).rings.reduce((a, b) => (b.length > a.length ? b : a)).map((p) => px(p).map(Number));
  const mid = (i) => (Math.min(...ring.map((p) => p[i])) + Math.max(...ring.map((p) => p[i]))) / 2;
  const [x, y] = [mid(0), mid(1)];
  return `<circle cx="${x}" cy="${y}" r="21" fill="#fff"/><text x="${x}" y="${y + 9}" text-anchor="middle" font-family="${FONT}" font-weight="800" font-size="25" fill="#0b1a30">${letter}</text>`;
}).join('\n');
const squares = ['#22c55e', '#22c55e', '#facc15', '#22c55e', '#334155', '#22c55e', '#facc15', '#22c55e', '#22c55e']
  .map((c, i) => `<rect x="${72 + i * 52}" y="470" width="42" height="42" rx="8" fill="${c}"/>`).join('');

for (const [lang, t] of Object.entries(TEXT)) {
  // English and Swedish are kindofplace.com's.
  const logo = lang === 'fi' ? ['naapurustot', '.fi'] : ['kindof', '.place'];
  const title = JSON.parse(readFileSync(join(ROOT, 'src', 'quiz', 'locales', `${lang}.json`), 'utf-8')).title;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
<rect width="${W}" height="${H}" fill="#0b1a30"/>
${paths}
${badges}
<text x="72" y="108" font-family="${FONT}" font-weight="800" font-size="34"><tspan fill="#fff">${logo[0]}</tspan><tspan fill="#36adf6">${logo[1]}</tspan></text>
<text x="72" y="196" font-family="${FONT}" font-weight="700" font-size="36" fill="#36adf6">${title}</text>
<text font-family="${FONT}" font-weight="800" font-size="76" letter-spacing="-2" fill="#fff"><tspan x="72" y="292">${t.lines[0]}</tspan><tspan x="72" y="378">${t.lines[1]}</tspan></text>
<text x="72" y="432" font-family="${FONT}" font-weight="500" font-size="28" fill="#cbd5e1">${t.sub}</text>
${squares}
</svg>`;
  const png = new Resvg(svg, { font: { loadSystemFonts: true, defaultFontFamily: 'Inter' } }).render().asPng();
  writeFileSync(join(ROOT, 'public', `og-quiz-${lang}.png`), png);
  console.log(`og-quiz-${lang}.png ${(png.length / 1024).toFixed(0)} kB`);
}
