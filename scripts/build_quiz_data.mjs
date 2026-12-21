#!/usr/bin/env node
/**
 * Build the neighbourhood quiz's two data assets (/visa/, src/quiz/).
 *
 *  - src/data/quiz_areas.json  — Finnish postal areas with ≥ MIN_POP residents and the
 *    handful of measured figures the question generator asks about, columnar.
 *  - src/data/quiz_shapes.json — a simplified outline per area, for the little map that
 *    shows where a question is. Fetched only when that map is on screen.
 *
 * Both come straight from public/data/metro_neighborhoods.geojson, the same input
 * build_region_data.mjs reads, so every number a question asks about is the measured
 * value the map shows. Neighbour estimates (`*_est`) are NEVER read: a quiz answer must
 * be a measurement. Deterministic (no clock, no randomness) for the build:data
 * idempotency gate — questions are drawn at runtime, not here.
 *
 * Usage: node scripts/build_quiz_data.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { encodeColumnar } from './lib/columnar.mjs';

const rootDir = resolve(import.meta.dirname, '..');
const geojsonPath = resolve(rootDir, 'public', 'data', 'metro_neighborhoods.geojson');
const areasOut = resolve(rootDir, 'src', 'data', 'quiz_areas.json');
const shapesOut = resolve(rootDir, 'src', 'data', 'quiz_shapes.json');
const muniSvPath = resolve(rootDir, 'scripts', 'fi_municipality_names_sv.json');
const localePath = (lang) => resolve(rootDir, 'src', 'locales', `${lang}.json`);

/** Statistics Finland's Swedish municipality names (scripts/fetch_fi_municipality_names.mjs). */
const muniSv = JSON.parse(readFileSync(muniSvPath, 'utf-8')).names;
/** Region names in the site's three languages, from the map's own locale files. */
const locales = Object.fromEntries(['fi', 'en', 'sv'].map((l) => [l, JSON.parse(readFileSync(localePath(l), 'utf-8'))]));

/** Areas this small are mostly Paavo-suppressed and nobody has heard of them. */
const MIN_POP = 300;

/**
 * quiz key ← GeoJSON property, with the decimals kept. Only figures measured for the
 * area itself: layers that spread a municipal value over its postal codes (`is_proxy`
 * in data_sources.json — rent, building age, election results) would make a "which
 * area" question answer with a municipality's number. The tax rate IS a municipal
 * figure, and the generator only ever asks it about municipalities.
 */
const FIELDS = [
  ['pop', 'he_vakiy', 0],
  ['age', 'he_kika', 0],
  ['income', 'hr_mtu', 0],
  ['price', 'property_price_sqm', 0],
  ['unemp', 'unemployment_rate', 1],
  ['edu', 'higher_education_rate', 1],
  ['foreign', 'foreign_language_pct', 1],
  ['canopy', 'tree_canopy_pct', 1],
  ['detached', 'detached_house_share', 1],
  ['owner', 'ownership_rate', 1],
  ['families', 'families_with_children_pct', 1],
  ['single', 'single_person_hh_pct', 1],
  ['pension', 'pensioner_share', 1],
  ['restaurants', 'restaurant_count', 0],
  ['groceries', 'grocery_count', 0],
  ['jobs', 'tp_tyopy', 0],
  ['tax', 'municipal_tax_rate', 2],
  ['schools', 'school_count', 0],
  ['daycares', 'daycare_count', 0],
  ['health', 'healthcare_count', 0],
  ['transit', 'transit_stop_density', 1],
  ['rental', 'rental_rate', 1],
  ['hhsize', 'avg_household_size', 2],
  ['students', 'student_share', 1],
  ['growth', 'population_change_pct', 1],
  ['density', 'population_density', 0],
  ['water', 'water_proximity_m', 0],
];

const round = (v, d) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const m = 10 ** d;
  return Math.round(v * m) / m;
};

// ── geometry ─────────────────────────────────────────────────────────────────

/** Douglas–Peucker on one ring, in degrees (lon scaled by cos(lat) for distance). */
function simplify(ring, tol, kx) {
  if (ring.length <= 4) return ring;
  const keep = new Uint8Array(ring.length);
  keep[0] = keep[ring.length - 1] = 1;
  const stack = [[0, ring.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = ring[a];
    const [bx, by] = ring[b];
    const dx = (bx - ax) * kx;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let best = -1;
    let bestD = tol * tol;
    for (let i = a + 1; i < b; i++) {
      const px = (ring[i][0] - ax) * kx;
      const py = ring[i][1] - ay;
      let d2;
      if (len2 === 0) d2 = px * px + py * py;
      else {
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
        const ex = px - t * dx;
        const ey = py - t * dy;
        d2 = ex * ex + ey * ey;
      }
      if (d2 > bestD) { bestD = d2; best = i; }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  return ring.filter((_, i) => keep[i]);
}

function ringArea(ring, kx) {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    s += (ring[j][0] - ring[i][0]) * kx * (ring[j][1] + ring[i][1]);
  }
  return Math.abs(s / 2);
}

const SCALE = 1e4; // ~11 m of latitude: plenty for a map that frames a whole area

/**
 * Outer rings only (a hole is invisible at this scale), islands under 2 % of the
 * largest part dropped, each ring simplified to ~1.2 % of the area's extent and
 * delta-encoded as integers: [x0, y0, dx1, dy1, …] at 1e-4°.
 */
function encodeShape(geometry) {
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  const outers = polys.map((p) => p[0]).filter((r) => r && r.length >= 4);
  if (!outers.length) return null;
  let minX = 180, minY = 90, maxX = -180, maxY = -90;
  for (const r of outers) for (const [x, y] of r) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const kx = Math.cos(((minY + maxY) / 2) * Math.PI / 180);
  const extent = Math.hypot((maxX - minX) * kx, maxY - minY);
  const tol = Math.max(0.00015, extent * 0.012);
  const areas = outers.map((r) => ringArea(r, kx));
  const biggest = Math.max(...areas);
  const out = [];
  outers.forEach((r, i) => {
    if (areas[i] < biggest * 0.02) return;
    const s = simplify(r, tol, kx);
    const enc = [];
    let px = 0, py = 0;
    for (const [x, y] of s) {
      const ix = Math.round(x * SCALE);
      const iy = Math.round(y * SCALE);
      if (enc.length && ix === px && iy === py) continue;
      enc.push(ix - px, iy - py);
      px = ix;
      py = iy;
    }
    if (enc.length >= 8) out.push(enc);
  });
  return out.length ? out : null;
}

// ── main ─────────────────────────────────────────────────────────────────────

const geojson = JSON.parse(readFileSync(geojsonPath, 'utf-8'));
const rows = [];
const shapes = {};
for (const f of geojson.features) {
  const p = f.properties ?? {};
  const pno = String(p.pno ?? p.postinumeroalue ?? '');
  if (!/^\d{5}$/.test(pno)) continue;
  if (!(typeof p.he_vakiy === 'number' && p.he_vakiy >= MIN_POP)) continue;
  if (typeof p.lon !== 'number' || typeof p.lat !== 'number' || !p.municipality || !p.nimi) continue;
  const row = {
    pno,
    name: p.nimi,
    name_sv: p.namn && p.namn !== p.nimi ? p.namn : null,
    muni: p.municipality,
    muni_sv: (p.kunta != null && muniSv[String(p.kunta).padStart(3, '0')]) || null,
    region: p.city ?? null,
    lon: round(p.lon, 4),
    lat: round(p.lat, 4),
    km2: round(typeof p.pinta_ala === 'number' ? p.pinta_ala / 1e6 : null, 2),
  };
  for (const [key, src, d] of FIELDS) row[key] = round(p[src], d);
  rows.push(row);
  if (f.geometry) {
    const s = encodeShape(f.geometry);
    if (s) shapes[pno] = s;
  }
}
rows.sort((a, b) => (a.pno < b.pno ? -1 : a.pno > b.pno ? 1 : 0));
const sortedShapes = Object.fromEntries(Object.keys(shapes).sort().map((k) => [k, shapes[k]]));

for (const r of rows) if (r.muni_sv === r.muni) r.muni_sv = null;

// region id → [fi, en, sv] — the quiz's region filter names regions the way the map does.
const regions = {};
for (const id of [...new Set(rows.map((r) => r.region).filter(Boolean))].sort()) {
  const names = ['fi', 'en', 'sv'].map((l) => locales[l][`city.${id}`]);
  if (names.some((n) => !n)) throw new Error(`quiz: region ${id} has no city.${id} name in every locale`);
  regions[id] = names;
}

writeFileSync(areasOut, JSON.stringify({ ...encodeColumnar(rows), regions }) + '\n');
writeFileSync(shapesOut, JSON.stringify(sortedShapes) + '\n');
console.log(`quiz: ${rows.length} areas, ${Object.keys(sortedShapes).length} shapes`);
