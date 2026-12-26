/**
 * Aurinko: where the sun is from the point at any moment of the year, and the shadows that
 * everything around it casts then.
 *
 *  - Sun: src/utils/sun.ts (the /live/ page's ephemeris). sunTimes anchors on the SOLAR day,
 *    so it is asked at local noon (CLAUDE.md, /live/ realtime feeds 16).
 *  - Shadows: every building on the map, trees and the terrain, drawn on the GPU by
 *    shade/shadeLayer.ts from tiles shade/shadeWorker.ts fetches and decodes off the main
 *    thread. The heights and where they come from: shade/heights.ts. A building no source
 *    knows the height of is given an assumed one, and the panel says how many those are.
 *    They are off until switched on (nothing is fetched before). Moving the clock only
 *    changes the sun's direction, so a scrub and Play run at the screen's own rate.
 *  - That layer also draws the buildings, walls and roofs at the heights that cast, so shade
 *    falls on them too. With shadows off the map's own extrusions are lit from the sun.
 *  - UV: the clear-sky index of /live/uv/ (src/live/uvTheory.ts), from the sun's height alone.
 *    It knows nothing of clouds or of the shadows above, and the panel says so.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { t, fillTemplate } from './i18nBits';
import { getLang } from '../../../utils/i18n';
import { sunPosition, sunTimes } from '../../../utils/sun';
import { BUILDINGS_ID, SOFT_LIGHT, aboveRoadsId } from '../../../utils/map3d';
import { ShadeLayer, type ShadeState } from './shade/shadeLayer';
import { clearSkyUvi, sunDistanceFactor } from '../../../live/uvTheory';
import { drop } from './mapUtil';
import { Note, Panel, type TabProps } from './shared';
import { UvDay } from './UvDay';
import { SunDome, type SkyPoint, type SunClock } from './sunDome';
import { TZ, helsinkiInstant, helsinkiToday, nowMinutes } from './time';

/** Below this the view holds more tiles of buildings than the shadow layer keeps at once. */
const SHADOW_MIN_ZOOM = 13.5;
/** Play: minutes of sun per second. */
const PLAY_SPEED = 90;

const HM = new Intl.DateTimeFormat('fi-FI', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const fmtTime = (d: Date | null) => (d ? HM.format(d) : '–');
const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const dir = (az: number) => COMPASS[Math.round(((az % 360) + 360) % 360 / 45) % 8];

export const SunTab: React.FC<TabProps> = ({ map, point, pointLabel, finnish, dark }) => {
  // Off until asked for: nothing is fetched before.
  const [shadows, setShadows] = useState(false);
  const [day, setDay] = useState(helsinkiToday);
  const [minute, setMinute] = useState(nowMinutes);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(() => map?.getZoom() ?? 14);
  const [shade, setShade] = useState<ShadeState | null>(null);
  const layer = useRef<ShadeLayer | null>(null);

  const when = useMemo(() => helsinkiInstant(day, minute), [day, minute]);
  const pos = sunPosition(when, point[1], point[0]);
  const times = useMemo(() => sunTimes(helsinkiInstant(day, 12 * 60), point[1], point[0]), [day, point]);
  const year = day.getUTCFullYear();
  const presets: Array<[string, Date]> = [
    [t('explorer.sun_spring'), new Date(Date.UTC(year, 2, 20))], [t('explorer.sun_summer'), new Date(Date.UTC(year, 5, 21))],
    [t('explorer.sun_autumn'), new Date(Date.UTC(year, 8, 23))], [t('explorer.sun_winter'), new Date(Date.UTC(year, 11, 21))],
  ];
  const doy = Math.round((day.getTime() - Date.UTC(year, 0, 1)) / 864e5);

  // Play: smoothly through the day, wrapping at midnight.
  useEffect(() => {
    if (!playing) return;
    let last = performance.now(), id = 0;
    const tick = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      setMinute((m) => (m + (dt / 1000) * PLAY_SPEED) % 1440);
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing]);

  // Zoom in on the point when the tab opens; track zoom for the shadows.
  useEffect(() => {
    if (!map) return;
    if (map.getZoom() < 16) map.easeTo({ center: point, zoom: 16, duration: 800 });
    const z = () => setZoom(map.getZoom());
    map.on('zoomend', z);
    return () => { map.off('zoomend', z); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on opening
  }, [map]);

  // The sun clock (after suncalc.org), as a dome over the point: sunDome.ts. The path changes
  // with the day, the sun with every frame.
  const sky = useMemo(() => {
    const path = Array.from({ length: 145 }, (_, i): SkyPoint => {
      const p = sunPosition(helsinkiInstant(day, i * 10), point[1], point[0]);
      return [p.azimuth, p.altitude];
    });
    const bearing = (d: Date | null) => d && sunPosition(d, point[1], point[0]).azimuth;
    return { point, path, rise: bearing(times.sunrise), set: bearing(times.sunset) };
  }, [point, day, times]);
  const clock = useMemo<SunClock>(() => ({ ...sky, sun: [pos.azimuth, pos.altitude] }), [sky, pos.azimuth, pos.altitude]);
  const dome = useRef<SunDome | null>(null);
  useEffect(() => {
    if (!map) return;
    if (dome.current && map.getLayer('sun-dome')) dome.current.set(clock);
    else map.addLayer(dome.current = new SunDome(clock));
  }, [map, clock]);

  // With shadows on, their layer draws the buildings itself, lit and shaded; the map's own
  // plain ones step aside once it has some.
  const near = zoom >= SHADOW_MIN_ZOOM;
  const built = shade ? Object.values(shade.counts).reduce((a, n) => a + n, 0) : 0;
  const own = built > 0;
  useEffect(() => {
    if (!map || !own) return;
    const show = (v: 'none' | 'visible') => { try { if (map.getLayer(BUILDINGS_ID)) map.setLayoutProperty(BUILDINGS_ID, 'visibility', v); } catch { /* gone */ } };
    show('none');
    return () => show('visible');
  }, [map, own]);
  // Until then the map's are lit from where the sun is. Whole degrees: a finer step cannot
  // be seen on a wall, and each costs the map a repaint. Never lower than 45°: this light has
  // no shadows to show, and a flat roof under a low one would only go dark.
  const lightAz = Math.round(pos.azimuth), lightAlt = Math.round(pos.altitude);
  useEffect(() => {
    if (!map || own) return;
    try { map.setLight({ anchor: 'map', position: [1.5, lightAz, Math.max(0, Math.min(45, 90 - lightAlt))], intensity: lightAlt > 0 ? 0.3 : 0.1 }); } catch { /* style mid-swap */ }
  }, [map, own, lightAz, lightAlt]);

  // Shadows: one GPU layer, there while switched on and close enough.
  useEffect(() => {
    if (!map || !shadows || !near) return;
    const l = new ShadeLayer(finnish, dark, (n) => setShade((p) => (JSON.stringify(p) === JSON.stringify(n) ? p : n)));
    layer.current = l;
    map.addLayer(l, aboveRoadsId(map));
    return () => { layer.current = null; drop(map, ['sun-shade']); setShade(null); };
  }, [map, shadows, near, finnish, dark]);
  useEffect(() => { layer.current?.setSun(pos.azimuth, pos.altitude); }, [map, shadows, near, finnish, pos.azimuth, pos.altitude]);

  useEffect(() => () => {
    if (!map) return;
    drop(map, ['sun-dome']);
    try { map.setLight(SOFT_LIGHT); } catch { /* gone */ }
  }, [map]);

  // The day's UV from the path already computed: one value every ten minutes.
  const uvDist = sunDistanceFactor(day.getTime());
  const uv = useMemo(() => sky.path.map(([, alt]) => clearSkyUvi(alt, uvDist)), [sky, uvDist]);

  const hh = String(Math.floor(minute / 60)).padStart(2, '0'), mm = String(Math.floor(minute) % 60).padStart(2, '0');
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
          <input type="range" min={0} max={1439} step={1} value={Math.floor(minute)} aria-label={t('explorer.sun_time')} className="w-full accent-amber-500"
            onChange={(e) => setMinute(Number(e.target.value))} />
        </div>
      </div>
      <UvDay day={uv} minute={minute} now={clearSkyUvi(pos.altitude, uvDist)} />
      <label className="flex items-center justify-between gap-3 rounded-lg border border-surface-200 dark:border-surface-800 px-3 py-2 cursor-pointer">
        <span className="text-sm font-medium">{t('explorer.shadow_toggle')}</span>
        <input type="checkbox" role="switch" checked={shadows} onChange={(e) => setShadows(e.target.checked)} className="peer sr-only" />
        <span aria-hidden="true" className="relative h-5 w-9 shrink-0 rounded-full bg-surface-300 dark:bg-surface-700 transition-colors peer-checked:bg-amber-500 peer-focus-visible:ring-2 peer-focus-visible:ring-amber-400 after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-4" />
      </label>
      {shadows && (
        <p className="text-xs">
          {!near ? t('explorer.shadow_zoom') : shade?.unsupported ? t('explorer.shadow_unsupported')
            : !built ? (shade && !shade.loading && shade.failed.includes('b') ? t('explorer.shadow_failed') : '…')
            : fillTemplate(t('explorer.shadow_coverage'), { n: built.toLocaleString(getLang()), known: (built - shade!.counts.assumed).toLocaleString(getLang()) })}
          {built > 0 && !shade!.loading && shade!.failed.length > 0 && ` ${t('explorer.shadow_partial')}`}
        </p>
      )}
      <Note>{t('explorer.sun_explain')}</Note>
    </Panel>
  );
};
