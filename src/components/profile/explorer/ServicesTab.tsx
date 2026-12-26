/**
 * Palvelut: named service points within a chosen radius of the point (1.5 km until
 * changed), counted per category, with a nearby area's centre to compare against. Points come from scripts/fetch_services.py
 * (OpenStreetMap + LIPAS) as grid shards; only the cells a radius touches are fetched.
 */
import React, { useEffect, useMemo, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { t, fillTemplate } from './i18nBits';
import { SERVICE_CATEGORIES, SERVICE_COLORS, type ServiceCategory, type ServicePoint } from '../../../utils/servicePoints';
import { centreOf, circle, distanceM } from './geo';
import { pointsAround, countWithin } from './services';
import { drop, esc, setGeo } from './mapUtil';
import { Note, Panel, RadiusSlider, type TabProps } from './shared';
import { kmText, useRadius } from './radius';
import { ParkingCard } from './helsinkiLazy';

const ServicesPanel: React.FC<TabProps> = ({ map, point, pointLabel, regionFeatures, feature }) => {
  const [cats, setCats] = useState<ServiceCategory[]>([]);
  const [cmp, setCmp] = useState('');
  // undefined = loading, null = failed (said so, never shown as "none here").
  const [pts, setPts] = useState<ServicePoint[] | null | undefined>(undefined);
  const pno = feature.properties?.pno as string;
  const { radius, reach, set: setRadius } = useRadius(map, point);

  // The nearest areas to compare with, by distance from their centre to the point.
  const nearby = useMemo(() => regionFeatures
    .filter((f) => f.properties?.pno !== pno && f.geometry && (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'))
    .map((f) => {
      const c = centreOf(f.geometry as GeoJSON.Polygon);
      return { pno: f.properties!.pno as string, name: (f.properties!.nimi as string) || '', c, d: distanceM(point, c) };
    })
    .sort((a, b) => a.d - b.d).slice(0, 10), [regionFeatures, pno, point]);
  const other = nearby.find((n) => n.pno === cmp);

  useEffect(() => {
    let alive = true;
    pointsAround(other ? [point, other.c] : [point], reach).then((p) => alive && setPts(p), () => alive && setPts(null));
    return () => { alive = false; };
  }, [point, other, reach]);
  useEffect(() => setPts(undefined), [point, other]);

  const counts = useMemo(() => (pts ? countWithin(pts, point, radius) : {}), [pts, point, radius]);
  const cmpCounts = useMemo(() => (pts && other ? countWithin(pts, other.c, radius) : null), [pts, other, radius]);

  // Map: the radius, and the chosen categories' points inside it.
  useEffect(() => {
    if (!map) return;
    setGeo(map, 'svc-r', circle(point, radius));
    if (!map.getLayer('svc-r')) map.addLayer({ id: 'svc-r', type: 'line', source: 'svc-r', paint: { 'line-color': '#6366f1', 'line-width': 1.5, 'line-dasharray': [3, 2] } }, 'pt');
    const inside = (pts ?? []).filter((p) => cats.includes(p.c) && distanceM(point, [p.lon, p.lat]) <= radius);
    setGeo(map, 'svc', { type: 'FeatureCollection', features: inside.map((p) => ({ type: 'Feature', properties: { c: p.c, name: p.name }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })) });
    if (!map.getLayer('svc')) {
      map.addLayer({
        id: 'svc', type: 'circle', source: 'svc',
        paint: {
          'circle-color': ['match', ['get', 'c'], ...Object.entries(SERVICE_COLORS).flat(), '#64748b'] as unknown as maplibregl.ExpressionSpecification,
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 3.5, 16, 7],
          'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5,
        },
      }, 'pt');
    }
  }, [map, pts, cats, point, radius]);

  useEffect(() => {
    if (!map) return;
    const onClick = (e: maplibregl.MapLayerMouseEvent) => {
      const p = e.features?.[0]?.properties;
      if (!p) return;
      new maplibregl.Popup({ maxWidth: '240px' }).setLngLat(e.lngLat)
        .setHTML(`${p.name ? `<strong>${esc(p.name)}</strong><br>` : ''}${esc(t(`explorer.svc_${p.c}`))}`).addTo(map);
    };
    const enter = () => { map.getCanvas().style.cursor = 'pointer'; };
    const leave = () => { map.getCanvas().style.cursor = ''; };
    map.on('click', 'svc', onClick);
    map.on('mouseenter', 'svc', enter);
    map.on('mouseleave', 'svc', leave);
    return () => {
      map.off('click', 'svc', onClick); map.off('mouseenter', 'svc', enter); map.off('mouseleave', 'svc', leave);
      drop(map, ['svc', 'svc-r'], ['svc', 'svc-r']);
    };
  }, [map]);

  return (
    <Panel title={t('explorer.services')} sub={fillTemplate(t('explorer.within_radius'), { place: pointLabel, r: kmText(radius) })}>
      <RadiusSlider value={radius} onChange={setRadius} />
      {nearby.length > 0 && (
        <label className="flex items-center gap-2 text-xs">
          <span className="shrink-0 text-surface-600 dark:text-surface-400">{t('explorer.compare')}</span>
          <select value={cmp} onChange={(e) => setCmp(e.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-surface-300 dark:border-surface-700 bg-white dark:bg-surface-800 px-2 py-1.5">
            <option value="">{t('explorer.compare_none')}</option>
            {nearby.map((n) => <option key={n.pno} value={n.pno}>{n.name} ({n.pno})</option>)}
          </select>
        </label>
      )}
      {pts === null ? (
        <p className="text-xs text-red-600 dark:text-red-400">{t('explorer.services_failed')}</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {SERVICE_CATEGORIES.map((c) => {
            const on = cats.includes(c);
            return (
              <button key={c} type="button" aria-pressed={on} onClick={() => setCats(on ? cats.filter((x) => x !== c) : [...cats, c])}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors ${on
                  ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-surface-900 dark:text-surface-100'
                  : 'border-surface-300 dark:border-surface-700 hover:bg-surface-100 dark:hover:bg-surface-800'}`}>
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: SERVICE_COLORS[c] }} />
                {t(`explorer.svc_${c}`)}
                <span className="tabular-nums text-surface-600">{pts ? counts[c] ?? 0 : '…'}</span>
                {cmpCounts && <span className="tabular-nums text-orange-700 dark:text-orange-300">/ {cmpCounts[c] ?? 0}</span>}
              </button>
            );
          })}
        </div>
      )}
      {cmpCounts && other && <Note>{fillTemplate(t('explorer.compare_note'), { area: other.name, r: kmText(radius) })}</Note>}
      {cats.length === 0 && pts && <p className="text-sm text-surface-700 dark:text-surface-300">{t('explorer.services_pick')}</p>}
      <Note>{t('explorer.services_source')}</Note>
    </Panel>
  );
};

export const ServicesTab: React.FC<TabProps> = (tp) => (
  <div className="space-y-3">
    <ServicesPanel {...tp} />
    <ParkingCard {...tp} />
  </div>
);
