/**
 * The Aurinko tab's sun clock: a half dome standing on the point, its rim the horizon. The
 * day's sun path runs over the dome, and at night on under the ground, dashed: the whole
 * globe's circle. The sun sits on it at its real bearing AND height, above or below,
 * so tilting the map shows how high it is, and from straight above the path is the arc a
 * real dome would show (cos(altitude) from the centre), not a circle.
 *
 * MapLibre's line and circle layers lie flat on the ground, so this is an SVG over the map's
 * canvas. A custom layer that draws nothing hands over each frame's own matrix, which keeps
 * the two in step in 2D, in 3D and in between.
 */
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MaplibreMap } from 'maplibre-gl';
import { toMercator, type LngLat } from './geo';

/** The dome's radius on screen. */
const RADIUS_PX = 120;
const EARTH_M = 40075016.686;
const NS = 'http://www.w3.org/2000/svg';

/** Compass bearing and height above the horizon, degrees. */
export type SkyPoint = [azimuth: number, altitude: number];
export interface SunClock { point: LngLat; path: SkyPoint[]; rise: number | null; set: number | null; sun: SkyPoint }

/** Drawn in this order. */
const PARTS: Array<[id: string, tag: 'path' | 'circle', attrs: Record<string, string | number>]> = [
  ['ring', 'path', { stroke: '#475569', 'stroke-opacity': 0.55 }],
  // Two arches, north–south and east–west: they make it read as a dome from any side.
  ['ribs', 'path', { stroke: '#475569', 'stroke-opacity': 0.35 }],
  ['rise', 'path', { stroke: '#f97316', 'stroke-width': 2 }],
  ['set', 'path', { stroke: '#b91c1c', 'stroke-width': 2 }],
  ['night', 'path', { stroke: '#475569', 'stroke-width': 1.5, 'stroke-dasharray': '2 3' }],
  ['path', 'path', { stroke: '#f59e0b', 'stroke-width': 2 }],
  // From the point along the ground to over or under the sun, and to it: what shows its height.
  ['foot', 'path', { stroke: '#475569', 'stroke-width': 1.5, 'stroke-dasharray': '3 3' }],
  ['ray', 'path', {}],
  ['point', 'circle', { r: 6, fill: '#0f172a', stroke: '#fff', 'stroke-width': 2.5 }],
  ['sun', 'circle', { r: 10, 'stroke-width': 2 }],
];

export class SunDome implements CustomLayerInterface {
  readonly id = 'sun-dome';
  readonly type = 'custom' as const;
  private map?: MaplibreMap;
  private matrix?: ArrayLike<number>;
  private svg = document.createElementNS(NS, 'svg');
  private el: Record<string, SVGElement> = {};
  private clock: SunClock;

  constructor(clock: SunClock) {
    this.clock = clock;
    this.svg.setAttribute('aria-hidden', 'true');
    this.svg.setAttribute('style', 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none');
    for (const [id, tag, attrs] of PARTS) {
      const e = this.el[id] = document.createElementNS(NS, tag);
      e.setAttribute('data-k', id);
      if (tag === 'path') e.setAttribute('fill', 'none');
      for (const k in attrs) e.setAttribute(k, String(attrs[k]));
      this.svg.append(e);
    }
  }

  onAdd(map: MaplibreMap): void {
    this.map = map;
    map.getCanvas().after(this.svg);
  }

  onRemove(): void {
    this.map = undefined;
    this.svg.remove();
  }

  render(_: unknown, args: CustomRenderMethodInput): void {
    this.matrix = args.defaultProjectionData.mainMatrix;
    this.draw();
  }

  set(clock: SunClock): void {
    this.clock = clock;
    this.draw();
  }

  private draw(): void {
    const { map, matrix: m, clock: { point, path, rise, set, sun } } = this;
    if (!map || !m) return;
    const { clientWidth: w, clientHeight: h } = map.getCanvas();
    const [mx, my] = toMercator(point), x0 = mx / EARTH_M + 0.5, y0 = 0.5 - my / EARTH_M;
    const r = RADIUS_PX / (512 * 2 ** map.getZoom());
    let behind = false;
    /** The screen position of a place `out` of a radius from the point, `up` above the ground. */
    const at = (az: number, out: number, up: number): [number, number] => {
      const a = (az * Math.PI) / 180;
      const p = [x0 + r * out * Math.sin(a), y0 - r * out * Math.cos(a), r * up, 1];
      const dot = (row: number) => p.reduce((s, v, i) => s + v * m[i * 4 + row], 0);
      const c = dot(3);
      if (c <= 0) behind = true;
      return [(dot(0) / c + 1) * w / 2, (1 - dot(1) / c) * h / 2];
    };
    const dome = ([az, alt]: SkyPoint) => {
      const a = (alt * Math.PI) / 180;
      return at(az, Math.cos(a), Math.sin(a));
    };
    const line = (pts: Array<[number, number]>) => pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');
    const centre = at(0, 0, 0), ball = dome(sun), up = sun[1] > 0;
    const foot = at(sun[0], Math.cos((sun[1] * Math.PI) / 180), 0);
    // The path in two parts, each stretch joined to the last one's end.
    const parts = ['', ''];
    path.forEach((p, i) => {
      if (!i) return;
      const k = p[1] > 0 ? 0 : 1, before = path[i - 1];
      const seg = line([dome(before), dome(p)]);
      parts[k] += i > 1 && (before[1] > 0 ? 0 : 1) === k ? seg.slice(seg.indexOf('L')) : seg;
    });
    const put = (id: string, attrs: Record<string, string | number>) => { for (const k in attrs) this.el[id].setAttribute(k, String(attrs[k])); };
    put('ring', { d: line(Array.from({ length: 73 }, (_, i) => at(i * 5, 1, 0))) });
    put('ribs', { d: [0, 90].map((az) => line(Array.from({ length: 37 }, (_, i) => dome(i < 18 ? [az, i * 5] : [az + 180, 180 - i * 5])))).join('') });
    put('path', { d: parts[0] });
    put('night', { d: parts[1] });
    put('rise', { d: rise === null ? '' : line([centre, at(rise, 1, 0)]) });
    put('set', { d: set === null ? '' : line([centre, at(set, 1, 0)]) });
    put('foot', { d: line([centre, foot, ball]) });
    put('ray', { d: line([centre, ball]), stroke: up ? '#f59e0b' : '#475569', 'stroke-width': up ? 3 : 2, 'stroke-dasharray': up ? 'none' : '4 4' });
    put('point', { cx: centre[0], cy: centre[1] });
    put('sun', { cx: ball[0], cy: ball[1], fill: up ? '#fbbf24' : '#334155', stroke: up ? '#f59e0b' : '#94a3b8' });
    // Tilted and panned well past it, the point is behind the camera, where nothing projects.
    this.svg.style.display = behind ? 'none' : '';
  }
}
