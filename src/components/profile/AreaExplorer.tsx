/**
 * The profile page's area explorer: a large interactive map of the area with layers
 * the reader switches on and off beside it (noise, coming projects), a 2D / 3D view,
 * and the neighbouring areas one click away.
 *
 * Its own lazy chunk with its own bundle budget (`EXPLORER_BUDGET` in
 * scripts/check-bundle-size.mjs): only a profile visitor downloads it, so it must not
 * spend the map's critical-path budget. Its strings live in fi-extra.json for the same
 * reason. Every layer is a publisher's own data, drawn as published:
 *  - Noise: Väylävirasto's EU noise mapping 2022 (roads and streets + railways), their
 *    WMS rendered with their style, legend from their GetLegendGraphic. CC BY 4.0.
 *  - Coming: the kaavat & hankkeet shards the main map's planning overlay uses.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Feature, FeatureCollection, Geometry, Polygon, MultiPolygon } from 'geojson';
import { useTheme } from '../../hooks/useTheme';
import { t, useI18nVersion } from '../../utils/i18n';
import { basemapStyleUrl, baseInsertBeforeId, addBasemapAttribution } from '../../utils/basemap';
import { View3dControl } from '../../utils/map3d';
import { guardRepeatedContextLoss } from '../../utils/contextLossGuard';
import { usePlanningArea, usePlanningOverlay, regionHasPlanningGeometry } from '../../hooks/usePlanningData';
import { buildProfileUrl } from '../../utils/profileUrl';
import { noiseTileUrl, NOISE_LEGEND } from '../../utils/noiseWms';

type NoiseMode = 'off' | 'day' | 'night';

// Plan polygons by Ryhti status, projects by type — the main map's planning palette.
const PLAN_HEX: Record<string, string> = {
  vireilla: '#f59e0b', luonnos: '#3b82f6', ehdotus: '#6366f1', hyvaksytty: '#10b981', voimassa: '#94a3b8',
  road: '#f97316', rail: '#a855f7', waterway: '#06b6d4',
};
const planColor = (key: 'status' | 'ptype') =>
  ['match', ['get', key], ...Object.entries(PLAN_HEX).flat(), '#f59e0b'] as unknown as maplibregl.ExpressionSpecification;

function isPolygonal(g: Geometry | null | undefined): g is Polygon | MultiPolygon {
  return g?.type === 'Polygon' || g?.type === 'MultiPolygon';
}

function bboxOf(g: Polygon | MultiPolygon): [number, number, number, number] {
  const b: [number, number, number, number] = [180, 90, -180, -90];
  for (const poly of g.type === 'Polygon' ? [g.coordinates] : g.coordinates)
    for (const [x, y] of poly[0]) {
      if (x < b[0]) b[0] = x;
      if (y < b[1]) b[1] = y;
      if (x > b[2]) b[2] = x;
      if (y > b[3]) b[3] = y;
    }
  return b;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

interface Props {
  feature: Feature<Polygon | MultiPolygon>;
  regionFeatures: Feature[];
  region?: string;
  /** Finland only: the noise and planning sources are Finnish. */
  finnish: boolean;
}

const Switch: React.FC<{ on: boolean; onClick: () => void; label: string }> = ({ on, onClick, label }) => (
  <button
    type="button" role="switch" aria-checked={on} onClick={onClick}
    className="flex w-full items-center justify-between gap-3 text-left font-semibold"
  >
    {label}
    <span className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${on ? 'bg-brand-600' : 'bg-surface-300 dark:bg-surface-700'}`}>
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
    </span>
  </button>
);

const card = 'rounded-xl bg-surface-100 dark:bg-surface-900/60 p-4 text-sm';

export const AreaExplorer: React.FC<Props> = ({ feature, regionFeatures, region, finnish }) => {
  useI18nVersion();
  const { theme } = useTheme();
  const navigate = useNavigate();
  const navRef = useRef(navigate);
  navRef.current = navigate;
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [noise, setNoise] = useState<NoiseMode>('off');
  const [plans, setPlans] = useState(false);
  const pno = feature.properties?.pno as string;
  const hasPlans = finnish && regionHasPlanningGeometry(region);
  const { features: planFc } = usePlanningOverlay(region, plans && hasPlans);
  const { entries } = usePlanningArea(finnish ? region : undefined, pno);

  const neighbours = useMemo<FeatureCollection>(
    () => ({ type: 'FeatureCollection', features: regionFeatures.filter((f) => f.properties?.pno !== pno && f.geometry) }),
    [regionFeatures, pno],
  );

  // Build the map once per area and theme.
  useEffect(() => {
    if (!box.current || !isPolygonal(feature.geometry)) return;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: box.current,
        style: basemapStyleUrl(theme),
        bounds: bboxOf(feature.geometry),
        fitBoundsOptions: { padding: 48 },
        attributionControl: false,
        // A page scrolls past this map: a wheel or one finger must keep scrolling it.
        cooperativeGestures: true,
        locale: {
          'CooperativeGesturesHandler.WindowsHelpText': t('explorer.coop_desktop'),
          'CooperativeGesturesHandler.MacHelpText': t('explorer.coop_mac'),
          'CooperativeGesturesHandler.MobileHelpText': t('explorer.coop_mobile'),
        },
      });
    } catch {
      setFailed(true);
      return;
    }
    guardRepeatedContextLoss(map);
    addBasemapAttribution(map, maplibregl.AttributionControl, 'bottom-right');
    map.addControl(new maplibregl.FullscreenControl(), 'top-right');
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    map.addControl(new View3dControl(() => theme === 'dark'), 'bottom-right');
    const dark = theme === 'dark';
    map.on('load', () => {
      try {
        const before = baseInsertBeforeId(map);
        map.addSource('nb', { type: 'geojson', data: neighbours });
        map.addLayer({ id: 'nb-fill', type: 'fill', source: 'nb', paint: { 'fill-color': dark ? '#475569' : '#94a3b8', 'fill-opacity': 0.08 } }, before);
        map.addLayer({ id: 'nb-line', type: 'line', source: 'nb', paint: { 'line-color': dark ? '#64748b' : '#94a3b8', 'line-width': 1 } }, before);
        map.addSource('self', { type: 'geojson', data: feature });
        map.addLayer({ id: 'self-fill', type: 'fill', source: 'self', paint: { 'fill-color': '#6366f1', 'fill-opacity': 0.12 } }, before);
        map.addLayer({ id: 'self-line', type: 'line', source: 'self', paint: { 'line-color': '#6366f1', 'line-width': 3, 'line-dasharray': [2, 1] } }, before);
        setReady(true);
      } catch {
        setFailed(true);
      }
    });
    // A neighbouring area opens its own profile.
    map.on('click', 'nb-fill', (e) => {
      if (map.queryRenderedFeatures(e.point, { layers: ['plan-fill', 'plan-line'].filter((l) => map.getLayer(l)) }).length) return;
      const p = e.features?.[0]?.properties;
      if (p?.pno) navRef.current(buildProfileUrl(p.pno, p.nimi));
    });
    map.on('mouseenter', 'nb-fill', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'nb-fill', () => { map.getCanvas().style.cursor = ''; });
    const onPlan = (e: maplibregl.MapLayerMouseEvent) => {
      const p = e.features?.[0]?.properties as Record<string, string> | undefined;
      if (!p) return;
      const status = t(`panel.plan_status_${p.status}`);
      new maplibregl.Popup({ maxWidth: '260px' }).setLngLat(e.lngLat)
        .setHTML(`<strong>${esc(p.name || '')}</strong>${status ? `<br>${esc(status)}` : ''}`).addTo(map);
    };
    map.on('click', 'plan-fill', onPlan);
    map.on('click', 'plan-line', onPlan);
    mapRef.current = map;
    return () => { setReady(false); mapRef.current = null; map.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- neighbours ride along with the area
  }, [feature, theme]);

  // Noise: the publisher's WMS, under the area outline.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    if (map.getLayer('noise')) map.removeLayer('noise');
    if (map.getSource('noise')) map.removeSource('noise');
    if (noise === 'off') return;
    map.addSource('noise', {
      type: 'raster', tiles: [noiseTileUrl(noise)], tileSize: 256,
      attribution: '<a href="https://vayla.fi/vaylista/aineistot/avoindata" target="_blank">Väylävirasto</a> (CC BY 4.0)',
    });
    map.addLayer({ id: 'noise', type: 'raster', source: 'noise', paint: { 'raster-opacity': 0.55 } }, 'nb-fill');
  }, [noise, ready]);

  // Coming: plan polygons and project lines for the area's region.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const src = map.getSource('plan') as maplibregl.GeoJSONSource | undefined;
    if (!plans || !planFc) {
      for (const l of ['plan-fill', 'plan-edge', 'plan-line']) if (map.getLayer(l)) map.removeLayer(l);
      if (src) map.removeSource('plan');
      return;
    }
    if (src) { src.setData(planFc); return; }
    map.addSource('plan', { type: 'geojson', data: planFc });
    const isPlan = ['==', ['get', 'kind'], 'plan'] as maplibregl.FilterSpecification;
    map.addLayer({ id: 'plan-fill', type: 'fill', source: 'plan', filter: isPlan, paint: { 'fill-color': planColor('status'), 'fill-opacity': 0.3 } }, 'self-fill');
    map.addLayer({ id: 'plan-edge', type: 'line', source: 'plan', filter: isPlan, paint: { 'line-color': planColor('status'), 'line-width': 1.4 } }, 'self-fill');
    map.addLayer({ id: 'plan-line', type: 'line', source: 'plan', filter: ['!', isPlan] as unknown as maplibregl.FilterSpecification, paint: { 'line-color': planColor('ptype'), 'line-width': 3 } }, 'self-fill');
  }, [plans, planFc, ready]);

  if (!isPolygonal(feature.geometry)) return null;

  return (
    <section className="mb-8" aria-labelledby="explorer-title">
      <h2 id="explorer-title" className="text-lg font-semibold mb-4">{t('explorer.title')}</h2>
      <div className="grid gap-4 md:grid-cols-[17rem_1fr]">
        <div className="space-y-3 md:order-none order-last">
          {finnish && (
            <div className={card}>
              <Switch on={noise !== 'off'} onClick={() => setNoise(noise === 'off' ? 'day' : 'off')} label={t('explorer.noise')} />
              {noise !== 'off' && (
                <div className="mt-3 space-y-3">
                  <div className="inline-flex rounded-lg bg-surface-200 dark:bg-surface-800 p-0.5 text-xs font-medium">
                    {(['day', 'night'] as const).map((m) => (
                      <button key={m} type="button" aria-pressed={noise === m} onClick={() => setNoise(m)}
                        className={`px-3 py-1 rounded-md ${noise === m ? 'bg-white dark:bg-surface-700 shadow-sm' : 'text-surface-600 dark:text-surface-400'}`}>
                        {m === 'day' ? t('explorer.noise_day') : t('explorer.noise_night')}
                      </button>
                    ))}
                  </div>
                  <img src={NOISE_LEGEND} alt={t('explorer.noise_legend')} width={81} height={160} className="rounded" />
                  <p className="text-xs text-surface-600 dark:text-surface-400">{t('explorer.noise_source')}</p>
                </div>
              )}
            </div>
          )}
          {hasPlans && (
            <div className={card}>
              <Switch on={plans} onClick={() => setPlans(!plans)} label={t('explorer.plans')} />
              {plans && (
                <div className="mt-3 space-y-2">
                  <p className="text-xs text-surface-600 dark:text-surface-400">{t('explorer.plans_hint')}</p>
                  {entries && entries.length > 0 && (
                    <ul className="space-y-1.5">
                      {entries.slice(0, 6).map((e) => (
                        <li key={e.url + e.name} className="flex gap-2 text-xs leading-snug">
                          <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: PLAN_HEX[e.kind === 'project' ? e.ptype : e.status] ?? '#f59e0b' }} />
                          <span>
                            {/^https?:\/\//.test(e.url) ? <a href={e.url} target="_blank" rel="noopener noreferrer" className="hover:text-brand-600 underline decoration-dotted underline-offset-2">{e.name}</a> : e.name}
                            {t(`panel.plan_status_${e.status}`) && <span className="text-surface-500"> · {t(`panel.plan_status_${e.status}`)}</span>}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
          <p className="px-1 text-xs text-surface-600 dark:text-surface-400">{t('explorer.neighbour_hint')}</p>
        </div>
        {failed ? (
          <div className="h-80 md:h-[34rem] rounded-xl bg-surface-100 dark:bg-surface-900/60 flex items-center justify-center px-6 text-center text-sm text-surface-600 dark:text-surface-400">
            {t('error.webgl_unavailable')}
          </div>
        ) : (
          <div ref={box} role="region" aria-label={`${t('aria.minimap')}: ${feature.properties?.nimi ?? pno}`}
            className="h-80 md:h-[34rem] rounded-xl overflow-hidden" />
        )}
      </div>
    </section>
  );
};
