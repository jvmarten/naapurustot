/**
 * Aurinko: where the sun is from the point at any moment of the year, and the shadows the
 * buildings around it actually cast then.
 *
 *  - Sun: src/utils/sun.ts (the /live/ page's ephemeris). sunTimes anchors on the SOLAR day,
 *    so it is asked at local noon (CLAUDE.md, /live/ realtime feeds 16).
 *  - Buildings: /live/'s resolveBuildings — Helsinki's measured city model where it exists,
 *    elsewhere OpenStreetMap buildings that carry a `height` or `building:levels` tag. A
 *    building with neither casts nothing (no invented default height), and the panel says
 *    how many in view have a height.
 *  - Shadows are swept footprints (shadows.ts) drawn into ONE canvas with a single nonzero
 *    fill and composited at one opacity, so where two shadows overlap the ground is not
 *    darker — one occluder behind another changes nothing (/live/ invariant 13). The canvas
 *    covers the whole view plus a margin past every edge and is redrawn when the camera
 *    rests, so shadows follow any zoom from street level out to SHADOW_MIN_ZOOM. They are
 *    off until switched on (nothing is fetched before), and a redraw is cheap: footprints
 *    are projected once per camera rest, a scrub draws at most once a frame, at SHADE_RES.
 *  - In 3D, MapLibre's light is placed at the sun, so extruded walls are lit as they are.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type maplibregl from 'maplibre-gl';
import { t, fillTemplate } from './i18nBits';
import { sunPosition, sunTimes } from '../../../utils/sun';
import { resolveBuildings, buildingsFromShard, type ResolvedBuildings } from '../../../live/buildingShards';
import { emitSweptFlat, shadowLengthMetres, lonLatToMercator, type Bbox } from '../../../live/shadows';
import { drop, setGeo } from './mapUtil';
import { Note, Panel, type TabProps } from './shared';
import type { LngLat } from './geo';
import { TZ, helsinkiInstant, helsinkiToday, nowMinutes } from './time';

/** Below this the view holds too many buildings to fetch and sweep (= /live/'s DETAIL_MIN_ZOOM). */
const SHADOW_MIN_ZOOM = 13.5;
/** Longest shadow drawn here: a viewport-sized canvas, not a continent (cf. /live/'s 12 km). */
const MAX_SHADOW_M = 1500;
/**
 * Shadows are drawn past every edge of the view by this share of its span, so a building
 * just off-screen still casts into it and a short pan does not uncover a bare strip. The
 * buildings are fetched a little wider still, and refetched once the view leaves them.
 */
const DRAW_PAD = 0.3;
const FETCH_PAD = 0.45;
/**
 * Shadow canvas pixels per screen pixel. The raster is resampled linearly on the map, so a
 * shadow's edge stays smooth at this resolution while each redraw fills ~2.8× fewer pixels.
 */
const SHADE_RES = 0.6;
/** A footprint smaller than this on the canvas (px) is swept as its bounding box. */
const TINY_PX = 3;
/** The sun clock's radius on screen. */
const CLOCK_PX = 120;

const fmtTime = (d: Date | null) => (d ? d.toLocaleTimeString('fi-FI', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '–');
const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const dir = (az: number) => COMPASS[Math.round(((az % 360) + 360) % 360 / 45) % 8];

/** A point `m` metres from `c` along compass bearing `b`. */
function along(c: LngLat, b: number, m: number): LngLat {
  const r = (b * Math.PI) / 180;
  return [c[0] + (m * Math.sin(r)) / (111320 * Math.cos((c[1] * Math.PI) / 180)), c[1] + (m * Math.cos(r)) / 111320];
}

const pad = (v: Bbox, f: number): Bbox => {
  const dLat = (v.north - v.south) * f, dLon = (v.east - v.west) * f;
  return { south: v.south - dLat, north: v.north + dLat, west: v.west - dLon, east: v.east + dLon };
};
const viewBox = (map: maplibregl.Map): Bbox => {
  const b = map.getBounds();
  return { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() };
};
const inside = (a: Bbox, b: Bbox) => a.south >= b.south && a.north <= b.north && a.west >= b.west && a.east <= b.east;

/** A footprint in Web Mercator unit-square coordinates, oriented once, with its box. */
interface Caster { xs: Float64Array; ys: Float64Array; n: number; h: number; k: number; x0: number; y0: number; x1: number; y1: number }

function toCasters(r: ResolvedBuildings): Caster[] {
  const out: Caster[] = [];
  for (const bd of r.buildings) {
    const n = bd.ring.length;
    if (n < 4) continue;
    const xs = new Float64Array(n), ys = new Float64Array(n);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, area = 0;
    for (let i = 0; i < n; i++) {
      const [x, y] = lonLatToMercator(bd.ring[i][0], bd.ring[i][1]);
      xs[i] = x; ys[i] = y;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (i) area += xs[i - 1] * y - x * ys[i - 1];
    }
    // The emitter needs every ring wound the same way (/live/ shadows invariant 2).
    if (area < 0) { xs.reverse(); ys.reverse(); }
    // Unit-square Mercator per ground metre: 1 / (equator · cos lat).
    out.push({ xs, ys, n, h: bd.height, k: 1 / (40075016.686 * Math.cos((bd.ring[0][1] * Math.PI) / 180)), x0, y0, x1, y1 });
  }
  return out;
}

/** The casters projected onto one view's canvas, rebuilt only when the camera rests. */
interface Projected { E: Bbox; W: number; H: number; items: Array<{ xs: Float64Array; ys: Float64Array; n: number; h: number; kx: number; ky: number; x0: number; y0: number; x1: number; y1: number }> }

function project(map: maplibregl.Map, casters: Caster[]): Projected {
  const E = pad(viewBox(map), DRAW_PAD);
  const [x0, y0] = lonLatToMercator(E.west, E.north);
  const [x1, y1] = lonLatToMercator(E.east, E.south);
  const el = map.getCanvas();
  const W = Math.max(64, Math.min(2048, Math.round((el.clientWidth || 1024) * (1 + 2 * DRAW_PAD) * SHADE_RES)));
  const H = Math.max(64, Math.min(2048, Math.round((W * (y1 - y0)) / (x1 - x0))));
  const sx = W / (x1 - x0), sy = H / (y1 - y0);
  // Anything whose longest possible shadow still misses the canvas is dropped here, once.
  const reach = MAX_SHADOW_M / (40075016.686 * Math.cos((E.south * Math.PI) / 180));
  const items: Projected['items'] = [];
  for (const cs of casters) {
    if (cs.x1 < x0 - reach || cs.x0 > x1 + reach || cs.y1 < y0 - reach || cs.y0 > y1 + reach) continue;
    const bx0 = (cs.x0 - x0) * sx, by0 = (cs.y0 - y0) * sy, bx1 = (cs.x1 - x0) * sx, by1 = (cs.y1 - y0) * sy;
    let xs: Float64Array, ys: Float64Array;
    if (bx1 - bx0 < TINY_PX && by1 - by0 < TINY_PX) {
      // Wound like every other ring (positive), as the emitter needs (/live/ invariant 2).
      xs = Float64Array.of(bx0, bx1, bx1, bx0, bx0); ys = Float64Array.of(by0, by0, by1, by1, by0);
    } else {
      xs = new Float64Array(cs.n); ys = new Float64Array(cs.n);
      for (let i = 0; i < cs.n; i++) { xs[i] = (cs.xs[i] - x0) * sx; ys[i] = (cs.ys[i] - y0) * sy; }
    }
    items.push({ xs, ys, n: xs.length, h: cs.h, kx: cs.k * sx, ky: cs.k * sy, x0: bx0, y0: by0, x1: bx1, y1: by1 });
  }
  return { E, W, H, items };
}

export const SunTab: React.FC<TabProps> = ({ map, point, pointLabel }) => {
  // Off until asked for: sweeping every building in view is the heaviest thing on the page.
  const [shadows, setShadows] = useState(false);
  const [day, setDay] = useState(helsinkiToday);
  const [minute, setMinute] = useState(nowMinutes);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(() => map?.getZoom() ?? 14);
  const [tilted, setTilted] = useState(() => (map?.getPitch?.() ?? 0) > 0);
  /** Bumped on every camera rest, so the shadow canvas is redrawn over the new view. */
  const [viewTick, setViewTick] = useState(0);
  const [blds, setBlds] = useState<ResolvedBuildings | null | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const loaded = useRef<Bbox | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);

  const when = useMemo(() => helsinkiInstant(day, minute), [day, minute]);
  const pos = sunPosition(when, point[1], point[0]);
  const times = useMemo(() => sunTimes(helsinkiInstant(day, 12 * 60), point[1], point[0]), [day, point]);
  const year = day.getUTCFullYear();
  const presets: Array<[string, Date]> = [
    [t('explorer.sun_spring'), new Date(Date.UTC(year, 2, 20))], [t('explorer.sun_summer'), new Date(Date.UTC(year, 5, 21))],
    [t('explorer.sun_autumn'), new Date(Date.UTC(year, 8, 23))], [t('explorer.sun_winter'), new Date(Date.UTC(year, 11, 21))],
  ];
  const doy = Math.round((day.getTime() - Date.UTC(year, 0, 1)) / 864e5);

  // Play: an hour of sun every 0.4 s, wrapping at midnight.
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setMinute((m) => (m + 10) % 1440), 70);
    return () => clearInterval(id);
  }, [playing]);

  // Zoom in on the point when the tab opens; track zoom for the clock size and shadows.
  useEffect(() => {
    if (!map) return;
    if (map.getZoom() < 16) map.easeTo({ center: point, zoom: 16, duration: 800 });
    const z = () => setZoom(map.getZoom());
    const m = () => setViewTick((n) => n + 1);
    const p = () => setTilted(map.getPitch() > 0);
    map.on('zoomend', z);
    map.on('moveend', m);
    map.on('pitchend', p);
    return () => { map.off('zoomend', z); map.off('moveend', m); map.off('pitchend', p); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on opening
  }, [map]);

  // The sun clock (after suncalc.org): a ring around the point; the day's sun path inside
  // it as a sky plot (the centre is the zenith, the ring the horizon); the sunrise and
  // sunset bearings; and the sun itself on the ring, which goes dark when it has set.
  const sunGeo = useMemo(() => {
    const mpp = (78271.517 * Math.cos((point[1] * Math.PI) / 180)) / 2 ** zoom;
    const R = CLOCK_PX * mpp;
    type F = GeoJSON.Feature<GeoJSON.Geometry, { k: string; up?: number }>;
    const f = (k: string, geometry: GeoJSON.Geometry, up?: number): F => ({ type: 'Feature', properties: { k, up }, geometry });
    const ring: LngLat[] = [];
    for (let i = 0; i <= 72; i++) ring.push(along(point, i * 5, R));
    const feats: F[] = [f('ring', { type: 'LineString', coordinates: ring })];
    let seg: LngLat[] = [];
    const flush = () => { if (seg.length > 1) feats.push(f('path', { type: 'LineString', coordinates: seg })); seg = []; };
    for (let m = 0; m <= 1440; m += 10) {
      const p = sunPosition(helsinkiInstant(day, m), point[1], point[0]);
      if (p.altitude > 0) seg.push(along(point, p.azimuth, R * (1 - p.altitude / 90)));
      else flush();
    }
    flush();
    if (times.sunrise) feats.push(f('rise', { type: 'LineString', coordinates: [point, along(point, sunPosition(times.sunrise, point[1], point[0]).azimuth, R)] }));
    if (times.sunset) feats.push(f('set', { type: 'LineString', coordinates: [point, along(point, sunPosition(times.sunset, point[1], point[0]).azimuth, R)] }));
    const up = pos.altitude > 0 ? 1 : 0;
    const sunAt = along(point, pos.azimuth, R);
    feats.push(f('ray', { type: 'LineString', coordinates: [point, sunAt] }, up), f('sun', { type: 'Point', coordinates: sunAt }, up));
    return { type: 'FeatureCollection' as const, features: feats };
  }, [point, zoom, day, times, pos.azimuth, pos.altitude]);

  useEffect(() => {
    if (!map) return;
    setGeo(map, 'sun', sunGeo);
    if (!map.getLayer('sun-ring')) {
      const k = (v: string) => ['==', ['get', 'k'], v] as maplibregl.FilterSpecification;
      const isUp: maplibregl.ExpressionSpecification = ['==', ['get', 'up'], 1];
      map.addLayer({ id: 'sun-ring', type: 'line', source: 'sun', filter: k('ring'), paint: { 'line-color': '#475569', 'line-width': 1, 'line-opacity': 0.55 } }, 'pt');
      map.addLayer({ id: 'sun-path', type: 'line', source: 'sun', filter: k('path'), paint: { 'line-color': '#f59e0b', 'line-width': 1.5, 'line-opacity': 0.9 } }, 'pt');
      map.addLayer({ id: 'sun-rise', type: 'line', source: 'sun', filter: k('rise'), paint: { 'line-color': '#f97316', 'line-width': 2 } }, 'pt');
      map.addLayer({ id: 'sun-set', type: 'line', source: 'sun', filter: k('set'), paint: { 'line-color': '#b91c1c', 'line-width': 2 } }, 'pt');
      map.addLayer({ id: 'sun-ray', type: 'line', source: 'sun', filter: ['all', k('ray'), isUp] as maplibregl.FilterSpecification, paint: { 'line-color': '#f59e0b', 'line-width': 3 } }, 'pt');
      map.addLayer({ id: 'sun-ray-down', type: 'line', source: 'sun', filter: ['all', k('ray'), ['!', isUp]] as maplibregl.FilterSpecification, paint: { 'line-color': '#475569', 'line-width': 2, 'line-dasharray': [2, 2] } }, 'pt');
      map.addLayer({ id: 'sun-dot', type: 'circle', source: 'sun', filter: k('sun'), paint: {
        'circle-radius': 10,
        'circle-color': ['case', isUp, '#fbbf24', '#334155'],
        'circle-stroke-color': ['case', isUp, '#f59e0b', '#94a3b8'],
        'circle-stroke-width': 2,
      } }, 'pt');
    }
  }, [map, sunGeo]);

  // 3D: light the extrusions from where the sun actually is. Flat, nothing is lit, and a
  // light change costs the whole map a repaint on every step of a scrub, so it waits.
  useEffect(() => {
    if (!map || !tilted) return;
    try { map.setLight({ anchor: 'map', position: [1.5, pos.azimuth, Math.max(0, Math.min(90, 90 - pos.altitude))], intensity: pos.altitude > 0 ? 0.5 : 0.15 }); } catch { /* style mid-swap */ }
  }, [map, tilted, pos.azimuth, pos.altitude]);

  // Buildings around the view, refetched only when the drawn margin leaves what was loaded.
  // What is on the map stays drawn while the next lot loads.
  useEffect(() => {
    if (!map || !shadows) return;
    let ac: AbortController | null = null;
    const load = () => {
      if (map.getZoom() < SHADOW_MIN_ZOOM) return;
      const view = viewBox(map);
      const L = loaded.current;
      if (L && inside(pad(view, DRAW_PAD * 0.5), L)) return;
      const want = pad(view, FETCH_PAD);
      ac?.abort();
      ac = new AbortController();
      setLoading(true);
      const signal = ac.signal;
      const done = (r: ResolvedBuildings | null) => { if (signal.aborted) return; if (r) loaded.current = want; setBlds(r); setLoading(false); };
      resolveBuildings(want, signal).then(done, (e) => {
        if (e?.name === 'AbortError') return;
        // Overpass refused (rate limit, timeout): the measured city model still answers
        // for its own rectangle, so draw that and say the rest is missing.
        buildingsFromShard(want).then((b) => done(b
          ? { buildings: b, total: b.length, source: 'city_model', measured: b.length, osmWithHeight: 0, osmTotal: 0, partial: true }
          : null), () => done(null));
      });
    };
    load();
    map.on('moveend', load);
    return () => { map.off('moveend', load); ac?.abort(); setLoading(false); };
  }, [map, shadows]);

  const casters = useMemo(() => (blds ? toCasters(blds) : []), [blds]);

  // Shadows: one canvas over the view and a margin past every edge, redrawn at most once a
  // frame (a slider drag or play coalesces), from footprints projected once per camera rest;
  // one fill, one opacity.
  const proj = useRef<{ key: unknown[]; p: Projected } | null>(null);
  useEffect(() => {
    if (!map) return;
    if (!shadows || !casters.length || pos.altitude <= 0 || map.getZoom() < SHADOW_MIN_ZOOM) { drop(map, ['sun-shade'], ['sun-shade']); return; }
    const raf = requestAnimationFrame(() => {
      const key = [casters, viewTick];
      if (!proj.current || proj.current.key.some((k, i) => k !== key[i])) proj.current = { key, p: project(map, casters) };
      const { E, W, H, items } = proj.current.p;
      const c = canvas.current ?? (canvas.current = document.createElement('canvas'));
      if (c.width !== W) c.width = W;
      if (c.height !== H) c.height = H;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = '#000';
      ctx.beginPath();
      const b = ((pos.azimuth + 180) * Math.PI) / 180;
      const ux = Math.sin(b), uy = -Math.cos(b); // y grows south
      const len = shadowLengthMetres(1, pos.altitude);
      for (const it of items) {
        const m = Math.min(len * it.h, MAX_SHADOW_M);
        const dx = ux * m * it.kx, dy = uy * m * it.ky;
        // Skip a building whose footprint and shadow both miss the canvas.
        if (Math.max(it.x1, it.x1 + dx) < 0 || Math.min(it.x0, it.x0 + dx) > W || Math.max(it.y1, it.y1 + dy) < 0 || Math.min(it.y0, it.y0 + dy) > H) continue;
        emitSweptFlat(ctx as unknown as Parameters<typeof emitSweptFlat>[0], it.xs, it.ys, it.n, dx, dy);
      }
      ctx.fill('nonzero');
      const coords: [[number, number], [number, number], [number, number], [number, number]] = [[E.west, E.north], [E.east, E.north], [E.east, E.south], [E.west, E.south]];
      const src = map.getSource('sun-shade') as maplibregl.CanvasSource | undefined;
      if (src) { src.setCoordinates(coords); src.play(); requestAnimationFrame(() => src.pause()); }
      else {
        map.addSource('sun-shade', { type: 'canvas', canvas: c, coordinates: coords, animate: false });
        map.addLayer({ id: 'sun-shade', type: 'raster', source: 'sun-shade', paint: { 'raster-opacity': 0.32, 'raster-fade-duration': 0 } }, 'nb-fill');
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [map, shadows, casters, pos.azimuth, pos.altitude, viewTick]);

  useEffect(() => () => {
    if (!map) return;
    drop(map, ['sun-shade', 'sun-dot', 'sun-ray-down', 'sun-ray', 'sun-set', 'sun-rise', 'sun-path', 'sun-ring'], ['sun-shade', 'sun']);
    try { map.setLight({ anchor: 'viewport', position: [1.15, 210, 30], intensity: 0.5 }); } catch { /* gone */ }
  }, [map]);

  const hh = String(Math.floor(minute / 60)).padStart(2, '0'), mm = String(minute % 60).padStart(2, '0');
  const daylight = times.sunrise && times.sunset ? Math.round((times.sunset.getTime() - times.sunrise.getTime()) / 60000) : null;
  const sameDay = (a: Date, b2: Date) => a.toISOString().slice(0, 10) === b2.toISOString().slice(0, 10);
  const chip = (on: boolean) => `rounded-full border px-3 py-1 text-xs ${on ? 'border-amber-500 bg-amber-50 dark:bg-amber-900/30' : 'border-surface-300 dark:border-surface-700 hover:bg-surface-100 dark:hover:bg-surface-800'}`;

  return (
    <Panel title={t('explorer.sun_title')} sub={fillTemplate(t('explorer.click_to_check'), { place: pointLabel })}>
      <div className="rounded-lg bg-amber-50 dark:bg-amber-900/25 px-3 py-2.5">
        <p className="font-semibold text-amber-900 dark:text-amber-100">
          {pos.altitude > 0
            ? fillTemplate(t('explorer.sun_now'), { time: `${hh}.${mm}`, dir: t(`explorer.dir_${dir(pos.azimuth)}`), az: String(Math.round(pos.azimuth)), alt: String(Math.round(pos.altitude)) })
            : fillTemplate(t('explorer.sun_down'), { time: `${hh}.${mm}` })}
        </p>
        <p className="mt-0.5 text-xs text-amber-900/80 dark:text-amber-100/80">
          {times.sunrise && times.sunset
            ? fillTemplate(t('explorer.sun_times'), {
              rise: fmtTime(times.sunrise), riseDir: t(`explorer.dir_${dir(sunPosition(times.sunrise, point[1], point[0]).azimuth)}`),
              set: fmtTime(times.sunset), setDir: t(`explorer.dir_${dir(sunPosition(times.sunset, point[1], point[0]).azimuth)}`),
              len: `${Math.floor(daylight! / 60)} h ${daylight! % 60} min`,
            })
            : t(pos.altitude > 0 ? 'explorer.sun_polar_day' : 'explorer.sun_polar_night')}
        </p>
      </div>
      <div>
        <label className="flex items-baseline justify-between text-xs"><span className="text-surface-600 dark:text-surface-400">{t('explorer.sun_date')}</span>
          <span className="font-semibold tabular-nums">{day.toLocaleDateString('fi-FI', { timeZone: 'UTC' })}</span></label>
        <input type="range" min={0} max={364} value={doy} aria-label={t('explorer.sun_date')} className="w-full accent-amber-500"
          onChange={(e) => setDay(new Date(Date.UTC(year, 0, 1 + Number(e.target.value))))} />
        <div className="mt-1 flex flex-wrap gap-1.5">
          <button type="button" className={chip(sameDay(day, helsinkiToday()))} onClick={() => { setDay(helsinkiToday()); setMinute(nowMinutes()); }}>{t('explorer.sun_today')}</button>
          {presets.map(([l, d]) => <button key={l} type="button" className={chip(sameDay(day, d))} onClick={() => setDay(d)}>{l}</button>)}
        </div>
      </div>
      <div>
        <label className="flex items-baseline justify-between text-xs"><span className="text-surface-600 dark:text-surface-400">{t('explorer.sun_time')}</span>
          <span className="font-semibold tabular-nums">{hh}.{mm}</span></label>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setPlaying(!playing)} aria-label={t(playing ? 'explorer.sun_pause' : 'explorer.sun_play')}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-500 text-white">
            {playing ? <svg width="12" height="12" viewBox="0 0 12 12"><path d="M2 1h3v10H2zM7 1h3v10H7z" fill="currentColor" /></svg>
              : <svg width="12" height="12" viewBox="0 0 12 12"><path d="M3 1l8 5-8 5z" fill="currentColor" /></svg>}
          </button>
          <input type="range" min={0} max={1439} step={5} value={minute} aria-label={t('explorer.sun_time')} className="w-full accent-amber-500"
            onChange={(e) => setMinute(Number(e.target.value))} />
        </div>
      </div>
      <label className="flex items-center justify-between gap-3 rounded-lg border border-surface-200 dark:border-surface-800 px-3 py-2 cursor-pointer">
        <span className="text-sm font-medium">{t('explorer.shadow_toggle')}</span>
        <input type="checkbox" role="switch" checked={shadows} onChange={(e) => setShadows(e.target.checked)} className="peer sr-only" />
        <span aria-hidden="true" className="relative h-5 w-9 shrink-0 rounded-full bg-surface-300 dark:bg-surface-700 transition-colors peer-checked:bg-amber-500 peer-focus-visible:ring-2 peer-focus-visible:ring-amber-400 after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-4" />
      </label>
      {shadows && (
        <p className="text-xs">
          {zoom < SHADOW_MIN_ZOOM ? t('explorer.shadow_zoom')
            : blds === undefined || (loading && !blds) ? '…' : blds === null ? t('explorer.shadow_failed')
            : fillTemplate(t('explorer.shadow_coverage'), { n: String(blds.buildings.length), total: String(blds.total) })}
          {blds?.partial && ` ${t('explorer.shadow_partial')}`}
        </p>
      )}
      <Note>{t('explorer.sun_explain')}</Note>
    </Panel>
  );
};
