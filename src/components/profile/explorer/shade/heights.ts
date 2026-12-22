/**
 * How tall each building in a map tile is, for the Aurinko tab's shadows. Pure; the worker
 * (shadeWorker.ts) feeds it. Every footprint in the basemap's tiles casts a shadow, with the
 * best height there is for it, in this order:
 *
 *   measured  Helsinki's 3D city model (public/data/building_heights_helsinki.json)
 *   tagged    OpenStreetMap `height` / `building:levels`, as the tile's `render_height`
 *   register  storeys in the national building register (Syke, Ryhti `open_building`), times
 *             that building's own volume / floor area, plus ROOF_M. Against the 3,661 inner-city
 *             buildings the city model measures, the median error is 3 m and the bias ~0
 *             (a flat 3.2 m a storey: 6 m, all too low)
 *   assumed   no source knows it: SHED_M or DEFAULT_M. The panel counts these separately.
 *
 * OpenMapTiles writes `render_height` 5 where OSM has neither tag, so a 5 is read as unknown.
 */
export type HeightKind = 'measured' | 'tagged' | 'register' | 'assumed';
export type HeightCounts = Record<HeightKind, number>;
export const NO_COUNTS: HeightCounts = { measured: 0, tagged: 0, register: 0, assumed: 0 };

export const DEFAULT_M = 5;
export const SHED_M = 3;
/** Footprints under this (m²) are sheds and garages rather than houses. */
export const SHED_AREA_M2 = 45;
const STOREY_M = 3.2;
/** Roof and raised ground floor, which volume / floor area leaves out. */
const ROOF_M = 2;

/** A point with a height, in tile units (0…1 across the tile). */
export interface HeightPoint { x: number; y: number; h: number }

/** One footprint: rings in tile units, the outer first, each closed. */
export interface Footprint { rings: Float32Array[]; box: [number, number, number, number]; area: number; tile: number | null }

/** Storeys × this building's own storey height + roof, in metres; null without a storey count. */
export function registerHeight(storeys: number, volume: number, floorArea: number): number | null {
  if (!(storeys > 0)) return null;
  const each = volume > 0 && floorArea > 0 ? Math.min(6, Math.max(2.8, volume / floorArea)) : STOREY_M;
  return storeys * each + ROOF_M;
}

/** The register's CSV (one building per line) as points with a height. Demolished ones are left out. */
export function parseRegister(csv: string, project: (lon: number, lat: number) => [number, number]): HeightPoint[] {
  const lines = csv.split(/\r?\n/);
  const head = lines[0].split(',');
  const col = (n: string) => head.indexOf(n);
  const [st, vo, fa, de, pt] = ['number_of_storeys', 'volume', 'gross_floor_area', 'demolition_date', 'point_location_geometry_data'].map(col);
  if (st < 0 || pt < 0) throw new Error('register: unexpected columns');
  const out: HeightPoint[] = [];
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(',');
    if (c.length < head.length || c[de]) continue;
    const h = registerHeight(Number(c[st]), Number(c[vo]), Number(c[fa]));
    const m = /POINT \((\S+) (\S+)\)/.exec(c[pt]);
    if (h == null || !m) continue;
    const [x, y] = project(Number(m[1]), Number(m[2]));
    out.push({ x, y, h });
  }
  return out;
}

export function inRing(x: number, y: number, r: Float32Array): boolean {
  let c = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    if ((r[i + 1] > y) !== (r[j + 1] > y) && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) c = !c;
  }
  return c;
}

/** The upper median of the heights standing in a footprint: one merged block, several entries. */
function heightIn(f: Footprint, pts: HeightPoint[]): number | null {
  const [x0, y0, x1, y1] = f.box;
  const hs: number[] = [];
  for (const p of pts) if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 && inRing(p.x, p.y, f.rings[0])) hs.push(p.h);
  return hs.length ? hs.sort((a, b) => a - b)[hs.length >> 1] : null;
}

export function heightOf(f: Footprint, measured: HeightPoint[], register: HeightPoint[]): [number, HeightKind] {
  const m = heightIn(f, measured);
  if (m != null) return [m, 'measured'];
  if (f.tile != null) return [f.tile, 'tagged'];
  const r = heightIn(f, register);
  if (r != null) return [r, 'register'];
  return [f.area < SHED_AREA_M2 ? SHED_M : DEFAULT_M, 'assumed'];
}

/** Floats per wall: x0, y0, x1, y1 (tile units), the footprint's anchor x, y, and its height. */
export const WALL_FLOATS = 7;

/** Every wall of every footprint for the GPU, and how the heights are known (for footprints centred in this tile). */
export function buildWalls(fs: Footprint[], measured: HeightPoint[], register: HeightPoint[]): { walls: Float32Array; counts: HeightCounts } {
  let n = 0;
  for (const f of fs) for (const r of f.rings) n += r.length / 2 - 1;
  const walls = new Float32Array(n * WALL_FLOATS);
  const counts = { ...NO_COUNTS };
  let o = 0;
  for (const f of fs) {
    const [h, kind] = heightOf(f, measured, register);
    const ax = (f.box[0] + f.box[2]) / 2, ay = (f.box[1] + f.box[3]) / 2;
    if (ax >= 0 && ax < 1 && ay >= 0 && ay < 1) counts[kind]++;
    for (const r of f.rings) {
      for (let i = 0; i + 3 < r.length; i += 2) {
        walls.set([r[i], r[i + 1], r[i + 2], r[i + 3], ax, ay, h], o);
        o += WALL_FLOATS;
      }
    }
  }
  return { walls, counts };
}
