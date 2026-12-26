/**
 * CF-12: derive a postal-code adjacency graph from region TopoJSON files.
 *
 * TopoJSON encodes shared borders as shared *arcs*: when two polygons abut,
 * the boundary between them is a single arc that both geometries reference
 * (one forwards, one as its bitwise-NOT reversal `~i`). So two postal codes
 * are neighbours iff they share at least one arc index. This is exact, needs
 * no geometry math, and is a byproduct of the topology geo2topo already built.
 *
 * The graph is keyed by `postinumeroalue` (the 5-digit postal code). Postal
 * codes are globally unique across regions, so a single flat object is safe
 * and we only ever record *within-region* neighbours (cross-region adjacency
 * would require a combined topology we deliberately don't ship — see CF-5).
 *
 * WATER GAPS. The areas' polygons stop at the shore, so an island shares no arc with
 * anything: Kulosaari (00570), joined to Sörnäinen and Herttoniemi by bridges, had no
 * neighbours at all. `addWaterNeighbours` therefore also links two areas that face each
 * other across a gap of at most WATER_GAP_M with no third area between them, and an area
 * still alone after that to its nearest facing one(s) within ISLAND_REACH_M.
 *
 * This module is imported by both scripts/build_region_data.mjs (so future
 * data builds re-emit the artifact) and the standalone CF-12 generator that
 * reads the already-committed TopoJSON without re-running build:data.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { feature } from 'topojson-client';

/** Two shores this close, with nothing in between, make neighbours. */
export const WATER_GAP_M = 400;
/** An area with no neighbour at all looks this far, and takes the nearest few it faces. */
export const ISLAND_REACH_M = 5000;
const ISLAND_NEAREST = 3;

/** Yield every (possibly negative) arc index in an arbitrarily-nested arc array. */
function* flattenArcs(arcs) {
  if (typeof arcs === 'number') {
    yield arcs;
    return;
  }
  for (const a of arcs) yield* flattenArcs(a);
}

/**
 * Build the postal-code adjacency map for a single parsed TopoJSON topology.
 * Mutates and returns `into` (a plain object pno -> Set<pno>) so a caller can
 * accumulate across many regions.
 */
export function accumulateAdjacencyFromTopology(topology, into = {}) {
  const geometries = geometriesOf(topology);
  const pnoOf = idReader(topology);

  const arcToPnos = arcOwners(geometries, pnoOf);

  for (const pnos of arcToPnos.values()) {
    if (pnos.size < 2) continue; // arc on a single polygon = outer coastline/hole
    const arr = [...pnos];
    for (const a of arr) for (const b of arr) if (a !== b) (into[a] ??= new Set()).add(b);
  }
  return into;
}

const geometriesOf = (topology) => topology.objects[Object.keys(topology.objects)[0]]?.geometries ?? [];

function idReader(topology) {

  // Region TopoJSONs store their properties once per file, column-major, leaving
  // each geometry with just a row index — so the area id has to be resolved
  // through that block. Reading `geom.properties.pno` directly would find nothing,
  // silently emit an EMPTY adjacency graph, and still be perfectly deterministic,
  // so the build:data idempotency gate would happily commit it. `pno` is the area
  // id in every country (Finnish postal code, Swedish DeSO); only Finnish features
  // also carry Paavo's `postinumeroalue`, kept as the fallback for older files.
  const columnar = topology.propertiesColumnar;
  const idKey = columnar && columnar.keys.includes('pno') ? 'pno' : 'postinumeroalue';
  const pnoColumn = columnar
    ? columnar.cols[columnar.keys.indexOf(idKey)]
    : null;
  const pnoOf = (geom) => (pnoColumn
    ? pnoColumn[geom.properties?.i]
    : geom.properties?.pno ?? geom.properties?.postinumeroalue);

  if (columnar && !pnoColumn) {
    throw new Error('adjacency: region TopoJSON has no pno/postinumeroalue column');
  }
  return pnoOf;
}

/** Arc index -> the set of areas that reference it. */
function arcOwners(geometries, pnoOf) {
  const owners = new Map();
  for (const geom of geometries) {
    const pno = pnoOf(geom);
    if (!pno) continue;
    for (const a of flattenArcs(geom.arcs ?? [])) {
      const idx = a < 0 ? ~a : a;
      if (!owners.has(idx)) owners.set(idx, new Set());
      owners.get(idx).add(pno);
    }
  }
  return owners;
}

const inRing = (x, y, ring) => {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const inArea = (x, y, a) => x >= a.box[0] && x <= a.box[2] && y >= a.box[1] && y <= a.box[3]
  && a.polys.some((rings) => rings.reduce((c, r) => (inRing(x, y, r) ? !c : c), false));

/** Nearest point on segment pq to (x, y), as [distance², px, py]. */
function toSegment(x, y, p, q) {
  const dx = q[0] - p[0], dy = q[1] - p[1];
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((x - p[0]) * dx + (y - p[1]) * dy) / l)) : 0;
  const px = p[0] + t * dx, py = p[1] + t * dy;
  return [(px - x) ** 2 + (py - y) ** 2, px, py];
}

/** The shortest line between two areas' shores (their unshared arcs), or null past `max` m. */
function gapBetween(a, b, max) {
  let best = max * max, line = null;
  for (const [from, to] of [[a, b], [b, a]]) {
    for (const s of from.shore) {
      if (Math.hypot(Math.max(to.box[0] - s.box[2], s.box[0] - to.box[2], 0), Math.max(to.box[1] - s.box[3], s.box[1] - to.box[3], 0)) ** 2 >= best) continue;
      for (const r of to.shore) {
        if (Math.hypot(Math.max(r.box[0] - s.box[2], s.box[0] - r.box[2], 0), Math.max(r.box[1] - s.box[3], s.box[1] - r.box[3], 0)) ** 2 >= best) continue;
        for (const [x, y] of s.pts) {
          for (let i = 1; i < r.pts.length; i++) {
            const [d, px, py] = toSegment(x, y, r.pts[i - 1], r.pts[i]);
            if (d < best) { best = d; line = [x, y, px, py]; }
          }
        }
      }
    }
  }
  return line && { d: Math.sqrt(best), line };
}

const boxOf = (pts) => pts.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]);

/** Link areas that face each other across water (see the header). Mutates and returns `into`. */
export function addWaterNeighbours(topology, into = {}) {
  const geometries = geometriesOf(topology);
  const pnoOf = idReader(topology);
  const owners = arcOwners(geometries, pnoOf);
  // Metres on a plane tangent to the region: fine over a few kilometres of water.
  const anyArc = topology.arcs?.length ? feature(topology, { type: 'LineString', arcs: [0] }).geometry.coordinates[0] : [0, 0];
  const kx = 111320 * Math.cos((anyArc[1] * Math.PI) / 180), ky = 110540;
  const flat = (pts) => pts.map(([x, y]) => [x * kx, y * ky]);

  const areas = [];
  for (const geom of geometries) {
    const pno = pnoOf(geom);
    if (!pno || !geom.arcs) continue;
    const g = feature(topology, geom).geometry;
    const polys = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map((rings) => rings.map(flat));
    const shore = [];
    for (const a of new Set(flattenArcs(geom.arcs))) {
      if (owners.get(a < 0 ? ~a : a).size > 1) continue;
      const pts = flat(feature(topology, { type: 'LineString', arcs: [a] }).geometry.coordinates);
      // Short runs, so the box test above can skip most of a long coastline.
      for (let i = 0; i < pts.length - 1; i += 16) {
        const run = pts.slice(i, i + 17);
        shore.push({ pts: run, box: boxOf(run) });
      }
    }
    areas.push({ pno, polys, shore, box: boxOf(polys.flat(2)) });
  }

  const faces = (a, b, [x0, y0, x1, y1]) => {
    const n = Math.max(4, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 25));
    for (let i = 1; i < n; i++) {
      const x = x0 + ((x1 - x0) * i) / n, y = y0 + ((y1 - y0) * i) / n;
      if (areas.some((c) => c !== a && c !== b && inArea(x, y, c))) return false;
    }
    return true;
  };
  const link = (a, b) => { (into[a.pno] ??= new Set()).add(b.pno); (into[b.pno] ??= new Set()).add(a.pno); };
  const near = (a, max) => areas
    .filter((b) => b !== a && !into[a.pno]?.has(b.pno)
      && b.box[0] <= a.box[2] + max && b.box[2] >= a.box[0] - max && b.box[1] <= a.box[3] + max && b.box[3] >= a.box[1] - max)
    .map((b) => ({ b, gap: gapBetween(a, b, max) }))
    .filter(({ b, gap }) => gap && faces(a, b, gap.line))
    .sort((p, q) => p.gap.d - q.gap.d || (p.b.pno < q.b.pno ? -1 : 1));

  for (const a of areas) for (const { b } of near(a, WATER_GAP_M)) link(a, b);
  for (const a of areas) if (!into[a.pno]?.size) for (const { b } of near(a, ISLAND_REACH_M).slice(0, ISLAND_NEAREST)) link(a, b);
  return into;
}

/**
 * Read every <region>.topojson in `dirs` and build the full adjacency
 * map. Returns a plain object pno -> sorted string[] with deterministically
 * sorted keys, so the committed artifact has a stable diff.
 */
export function buildAdjacencyFromRegions(...dirs) {
  const files = dirs.flatMap((dir) => readdirSync(dir)
    .filter((f) => f.endsWith('.topojson'))
    .sort()
    .map((f) => join(dir, f)));

  const acc = {};
  for (const file of files) {
    const topology = JSON.parse(readFileSync(file, 'utf-8'));
    accumulateAdjacencyFromTopology(topology, acc);
    addWaterNeighbours(topology, acc);
  }

  const out = {};
  for (const pno of Object.keys(acc).sort()) {
    out[pno] = [...acc[pno]].sort();
  }
  return out;
}

/**
 * The committed graph: every region's areas, plus the finer level's (public/data/fine).
 * An area that is in both levels lists its neighbours at both; readers keep the ones that
 * are among the areas they have loaded.
 */
export function buildAdjacency(rootDir) {
  const main = buildAdjacencyFromRegions(join(rootDir, 'src', 'data', 'regions'), join(rootDir, 'public', 'data', 'regions'));
  const fine = buildAdjacencyFromRegions(join(rootDir, 'public', 'data', 'fine'));
  return Object.fromEntries([...new Set([...Object.keys(main), ...Object.keys(fine)])].sort()
    .map((k) => [k, [...new Set([...(main[k] ?? []), ...(fine[k] ?? [])])].sort()]));
}
