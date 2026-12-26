/**
 * The area beside its region and all of Finland, a few key figures as bars — and, picked
 * from the areas that share its border or face it across a strait, one neighbour beside it: drawn orange on the map (the area itself is the brand blue), the camera easing
 * to frame both, its bar sliding in under each figure. The region figure is computed here
 * from the region file's own areas with the same weighting the map uses
 * (`computeMetroAverages`), the national one is the page's dataset average; the neighbour's
 * are its own measured properties. None of them reads a neighbour estimate.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type maplibregl from 'maplibre-gl';
import type { Feature, Polygon, MultiPolygon } from 'geojson';
import { computeMetroAverages, type NeighborhoodProperties } from '../../../utils/metrics';
import { resolveNeighborPnos } from '../../../utils/adjacency';
import { getLang } from '../../../utils/i18n';
import { buildProfileUrl } from '../../../utils/profileUrl';
import { t, fillTemplate } from './i18nBits';
import { bboxOf, centreOf, distanceM } from './geo';
import { drop, setGeo } from './mapUtil';
import { Panel } from './shared';

const ROWS: Array<[key: string, label: string, unit: string, digits: number]> = [
  ['hr_mtu', 'layer.median_income', ' €', 0],
  ['unemployment_rate', 'layer.unemployment', ' %', 1],
  ['higher_education_rate', 'layer.education', ' %', 1],
  ['he_kika', 'layer.avg_age', '', 1],
  ['property_price_sqm', 'layer.property_price', ' €/m²', 0],
  ['tree_canopy_pct', 'layer.tree_canopy', ' %', 1],
  ['weather_score', 'layer.weather_score', ' / 100', 0],
];
const OTHER = '#ea580c';
const OTHER_BAR = 'bg-orange-600';

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
type Poly = Polygon | MultiPolygon;
const polygonal = (f: Feature): f is Feature<Poly> => f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon';

interface Props {
  props: Record<string, unknown>;
  regionFeatures: Feature[];
  region?: string;
  national: Record<string, number>;
  box?: string;
  map: maplibregl.Map | null;
  geom: Poly;
}

export const Compare: React.FC<Props> = ({ props: d, regionFeatures, region, national, box, map, geom }) => {
  const lang = getLang();
  const pno = d.pno as string;
  const regional = useMemo(() => computeMetroAverages(regionFeatures), [regionFeatures]);
  // The areas bordering this one, or facing it over water (scripts/lib/adjacency.mjs), nearest centre first.
  const [bordering, setBordering] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    setBordering([]);
    void resolveNeighborPnos({ pno } as NeighborhoodProperties, regionFeatures).then((n) => alive && setBordering(n));
    return () => { alive = false; };
  }, [pno, regionFeatures]);
  const near = useMemo(() => {
    const c = centreOf(geom);
    return regionFeatures.filter((f): f is Feature<Poly> => polygonal(f) && bordering.includes(f.properties?.pno))
      .map((f) => ({ f, d: distanceM(c, centreOf(f.geometry)) }))
      .sort((a, b) => a.d - b.d);
  }, [regionFeatures, geom, bordering]);
  const [pick, setPick] = useState<string | null>(null);
  useEffect(() => setPick(null), [pno]);
  const other = near.find((n) => n.f.properties?.pno === pick);
  const otherName = other ? (other.f.properties?.nimi as string) || pick! : '';

  // The picked neighbour on the map, and the camera easing to frame both areas.
  useEffect(() => {
    if (!map) return;
    if (!other) { drop(map, ['cmp-fill', 'cmp-line'], ['cmp']); return; }
    setGeo(map, 'cmp', other.f);
    if (!map.getLayer('cmp-fill')) {
      map.addLayer({ id: 'cmp-fill', type: 'fill', source: 'cmp', paint: { 'fill-color': OTHER, 'fill-opacity': 0.14 } }, 'self-fill');
      map.addLayer({ id: 'cmp-line', type: 'line', source: 'cmp', paint: { 'line-color': OTHER, 'line-width': 2.5 } }, 'self-fill');
    }
    const a = bboxOf(geom), b = bboxOf(other.f.geometry);
    map.fitBounds([[Math.min(a[0], b[0]), Math.min(a[1], b[1])], [Math.max(a[2], b[2]), Math.max(a[3], b[3])]], { padding: 56, duration: 900, maxZoom: 15 });
  }, [map, other, geom]);
  useEffect(() => () => { if (map) drop(map, ['cmp-fill', 'cmp-line'], ['cmp']); }, [map]);

  const cols: Array<[string, Record<string, unknown>, string]> = [
    [(d.nimi as string) || pno, d, 'bg-brand-600'],
    ...(other ? [[otherName, other.f.properties as Record<string, unknown>, OTHER_BAR] as [string, Record<string, unknown>, string]] : []),
    [region ? t(`city.${region}`) : '', regional, 'bg-surface-400'],
    [t('explorer.cmp_finland'), national, 'bg-surface-300 dark:bg-surface-600'],
  ];
  const rows = ROWS.map(([k, label, unit, digits]) => {
    const v = cols.map(([, src]) => num(src[k]));
    return { k, label, unit, digits, v, max: Math.max(...v.map((x) => x ?? 0)) };
  }).filter((r) => r.v[0] != null && r.max > 0);
  if (!rows.length) return null;
  const km = (m: number) => (m < 1000 ? t('explorer.cmp_under_km') : `${Math.round(m / 1000).toLocaleString(lang)} km`);

  return (
    <Panel box={box} title={t('explorer.cmp_title')} sub={cols.map((c) => c[0]).filter(Boolean).join(' · ')}>
      {near.length > 0 && (
        <div>
          <div className="font-display text-base font-bold mb-2">{t('explorer.cmp_near')}</div>
          <div className="grid grid-cols-2 gap-2.5">
            {near.map(({ f, d: m }) => {
              const id = f.properties?.pno as string, on = id === pick;
              return (
                <button key={id} type="button" aria-pressed={on} onClick={() => setPick(on ? null : id)}
                  className={`flex flex-col rounded-2xl border px-3.5 py-3 text-left shadow transition duration-200 ${on
                    ? 'border-orange-600 bg-orange-50 dark:bg-orange-950/40 ring-1 ring-orange-600'
                    : 'border-surface-200 dark:border-surface-700 bg-white dark:bg-surface-800 hover:border-orange-400 hover:shadow-md'}`}>
                  <span className="text-xs text-surface-600 dark:text-surface-400">{id}</span>
                  <span className="my-0.5 text-sm font-semibold leading-snug break-words">{(f.properties?.nimi as string) || id}</span>
                  <span className="text-xs text-surface-600 dark:text-surface-400">{km(m)}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      {other && (
        <div className="flex items-start justify-between gap-2 rounded-lg border-l-4 border-orange-600 bg-orange-50/70 dark:bg-orange-950/30 px-3 py-2 animate-chart-fade">
          <div className="min-w-0">
            <p className="text-[10px] font-bold tracking-wider text-orange-700 dark:text-orange-300">{fillTemplate(t('explorer.cmp_picked'), { pno: pick! })}</p>
            <p className="font-display font-bold truncate">{otherName}</p>
            <Link to={buildProfileUrl(pick!, otherName)} className="text-xs text-orange-700 dark:text-orange-300 hover:underline">{t('explorer.cmp_open')} →</Link>
          </div>
          <button type="button" onClick={() => setPick(null)} aria-label={t('explorer.cmp_clear')} className="shrink-0 text-lg leading-none text-surface-500 hover:text-surface-900 dark:hover:text-white">×</button>
        </div>
      )}
      <div className="space-y-4">
        {rows.map((r) => (
          <div key={r.k}>
            <div className="text-xs font-semibold mb-1.5">{t(r.label)}</div>
            {r.v.map((x, i) => x != null && cols[i][0] && (
              <div key={cols[i][0]} className={`grid grid-cols-[7rem_1fr_5.5rem] items-center gap-2 text-xs py-0.5 ${cols[i][2] === OTHER_BAR ? 'animate-chart-fade' : ''}`}>
                <span className="truncate text-surface-600 dark:text-surface-400">{cols[i][0]}</span>
                <span className="h-2 rounded-full bg-surface-200/70 dark:bg-surface-800">
                  <span className={`block h-2 rounded-full origin-left transition-[width] duration-500 ease-out ${cols[i][2]} ${cols[i][2] === OTHER_BAR ? 'animate-bar-grow' : ''}`} style={{ width: `${(x / r.max) * 100}%` }} />
                </span>
                <span className={`text-right tabular-nums ${i && cols[i][2] !== OTHER_BAR ? '' : 'font-semibold'}`}>{x.toLocaleString(lang, { maximumFractionDigits: r.digits })}{r.unit}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </Panel>
  );
};
