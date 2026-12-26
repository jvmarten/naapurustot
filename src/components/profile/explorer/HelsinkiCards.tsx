/**
 * The explorer's Helsinki-only cards, one per tab, from the city's open data (helsinki.ts).
 * A lazy chunk: only a profile in Helsinki downloads it.
 *   Alue        the building at the chosen point; the city's statistical sub-area
 *   Palvelut    parking zones and on-street spaces
 *   Tulossa     street works
 *   Ympäristö   tram, metro and combined noise
 *   Reitti      cycling routes on the map
 */
import React, { useEffect, useMemo, useState } from 'react';
import maplibregl from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import { t, fillTemplate } from './i18nBits';
import { getLang } from '../../../utils/i18n';
import { drop, esc, setGeo } from './mapUtil';
import { Note, Panel, Pills, type TabProps } from './shared';
import type { LngLat } from './geo';
import { GUIDELINE, type Period } from './env';
import { kmText } from './radius';
import {
  cityNoiseAt, factsAt, parkingAt, subareaAt, worksNear, worksWithin, today, wmsTiles,
  NOISE_LAYER, PARK_COLOR, PARK_RADIUS, type ParkKind, type SubareaFigures,
} from './helsinki';

const ATTR = '© <a href="https://kartta.hel.fi" target="_blank" rel="noopener">Helsingin kaupunki</a> (CC BY 4.0)';
const fmt = (v: number, digits = 0) => v.toLocaleString(getLang(), { maximumFractionDigits: digits });
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);
const date = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(getLang(), { day: 'numeric', month: 'numeric', year: 'numeric' });

/** undefined = asking, null = failed (said so, never shown as "nothing here"). */
function useAsk<T>(ask: (p: LngLat, signal: AbortSignal) => Promise<T>, point: LngLat): { v: T } | null | undefined {
  const [got, setGot] = useState<{ v: T } | null | undefined>(undefined);
  useEffect(() => {
    const ac = new AbortController();
    setGot(undefined);
    ask(point, ac.signal).then((v) => !ac.signal.aborted && setGot({ v }), () => !ac.signal.aborted && setGot(null));
    return () => ac.abort();
  }, [ask, point]);
  return got;
}

const Wait: React.FC<{ failed: boolean }> = ({ failed }) => failed
  ? <p className="text-xs text-red-600 dark:text-red-400">{t('explorer.env_failed')}</p>
  : <p className="text-xs text-surface-600">…</p>;

const Facts: React.FC<{ rows: Array<[string, string | number | null | undefined | false]> }> = ({ rows }) => (
  <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
    {rows.filter(([, v]) => v).map(([k, v]) => (
      <div key={k}><dt className="text-[11px] text-surface-600 dark:text-surface-400">{k}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>
    ))}
  </dl>
);

const Dot: React.FC<{ color: string }> = ({ color }) => <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: color }} />;

/** One of the city's WMS layers on the map while `layers` is set. */
function useWms(map: maplibregl.Map | null, id: string, layers: string | null, opacity: number) {
  useEffect(() => {
    if (!map || !layers) return;
    drop(map, [id], [id]);
    map.addSource(id, { type: 'raster', tiles: [wmsTiles(layers)], tileSize: 512, attribution: ATTR });
    map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': opacity } }, 'nb-fill');
    return () => drop(map, [id], [id]);
  }, [map, id, layers, opacity]);
}

/** Coloured areas (`c`) whose click shows `h`; the explorer's own click handler skips the fill. */
function useAreas(map: maplibregl.Map | null, id: string, data: FeatureCollection | null) {
  useEffect(() => {
    if (!map || !data) return;
    setGeo(map, id, data);
    if (!map.getLayer(id)) {
      // Under the tab's own dots (permits, services), or they could be neither seen nor clicked.
      const under = ['pmt', 'svc'].find((l) => map.getLayer(l)) ?? 'pt';
      map.addLayer({ id, type: 'fill', source: id, paint: { 'fill-color': ['get', 'c'], 'fill-opacity': 0.45 } }, under);
      map.addLayer({ id: `${id}-l`, type: 'line', source: id, paint: { 'line-color': ['get', 'c'], 'line-width': 1.5 } }, under);
    }
  }, [map, id, data]);
  useEffect(() => {
    if (!map) return;
    const onClick = (e: maplibregl.MapLayerMouseEvent) => {
      const h = e.features?.[0]?.properties?.h as string | undefined;
      if (h) new maplibregl.Popup({ maxWidth: '260px' }).setLngLat(e.lngLat).setHTML(h).addTo(map);
    };
    map.on('click', id, onClick);
    return () => { map.off('click', id, onClick); drop(map, [id, `${id}-l`], [id]); };
  }, [map, id]);
}

// ── Alue ─────────────────────────────────────────────────────────────────────────────────
export const BuildingCard: React.FC<TabProps> = ({ map, point }) => {
  const got = useAsk(factsAt, point);
  const b = got?.v.building;
  const outline = useMemo<FeatureCollection>(() => ({
    type: 'FeatureCollection',
    features: b?.geometry ? [{ type: 'Feature', properties: {}, geometry: b.geometry }] : [],
  }), [b]);
  useEffect(() => {
    if (!map) return;
    setGeo(map, 'hel-bld', outline);
    if (!map.getLayer('hel-bld')) map.addLayer({ id: 'hel-bld', type: 'line', source: 'hel-bld', paint: { 'line-color': '#ea580c', 'line-width': 3 } }, 'pt');
  }, [map, outline]);
  useEffect(() => () => { if (map) drop(map, ['hel-bld'], ['hel-bld']); }, [map]);

  const lang = getLang();
  // t() answers the key itself for a code the city's list doesn't have: leave that fact out.
  const coded = (group: string, code: string) => {
    const key = `explorer.hel_${group}_${code}`, label = code && t(key);
    return label === key ? '' : label;
  };
  const f = got?.v;
  return (
    <Panel title={t('explorer.hel_building')} sub={b ? (lang === 'sv' ? b.sv : b.fi) : undefined}>
      {!f ? <Wait failed={got === null} /> : (
        <>
          {!b ? <p>{t('explorer.hel_building_none')}</p> : (
            <Facts rows={[
              // The register's type is Finnish only.
              [t('explorer.hel_b_type'), lang === 'fi' && b.type],
              [t('explorer.hel_b_year'), b.year],
              [t('explorer.hel_b_storeys'), b.storeys && fmt(b.storeys)],
              [t('explorer.hel_b_flats'), b.flats && fmt(b.flats)],
              [t('explorer.hel_b_area'), b.floorArea && `${fmt(b.floorArea)} m²`],
              [t('explorer.hel_b_heat'), coded('heat', b.heat)],
              [t('explorer.hel_b_frame'), coded('frame', b.frame)],
              [t('explorer.hel_b_facade'), coded('facade', b.facade)],
              [t('explorer.hel_b_lift'), b.lift && t('explorer.hel_b_lift_yes')],
            ]} />
          )}
          {f.protection && (
            <details className="rounded-lg bg-surface-100 dark:bg-surface-900 px-3 py-2 text-xs">
              <summary className="cursor-pointer font-semibold">{t('explorer.hel_protected')}{f.protection.mark && ` (${f.protection.mark})`}</summary>
              <p lang="fi" className="mt-1.5 leading-snug">{f.protection.text}</p>
            </details>
          )}
          {f.banUntil && <p className="rounded-lg bg-amber-50 dark:bg-amber-900/30 text-amber-800 dark:text-amber-200 px-3 py-2 text-xs">{fillTemplate(t('explorer.hel_ban'), { date: date(f.banUntil) })}</p>}
          <Note>{t('explorer.hel_building_source')}</Note>
        </>
      )}
    </Panel>
  );
};

export const SubareaCard: React.FC<TabProps & { box?: string }> = ({ point, box }) => {
  const got = useAsk(subareaAt, point);
  const a = got?.v;
  if (got && !a) return null; // a point out at sea or over the city border
  const pct = (k: keyof SubareaFigures) => a && a.own[k] != null && [fmt(a.own[k], 1), a.city[k] != null ? fmt(a.city[k], 1) : '–'];
  const rows = (['degree', 'foreign', 'owned', 'rented', 'unemployed'] as const).map((k) => [k, pct(k)] as const).filter(([, v]) => v);
  return (
    <Panel box={box} title={a ? (getLang() === 'sv' ? a.sv : a.fi) : t('explorer.hel_subarea')} sub={t('explorer.hel_subarea_sub')}>
      {!a ? <Wait failed={got === null} /> : (
        <>
          <Facts rows={[
            [t('explorer.fact_population'), a.own.residents && fmt(a.own.residents)],
            [t('explorer.hel_income'), a.income && `${fmt(a.income)} €`],
          ]} />
          {rows.length > 0 && (
            <table className="w-full text-sm">
              <thead><tr className="text-xs text-surface-600 dark:text-surface-400"><th /><th className="text-right font-normal">{t('explorer.hel_here')}</th><th className="text-right font-normal">Helsinki</th></tr></thead>
              <tbody>
                {rows.map(([k, v]) => (
                  <tr key={k}><th scope="row" className="py-1 pr-2 text-left font-normal">{t(`explorer.hel_${k}`)}</th>
                    <td className="text-right font-semibold tabular-nums">{(v as string[])[0]} %</td><td className="text-right tabular-nums">{(v as string[])[1]} %</td></tr>
                ))}
              </tbody>
            </table>
          )}
          <Note>{t('explorer.hel_subarea_source')}</Note>
        </>
      )}
    </Panel>
  );
};

// ── Palvelut ─────────────────────────────────────────────────────────────────────────────
const PARK_KINDS = Object.keys(PARK_COLOR) as ParkKind[];

export const ParkingCard: React.FC<TabProps> = ({ map, point, pointLabel }) => {
  const got = useAsk(parkingAt, point);
  const p = got?.v;
  const [show, setShow] = useState<'off' | 'on'>('off');
  const data = useMemo<FeatureCollection>(() => ({
    type: 'FeatureCollection',
    features: show === 'off' ? [] : (p?.spots ?? []).map((x) => ({
      type: 'Feature', geometry: x.geometry, properties: {
        c: PARK_COLOR[x.kind],
        h: `<strong>${esc(t(`explorer.hel_park_${x.kind}`))}</strong>`
          + [x.hours && `${t('explorer.hel_park_hours')} ${x.hours}`, x.limit && `${t('explorer.hel_park_limit')} ${x.limit}`,
            x.spaces && fillTemplate(t('explorer.hel_park_spaces'), { n: String(x.spaces) }),
            x.permit && fillTemplate(t('explorer.hel_park_permit_ok'), { code: x.permit })].filter(Boolean).map((l) => `<br>${esc(l as string)}`).join(''),
      },
    })),
  }), [p, show]);
  useAreas(map, 'hel-park', data);
  const total = (k: ParkKind) => (p?.spots ?? []).reduce((a, x) => a + (x.kind === k ? x.spaces : 0), 0);
  return (
    <Panel title={t('explorer.hel_parking')} sub={pointLabel}>
      {!p ? <Wait failed={got === null} /> : (
        <>
          <Facts rows={[
            [t('explorer.hel_park_zone'), p.permit ? `${p.permit.code} · ${p.permit.name}` : t('explorer.hel_park_no_zone')],
            [t('explorer.hel_park_fee'), p.fee ? `${p.fee.zone}${p.fee.perHour ? ` · ${p.fee.perHour} €/h` : ''}` : t('explorer.hel_park_no_zone')],
          ]} />
          <h4 className="font-semibold">{fillTemplate(t('explorer.hel_park_street'), { m: String(PARK_RADIUS) })}</h4>
          <ul className="space-y-1">
            {/* A kind with nothing here is left out, except paid: "0" there is the good news. */}
            {PARK_KINDS.filter((k) => k === 'paid' || total(k) > 0).map((k) => (
              <li key={k} className="flex items-center gap-2 text-sm"><Dot color={PARK_COLOR[k]} /><span className="flex-1">{t(`explorer.hel_park_${k}`)}</span><span className="font-semibold tabular-nums">{fmt(total(k))}</span></li>
            ))}
          </ul>
          <Pills label={t('explorer.hel_map')} value={show} onChange={setShow} options={[['off', t('explorer.off')], ['on', t('explorer.flood_show')]]} />
        </>
      )}
      <Note>{t('explorer.hel_parking_source')}</Note>
    </Panel>
  );
};

// ── Tulossa ──────────────────────────────────────────────────────────────────────────────
const WORK_COLOR = { now: '#ea580c', later: '#0891b2' };

export const WorksCard: React.FC<TabProps & { radius: number; reach: number }> = ({ map, point, pointLabel, radius, reach }) => {
  const ask = useMemo(() => (p: LngLat, signal: AbortSignal) => worksNear(p, reach, signal), [reach]);
  const got = useAsk(ask, point);
  const day = today();
  const works = useMemo(() => worksWithin(got?.v ?? [], point, radius), [got, point, radius]);
  const color = (from: string) => WORK_COLOR[from <= day ? 'now' : 'later'];
  const data = useMemo<FeatureCollection>(() => ({
    type: 'FeatureCollection',
    features: works.flatMap((w) => w.geometries.map((geometry) => ({
      type: 'Feature' as const, geometry, properties: {
        c: WORK_COLOR[w.from <= day ? 'now' : 'later'], h: `<strong>${esc(w.place)}</strong><br>${esc(cut(w.what, 200))}<br>${esc(`${date(w.from)}–${date(w.to)}`)}`,
      },
    }))),
  }), [works, day]);
  useAreas(map, 'hel-works', data);
  return (
    <Panel title={t('explorer.hel_works')} sub={fillTemplate(t('explorer.permits_sub'), { place: pointLabel, r: kmText(radius) })}>
      {!got ? <Wait failed={got === null} /> : works.length === 0 ? <p>{t('explorer.hel_works_none')}</p> : (
        <>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
            {(['now', 'later'] as const).map((k) => (
              <span key={k} className="inline-flex items-center gap-1.5"><Dot color={WORK_COLOR[k]} />{t(`explorer.hel_works_${k}`)}
                <span className="tabular-nums text-surface-600 dark:text-surface-400">{works.filter((w) => (w.from <= day) === (k === 'now')).length}</span></span>
            ))}
          </div>
          <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
            {works.slice(0, 60).map((w) => (
              <li key={w.id} className="flex gap-2 text-xs leading-snug">
                <span className="mt-1 h-2 w-2 shrink-0 rounded-sm" style={{ background: color(w.from) }} />
                <span className="min-w-0"><span lang="fi"><span className="font-medium">{cut(w.place, 70)}</span>{w.what && ` · ${cut(w.what, 110)}`}</span>
                  <span className="text-surface-600 dark:text-surface-400"> · {date(w.from)}–{date(w.to)}</span></span>
              </li>
            ))}
          </ul>
        </>
      )}
      <Note>{t('explorer.hel_works_source')}</Note>
    </Panel>
  );
};

// ── Ympäristö ────────────────────────────────────────────────────────────────────────────
/** The survey's own band fills (its SLD), lowest first. */
const BANDS: Array<[number, string, boolean]> = [
  [40, '#CCFF63', false], [45, '#9BFF00', false], [50, '#009B00', true], [55, '#FFFF00', false], [60, '#FFD763', false],
  [65, '#FF9B00', false], [70, '#FF0000', true], [75, '#9900FF', true],
];
const NoisePill: React.FC<{ db: number | null }> = ({ db }) => {
  const band = db != null && BANDS.filter(([lo]) => lo <= db).pop();
  return band
    ? <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold ${band[2] ? 'text-white' : 'text-surface-900'}`} style={{ background: band[1] }}>{band[0] >= 75 ? '> 75 dB' : `${band[0]}–${band[0] + 5} dB`}</span>
    : <span className="text-surface-600">–</span>;
};

export const CityNoiseCard: React.FC<TabProps & { show: 'off' | Period; setShow: (v: 'off' | Period) => void }> = ({ map, point, show, setShow }) => {
  const got = useAsk(cityNoiseAt, point);
  const v = got?.v;
  useWms(map, 'hel-noise', show === 'off' ? null : `avoindata:${NOISE_LAYER.all[show]}`, 0.6);
  const over = v && ((v.all.day ?? 0) >= GUIDELINE.day || (v.all.night ?? 0) >= GUIDELINE.night);
  return (
    <Panel title={t('explorer.hel_noise')}>
      {!v ? <Wait failed={got === null} /> : (
        <>
          <table className="w-full text-sm">
            <thead><tr className="text-xs text-surface-600 dark:text-surface-400"><th /><th className="text-left font-normal">{t('explorer.noise_day')}</th><th className="text-left font-normal">{t('explorer.noise_night')}</th></tr></thead>
            <tbody>
              {(['tram', 'metro', 'all'] as const).map((k) => (
                <tr key={k}><th scope="row" className={`py-1 pr-2 text-left ${k === 'all' ? 'font-semibold' : 'font-normal'}`}>{t(`explorer.hel_noise_${k}`)}</th><td><NoisePill db={v[k].day} /></td><td><NoisePill db={v[k].night} /></td></tr>
              ))}
            </tbody>
          </table>
          {over && <p className="rounded-lg bg-amber-50 dark:bg-amber-900/30 text-amber-800 dark:text-amber-200 px-3 py-2 text-xs">{t('explorer.noise_over')}</p>}
        </>
      )}
      <Pills label={t('explorer.hel_map')} value={show} onChange={setShow}
        options={[['off', t('explorer.off')], ['day', t('explorer.noise_day')], ['night', t('explorer.noise_night')]]} />
      {show !== 'off' && (
        <div className="flex gap-0.5 text-center text-[10px] tabular-nums">
          {BANDS.map(([lo, c]) => <span key={lo} className="flex-1"><span className="block h-3 rounded-sm" style={{ background: c }} />{lo}</span>)}<span className="self-end">dB</span>
        </div>
      )}
      <Note>{t('explorer.hel_noise_source')}</Note>
    </Panel>
  );
};

// ── Reitti ───────────────────────────────────────────────────────────────────────────────
/** Colours of the two layers' own styles. */
const BIKE_KEY: Array<[string, string, boolean]> = [['main', '#e6007e', false], ['other', '#f945f9', false], ['road', '#e6007e', true], ['tunnel', '#3f42ff', true]];

export const CyclingCard: React.FC<TabProps> = ({ map }) => {
  const [show, setShow] = useState<'off' | 'all' | 'winter'>('off');
  useWms(map, 'hel-bike', show === 'off' ? null : show === 'all' ? 'avoindata:Pyorailykartta_2026' : 'avoindata:Talvihoidon_priorisoitu_reitisto', 0.9);
  return (
    <Panel title={t('explorer.hel_bike')}>
      <Pills value={show} onChange={setShow} options={[['off', t('explorer.off')], ['all', t('explorer.hel_bike_all')], ['winter', t('explorer.hel_bike_winter')]]} />
      {show === 'all' && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
          {BIKE_KEY.map(([k, c, dashed]) => (
            <span key={k} className="inline-flex items-center gap-1.5"><span className="w-5" style={{ borderTop: `3px ${dashed ? 'dashed' : 'solid'} ${c}` }} />{t(`explorer.hel_bike_${k}`)}</span>
          ))}
        </div>
      )}
      {show === 'winter' && <p className="text-xs">{t('explorer.hel_bike_winter_note')}</p>}
      <Note>{t('explorer.hel_bike_source')}</Note>
    </Panel>
  );
};
