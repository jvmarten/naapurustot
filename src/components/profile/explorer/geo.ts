/** Small geometry helpers for the area explorer (lon/lat, metres). Pure and unit-tested. */
import type { Geometry, Polygon, MultiPolygon, Position } from 'geojson';
import { inArea } from '../../../utils/servicePoints';

export type LngLat = [number, number];

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres. */
export function distanceM([x1, y1]: LngLat, [x2, y2]: LngLat): number {
  const a = Math.sin(rad(y2 - y1) / 2) ** 2 + Math.cos(rad(y1)) * Math.cos(rad(y2)) * Math.sin(rad(x2 - x1) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** A circle of `r` metres around `c` as a polygon ring (for drawing a radius). */
export function circle(c: LngLat, r: number, n = 72): Polygon {
  const ring: Position[] = [];
  const dLat = r / 111320, dLon = r / (111320 * Math.cos(rad(c[1])));
  for (let i = 0; i <= n; i++) {
    const t = (2 * Math.PI * i) / n;
    ring.push([c[0] + dLon * Math.cos(t), c[1] + dLat * Math.sin(t)]);
  }
  return { type: 'Polygon', coordinates: [ring] };
}

/** Lon/lat bbox of a circle of `r` metres around `c`. */
export function bboxAround(c: LngLat, r: number): [number, number, number, number] {
  const dLat = r / 111320, dLon = r / (111320 * Math.cos(rad(c[1])));
  return [c[0] - dLon, c[1] - dLat, c[0] + dLon, c[1] + dLat];
}

export function bboxOf(g: Polygon | MultiPolygon): [number, number, number, number] {
  const b: [number, number, number, number] = [180, 90, -180, -90];
  for (const poly of g.type === 'Polygon' ? [g.coordinates] : g.coordinates)
    for (const [x, y] of poly[0]) {
      if (x < b[0]) b[0] = x;
      if (y < b[1]) b[1] = y;
      if (x > b[2]) b[2] = x;
      if (y > b[3]) b[3] = y;
    }
  return b;
}

function ringArea(r: Position[]): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]);
  return Math.abs(a / 2);
}

/**
 * The area's "centre": the centroid of its largest part, or — when that falls outside
 * the area (a crescent, a bay) — the inside point of a 25 × 25 lattice nearest to it.
 * Always a point ON the area, which is what "measured from the area's centre" promises.
 */
export function centreOf(g: Polygon | MultiPolygon): LngLat {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  const ring = polys.reduce((best, p) => (ringArea(p[0]) > ringArea(best) ? p[0] : best), polys[0][0]);
  let cx = 0, cy = 0, a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    cx += (ring[j][0] + ring[i][0]) * f;
    cy += (ring[j][1] + ring[i][1]) * f;
    a += f;
  }
  const c: LngLat = a ? [cx / (3 * a), cy / (3 * a)] : [ring[0][0], ring[0][1]];
  if (inArea(c[0], c[1], g)) return c;
  const [w, s, e, n] = bboxOf(g);
  let best: LngLat = [ring[0][0], ring[0][1]], bd = Infinity;
  for (let i = 0; i <= 24; i++)
    for (let j = 0; j <= 24; j++) {
      const p: LngLat = [w + ((e - w) * i) / 24, s + ((n - s) * j) / 24];
      const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2;
      if (d < bd && inArea(p[0], p[1], g)) { bd = d; best = p; }
    }
  return best;
}

/** Web Mercator metres, for the WFS/WMS point queries. */
export function toMercator([lon, lat]: LngLat): [number, number] {
  return [(lon * Math.PI * R) / 180 * (6378137 / R), 6378137 * Math.log(Math.tan(Math.PI / 4 + rad(lat) / 2))];
}

const segsCross = (a: Position, b: Position, c: Position, d: Position) => {
  const o = (p: Position, q: Position, r: Position) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
};

/** Every line (outer rings and holes, or the line itself) of a polygon or line geometry. */
function linesOf(g: Geometry): Position[][] {
  switch (g.type) {
    case 'LineString': return [g.coordinates];
    case 'MultiLineString': case 'Polygon': return g.coordinates;
    case 'MultiPolygon': return g.coordinates.flat();
    case 'GeometryCollection': return g.geometries.flatMap(linesOf);
    default: return [];
  }
}

/**
 * Whether a plan or project geometry lies in or crosses the area: a vertex inside it, the
 * area's own vertex inside a plan polygon, or two edges crossing. Bbox-gated, so a region's
 * worth of planning features is checked in a few milliseconds.
 */
export function touchesArea(g: Geometry | null | undefined, area: Polygon | MultiPolygon, box = bboxOf(area)): boolean {
  if (!g) return false;
  const lines = linesOf(g);
  let w = 180, s = 90, e = -180, n = -90;
  for (const l of lines) for (const [x, y] of l) { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; }
  if (w > box[2] || e < box[0] || s > box[3] || n < box[1]) return false;
  if (lines.some((l) => l.some(([x, y]) => inArea(x, y, area)))) return true;
  const own = linesOf(area);
  if ((g.type === 'Polygon' || g.type === 'MultiPolygon') && own.some((l) => inArea(l[0][0], l[0][1], g))) return true;
  for (const l of lines) for (let i = 1; i < l.length; i++)
    for (const r of own) for (let j = 1; j < r.length; j++) if (segsCross(l[i - 1], l[i], r[j - 1], r[j])) return true;
  return false;
}
