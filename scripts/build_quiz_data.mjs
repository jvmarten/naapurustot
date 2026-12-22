#!/usr/bin/env node
/**
 * Build the neighbourhood quiz's two data assets (/visa/, src/quiz/).
 *
 *  - src/data/quiz_areas.json  — Finnish postal areas with ≥ MIN_POP residents and the
 *    handful of measured figures the question generator asks about, columnar.
 *    Beside them, `wide`: the same figures for the 69 seutukunnat and (`fi`) the country.
 *  - src/data/quiz_shapes.json — a simplified outline per area and per seutukunta, for the
 *    little map that shows where a question is. Fetched only when that map is on screen.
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
import { feature } from 'topojson-client';
import { encodeColumnar } from './lib/columnar.mjs';

const rootDir = resolve(import.meta.dirname, '..');
const geojsonPath = resolve(rootDir, 'public', 'data', 'metro_neighborhoods.geojson');
const areasOut = resolve(rootDir, 'src', 'data', 'quiz_areas.json');
const shapesOut = resolve(rootDir, 'src', 'data', 'quiz_shapes.json');
const aggregatesPath = resolve(rootDir, 'src', 'data', 'region_aggregates.json');
const outlinesPath = resolve(rootDir, 'src', 'data', 'seutukunnat.topojson');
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

/**
 * Figures asked about whole seutukunnat and all of Finland, read from
 * region_aggregates.json (built earlier in build:data) so the quiz states the number the
 * national map shows. Only figures whose aggregate means the same thing as the area's own:
 *  - price is left out (37 regions have a measured price for under 80 % of residents);
 *  - household size is left out (its aggregate is weighted by residents, not households);
 *  - canopy is left out (its aggregate is the average resident's area, not a share of land);
 *  - foreign-language speakers come from the municipal statistic: the postal figure is
 *    suppressed in small areas and sums to 7.8 % nationally against the published 11.4 %.
 *    Seutukunnat are whole municipalities, so here the municipal figure is exact.
 */
const WIDE_FIELDS = [
  ['income', 'hr_mtu'],
  ['age', 'he_kika'],
  ['unemp', 'unemployment_rate'],
  ['edu', 'higher_education_rate'],
  ['foreign', 'foreign_language_municipal_pct'],
  ['detached', 'detached_house_share'],
  ['owner', 'ownership_rate'],
  ['families', 'families_with_children_pct'],
  ['single', 'single_person_hh_pct'],
  ['pension', 'pensioner_share'],
  ['students', 'student_share'],
  ['water', 'water_proximity_m'],
  ['pop', 'he_vakiy'],
];
/** Counts, summed over every postal area (the under-300 ones too). */
const WIDE_COUNTS = [
  ['jobs', 'tp_tyopy'],
  ['restaurants', 'restaurant_count'],
  ['groceries', 'grocery_count'],
  ['schools', 'school_count'],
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

// ── seutukunnat and the whole country ────────────────────────────────────────

const aggregates = JSON.parse(readFileSync(aggregatesPath, 'utf-8'));

/** One wide record: aggregates as the map shows them, counts summed, a population-weighted centre. */
function wideRecord(agg, props) {
  const sum = (key) => {
    // A single unpublished area would make the sum an undercount stated as a total.
    if (!props.length || props.some((p) => typeof p[key] !== 'number')) return null;
    return props.reduce((s, p) => s + p[key], 0);
  };
  const rec = {};
  for (const [key, src] of WIDE_FIELDS) rec[key] = typeof agg?.[src] === 'number' ? agg[src] : null;
  for (const [key, src] of WIDE_COUNTS) rec[key] = sum(src);
  const m2 = sum('pinta_ala');
  rec.km2 = m2 === null ? null : Math.round(m2 / 1e6);
  rec.density = m2 && rec.pop !== null ? round(rec.pop / (m2 / 1e6), 1) : null;
  const placed = props.filter((p) => typeof p.lon === 'number' && typeof p.lat === 'number' && p.he_vakiy > 0);
  const w = placed.reduce((s, p) => s + p.he_vakiy, 0);
  rec.lon = round(placed.reduce((s, p) => s + p.lon * p.he_vakiy, 0) / w, 4);
  rec.lat = round(placed.reduce((s, p) => s + p.lat * p.he_vakiy, 0) / w, 4);
  return rec;
}

const allProps = geojson.features.map((f) => f.properties ?? {});
const wide = { fi: wideRecord(aggregates.national, allProps) };
for (const id of Object.keys(regions)) wide[id] = wideRecord(aggregates.regions[id], allProps.filter((p) => p.city === id));

const outlines = JSON.parse(readFileSync(outlinesPath, 'utf-8'));
for (const f of feature(outlines, outlines.objects.seutukunnat).features) {
  const id = f.properties.region;
  const s = regions[id] && encodeShape(f.geometry);
  if (s) sortedShapes[id] = s;
}
const shapeless = Object.keys(regions).filter((id) => !sortedShapes[id]);
if (shapeless.length) throw new Error(`quiz: no outline for ${shapeless.join(', ')}`);

writeFileSync(areasOut, JSON.stringify({ ...encodeColumnar(rows), regions, wide }) + '\n');
writeFileSync(shapesOut, JSON.stringify(sortedShapes) + '\n');
console.log(`quiz: ${rows.length} areas, ${Object.keys(regions).length} regions, ${Object.keys(sortedShapes).length} shapes`);
