/**
 * The profile page's area explorer: a large interactive map of the area beside six tabs —
 * Alue, Palvelut, Tulossa, Ympäristö, Reitti, Aurinko — that each measure from one point:
 * the area's centre until the reader clicks the map somewhere else.
 *
 * Its own lazy chunk with its own bundle budget (`EXPLORER_BUDGET` in
 * scripts/check-bundle-size.mjs): only a profile visitor downloads it, so it must not
 * spend the map's critical-path budget. Its strings live in fi-extra.json, which the lazy
 * import awaits. Each tab owns its map layers (added on mount, removed on unmount) and
 * documents its sources; every value shown is the publisher's own (explorer/*.ts[x]).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Feature, FeatureCollection, Geometry, Polygon, MultiPolygon } from 'geojson';
import { useTheme } from '../../hooks/useTheme';
import { useI18nVersion } from '../../utils/i18n';
import { t, fillTemplate } from './explorer/i18nBits';
import { basemapStyleUrl, baseInsertBeforeId, addBasemapAttribution } from '../../utils/basemap';
import { View3dControl } from '../../utils/map3d';
import { guardRepeatedContextLoss } from '../../utils/contextLossGuard';
import { bboxOf, centreOf, type LngLat } from './explorer/geo';
import type { TabProps } from './explorer/shared';
import { AreaTab } from './explorer/AreaTab';
import { ServicesTab } from './explorer/ServicesTab';
import { ComingTab } from './explorer/ComingTab';
import { EnvTab } from './explorer/EnvTab';
import { RouteTab } from './explorer/RouteTab';
import { SunTab } from './explorer/SunTab';

function isPolygonal(g: Geometry | null | undefined): g is Polygon | MultiPolygon {
  return g?.type === 'Polygon' || g?.type === 'MultiPolygon';
}

type Tab = 'area' | 'services' | 'coming' | 'env' | 'route' | 'sun';
const TABS: Tab[] = ['area', 'services', 'coming', 'env', 'route', 'sun'];

interface Props {
  feature: Feature<Polygon | MultiPolygon>;
  regionFeatures: Feature[];
  region?: string;
  /** Finland only: most sources here are Finnish. */
  finnish: boolean;
  /** The area's national-dataset properties (the figures the page shows). */
  props: Record<string, unknown>;
}

export const AreaExplorer: React.FC<Props> = ({ feature, regionFeatures, region, finnish, props }) => {
  useI18nVersion();
  const { theme } = useTheme();
  const dark = theme === 'dark';
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<maplibregl.Map | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<Tab>('area');
  const geom = isPolygonal(feature.geometry) ? feature.geometry : null;
  const centre = useMemo<LngLat | null>(() => (geom ? centreOf(geom) : null), [geom]);
  const [picked, setPicked] = useState<LngLat | null>(null);
  const point = picked ?? centre;
  const clickRef = useRef<((p: LngLat) => void) | null>(null);
  const name = (feature.properties?.nimi as string) || (feature.properties?.pno as string);
  const pointLabel = picked ? t('explorer.point_picked') : fillTemplate(t('explorer.point_centre'), { name });

  useEffect(() => { setPicked(null); }, [feature]);

  const neighbours = useMemo<FeatureCollection>(
    () => ({ type: 'FeatureCollection', features: regionFeatures.filter((f) => f.properties?.pno !== feature.properties?.pno && f.geometry) }),
    [regionFeatures, feature],
  );

  // Build the map once per area and theme.
  useEffect(() => {
    if (!box.current || !geom) return;
    let m: maplibregl.Map;
    try {
      m = new maplibregl.Map({
        container: box.current,
        style: basemapStyleUrl(theme),
        bounds: bboxOf(geom),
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
    guardRepeatedContextLoss(m);
    addBasemapAttribution(m, maplibregl.AttributionControl, 'bottom-right');
    m.addControl(new maplibregl.FullscreenControl(), 'top-right');
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    m.addControl(new View3dControl(() => dark), 'bottom-right');
    m.on('load', () => {
      try {
        const before = baseInsertBeforeId(m);
        m.addSource('nb', { type: 'geojson', data: neighbours });
        m.addLayer({ id: 'nb-fill', type: 'fill', source: 'nb', paint: { 'fill-color': dark ? '#475569' : '#94a3b8', 'fill-opacity': 0.06 } }, before);
        m.addLayer({ id: 'nb-line', type: 'line', source: 'nb', paint: { 'line-color': dark ? '#64748b' : '#94a3b8', 'line-width': 1 } }, before);
        m.addSource('self', { type: 'geojson', data: feature });
        m.addLayer({ id: 'self-fill', type: 'fill', source: 'self', paint: { 'fill-color': '#6366f1', 'fill-opacity': 0.08 } }, before);
        m.addLayer({ id: 'self-line', type: 'line', source: 'self', paint: { 'line-color': '#6366f1', 'line-width': 2.5, 'line-dasharray': [2, 1.5] } }, before);
        // The point every tab measures from, above everything.
        m.addSource('pt', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        m.addLayer({ id: 'pt', type: 'circle', source: 'pt', paint: { 'circle-radius': 6, 'circle-color': '#0f172a', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } });
        setMap(m);
      } catch {
        setFailed(true);
      }
    });
    // A click moves the point, unless a tab (Reitti) has taken clicks over.
    m.on('click', (e) => {
      if (m.queryRenderedFeatures(e.point, { layers: ['svc', 'plan-fill', 'plan-line'].filter((l) => m.getLayer(l)) }).length) return;
      const p: LngLat = [e.lngLat.lng, e.lngLat.lat];
      if (clickRef.current) clickRef.current(p);
      else setPicked(p);
    });
    return () => { setMap(null); m.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- neighbours ride along with the area
  }, [feature, theme]);

  useEffect(() => {
    if (!map || !point) return;
    (map.getSource('pt') as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'Point', coordinates: point });
  }, [map, point]);

  if (!geom || !point) return null;

  const tp: TabProps = { map, point, pointLabel, geom, feature, regionFeatures, region, finnish, dark, clickRef };
  const label: Record<Tab, string> = {
    area: t('explorer.tab_area'), services: t('explorer.tab_services'), coming: t('explorer.tab_coming'),
    env: t('explorer.tab_env'), route: t('explorer.tab_route'), sun: t('explorer.tab_sun'),
  };

  return (
    <section className="mb-8" aria-labelledby="explorer-title">
      <h2 id="explorer-title" className="text-lg font-semibold mb-4">{t('explorer.title')}</h2>
      <div className="grid gap-4 md:grid-cols-[22rem_1fr] md:items-start">
        <div className="space-y-3 min-w-0">
          <div role="tablist" aria-label={t('explorer.title')} className="grid grid-cols-3 gap-1 rounded-xl bg-surface-100 dark:bg-surface-900/60 p-1">
            {TABS.map((id) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
                className={`rounded-lg px-2 py-2 text-sm font-semibold transition-colors ${tab === id
                  ? 'bg-white dark:bg-surface-800 text-brand-700 dark:text-brand-300 shadow-sm'
                  : 'text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100'}`}>
                {label[id]}
              </button>
            ))}
          </div>
          {picked && (
            <button type="button" onClick={() => setPicked(null)} className="text-xs text-brand-700 dark:text-brand-300 hover:underline">
              {fillTemplate(t('explorer.point_reset'), { name })}
            </button>
          )}
          <div role="tabpanel" aria-label={label[tab]}>
            {tab === 'area' && <AreaTab {...tp} props={props} pointMoved={!!picked} />}
            {tab === 'services' && <ServicesTab {...tp} />}
            {tab === 'coming' && <ComingTab {...tp} />}
            {tab === 'env' && <EnvTab {...tp} />}
            {tab === 'route' && <RouteTab {...tp} />}
            {tab === 'sun' && <SunTab {...tp} />}
          </div>
        </div>
        <div className="md:sticky md:top-4 order-first md:order-none">
          {failed ? (
            <div className="h-80 md:h-[40rem] rounded-xl bg-surface-100 dark:bg-surface-900/60 flex items-center justify-center px-6 text-center text-sm text-surface-600 dark:text-surface-400">
              {t('error.webgl_unavailable')}
            </div>
          ) : (
            <div ref={box} role="region" aria-label={`${t('aria.minimap')}: ${name}`}
              className="h-80 md:h-[40rem] rounded-xl overflow-hidden" />
          )}
        </div>
      </div>
    </section>
  );
};
