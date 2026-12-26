/**
 * Reitti: from the point to anywhere — a searched address or a clicked spot — by public
 * transport, on foot, by bike or by car, now / departing / arriving / a weekday morning.
 * Itineraries are Digitransit's (route.ts); the chosen one is drawn leg by leg.
 */
import React, { useEffect, useRef, useState } from 'react';
import { t } from './i18nBits';
import { getLang } from '../../../utils/i18n';
import { geocodeAddressDetailed, type GeocodeResult } from '../../../utils/geocode';
import { plan, ROUTING_ENABLED, MODE_COLOR, nextWeekdayMorning, type Itinerary, type TravelMode } from './route';
import { drop, setGeo } from './mapUtil';
import { Note, Panel, Pills, type TabProps } from './shared';
import type { LngLat } from './geo';
import { TZ, fromHelsinkiWall, toHelsinkiWall } from './time';
import { CyclingCard } from './helsinkiLazy';

type WhenKind = 'now' | 'depart' | 'arrive' | 'morning';

// Finnish time whatever the visitor's own zone: that is what the stops' timetables say.
const hm = (ms: number) => new Date(ms).toLocaleTimeString(getLang(), { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const mins = (s: number) => {
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

const RoutePanel: React.FC<TabProps> = ({ map, point, pointLabel, clickRef }) => {
  const [dest, setDest] = useState<{ p: LngLat; label: string } | null>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<GeocodeResult[]>([]);
  const [mode, setMode] = useState<TravelMode>('transit');
  const [whenKind, setWhenKind] = useState<WhenKind>('now');
  const [at, setAt] = useState(() => toHelsinkiWall(new Date()));
  const [its, setIts] = useState<Itinerary[] | null | undefined>(undefined);
  const [sel, setSel] = useState(0);
  const searchAc = useRef<AbortController | null>(null);

  // While this tab is open a map click sets the destination instead of moving the point.
  useEffect(() => {
    clickRef.current = (p) => setDest({ p, label: t('explorer.route_clicked') });
    return () => { clickRef.current = null; };
  }, [clickRef]);

  useEffect(() => {
    searchAc.current?.abort();
    if (q.trim().length < 3 || dest?.label === q) { setHits([]); return; }
    const ac = new AbortController();
    searchAc.current = ac;
    const id = setTimeout(() => geocodeAddressDetailed(q, ac.signal).then((r) => !ac.signal.aborted && setHits(r.results)), 300);
    return () => { clearTimeout(id); ac.abort(); };
  }, [q, dest]);

  useEffect(() => {
    if (!dest || !ROUTING_ENABLED) return;
    const ac = new AbortController();
    setIts(undefined); setSel(0);
    const when = whenKind === 'now' || (whenKind !== 'morning' && !at) ? { kind: 'now' as const }
      : whenKind === 'morning' ? { kind: 'depart' as const, at: nextWeekdayMorning(new Date()) }
      : { kind: whenKind, at: fromHelsinkiWall(at) };
    plan(point, dest.p, mode, when, ac.signal).then(setIts, () => !ac.signal.aborted && setIts(null));
    return () => ac.abort();
  }, [point, dest, mode, whenKind, at]);

  // Map: the chosen itinerary's legs, coloured by mode, and the destination.
  useEffect(() => {
    if (!map) return;
    const it = its?.[sel];
    setGeo(map, 'rt', {
      type: 'FeatureCollection',
      features: [
        ...(it?.legs ?? []).filter((l) => l.line.length > 1).map((l) => ({ type: 'Feature' as const, properties: { c: MODE_COLOR[l.mode] ?? '#2563eb', walk: l.mode === 'WALK' ? 1 : 0 }, geometry: { type: 'LineString' as const, coordinates: l.line } })),
        ...(dest ? [{ type: 'Feature' as const, properties: { dest: 1 }, geometry: { type: 'Point' as const, coordinates: dest.p } }] : []),
      ],
    });
    if (!map.getLayer('rt-line')) {
      map.addLayer({ id: 'rt-line', type: 'line', source: 'rt', filter: ['==', ['get', 'walk'], 0], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'c'], 'line-width': 5 } }, 'pt');
      map.addLayer({ id: 'rt-walk', type: 'line', source: 'rt', filter: ['==', ['get', 'walk'], 1], layout: { 'line-cap': 'round' }, paint: { 'line-color': ['get', 'c'], 'line-width': 3, 'line-dasharray': [0.5, 2] } }, 'pt');
      map.addLayer({ id: 'rt-dest', type: 'circle', source: 'rt', filter: ['has', 'dest'], paint: { 'circle-radius': 7, 'circle-color': '#e11d48', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } });
    }
    if (it && dest) {
      const xs = [point[0], dest.p[0]], ys = [point[1], dest.p[1]];
      for (const l of it.legs) for (const [x, y] of l.line) { xs.push(x); ys.push(y); }
      map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: 60, maxZoom: 15, duration: 600 });
    }
  }, [map, its, sel, dest, point]);
  useEffect(() => () => { if (map) drop(map, ['rt-line', 'rt-walk', 'rt-dest'], ['rt']); }, [map]);

  if (!ROUTING_ENABLED) return <Panel title={t('explorer.tab_route')}><p>{t('explorer.route_unavailable')}</p></Panel>;

  return (
    <Panel title={t('explorer.tab_route')}>
      <div className="space-y-2">
        <div className="flex items-center gap-2 text-sm"><span className="h-2.5 w-2.5 rounded-full bg-surface-900 dark:bg-white ring-2 ring-white" />{pointLabel}</div>
        <div className="relative flex items-center gap-2">
          <span className="h-2.5 w-2.5 shrink-0 rounded-sm bg-rose-600" />
          <input value={q} onChange={(e) => { setQ(e.target.value); }} placeholder={t('explorer.route_where')}
            aria-label={t('explorer.route_where')}
            className="w-full rounded-lg border border-surface-300 dark:border-surface-700 bg-white dark:bg-surface-800 px-3 py-2 text-sm" />
          {hits.length > 0 && (
            <ul className="absolute left-5 right-0 top-full z-10 mt-1 rounded-lg border border-surface-200 dark:border-surface-700 bg-white dark:bg-surface-800 shadow-lg">
              {hits.map((h) => (
                <li key={h.label}>
                  <button type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-surface-100 dark:hover:bg-surface-700"
                    onClick={() => { setDest({ p: h.coordinates, label: h.label }); setQ(h.label); setHits([]); }}>{h.label}</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <Pills value={mode} onChange={setMode} options={[['transit', t('explorer.route_transit')], ['walk', t('explorer.route_walk')], ['bike', t('explorer.route_bike')], ['car', t('explorer.route_car')]]} />
      {mode === 'transit' && (
        <>
          <Pills value={whenKind} onChange={setWhenKind} options={[['now', t('explorer.route_now')], ['depart', t('explorer.route_depart')], ['arrive', t('explorer.route_arrive')], ['morning', t('explorer.route_morning')]]} />
          {(whenKind === 'depart' || whenKind === 'arrive') && (
            <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} aria-label={t('explorer.route_time')}
              className="rounded-lg border border-surface-300 dark:border-surface-700 bg-white dark:bg-surface-800 px-2 py-1 text-sm" />
          )}
        </>
      )}
      {!dest ? (
        <p className="rounded-lg bg-brand-50 dark:bg-brand-900/30 px-3 py-2 text-sm">{t('explorer.route_hint')}</p>
      ) : its === undefined ? <p className="text-xs text-surface-600">…</p> : its === null ? (
        <p className="text-xs text-red-600 dark:text-red-400">{t('explorer.route_failed')}</p>
      ) : its.length === 0 ? <p className="text-sm">{t('explorer.route_none')}</p> : (
        <ul className="space-y-2">
          {its.map((it, i) => (
            <li key={i}>
              <button type="button" aria-pressed={sel === i} onClick={() => setSel(i)}
                className={`w-full rounded-lg border p-3 text-left ${sel === i ? 'border-brand-500 bg-brand-50/60 dark:bg-brand-900/20' : 'border-surface-200 dark:border-surface-700'}`}>
                <div className="flex justify-between gap-2"><span className="font-semibold tabular-nums">{hm(it.start)}–{hm(it.end)}</span><span className="font-semibold">{mins(it.duration)}</span></div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1">
                  {it.legs.filter((l) => l.mode !== 'WALK' || it.legs.length === 1).map((l, k) => (
                    <span key={k} className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-white" style={{ background: MODE_COLOR[l.mode] ?? '#2563eb' }}>
                      {l.route ?? t(`explorer.leg_${l.mode.toLowerCase()}`)}
                    </span>
                  ))}
                  {mode === 'transit' && <span className="text-[11px] text-surface-600">· {t('explorer.route_walking')} {Math.round(it.walk)} m</span>}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
      <Note>{t('explorer.route_source')}</Note>
    </Panel>
  );
};

export const RouteTab: React.FC<TabProps> = (tp) => (
  <div className="space-y-3">
    <RoutePanel {...tp} />
    <CyclingCard {...tp} />
  </div>
);
