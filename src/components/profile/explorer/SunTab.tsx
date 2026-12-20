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
 *    darker — one occluder behind another changes nothing (/live/ invariant 13).
 *  - In 3D, MapLibre's light is placed at the sun, so extruded walls are lit as they are.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type maplibregl from 'maplibre-gl';
import { t, fillTemplate } from './i18nBits';
import { sunPosition, sunTimes } from '../../../utils/sun';
import { resolveBuildings, buildingsFromShard, type ResolvedBuildings } from '../../../live/buildingShards';
import { emitSweptPath, orientProjected, shadowLengthMetres, lonLatToMercator, type Bbox, type Pt } from '../../../live/shadows';
import { drop, setGeo } from './mapUtil';
import { Note, Panel, type TabProps } from './shared';
import type { LngLat } from './geo';
import { TZ, helsinkiInstant, helsinkiToday, nowMinutes } from './time';

const SHADOW_MIN_ZOOM = 15;
/** Longest shadow drawn here: a viewport-sized canvas, not a continent (cf. /live/'s 12 km). */
const MAX_SHADOW_M = 1500;

const fmtTime = (d: Date | null) => (d ? d.toLocaleTimeString('fi-FI', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '–');
const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const dir = (az: number) => COMPASS[Math.round(((az % 360) + 360) % 360 / 45) % 8];

/** A point `m` metres from `c` along compass bearing `b`. */
function along(c: LngLat, b: number, m: number): LngLat {
  const r = (b * Math.PI) / 180;
  return [c[0] + (m * Math.sin(r)) / (111320 * Math.cos((c[1] * Math.PI) / 180)), c[1] + (m * Math.cos(r)) / 111320];
}

export const SunTab: React.FC<TabProps> = ({ map, point, pointLabel }) => {
  const [day, setDay] = useState(helsinkiToday);
  const [minute, setMinute] = useState(nowMinutes);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(() => map?.getZoom() ?? 14);
  const [blds, setBlds] = useState<ResolvedBuildings | null | undefined>(undefined);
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

  // Zoom in on the point when the tab opens; track zoom for the sector size and shadows.
  useEffect(() => {
    if (!map) return;
    if (map.getZoom() < 16) map.easeTo({ center: point, zoom: 16, duration: 800 });
    const z = () => setZoom(map.getZoom());
    map.on('zoomend', z);
    return () => { map.off('zoomend', z); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on opening
  }, [map]);

  // The sector: sunrise → sunset bearings around the point, hour ticks, the sun now.
  useEffect(() => {
    if (!map) return;
    const mpp = (78271.517 * Math.cos((point[1] * Math.PI) / 180)) / 2 ** zoom;
    const R = 110 * mpp;
    const hours: Array<{ az: number; h: number }> = [];
    for (let h = 0; h < 24; h++) {
      const p = sunPosition(helsinkiInstant(day, h * 60), point[1], point[0]);
      if (p.altitude > 0) hours.push({ az: p.azimuth, h });
    }
    const arc: LngLat[] = [];
    if (times.sunrise && times.sunset) {
      for (let i = 0; i <= 48; i++) {
        const tm = new Date(times.sunrise.getTime() + ((times.sunset.getTime() - times.sunrise.getTime()) * i) / 48);
        arc.push(along(point, sunPosition(tm, point[1], point[0]).azimuth, R));
      }
    }
    const up = pos.altitude > 0;
    const sunAt = along(point, pos.azimuth, R * 1.15);
    setGeo(map, 'sun', {
      type: 'FeatureCollection',
      features: [
        ...(arc.length ? [{ type: 'Feature' as const, properties: { k: 'fan' }, geometry: { type: 'Polygon' as const, coordinates: [[point, ...arc, point]] } }] : []),
        ...hours.map((x) => ({ type: 'Feature' as const, properties: { k: 'tick', h: String(x.h) }, geometry: { type: 'Point' as const, coordinates: along(point, x.az, R) } })),
        ...(up ? [
          { type: 'Feature' as const, properties: { k: 'ray' }, geometry: { type: 'LineString' as const, coordinates: [point, sunAt] } },
          { type: 'Feature' as const, properties: { k: 'sun' }, geometry: { type: 'Point' as const, coordinates: sunAt } },
        ] : []),
      ],
    });
    if (!map.getLayer('sun-fan')) {
      map.addLayer({ id: 'sun-fan', type: 'fill', source: 'sun', filter: ['==', ['get', 'k'], 'fan'], paint: { 'fill-color': '#f59e0b', 'fill-opacity': 0.18, 'fill-outline-color': '#f59e0b' } }, 'pt');
      map.addLayer({ id: 'sun-ray', type: 'line', source: 'sun', filter: ['==', ['get', 'k'], 'ray'], paint: { 'line-color': '#f59e0b', 'line-width': 3 } }, 'pt');
      map.addLayer({ id: 'sun-tick', type: 'circle', source: 'sun', filter: ['==', ['get', 'k'], 'tick'], paint: { 'circle-radius': 3, 'circle-color': '#d97706', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1 } }, 'pt');
      map.addLayer({ id: 'sun-label', type: 'symbol', source: 'sun', filter: ['==', ['get', 'k'], 'tick'], layout: { 'text-field': ['get', 'h'], 'text-size': 11, 'text-offset': [0, -1.1], 'text-font': ['Noto Sans Regular'] }, paint: { 'text-color': '#92400e', 'text-halo-color': '#fff', 'text-halo-width': 1.5 } }, 'pt');
      map.addLayer({ id: 'sun-dot', type: 'circle', source: 'sun', filter: ['==', ['get', 'k'], 'sun'], paint: { 'circle-radius': 10, 'circle-color': '#fbbf24', 'circle-stroke-color': '#f59e0b', 'circle-stroke-width': 2 } }, 'pt');
    }
    // 3D: light the extrusions from where the sun actually is.
    try { map.setLight({ anchor: 'map', position: [1.5, pos.azimuth, Math.max(0, Math.min(90, 90 - pos.altitude))], intensity: up ? 0.5 : 0.15 }); } catch { /* style mid-swap */ }
  }, [map, point, day, times, pos.azimuth, pos.altitude, zoom]);

  // Buildings for the view, refetched only when the view leaves what was loaded.
  useEffect(() => {
    if (!map) return;
    let ac: AbortController | null = null;
    const load = () => {
      if (map.getZoom() < SHADOW_MIN_ZOOM) return;
      const b = map.getBounds();
      const view: Bbox = { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() };
      const L = loaded.current;
      if (L && view.south >= L.south && view.north <= L.north && view.west >= L.west && view.east <= L.east) return;
      const padLat = (view.north - view.south) * 0.5, padLon = (view.east - view.west) * 0.5;
      const want = { south: view.south - padLat, north: view.north + padLat, west: view.west - padLon, east: view.east + padLon };
      ac?.abort();
      ac = new AbortController();
      setBlds(undefined);
      const signal = ac.signal;
      resolveBuildings(want, signal).then((r) => { loaded.current = want; setBlds(r); }, (e) => {
        if (e?.name === 'AbortError') return;
        // Overpass refused (rate limit, timeout): the measured city model still answers
        // for its own rectangle, so draw that and say the rest is missing.
        buildingsFromShard(want).then((b) => {
          if (signal.aborted) return;
          if (!b) { setBlds(null); return; }
          loaded.current = want;
          setBlds({ buildings: b, total: b.length, source: 'city_model', measured: b.length, osmWithHeight: 0, osmTotal: 0, partial: true });
        }, () => !signal.aborted && setBlds(null));
      });
    };
    load();
    map.on('moveend', load);
    return () => { map.off('moveend', load); ac?.abort(); };
  }, [map]);

  // Shadows: one canvas over the loaded box, one fill, one opacity.
  useEffect(() => {
    if (!map) return;
    const L = loaded.current;
    if (!blds || !L || pos.altitude <= 0) { drop(map, ['sun-shade'], ['sun-shade']); return; }
    const [x0, y0] = lonLatToMercator(L.west, L.north);
    const [x1, y1] = lonLatToMercator(L.east, L.south);
    const W = 2048, H = Math.max(64, Math.min(2048, Math.round((W * (y1 - y0)) / (x1 - x0))));
    const c = canvas.current ?? (canvas.current = document.createElement('canvas'));
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#000';
    ctx.beginPath();
    const sx = W / (x1 - x0), sy = H / (y1 - y0);
    const b = ((pos.azimuth + 180) * Math.PI) / 180;
    for (const bd of blds.buildings) {
      // Unit-square Mercator per ground metre: 1 / (equator · cos lat).
      const k = 1 / (40075016.686 * Math.cos((bd.ring[0][1] * Math.PI) / 180));
      const len = Math.min(shadowLengthMetres(bd.height, pos.altitude), MAX_SHADOW_M) * k;
      const pts: Pt[] = bd.ring.map(([lon, lat]) => { const [x, y] = lonLatToMercator(lon, lat); return [(x - x0) * sx, (y - y0) * sy]; });
      emitSweptPath(ctx as unknown as Parameters<typeof emitSweptPath>[0], orientProjected(pts), Math.sin(b) * len * sx, -Math.cos(b) * len * sy); // y grows south
    }
    ctx.fill('nonzero');
    const coords: [[number, number], [number, number], [number, number], [number, number]] = [[L.west, L.north], [L.east, L.north], [L.east, L.south], [L.west, L.south]];
    const src = map.getSource('sun-shade') as maplibregl.CanvasSource | undefined;
    if (src) { src.setCoordinates(coords); src.play(); requestAnimationFrame(() => src.pause()); }
    else {
      map.addSource('sun-shade', { type: 'canvas', canvas: c, coordinates: coords, animate: false });
      map.addLayer({ id: 'sun-shade', type: 'raster', source: 'sun-shade', paint: { 'raster-opacity': 0.32, 'raster-fade-duration': 0 } }, 'nb-fill');
    }
  }, [map, blds, pos.azimuth, pos.altitude]);

  useEffect(() => () => {
    if (!map) return;
    drop(map, ['sun-shade', 'sun-dot', 'sun-label', 'sun-tick', 'sun-ray', 'sun-fan'], ['sun-shade', 'sun']);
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
      <p className="text-xs">
        {zoom < SHADOW_MIN_ZOOM ? t('explorer.shadow_zoom')
          : blds === undefined ? '…' : blds === null ? t('explorer.shadow_failed')
          : fillTemplate(t('explorer.shadow_coverage'), { n: String(blds.buildings.length), total: String(blds.total) })}
        {blds?.partial && ` ${t('explorer.shadow_partial')}`}
      </p>
      <Note>{t('explorer.sun_explain')}</Note>
    </Panel>
  );
};
