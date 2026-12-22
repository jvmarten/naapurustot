/**
 * The Aurinko tab's shadows, drawn on the GPU as a MapLibre custom layer.
 *
 * Nothing is recomputed when the clock moves: every wall sits in a vertex buffer, the ground
 * and the treetops in two textures, and the sun is a uniform. A scrub, a pan or a zoom is one
 * more frame of the same draw calls, so the shade tracks the pointer and the camera.
 *
 * Three steps a frame, the first two into offscreen textures (`prerender`):
 *
 *   1. mask    R: how high the shade reaches above each spot. A wall of height h throws a quad
 *                 that starts at the roof line and sinks by tan(altitude) a metre; the highest
 *                 one wins (blend MAX), so overlaps never add up and duplicates are harmless.
 *              G, B: the roof above each spot (sum of height × winding, and of winding), from a
 *                 triangle fan per ring; signed areas cancel outside the outline and in
 *                 courtyards, so nothing is triangulated.
 *   2. relief  one coarse pass that walks from each spot towards the sun through the tree
 *              heights (near) and the terrain (far) and asks whether anything stands above the ray.
 *   3. draw    a spot is in shade where the shade reaches above what is there: the ground,
 *              or the roof. So a roof is lit unless something taller shades it, and a shadow
 *              shortens uphill and lengthens downhill.
 *
 * Heights are metres above `zref` (the ground where the layer was opened), which keeps them
 * small enough for half floats. Both textures hold an 8 × 8 window of z14 tiles addressed by
 * tile number modulo 8 (GL_REPEAT), so a pan uploads only the tiles that are new.
 */
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MaplibreMap } from 'maplibre-gl';
import { NO_COUNTS, ROOF_FLOATS, WALL_FLOATS, type HeightCounts } from './heights';
import type { Kind, TileMsg, WantMsg } from './shadeWorker';

const Z = 14, N = 2 ** Z;
/** Mercator 0..1. Here and not from /live/'s shadows.ts, which would split that file into a shared chunk. */
function mercator(lon: number, lat: number): [number, number] {
  const s = Math.sin((lat * Math.PI) / 180);
  return [(lon + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
}
const TERRAIN_PX = 128, CANOPY_PX = 512;
/** Tiles across the texture window. */
export const WINDOW = 8;
/** Casters this far outside the view are still drawn into it (m). */
const PAD_M = 700;
/** The offscreen pictures reach this much past the screen: a leaning wall's foot can be outside it. */
const OVER = 1.12;
/** Longest shadow drawn (m). */
const MAX_LEN_M = 4000;
/** Under this altitude shadows grow without end; the ground fades to all shade instead. */
const LOW_SUN = 0.8;
/** Tile records kept (walls on the GPU, ground and trees in memory). */
const KEEP = 80;
const KINDS: Kind[] = ['b', 't', 'c', 'r'];

export interface ShadeState {
  counts: HeightCounts;
  /** Something is still on its way. */
  loading: boolean;
  /** Sources that did not answer for some tile in view. */
  failed: Kind[];
  /** The browser cannot draw it (no WebGL2 float targets). */
  unsupported?: boolean;
}

/** The tiles a view needs: its box and a margin, at most WINDOW across, around its centre. */
export function tileRect(west: number, south: number, east: number, north: number, lon: number, lat: number): [x0: number, y0: number, x1: number, y1: number] {
  const pad = (PAD_M / (40075016.686 * Math.cos((lat * Math.PI) / 180))) * N;
  const [ax, ay] = mercator(west, north), [bx, by] = mercator(east, south), [cx, cy] = mercator(lon, lat);
  const fit = (lo: number, hi: number, c: number): [number, number] => {
    const a = Math.floor(lo * N - pad), b = Math.floor(hi * N + pad);
    if (b - a < WINDOW) return [a, b];
    const s = Math.max(a, Math.min(b - WINDOW + 1, Math.round(c * N - WINDOW / 2)));
    return [s, s + WINDOW - 1];
  };
  const [x0, x1] = fit(ax, bx, cx), [y0, y1] = fit(ay, by, cy);
  return [x0, y0, x1, y1];
}

/** Clip-space matrix for positions in tiles from tile (x0, y0), from the map's mercator one. */
export function tileMatrix(m: ArrayLike<number>, x0: number, y0: number): Float32Array {
  const out = new Float32Array(16);
  for (let i = 0; i < 4; i++) {
    out[i] = m[i] / N;
    out[4 + i] = m[4 + i] / N;
    out[8 + i] = m[8 + i];
    out[12 + i] = (m[i] * x0 + m[4 + i] * y0) / N + m[12 + i];
  }
  return out;
}

/** The same view, OVER times wider. */
function wider(m: Float32Array): Float32Array {
  return m.map((v, i) => (i % 4 < 2 ? v / OVER : v));
}

/** Attribute sizes of the two buffers: x0 y0 x1 y1 / anchor / height, and x y / anchor / height. */
const WALLS_IN = [4, 2, 1], ROOFS_IN = [2, 2, 1];

const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform mat4 uMat;
uniform vec2 uWin;    // this window's first tile, modulo ${WINDOW}
uniform sampler2D uTerrain;
uniform float uFlat;  // 1 = no terrain: everything stands on 0
uniform vec2 uSun;    // unit vector towards the sun, y south
uniform float uTan;   // tan(altitude)
uniform float uPerM;  // tiles per metre
float ground(vec2 p) { return uFlat > 0.5 ? 0.0 : textureLod(uTerrain, (uWin + p) / ${WINDOW}.0, 0.0).r; }
`;
const WALL_IN = `
layout(location=0) in vec4 aWall;
layout(location=1) in vec2 aAnchor;
layout(location=2) in float aHeight;
uniform vec2 uTile;`;

const CAST_VS = `${HEAD}${WALL_IN}
uniform float uZmin;
out float vZ;
void main() {
  int i = gl_VertexID;
  bool end = i == 1 || i == 2 || i == 4, far = i == 2 || i == 4 || i == 5;
  float top = ground(uTile + aAnchor) + aHeight;
  float len = clamp((top - uZmin) / uTan, 0.0, ${MAX_LEN_M}.0);
  vec2 p = uTile + (end ? aWall.zw : aWall.xy);
  vZ = top;
  if (far) { p -= uSun * len * uPerM; vZ = top - len * uTan; }
  gl_Position = uMat * vec4(p, 0.0, 1.0);
}`;
const CAST_FS = `#version 300 es
precision highp float;
in float vZ;
out vec4 o;
void main() { o = vec4(vZ, 0.0, 0.0, 0.0); }`;

const ROOF_VS = `${HEAD}${WALL_IN}
out vec2 vP;
flat out float vRoof;
void main() {
  vec2 p = gl_VertexID == 0 ? aAnchor : gl_VertexID == 1 ? aWall.xy : aWall.zw;
  vP = p;
  vRoof = ground(uTile + aAnchor) + aHeight;
  gl_Position = uMat * vec4(uTile + p, 0.0, 1.0);
}`;
// The tiles repeat a strip of their neighbours: past the edge a roof would be summed twice.
const ROOF_FS = `#version 300 es
precision highp float;
in vec2 vP;
flat in float vRoof;
out vec4 o;
void main() {
  if (vP.x < 0.0 || vP.y < 0.0 || vP.x >= 1.0 || vP.y >= 1.0) discard;
  float s = gl_FrontFacing ? 1.0 : -1.0;
  o = vec4(0.0, s * vRoof, s, 0.0);
}`;

const AREA_VS = `${HEAD}
uniform vec2 uSize;   // the window, in tiles
out vec2 vP;
void main() {
  vP = vec2(gl_VertexID & 1, gl_VertexID >> 1) * uSize;
  gl_Position = uMat * vec4(vP, 0.0, 1.0);
}`;
const AREA_FS = `${HEAD}
uniform vec2 uSize;
uniform sampler2D uMask;
in vec2 vP;
out vec4 o;
// What stands at p: the roof there, or the ground.
float surface(vec4 m, float g) { return abs(m.b) > 0.5 ? m.g / m.b : g; }
`;
const RELIEF_FS = `${AREA_FS}
uniform sampler2D uCanopy;
uniform vec2 uPx;     // one over this pass's size
float tree(vec2 p) { return textureLod(uCanopy, (uWin + p) / ${WINDOW}.0, 0.0).r * 51.0; }
bool outside(vec2 p) { return p.x < 0.0 || p.y < 0.0 || p.x > uSize.x || p.y > uSize.y; }
void main() {
  vec4 m = texture(uMask, gl_FragCoord.xy * uPx);
  float z = surface(m, ground(vP)), over = -1.0;
  // Trees: 40 m at most, so only the near stretch of the ray can meet one.
  float stride = min(40.0 / uTan, 420.0) / 64.0;
  for (int i = 0; i < 64; i++) {
    float s = float(i) * stride;
    vec2 q = vP + uSun * s * uPerM;
    if (outside(q)) break;
    float t = tree(q);
    if (t > 1.0) over = max(over, ground(q) + t - z - s * uTan);
    if (over > 1.0) break;
  }
  // Terrain: longer and longer steps, out to the window's edge.
  if (uFlat < 0.5) {
    float s = 25.0;
    for (int i = 0; i < 48 && over < 1.0; i++) {
      vec2 q = vP + uSun * s * uPerM;
      if (outside(q)) break;
      over = max(over, ground(q) - z - s * uTan - 0.5);
      s *= 1.11;
    }
  }
  o = vec4(smoothstep(0.0, 1.0, over));
}`;
// What the ground pass and the buildings share: reading the offscreen pictures at a place.
const LOOK = `
uniform mat4 uGround; // the offscreen pictures' own matrix
uniform sampler2D uRelief;
uniform vec2 uPx;
uniform float uAll;   // 1 = the sun is down: all shade
uniform vec4 uTone;   // premultiplied by nothing: rgb, opacity
vec2 look(vec2 p) { vec4 c = uGround * vec4(p, 0.0, 1.0); return c.xy / c.w * 0.5 + 0.5; }
`;
const DRAW_FS = `${AREA_FS}${LOOK}
float at(vec2 uv, float g) {
  vec4 m = texture(uMask, uv);
  return smoothstep(0.05, 0.6, m.r - surface(m, g));
}
void main() {
  vec2 uv = look(vP);
  float g = ground(vP);
  // Four taps inside the pixel: the mask's own edges are hard.
  vec2 d = uPx * 0.35;
  float s = 0.25 * (at(uv + d, g) + at(uv - d, g) + at(uv + vec2(d.x, -d.y), g) + at(uv + vec2(-d.x, d.y), g));
  s = mix(max(s, texture(uRelief, uv).r), 1.0, uAll) * uTone.a;
  o = vec4(uTone.rgb * s, s);
}`;

// The buildings themselves, at the heights that cast: walls (instanced quads) and roofs.
const SOLID = `
out vec3 vAt;         // where its foot is, and metres above it
out vec3 vN;          // outward normal, y south; z 1 = a roof
out float vBase;
flat out vec2 vTile;
void put(vec2 q, vec2 anchor, float h, vec3 n) {
  vTile = uTile;
  vAt = vec3(uTile + q, h);
  vN = n;
  vBase = ground(uTile + anchor);
  gl_Position = uMat * vec4(uTile + q, h * uPerM / ${N}.0, 1.0);
}`;
const WALL_VS = `${HEAD}${WALL_IN}${SOLID}
void main() {
  int i = gl_VertexID;
  bool end = i == 1 || i == 2 || i == 4, up = i == 2 || i == 4 || i == 5;
  vec2 d = aWall.zw - aWall.xy;
  put(end ? aWall.zw : aWall.xy, aAnchor, up ? aHeight : 0.0, vec3(normalize(vec2(d.y, -d.x) + 1e-9), 0.0));
}`;
const TOP_VS = `${HEAD}
layout(location=0) in vec2 aAt;
layout(location=1) in vec2 aAnchor;
layout(location=2) in float aHeight;
uniform vec2 uTile;${SOLID}
void main() { put(aAt, aAnchor, aHeight, vec3(0.0, 0.0, 1.0)); }`;
const SOLID_FS = `${HEAD}${LOOK}
uniform sampler2D uMask;
uniform vec3 uRoof;
uniform vec3 uWall;
in vec3 vAt;
in vec3 vN;
in float vBase;
flat in vec2 vTile;
out vec4 o;
void main() {
  // Tiles repeat a strip of their neighbours, and cut buildings there: each draws its own part.
  vec2 q = vAt.xy - vTile;
  if (q.x < 0.0 || q.y < 0.0 || q.x >= 1.0 || q.y >= 1.0) discard;
  bool roof = vN.z > 0.5;
  // A wall is read from the ground a step in front of it, clear of its own footprint: two of
  // the picture's pixels, which far off in 3D are metres apart.
  vec2 uv = look(vAt.xy), m = vN.xy * uPerM;
  if (!roof) uv = look(vAt.xy + m * clamp(2.0 / max(length((look(vAt.xy + m) - uv) / uPx), 0.01), 0.8, 8.0));
  vec2 d = uPx * 0.35;
  float z = vBase + vAt.z, s = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 k = vec2(i < 2 ? 1.0 : -1.0, (i & 1) == 0 ? 1.0 : -1.0);
    s += 0.25 * smoothstep(0.05, 0.6, texture(uMask, uv + d * k).r - z);
  }
  float relief = texture(uRelief, uv).r;
  float facing = dot(vN.xy, uSun);
  if (roof) s = max(s, relief);
  else {
    // Trees and hills are known at the ground only: their shade fades out up the wall.
    s = max(s, relief * (1.0 - smoothstep(3.0, 9.0, vAt.z)));
    s = max(s, 1.0 - smoothstep(0.0, 0.12, facing));
  }
  s = mix(s, 1.0, uAll);
  // Corners stay readable in the shade too: each side has its own tone, a lit one brightens to the sun.
  vec3 c = roof ? uRoof : uWall * (0.93 + 0.07 * dot(vN.xy, vec2(-0.6, 0.8)) + 0.12 * max(facing, 0.0) * (1.0 - s));
  o = vec4(mix(c, uTone.rgb, s * uTone.a), 1.0);
}`;
const COLORS = {
  light: { roof: [0.965, 0.955, 0.935], wall: [0.83, 0.805, 0.77] },
  dark: { roof: [0.33, 0.36, 0.42], wall: [0.23, 0.25, 0.3] },
};

interface Tile {
  x: number; y: number;
  walls?: WebGLBuffer; n: number; roofs?: WebGLBuffer; corners: number; counts: HeightCounts;
  terrain?: Float32Array; low?: number; canopy?: Uint8Array;
  /** What has arrived (or failed): the register's walls replace the first ones. */
  got: Partial<Record<Kind, 'ok' | 'failed'>>;
  used: number;
}
type Prog = { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> };

export class ShadeLayer implements CustomLayerInterface {
  readonly id = 'sun-shade';
  readonly type = 'custom' as const;
  /** The buildings are drawn into the map's own depth buffer. */
  readonly renderingMode = '3d' as const;
  private map?: MaplibreMap;
  private gl?: WebGL2RenderingContext;
  private worker?: Worker;
  private progs?: { cast: Prog; roof: Prog; relief: Prog; draw: Prog; wall: Prog; top: Prog };
  private tex?: { terrain: WebGLTexture; canopy: WebGLTexture; mask: WebGLTexture; relief: WebGLTexture };
  private fbo?: { mask: WebGLFramebuffer; relief: WebGLFramebuffer };
  private empty?: WebGLVertexArrayObject;
  private vao?: WebGLVertexArrayObject;
  private size = [0, 0, 0, 0];
  private tiles = new Map<string, Tile>();
  /** Which tile each window slot holds, per texture. */
  private slots: Record<'t' | 'c', string[]> = { t: [], c: [] };
  private want: [number, number, number, number] | null = null;
  /** The window being drawn: the last wanted one whose ground is known. */
  private rect: [number, number, number, number] | null = null;
  private zref: number | null = null;
  private zmin = 0;
  private flat = false;
  private sun = { azimuth: 180, altitude: 45 };
  private clock = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private template = '';
  private finnish: boolean;
  private colors: (typeof COLORS)['light'];
  private onState: (s: ShadeState) => void;

  constructor(finnish: boolean, dark: boolean, onState: (s: ShadeState) => void) {
    this.colors = COLORS[dark ? 'dark' : 'light'];
    this.finnish = finnish;
    this.onState = onState;
  }

  setSun(azimuth: number, altitude: number): void {
    this.sun = { azimuth, altitude };
    this.map?.triggerRepaint();
  }

  onAdd(map: MaplibreMap, context: WebGLRenderingContext | WebGL2RenderingContext): void {
    this.map = map;
    const gl = context as WebGL2RenderingContext;
    const gl2 = typeof WebGL2RenderingContext !== 'undefined' && context instanceof WebGL2RenderingContext;
    if (!gl2 || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) return this.giveUp();
    this.gl = gl;
    try {
      this.progs = { cast: program(gl, CAST_VS, CAST_FS), roof: program(gl, ROOF_VS, ROOF_FS), relief: program(gl, AREA_VS, RELIEF_FS), draw: program(gl, AREA_VS, DRAW_FS), wall: program(gl, WALL_VS, SOLID_FS), top: program(gl, TOP_VS, SOLID_FS) };
    } catch (e) {
      console.warn('Shadows: shader', e);
      return this.giveUp();
    }
    const window2d = (format: number, px: number) => {
      const t = texture(gl, gl.LINEAR, gl.REPEAT);
      gl.texStorage2D(gl.TEXTURE_2D, 1, format, px * WINDOW, px * WINDOW);
      return t;
    };
    this.tex = {
      terrain: window2d(gl.R16F, TERRAIN_PX), canopy: window2d(gl.R8, CANOPY_PX),
      mask: texture(gl, gl.NEAREST, gl.CLAMP_TO_EDGE), relief: texture(gl, gl.LINEAR, gl.CLAMP_TO_EDGE),
    };
    this.fbo = { mask: gl.createFramebuffer()!, relief: gl.createFramebuffer()! };
    this.empty = gl.createVertexArray()!;
    this.vao = gl.createVertexArray()!;
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.worker = new Worker(new URL('./shadeWorker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<TileMsg>) => this.receive(e.data);
    this.worker.onerror = () => this.giveUp();
    map.on('move', this.moved);
    this.look();
  }

  onRemove(): void {
    const gl = this.gl;
    clearTimeout(this.timer);
    this.map?.off('move', this.moved);
    this.worker?.terminate();
    this.map = undefined;
    if (!gl) return;
    for (const t of this.tiles.values()) { gl.deleteBuffer(t.walls ?? null); gl.deleteBuffer(t.roofs ?? null); }
    this.tiles.clear();
    if (this.progs) for (const p of Object.values(this.progs)) gl.deleteProgram(p.p);
    if (this.tex) for (const t of Object.values(this.tex)) gl.deleteTexture(t);
    if (this.fbo) for (const f of Object.values(this.fbo)) gl.deleteFramebuffer(f);
    gl.deleteVertexArray(this.empty ?? null);
    gl.deleteVertexArray(this.vao ?? null);
    this.gl = undefined;
  }

  private giveUp() {
    this.progs = undefined;
    this.onState({ counts: NO_COUNTS, loading: false, failed: [], unsupported: true });
  }

  /** While the camera moves, look for new tiles a few times a second. */
  private moved = () => { this.timer ??= setTimeout(() => { this.timer = undefined; this.look(); }, 120); };

  /** Ask the worker for what this view needs and does not have. */
  private look() {
    const map = this.map;
    if (!map) return;
    const src = map.getSource('openmaptiles') as { tiles?: string[] } | undefined;
    if (!src?.tiles?.length) { this.moved(); return; } // the basemap's TileJSON is still loading
    this.template = src.tiles[0];
    const b = map.getBounds(), c = map.getCenter();
    const r = tileRect(b.getWest(), b.getSouth(), b.getEast(), b.getNorth(), c.lng, c.lat);
    this.want = r;
    const [cx, cy] = mercator(c.lng, c.lat).map((v) => v * N - 0.5);
    const tiles: WantMsg['tiles'] = [];
    for (let x = r[0]; x <= r[2]; x++) {
      for (let y = r[1]; y <= r[3]; y++) {
        const t = this.tile(x, y);
        t.used = ++this.clock;
        // A failed source is asked again the next time the view moves.
        const kinds = KINDS.filter((k) => t.got[k] !== 'ok' && (k !== 'r' || this.finnish));
        if (kinds.length) tiles.push([x, y, kinds]);
      }
    }
    tiles.sort((p, q) => Math.hypot(p[0] - cx, p[1] - cy) - Math.hypot(q[0] - cx, q[1] - cy));
    this.worker?.postMessage({ tiles, template: this.template, finnish: this.finnish } satisfies WantMsg);
    this.settle();
  }

  private tile(x: number, y: number): Tile {
    const key = `${x}/${y}`;
    let t = this.tiles.get(key);
    if (!t) {
      this.tiles.set(key, t = { x, y, n: 0, corners: 0, counts: NO_COUNTS, got: {}, used: ++this.clock });
      if (this.tiles.size > KEEP) {
        const [old, o] = [...this.tiles].reduce((a, e) => (e[1].used < a[1].used ? e : a));
        this.gl?.deleteBuffer(o.walls ?? null);
        this.gl?.deleteBuffer(o.roofs ?? null);
        this.tiles.delete(old);
      }
    }
    return t;
  }

  private receive(m: TileMsg) {
    const t = this.tiles.get(`${m.x}/${m.y}`), gl = this.gl;
    if (!t || !gl) return;
    // The register's answer is the finished one: a late first answer must not undo it.
    if (!(m.kind === 'b' && t.got.r === 'ok')) {
      if (!m.failed && (m.kind === 'b' || m.kind === 'r') && m.walls) {
        t.walls ??= gl.createBuffer()!;
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, t.walls);
        gl.bufferData(gl.ARRAY_BUFFER, m.walls, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, t.roofs ??= gl.createBuffer()!);
        gl.bufferData(gl.ARRAY_BUFFER, m.roofs!, gl.STATIC_DRAW);
        t.corners = m.roofs!.length / ROOF_FLOATS;
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        t.n = m.walls.length / WALL_FLOATS;
        t.counts = m.counts ?? NO_COUNTS;
      } else if (m.kind === 't' && m.data) { t.terrain = m.data; t.low = m.data.reduce((a, b) => Math.min(a, b), Infinity); }
      else if (m.kind === 'c' && m.data) t.canopy = m.data;
    }
    t.got[m.kind] = m.failed ? 'failed' : 'ok';
    // One hole in the ground would read as a cliff, so without all of it the ground is level.
    if (m.kind === 't' && m.failed) this.flat = true;
    this.settle();
  }

  private each(r: [number, number, number, number], f: (t: Tile) => void) {
    for (let x = r[0]; x <= r[2]; x++) for (let y = r[1]; y <= r[3]; y++) { const t = this.tiles.get(`${x}/${y}`); if (t) f(t); }
  }

  /** Take the wanted window into use once its ground is known, and report where things stand. */
  private settle() {
    const r = this.want;
    if (!r || !this.gl) return;
    let ground = true, loading = false, zmin = Infinity;
    const counts = { ...NO_COUNTS }, failed = new Set<Kind>();
    this.each(r, (t) => {
      if (t.got.t !== 'ok' && !this.flat) ground = false;
      for (const k of KINDS) {
        if (k === 'r' && !this.finnish) continue;
        if (!t.got[k]) loading = true;
        if (t.got[k] === 'failed') failed.add(k);
      }
      for (const k of Object.keys(counts) as Array<keyof HeightCounts>) counts[k] += t.counts[k];
    });
    if (ground) {
      this.each(r, (t) => {
        if (!t.terrain) return;
        this.zref ??= Math.round(t.terrain[t.terrain.length >> 1]);
        zmin = Math.min(zmin, t.low!);
        this.upload('t', t);
      });
      this.zmin = this.flat || !Number.isFinite(zmin) ? 0 : zmin - this.zref!;
      this.rect = r;
    }
    if (this.rect) this.each(this.rect, (t) => this.upload('c', t));
    this.onState({ counts, loading, failed: [...failed] });
    this.map?.triggerRepaint();
  }

  /** Put a tile's ground or trees in its window slot, unless it is there already. */
  private upload(k: 't' | 'c', t: Tile) {
    const gl = this.gl!, px = k === 't' ? TERRAIN_PX : CANOPY_PX;
    const sx = t.x % WINDOW, sy = t.y % WINDOW, slot = sy * WINDOW + sx;
    const data = k === 't' ? t.terrain : t.canopy;
    const key = `${t.x}/${t.y}${data ? '' : ' empty'}`;
    if (this.slots[k][slot] === key) return;
    this.slots[k][slot] = key;
    gl.bindTexture(gl.TEXTURE_2D, k === 't' ? this.tex!.terrain : this.tex!.canopy);
    // MapLibre leaves its own unpack state behind.
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (k === 't') gl.texSubImage2D(gl.TEXTURE_2D, 0, sx * px, sy * px, px, px, gl.RED, gl.FLOAT, t.terrain!.map((v) => v - this.zref!));
    else gl.texSubImage2D(gl.TEXTURE_2D, 0, sx * px, sy * px, px, px, gl.RED, gl.UNSIGNED_BYTE, t.canopy ?? new Uint8Array(px * px));
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  private use(prog: Prog, matrix: Float32Array): Prog['u'] {
    const gl = this.gl!, u = prog.u, r = this.rect!;
    const az = (this.sun.azimuth * Math.PI) / 180;
    const lat = this.map!.getCenter().lat;
    gl.useProgram(prog.p);
    gl.uniformMatrix4fv(u.uMat, false, matrix);
    gl.uniform2f(u.uWin, r[0] % WINDOW, r[1] % WINDOW);
    gl.uniform2f(u.uSize, r[2] - r[0] + 1, r[3] - r[1] + 1);
    gl.uniform2f(u.uSun, Math.sin(az), -Math.cos(az));
    gl.uniform1f(u.uTan, Math.tan((Math.max(this.sun.altitude, LOW_SUN) * Math.PI) / 180));
    gl.uniform1f(u.uPerM, N / (40075016.686 * Math.cos((lat * Math.PI) / 180)));
    gl.uniform1f(u.uFlat, this.flat ? 1 : 0);
    gl.uniform1f(u.uZmin, this.zmin);
    ['uTerrain', 'uCanopy', 'uMask', 'uRelief'].forEach((name, i) => gl.uniform1i(u[name], i));
    [this.tex!.terrain, this.tex!.canopy, prog.u.uMask ? this.tex!.mask : null, prog.u.uRelief ? this.tex!.relief : null].forEach((t, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, t);
    });
    return u;
  }

  /** The offscreen targets, sized to the canvas: sharper than the screen where it is coarse. */
  private targets() {
    const gl = this.gl!, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const css = this.map!.getCanvas().clientWidth || w;
    const k = Math.min(w / css < 1.5 ? 1.6 : 1, 3000 / Math.max(w, h));
    // The march over trees and hills costs by the pixel and its edges are soft: a big screen gets it scaled up.
    const l = Math.min(1, css / w, 1400 / Math.max(w, h));
    const s = [w * k, h * k, w * l, h * l].map((v) => Math.max(1, Math.round(v * OVER)));
    if (s.every((v, i) => v === this.size[i])) return;
    this.size = s;
    const target = (t: WebGLTexture, f: WebGLFramebuffer, tw: number, th: number, a: [number, number, number]) => {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, a[0], tw, th, 0, a[1], a[2], null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    };
    gl.activeTexture(gl.TEXTURE0);
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
    target(this.tex!.mask, this.fbo!.mask, s[0], s[1], [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT]);
    target(this.tex!.relief, this.fbo!.relief, s[2], s[3], [gl.R8, gl.RED, gl.UNSIGNED_BYTE]);
  }

  prerender(_: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput): void {
    const gl = this.gl;
    if (!gl || !this.progs || !this.rect || this.sun.altitude <= 0) return;
    this.targets();
    const r = this.rect;
    const matrix = wider(tileMatrix(args.defaultProjectionData.mainMatrix, r[0], r[1]));
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);

    // 1. Shade height, then roofs.
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo!.mask);
    gl.viewport(0, 0, this.size[0], this.size[1]);
    gl.colorMask(true, true, true, true);
    gl.clearBufferfv(gl.COLOR, 0, [-10000, 0, 0, 0]);
    gl.bindVertexArray(this.vao!);
    for (const [prog, verts] of [[this.progs.cast, 6], [this.progs.roof, 3]] as const) {
      const cast = verts === 6;
      gl.blendEquation(cast ? gl.MAX : gl.FUNC_ADD);
      gl.colorMask(cast, !cast, !cast, false);
      const u = this.use(prog, matrix);
      this.each(r, (t) => {
        if (!t.walls || !t.n) return;
        gl.uniform2f(u.uTile, t.x - r[0], t.y - r[1]);
        this.feed(t.walls, WALLS_IN, 1);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, verts, t.n);
      });
    }
    gl.blendEquation(gl.FUNC_ADD);
    gl.colorMask(true, true, true, true);

    // 2. Trees and terrain.
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo!.relief);
    gl.viewport(0, 0, this.size[2], this.size[3]);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    gl.bindVertexArray(this.empty!);
    const u = this.use(this.progs.relief, matrix);
    gl.uniform2f(u.uPx, 1 / this.size[2], 1 / this.size[3]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  render(_: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput): void {
    const gl = this.gl;
    if (!gl || !this.progs || !this.rect) return;
    // Below the horizon nothing was drawn offscreen, and nothing in it is read (uAll = 1).
    if (!this.size[0]) this.targetsOnly();
    const r = this.rect, matrix = tileMatrix(args.defaultProjectionData.mainMatrix, r[0], r[1]), offscreen = wider(matrix);
    const { altitude } = this.sun;
    const look = (prog: Prog) => {
      const u = this.use(prog, matrix);
      gl.uniformMatrix4fv(u.uGround, false, offscreen);
      gl.uniform2f(u.uPx, 1 / (gl.drawingBufferWidth * OVER), 1 / (gl.drawingBufferHeight * OVER));
      gl.uniform1f(u.uAll, Math.min(1, Math.max(0, 1 - altitude / LOW_SUN)));
      // Dusk deepens to full night 6° below the horizon.
      gl.uniform4f(u.uTone, 0.03, 0.07, 0.2, 0.45 + 0.15 * Math.min(1, Math.max(0, -altitude / 6)));
      gl.uniform3fv(u.uRoof, this.colors.roof);
      gl.uniform3fv(u.uWall, this.colors.wall);
      return u;
    };
    look(this.progs.draw);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.empty!);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // The buildings on top, solid; the depth range is the one MapLibre set for 3D layers.
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.bindVertexArray(this.vao!);
    for (const prog of [this.progs.wall, this.progs.top]) {
      const walls = prog === this.progs.wall;
      const u = look(prog);
      this.each(r, (t) => {
        if (!t.walls || !t.roofs || !t.n) return;
        gl.uniform2f(u.uTile, t.x - r[0], t.y - r[1]);
        this.feed(walls ? t.walls : t.roofs, walls ? WALLS_IN : ROOFS_IN, walls ? 1 : 0);
        if (walls) gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, t.n);
        else gl.drawArrays(gl.TRIANGLES, 0, t.corners);
      });
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** Point the three attributes at a buffer. */
  private feed(buffer: WebGLBuffer, sizes: readonly number[], divisor: number) {
    const gl = this.gl!, stride = sizes.reduce((a, b) => a + b, 0) * 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    let at = 0;
    sizes.forEach((size, i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride, at);
      gl.vertexAttribDivisor(i, divisor);
      at += size * 4;
    });
  }

  /** Opened at night: the draw pass still needs complete textures bound. */
  private targetsOnly() {
    const gl = this.gl!, before = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    this.targets();
    gl.bindFramebuffer(gl.FRAMEBUFFER, before);
  }
}

function texture(gl: WebGL2RenderingContext, filter: number, wrap: number): WebGLTexture {
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  return t;
}

function program(gl: WebGL2RenderingContext, vs: string, fs: string): Prog {
  const p = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'compile');
    gl.attachShader(p, s);
    gl.deleteShader(s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
  const u: Prog['u'] = {};
  for (let i = 0; i < (gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number); i++) {
    const { name } = gl.getActiveUniform(p, i)!;
    u[name] = gl.getUniformLocation(p, name);
  }
  return { p, u };
}
