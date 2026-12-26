/**
 * Everything the shadow layer (shadeLayer.ts) needs to know about the ground, fetched and
 * decoded off the main thread, one z14 map tile at a time:
 *
 *   buildings  footprints from the basemap's own vector tiles (OpenFreeMap / OSM), so nothing
 *              waits on Overpass; heights from heights.ts, the register's arriving a moment
 *              after the first drawing and replacing it
 *   terrain    Mapterhorn's elevation tiles (terrarium WebP, CORS `*`; national lidar models
 *              where they are open), z12 = ~9.5 m a pixel here
 *   trees      the capital region: HSY's measured canopy height, prebuilt tiles
 *              (scripts/fetch_canopy_tiles.py). The rest of Finland: Luke's multi-source
 *              forest inventory 2023 (`keskipituus`, mean tree height on forest land, 16 m
 *              cells), asked from its WMS with a greyscale style so a pixel is a height.
 *              Sweden: none yet
 *
 * The main thread posts the tiles it wants, nearest first; an unstarted job that is no longer
 * wanted is dropped. A source that fails is reported as failed, never as "nothing here".
 */
import { VectorTile, classifyRings } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import canopyRows from '../../../../data/canopy_tiles.json';
import buildings from '../../../../data/buildings_manifest.json';
import { buildWalls, parseRegister, type Footprint, type HeightCounts, type HeightPoint } from './heights';

export const Z = 14;
const N = 2 ** Z;
/** Terrain and tree-height samples across one tile. */
export const TERRAIN_PX = 128;
export const CANOPY_PX = 512;
/** Tree-height bytes per metre. */
export const CANOPY_PER_M = 5;

export type Kind = 'b' | 't' | 'c' | 'r';
export interface WantMsg { tiles: Array<[x: number, y: number, kinds: Kind[]]>; template: string; finnish: boolean }
export type TileMsg = { x: number; y: number; failed?: boolean } & (
  | { kind: 'b' | 'r'; walls?: Float32Array; roofs?: Float32Array; counts?: HeightCounts }
  | { kind: 't'; data?: Float32Array }
  | { kind: 'c'; data?: Uint8Array }
);

const BASE = import.meta.env.BASE_URL ?? '/';
const RYHTI = 'https://paikkatiedot.ymparisto.fi/geoserver/ryhti_building/ows?service=WFS&version=2.0.0&request=GetFeature'
  + '&typeNames=ryhti_building:open_building&outputFormat=csv&srsName=EPSG:4326&count=20000'
  + '&propertyName=point_location_geometry_data,number_of_storeys,volume,gross_floor_area,demolition_date&bbox=';
// 72 px across a tile is about one per 16 m cell: smoothed up from there, not from hard squares.
const LUKE = 'https://kartta.luke.fi/geoserver/MVMI/ows?service=WMS&version=1.1.1&request=GetMap&srs=EPSG:3857&format=image/png&width=72&height=72';
// Decimetres / 2 as grey, so the bytes mean the same as the HSY tiles' (0.2 m).
const LUKE_SLD = '<StyledLayerDescriptor version="1.0.0" xmlns="http://www.opengis.net/sld"><NamedLayer><Name>MVMI:keskipituus_1923</Name><UserStyle><FeatureTypeStyle><Rule><RasterSymbolizer><ColorMap>'
  + '<ColorMapEntry color="#000000" quantity="0"/><ColorMapEntry color="#FFFFFF" quantity="510"/></ColorMap></RasterSymbolizer></Rule></FeatureTypeStyle></UserStyle></NamedLayer></StyledLayerDescriptor>';

const lonOf = (x: number) => (x / N) * 360 - 180;
const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / N))) * 180) / Math.PI;
const toTile = (x: number, y: number) => (lon: number, lat: number): [number, number] =>
  [((lon + 180) / 360) * N - x, ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * N - y];

const get = async (u: string) => {
  const r = await fetch(u, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(String(r.status));
  return r;
};

/** A tile image as pixels, drawn at `px` × `px` (0 = its own size). */
async function pixels(u: string, px = 0): Promise<ImageData> {
  const bmp = await createImageBitmap(await (await get(u)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const ctx = new OffscreenCanvas(px || bmp.width, px || bmp.height).getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, ctx.canvas.width, ctx.canvas.height);
  return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
}

/** Small promise caches: what the same few tiles keep asking for. A failure is not kept. */
function cached<T>(max: number, load: (key: string) => Promise<T>) {
  const m = new Map<string, Promise<T>>();
  return (key: string) => {
    let p = m.get(key);
    if (!p) {
      p = load(key);
      m.set(key, p);
      p.catch(() => m.delete(key));
      if (m.size > max) m.delete(m.keys().next().value!);
    }
    return p;
  };
}

let template = '';
const footprints = cached(96, async (key) => {
  const [x, y] = key.split('/').map(Number);
  const buf = await (await get(template.replace('{z}', String(Z)).replace('{x}', String(x)).replace('{y}', String(y)))).arrayBuffer();
  const layer = new VectorTile(new Pbf(new Uint8Array(buf))).layers.building;
  const m2 = ((40075016.686 * Math.cos((latOf(y) * Math.PI) / 180)) / N) ** 2;
  const out: Footprint[] = [];
  for (let i = 0; i < (layer?.length ?? 0); i++) {
    const f = layer.feature(i);
    // An outline whose building:part pieces stand in for it.
    if (f.type !== 3 || f.properties.hide_3d) continue;
    const h = Number(f.properties.render_height);
    for (const poly of classifyRings(f.loadGeometry())) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, area = 0;
      const rings = poly.map((ring) => {
        const r = new Float32Array(ring.length * 2);
        ring.forEach((p, j) => { r[2 * j] = p.x / f.extent; r[2 * j + 1] = p.y / f.extent; });
        return r;
      });
      const o = rings[0];
      for (let j = 0; j < o.length; j += 2) {
        x0 = Math.min(x0, o[j]); x1 = Math.max(x1, o[j]); y0 = Math.min(y0, o[j + 1]); y1 = Math.max(y1, o[j + 1]);
        if (j) area += o[j - 2] * o[j + 1] - o[j] * o[j - 1];
      }
      out.push({ rings, box: [x0, y0, x1, y1], area: (Math.abs(area) / 2) * m2, tile: h > 0 && h !== 5 ? h : null });
    }
  }
  return out;
});

const cityModel = cached(2, async (path): Promise<Array<[number, number, number]>> => {
  const flat = (await (await get(BASE + path)).json()) as number[];
  const out: Array<[number, number, number]> = [];
  for (let i = 0; i < flat.length; i += 3) out.push([flat[i] / 1e6, flat[i + 1] / 1e6, flat[i + 2] / 10]);
  return out;
});

async function measuredIn(x: number, y: number): Promise<HeightPoint[]> {
  const w = lonOf(x), e = lonOf(x + 1), n = latOf(y), s = latOf(y + 1);
  const out: HeightPoint[] = [];
  const project = toTile(x, y);
  for (const { bbox: b, heights } of Object.values(buildings as Record<string, { bbox: number[]; heights: string }>)) {
    if (b[0] > e || b[2] < w || b[1] > n || b[3] < s) continue;
    // The model is an improvement on what else is known, so losing it costs only that.
    for (const [lon, lat, h] of await cityModel(heights).catch(() => [])) {
      const [px, py] = project(lon, lat);
      if (px > -0.1 && px < 1.1 && py > -0.1 && py < 1.1) out.push({ x: px, y: py, h });
    }
  }
  return out;
}

const terrain = cached(12, (key) => {
  const [x, y] = key.split('/');
  return pixels(`https://tiles.mapterhorn.com/12/${x}/${y}.webp`);
});

const hasHsy = (x: number, y: number) => ((canopyRows as unknown as Record<string, Array<[number, number]>>)[y] ?? []).some(([a, b]) => x >= a && x <= b);

async function canopy(x: number, y: number, finnish: boolean): Promise<Uint8Array> {
  const out = new Uint8Array(CANOPY_PX * CANOPY_PX);
  if (!finnish) return out;
  let img: ImageData;
  if (hasHsy(x, y)) img = await pixels(`${BASE}data/canopy_tiles/${x}_${y}.webp`);
  else {
    const half = 20037508.342789244, s = (2 * half) / N;
    const small = await pixels(`${LUKE}&bbox=${[x * s - half, half - (y + 1) * s, (x + 1) * s - half, half - y * s]}&sld_body=${encodeURIComponent(LUKE_SLD)}`);
    // White is "not forest land"; clear it before the 16 m cells are smoothed up to size.
    for (let i = 0; i < small.data.length; i += 4) {
      if (small.data[i] >= 250 || small.data[i + 3] < 255) small.data[i] = 0;
      small.data[i + 3] = 255;
    }
    const a = new OffscreenCanvas(small.width, small.height);
    a.getContext('2d')!.putImageData(small, 0, 0);
    const ctx = new OffscreenCanvas(CANOPY_PX, CANOPY_PX).getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(a, 0, 0, CANOPY_PX, CANOPY_PX);
    img = ctx.getImageData(0, 0, CANOPY_PX, CANOPY_PX);
  }
  for (let i = 0; i < out.length; i++) out[i] = img.data[4 * i];
  return out;
}

const post = (m: TileMsg, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

async function run(x: number, y: number, kind: Kind, finnish: boolean): Promise<void> {
  try {
    if (kind === 'b' || kind === 'r') {
      const [fs, measured] = await Promise.all([footprints(`${x}/${y}`), measuredIn(x, y)]);
      let register: HeightPoint[] = [];
      if (kind === 'r') {
        // A little past the tile, for a building standing on its edge.
        const m = 0.05;
        register = parseRegister(await (await get(`${RYHTI}${latOf(y + 1 + m)},${lonOf(x - m)},${latOf(y - m)},${lonOf(x + 1 + m)},urn:ogc:def:crs:EPSG::4326`)).text(), toTile(x, y));
      }
      const { walls, roofs, counts } = buildWalls(fs, measured, register);
      post({ x, y, kind, walls, roofs, counts }, [walls.buffer, roofs.buffer]);
    } else if (kind === 't') {
      const img = await terrain(`${x >> 2}/${y >> 2}`);
      const k = img.width / 4 / TERRAIN_PX;
      const data = new Float32Array(TERRAIN_PX * TERRAIN_PX);
      for (let j = 0; j < TERRAIN_PX; j++) {
        for (let i = 0; i < TERRAIN_PX; i++) {
          const o = 4 * ((((y & 3) * TERRAIN_PX + j) * k) * img.width + ((x & 3) * TERRAIN_PX + i) * k);
          data[j * TERRAIN_PX + i] = img.data[o] * 256 + img.data[o + 1] + img.data[o + 2] / 256 - 32768;
        }
      }
      post({ x, y, kind, data }, [data.buffer]);
    } else {
      const data = await canopy(x, y, finnish);
      post({ x, y, kind, data }, [data.buffer]);
    }
  } catch {
    post({ x, y, kind, failed: true });
  }
}

type Job = [x: number, y: number, kind: Kind, finnish: boolean];
let queue: Job[] = [];
const started = new Set<string>();
const MAX_JOBS = 10;
const pump = () => {
  while (started.size < MAX_JOBS && queue.length) {
    const job = queue.shift()!;
    const id = job.slice(0, 3).join();
    if (started.has(id)) continue;
    started.add(id);
    void run(...job).finally(() => { started.delete(id); pump(); });
  }
};

self.onmessage = (e: MessageEvent<WantMsg>) => {
  if (e.origin && e.origin !== self.origin) return; // a worker's own page sends ''
  template = e.data.template;
  const { tiles, finnish } = e.data;
  // Buildings and ground for every tile first, then what refines them.
  queue = (['b', 't', 'c', 'r'] as const).flatMap((k) => tiles.filter((t) => t[2].includes(k)).map(([x, y]): Job => [x, y, k, finnish]));
  pump();
};
