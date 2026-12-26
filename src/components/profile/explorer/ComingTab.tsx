/**
 * Tulossa: building permits within a chosen radius of the point (1.5 km until changed; Syke's Ryhti register, permits.ts)
 * — what is being built, what is planned, what is coming down — the public construction projects put out to tender within it
 * (tenders.ts) — and the zoning plans and
 * infrastructure projects that lie in or cross the area (from the region's kaavat & hankkeet
 * shards the main map's planning overlay uses).
 */
import React, { useEffect, useMemo, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { t, fillTemplate } from './i18nBits';
import { getLang } from '../../../utils/i18n';
import { permitsNear, PERMIT_COLOR, PERMIT_YEARS, type Permit, type PermitKind } from './permits';
import { tenderState, loadTenders, type Tenders } from './tenders';
import { circle, distanceM, touchesArea } from './geo';
import { usePlanningArea, usePlanningOverlay, regionHasPlanningGeometry } from '../../../hooks/usePlanningData';
import { drop, esc, setGeo } from './mapUtil';
import { Note, Panel, RadiusSlider, type TabProps } from './shared';
import { kmText, useRadius } from './radius';
import { WorksCard } from './helsinkiLazy';

// Plan polygons by Ryhti status, projects by type — the main map's planning palette.
const PLAN_HEX: Record<string, string> = {
  vireilla: '#f59e0b', luonnos: '#3b82f6', ehdotus: '#6366f1', hyvaksytty: '#10b981', voimassa: '#94a3b8',
  road: '#f97316', rail: '#a855f7', waterway: '#06b6d4',
};
const planColor = (key: 'status' | 'ptype') =>
  ['match', ['get', key], ...Object.entries(PLAN_HEX).flat(), '#f59e0b'] as unknown as maplibregl.ExpressionSpecification;

const KINDS: PermitKind[] = ['building', 'planned', 'demolition'];

type Radius = { r: ReturnType<typeof useRadius> };

const PermitsPanel: React.FC<TabProps & Radius> = ({ map, point, pointLabel, finnish, r }) => {
  const [kinds, setKinds] = useState<PermitKind[]>(KINDS);
  const [minor, setMinor] = useState(false);
  const [all, setAll] = useState<Permit[] | null | undefined>(undefined);
  const { radius, reach, set: setRadius } = r;

  useEffect(() => setAll(undefined), [point]);

  useEffect(() => {
    if (!finnish) return;
    const ac = new AbortController();
    permitsNear(point, reach, new Date(), ac.signal).then(setAll, () => !ac.signal.aborted && setAll(null));
    return () => ac.abort();
  }, [point, finnish, reach]);

  // Saunas (04) and outbuildings (03) only when asked for.
  const pool = useMemo(() => (all ?? []).filter((p) => distanceM(point, [p.lon, p.lat]) <= radius && (minor || (p.purpose !== '03' && p.purpose !== '04'))), [all, minor, point, radius]);
  const shown = pool.filter((p) => kinds.includes(p.kind));

  useEffect(() => {
    if (!map) return;
    setGeo(map, 'pmt-r', circle(point, radius));
    if (!map.getLayer('pmt-r')) map.addLayer({ id: 'pmt-r', type: 'line', source: 'pmt-r', paint: { 'line-color': '#6366f1', 'line-width': 1.5, 'line-dasharray': [3, 2] } }, 'pt');
    setGeo(map, 'pmt', { type: 'FeatureCollection', features: shown.map((p) => ({ type: 'Feature', properties: { k: p.kind, pu: p.purpose, a: p.action, d: p.decided, f: p.flats ?? 0 }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })) });
    if (!map.getLayer('pmt')) {
      map.addLayer({
        id: 'pmt', type: 'circle', source: 'pmt',
        paint: {
          'circle-color': ['match', ['get', 'k'], ...Object.entries(PERMIT_COLOR).flat(), '#94a3b8'] as unknown as maplibregl.ExpressionSpecification,
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 4, 16, 8], 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5,
        },
      }, 'pt');
    }
  }, [map, point, shown, radius]);

  useEffect(() => {
    if (!map) return;
    const onClick = (e: maplibregl.MapLayerMouseEvent) => {
      const p = e.features?.[0]?.properties;
      if (!p) return;
      new maplibregl.Popup({ maxWidth: '240px' }).setLngLat(e.lngLat).setHTML(
        `<strong>${esc(t(`explorer.purpose_${p.pu}`) || '')}</strong><br>${esc(t(`explorer.action_${p.a}`))}`
        + `${p.f ? ` · ${esc(fillTemplate(t('explorer.permit_flats'), { n: String(p.f) }))}` : ''}<br>${esc(t(`explorer.permit_${p.k}`))} · ${esc(p.d)}`).addTo(map);
    };
    map.on('click', 'pmt', onClick);
    return () => { map.off('click', 'pmt', onClick); drop(map, ['pmt', 'pmt-r'], ['pmt', 'pmt-r']); };
  }, [map]);

  if (!finnish) return null;
  const lang = getLang();
  return (
    <Panel title={t('explorer.permits_title')} sub={fillTemplate(t('explorer.permits_sub'), { place: pointLabel, r: kmText(radius) })}>
      <RadiusSlider value={radius} onChange={setRadius} />
      {all === null ? <p className="text-xs text-red-600 dark:text-red-400">{t('explorer.env_failed')}</p> : (
        <>
          <div className="flex flex-wrap gap-1.5">
            {KINDS.map((k) => {
              const on = kinds.includes(k);
              return (
                <button key={k} type="button" aria-pressed={on} onClick={() => setKinds(on ? kinds.filter((x) => x !== k) : [...kinds, k])}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs ${on ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30' : 'border-surface-300 dark:border-surface-700'}`}>
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: PERMIT_COLOR[k] }} />
                  {t(`explorer.permit_${k}`)}
                  <span className="tabular-nums text-surface-600">{all ? pool.filter((p) => p.kind === k).length : '…'}</span>
                </button>
              );
            })}
          </div>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={minor} onChange={(e) => setMinor(e.target.checked)} />{t('explorer.permits_minor')}
          </label>
          {shown.length > 0 && (
            <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
              {shown.slice(0, 60).map((p, i) => (
                <li key={i} className="flex gap-2 text-xs leading-snug">
                  <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: PERMIT_COLOR[p.kind] }} />
                  <span className="min-w-0">
                    <span className="font-medium">{t(`explorer.purpose_${p.purpose}`) || t('explorer.purpose_other')}</span>
                    {' · '}{t(`explorer.action_${p.action}`)}
                    {p.storeys ? ` · ${fillTemplate(t('explorer.permit_storeys'), { n: String(p.storeys) })}` : ''}
                    {p.flats ? ` · ${fillTemplate(t('explorer.permit_flats'), { n: String(p.flats) })}` : ''}
                    <span className="text-surface-600"> · {new Date(`${p.decided}T12:00:00Z`).toLocaleDateString(lang, { month: 'short', year: 'numeric' })}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {all && shown.length === 0 && <p className="text-sm">{t('explorer.permits_none')}</p>}
        </>
      )}
      <Note>{fillTemplate(t('explorer.permits_source'), { n: String(PERMIT_YEARS) })}</Note>
    </Panel>
  );
};

const TENDER_COLOR = '#db2777';
const LINK = 'hover:text-brand-600 underline decoration-dotted underline-offset-2';

const TendersPanel: React.FC<TabProps & Radius> = ({ map, point, r: { radius } }) => {
  const [data, setData] = useState<Tenders | null | undefined>(undefined);
  useEffect(() => {
    let on = true;
    loadTenders().then((d) => on && setData(d), () => on && setData(null));
    return () => { on = false; };
  }, []);
  const near = useMemo(() => (data?.items ?? []).filter((i) => distanceM(point, [i.lon, i.lat]) <= radius), [data, point, radius]);
  const lang = getLang();
  const day = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString(lang, o);
  const stateText = (i: Tenders['items'][number]) => {
    const s = tenderState(i, new Date());
    return fillTemplate(t(`explorer.tender_${s}`), { d: s === 'open' ? day(i.deadline!, { day: 'numeric', month: 'numeric', year: 'numeric' }) : day(i.published, { month: 'numeric', year: 'numeric' }) });
  };

  useEffect(() => {
    if (!map) return;
    setGeo(map, 'tnd', { type: 'FeatureCollection', features: near.map((i) => ({ type: 'Feature', properties: { n: i.title, b: i.buyer, a: i.address, s: stateText(i) }, geometry: { type: 'Point', coordinates: [i.lon, i.lat] } })) });
    if (!map.getLayer('tnd')) {
      map.addLayer({
        id: 'tnd', type: 'circle', source: 'tnd',
        paint: { 'circle-color': TENDER_COLOR, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 6, 16, 10], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 },
      }, 'pt');
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- stateText only words what `near` and `lang` decide
  }, [map, near, lang]);

  useEffect(() => {
    if (!map) return;
    const onClick = (e: maplibregl.MapLayerMouseEvent) => {
      const p = e.features?.[0]?.properties;
      if (p) new maplibregl.Popup({ maxWidth: '260px' }).setLngLat(e.lngLat).setHTML(`<strong>${esc(p.n)}</strong><br>${esc(p.a)} · ${esc(p.b)}<br>${esc(p.s)}`).addTo(map);
    };
    map.on('click', 'tnd', onClick);
    return () => { map.off('click', 'tnd', onClick); drop(map, ['tnd'], ['tnd']); };
  }, [map]);

  return (
    <Panel title={t('explorer.tenders_title')} sub={fillTemplate(t('explorer.tenders_sub'), { r: kmText(radius) })}>
      {data === null && <p className="text-xs text-red-600 dark:text-red-400">{t('explorer.env_failed')}</p>}
      {data && (near.length ? (
        <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
          {near.map((i) => (
            <li key={i.id} className="flex gap-2 text-xs leading-snug">
              <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: TENDER_COLOR }} />
              <span className="min-w-0 break-words">
                <a href={`https://ted.europa.eu/${lang}/notice/-/detail/${i.id}`} target="_blank" rel="noopener noreferrer" className={LINK}>{i.title}</a>
                <span className="text-surface-600"> · {i.address} · {i.buyer} · {stateText(i)}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm">{t('explorer.tenders_none')}</p>)}
      {data && <Note>{fillTemplate(t('explorer.tenders_source'), { s: day(data.snapshot, { dateStyle: 'medium' }), f: day(data.since, { dateStyle: 'medium' }) })}</Note>}
    </Panel>
  );
};

export const ComingTab: React.FC<TabProps> = (tp) => {
  const r = useRadius(tp.map, tp.point); // one slider, in the permits panel, for all three lists
  return (
    <div className="space-y-3">
      <PermitsPanel {...tp} r={r} />
      {tp.finnish && <TendersPanel {...tp} r={r} />}
      <WorksCard {...tp} radius={r.radius} reach={r.reach} />
      <PlansPanel {...tp} />
    </div>
  );
};

const PlansPanel: React.FC<TabProps> = ({ map, region, finnish, feature, geom }) => {
  const has = finnish && regionHasPlanningGeometry(region);
  const { features: all, loading, error } = usePlanningOverlay(region, has);
  // The region's shard holds every plan and project in it; the map shows this area's own.
  const features = useMemo(() => all && { ...all, features: all.features.filter((f) => touchesArea(f.geometry, geom)) }, [all, geom]);
  const { entries } = usePlanningArea(finnish ? region : undefined, feature.properties?.pno as string);

  useEffect(() => {
    if (!map || !features) return;
    setGeo(map, 'plan', features);
    const isPlan = ['==', ['get', 'kind'], 'plan'] as maplibregl.FilterSpecification;
    if (!map.getLayer('plan-fill')) {
      map.addLayer({ id: 'plan-fill', type: 'fill', source: 'plan', filter: isPlan, paint: { 'fill-color': planColor('status'), 'fill-opacity': 0.3 } }, 'self-fill');
      map.addLayer({ id: 'plan-edge', type: 'line', source: 'plan', filter: isPlan, paint: { 'line-color': planColor('status'), 'line-width': 1.4 } }, 'self-fill');
      map.addLayer({ id: 'plan-line', type: 'line', source: 'plan', filter: ['!', isPlan] as unknown as maplibregl.FilterSpecification, paint: { 'line-color': planColor('ptype'), 'line-width': 3 } }, 'self-fill');
    }
  }, [map, features]);

  useEffect(() => {
    if (!map) return;
    const onPlan = (e: maplibregl.MapLayerMouseEvent) => {
      const p = e.features?.[0]?.properties as Record<string, string> | undefined;
      if (!p) return;
      const status = t(`panel.plan_status_${p.status}`);
      new maplibregl.Popup({ maxWidth: '260px' }).setLngLat(e.lngLat)
        .setHTML(`<strong>${esc(p.name || '')}</strong>${status ? `<br>${esc(status)}` : ''}`).addTo(map);
    };
    map.on('click', 'plan-fill', onPlan);
    map.on('click', 'plan-line', onPlan);
    return () => {
      map.off('click', 'plan-fill', onPlan); map.off('click', 'plan-line', onPlan);
      drop(map, ['plan-fill', 'plan-edge', 'plan-line'], ['plan']);
    };
  }, [map]);

  return (
    <Panel title={t('explorer.plans')}>
      {!has ? <p>{t('explorer.plans_none')}</p> : (
        <>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
            {(['vireilla', 'luonnos', 'ehdotus', 'hyvaksytty'] as const).map((s) => (
              <span key={s} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: PLAN_HEX[s] }} />{t(`panel.plan_status_${s}`)}</span>
            ))}
            {(['road', 'rail'] as const).map((s) => (
              <span key={s} className="inline-flex items-center gap-1.5"><span className="h-0.5 w-3" style={{ background: PLAN_HEX[s] }} />{t(`panel.plan_type_${s}`)}</span>
            ))}
          </div>
          {loading && <p className="text-xs text-surface-600">…</p>}
          {error && <p className="text-xs text-red-600 dark:text-red-400">{t('explorer.env_failed')}</p>}
          {features && !features.features.length && <p className="text-xs">{t('explorer.plans_none_area')}</p>}
          {entries && entries.length > 0 && (
            <ul className="space-y-1.5">
              {entries.slice(0, 8).map((e) => (
                <li key={e.url + e.name} className="flex gap-2 text-xs leading-snug">
                  <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: PLAN_HEX[e.kind === 'project' ? e.ptype : e.status] ?? '#f59e0b' }} />
                  <span>
                    {/^https?:\/\//.test(e.url) ? <a href={e.url} target="_blank" rel="noopener noreferrer" className={LINK}>{e.name}</a> : e.name}
                    {t(`panel.plan_status_${e.status}`) && <span className="text-surface-600"> · {t(`panel.plan_status_${e.status}`)}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <Note>{t('explorer.plans_hint')}</Note>
        </>
      )}
    </Panel>
  );
};
