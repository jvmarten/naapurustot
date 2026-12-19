#!/usr/bin/env node
/**
 * Build the school-catchment asset the area panel lazy-fetches, from the committed
 * raw fetch (scripts/school_catchments_raw.json, fetch_school_catchments.py) and the
 * postal polygons in metro_neighborhoods.geojson. Network-free and deterministic —
 * runs inside build:data.
 *
 * Emits src/data/school_catchments.json:
 *   {
 *     fetched, sources,
 *     schools:   { id: [lon, lat] },
 *     districts: [{ c, g, k, n, lo?, up?, s?, y, geom }],   // fields documented below
 *     areas:     { pno: [[districtIndex, sharePct], ...] }   // biggest share first
 *   }
 *
 * `geom` is Douglas-Peucker simplified (~8 m) and rounded to 5 decimals — enough to
 * answer "which catchment is this address in" except within metres of a boundary,
 * which the panel says in words (the city's decision is final either way).
 *
 * `areas` answers the question for a postal area as a whole, which a catchment does
 * not respect: the share is the fraction of the postal polygon's area (a 40 m sample
 * lattice, coarser for big rural areas so each holds at most 20,000 samples) inside each district, per school year. Shares under 3 % are dropped as
 * boundary slivers. This is area, not residents — the panel names the districts in
 * order and asks for an address rather than printing the percentages as if they
 * said where children live.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RAW = resolve(ROOT, 'scripts', 'school_catchments_raw.json');
const GEOJSON = resolve(ROOT, 'public', 'data', 'metro_neighborhoods.geojson');
const OUT = resolve(ROOT, 'src', 'data', 'school_catchments.json');

const SIMPLIFY_M = 8;
const SAMPLE_M = 40;
const MIN_SHARE = 3;
const MAX_SAMPLES = 20_000;
/** Row groups in display order; the client holds the matching labels. */
const GROUPS = ['fi|lower', 'fi|upper', 'fi|both', 'sv|lower', 'sv|upper', 'sv|both'];
const M_PER_DEG_LAT = 111_320;

const raw = JSON.parse(readFileSync(RAW, 'utf-8'));

// ── geometry helpers ───────────────────────────────────────────────────────
const r5 = (v) => Math.round(v * 1e5) / 1e5;

function simplifyRing(ring, tolM) {
  const lat0 = ring[0][1];
  const kx = M_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180);
  const pts = ring.map(([x, y]) => [x * kx, y * M_PER_DEG_LAT]);
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  const tol2 = tolM * tolM;
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a];
    const [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let best = -1, bestD = tol2;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i];
      let d2;
      if (len2 === 0) d2 = (px - ax) ** 2 + (py - ay) ** 2;
      else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
        d2 = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2;
      }
      if (d2 > bestD) { bestD = d2; best = i; }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    if (!keep[i]) continue;
    const p = [r5(ring[i][0]), r5(ring[i][1])];
    const prev = out[out.length - 1];
    if (!prev || prev[0] !== p[0] || prev[1] !== p[1]) out.push(p);
  }
  return out.length >= 4 ? out : null;
}

function simplifyMulti(mp, tolM = SIMPLIFY_M) {
  const out = [];
  for (const poly of mp) {
    const outer = simplifyRing(poly[0], tolM);
    if (!outer) continue;
    const holes = poly.slice(1).map((h) => simplifyRing(h, tolM)).filter(Boolean);
    out.push([outer, ...holes]);
  }
  return out;
}

function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inMulti = (x, y, mp) => mp.some((poly) => inRing(x, y, poly[0]) && !poly.slice(1).some((h) => inRing(x, y, h)));

function bboxOf(mp) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const poly of mp) for (const [x, y] of poly[0]) {
    if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y;
  }
  return [a, b, c, d];
}
const overlaps = (p, q) => !(p[2] < q[0] || p[0] > q[2] || p[3] < q[1] || p[1] > q[3]);

// ── districts ──────────────────────────────────────────────────────────────
// Stable order: city, school year, language, level, name, id — independent of the
// API's paging order, so a refetch with unchanged content is byte-identical.
// Tampere's register names carry building and evacuation notes ("Kaarilan koulu,
// Hyhkyn koulutalo (vl 4-6 …)"): a koulupolku lists its schools by base name, once.
const baseSchool = (n) => n.split(',')[0].replace(/\s*\(.*$/, '').replace(/\s+-.*$/, '').trim();

const sorted = [...raw.districts].sort((p, q) =>
  `${p.city}|${p.start ?? ''}|${p.lang}|${p.level}|${p.name}|${p.id}`.localeCompare(
    `${q.city}|${q.start ?? ''}|${q.lang}|${q.level}|${q.name}|${q.id}`, 'fi'));

const districts = [];
const full = [];
for (const d of sorted) {
  const geom = simplifyMulti(d.geom);
  if (geom.length === 0) continue;
  // Compact, render-ready fields so the client does no grouping or date parsing:
  //   c city · g row group (GROUPS index: language × level, display order)
  //   k kind ('school' | 'area' | 'path') · n name · lo/up Turku's lower/upper schools
  //   s school ids · y first calendar year of the school year (null = undated, current)
  const out = { c: d.city, g: GROUPS.indexOf(`${d.lang}|${d.level}`), k: d.kind, n: d.name };
  if (out.g < 0) throw new Error(`unknown group ${d.lang}|${d.level}`);
  if (d.lower_name) out.lo = d.lower_name;
  if (d.upper_name) out.up = d.upper_name;
  if (d.schools.length) out.s = d.schools;
  out.y = d.start ? Number(d.start.slice(0, 4)) : null;
  if (d.start && !(d.start.endsWith('-08-01') && d.end === `${out.y + 1}-07-31`)) {
    throw new Error(`${d.id}: school year ${d.start}–${d.end} is not Aug 1 – Jul 31`);
  }
  out.geom = geom;
  districts.push(out);
  // Overlap is measured on a near-source geometry (1 m), not the shipped 8 m one.
  const fine = simplifyMulti(d.geom, 1);
  full.push({ geom: fine, bbox: bboxOf(fine) });
}

// Schools: [lon, lat] for the distance to an address, only where the district IS a
// school (Helsinki). A koulupolku instead carries its schools' names as `lo`.
const schools = {};
for (const d of districts) {
  if (d.k === 'path') {
    d.lo = [...new Set((d.s ?? []).map((id) => baseSchool(raw.schools[id]?.name_fi ?? '')).filter(Boolean))].join(', ');
    if (!d.lo) delete d.lo;
    delete d.s;
  } else if (d.k === 'school' && d.s) {
    d.s = d.s.filter((id) => raw.schools[id]?.lonlat);
    for (const id of d.s) schools[id] = raw.schools[id].lonlat.map(r5);
    if (!d.s.length) delete d.s;
  } else delete d.s;
}
const schoolsSorted = Object.fromEntries(Object.keys(schools).sort().map((k) => [k, schools[k]]));

// ── per postal area overlap ────────────────────────────────────────────────
const gj = JSON.parse(readFileSync(GEOJSON, 'utf-8'));
const areas = {};
const cityBox = bboxOf(full.flatMap((f) => f.geom));
for (const f of gj.features) {
  const g = f.geometry;
  if (!g) continue;
  const src = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : null;
  if (!src) continue;
  const bb = bboxOf(src);
  if (!overlaps(bb, cityBox)) continue;
  const cands = full.map((d, i) => (overlaps(bb, d.bbox) ? i : -1)).filter((i) => i >= 0);
  if (cands.length === 0) continue;
  // The point tests cost one pass over the ring per sample; at a 40 m lattice a
  // 2 m tolerance changes no sample's answer that matters and cuts vertices ~5×.
  const mp = simplifyMulti(src, 2);
  const lat0 = (bb[1] + bb[3]) / 2;
  const kx = M_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180);
  // 40 m, coarsened for big rural areas so no box holds more than MAX_SAMPLES
  // points: a whole-percent share needs ~10^4 samples, not 10^6.
  const boxM2 = (bb[2] - bb[0]) * kx * (bb[3] - bb[1]) * M_PER_DEG_LAT;
  const step = Math.max(SAMPLE_M, Math.sqrt(boxM2 / MAX_SAMPLES));
  const stepY = step / M_PER_DEG_LAT;
  const stepX = step / kx;
  let total = 0;
  const hits = new Map();
  for (let y = bb[1] + stepY / 2; y < bb[3]; y += stepY) {
    for (let x = bb[0] + stepX / 2; x < bb[2]; x += stepX) {
      // Which candidates' boxes hold this sample — cheap, and decides whether the
      // (expensive) postal test is needed for a hit at all. A sample outside every
      // district still counts toward the denominator, so it is tested only for that.
      const inBox = [];
      for (const i of cands) {
        const b = full[i].bbox;
        if (x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]) inBox.push(i);
      }
      if (!inMulti(x, y, mp)) continue;
      total++;
      for (const i of inBox) {
        if (inMulti(x, y, full[i].geom)) hits.set(i, (hits.get(i) ?? 0) + 1);
      }
    }
  }
  if (total === 0) continue;
  const list = [...hits.entries()]
    .map(([i, n]) => [i, Math.round((100 * n) / total)])
    .filter(([, s]) => s >= MIN_SHARE)
    .sort((p, q) => q[1] - p[1] || p[0] - q[0]);
  if (list.length) areas[String(f.properties.postinumeroalue ?? f.properties.pno)] = list;
}
const areasSorted = Object.fromEntries(Object.keys(areas).sort().map((k) => [k, areas[k]]));

const out = { fetched: raw.fetched, sources: raw.sources, schools: schoolsSorted, districts, areas: areasSorted };
writeFileSync(OUT, JSON.stringify(out) + '\n');
const kb = (Buffer.byteLength(JSON.stringify(out)) / 1024).toFixed(0);
console.log(`school_catchments.json: ${districts.length} districts, ${Object.keys(schoolsSorted).length} schools, ${Object.keys(areasSorted).length} postal areas, ${kb} kB`);
