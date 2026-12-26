/**
 * Alue: who and where — the area's key figures, the school catchment for the chosen point
 * (the panel's own card, handed the point as its "address"), and the neighbouring areas.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type maplibregl from 'maplibre-gl';
import type { CatchmentData } from '../../../utils/schoolCatchments';
import { bboxOf } from './geo';
import { drop, setGeo } from './mapUtil';
import { t, fillTemplate } from './i18nBits';
import { getLang } from '../../../utils/i18n';
import { SchoolCatchmentCard } from '../../SchoolCatchmentCard';
import { buildProfileUrl } from '../../../utils/profileUrl';
import { centreOf, distanceM } from './geo';
import { CARD, INSET, Note, Panel, type TabProps } from './shared';
import { Compare } from './Compare';
import { YieldCard } from './YieldCard';
import { WeatherCard } from './WeatherCard';
import { ReviewsCard } from './ReviewsCard';
import { OriginCard } from './OriginCard';
import { BuildingCard, SubareaCard } from './helsinkiLazy';

type Props = TabProps & { props: Record<string, unknown>; pointMoved: boolean; intro?: React.ReactNode; details?: (extra: React.ReactNode) => React.ReactNode; national?: Record<string, number> };

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Lower schools teal, upper purple, all-through indigo (by the card's row group). */
const SCHOOL_HEX = ['#0d9488', '#7c3aed', '#4f46e5'];
type SchoolPick = { ids: number[]; data: CatchmentData };

/** The card's "show on map" button; follows the card's districts while it is on. */
const SchoolMapToggle: React.FC<SchoolPick & { on: boolean; set: (p: SchoolPick | null) => void }> = ({ ids, data, on, set }) => {
  const key = ids.join();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the ids' content, not their array
  useEffect(() => { if (on) set({ ids, data }); }, [key]);
  if (!ids.some((i) => data.districts[i].g < 3)) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-1.5">
      <button type="button" aria-pressed={on} onClick={() => set(on ? null : { ids, data })}
        className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${on
          ? 'bg-teal-600 text-white hover:bg-teal-700'
          : 'border border-surface-300 dark:border-surface-700 hover:bg-white dark:hover:bg-surface-800'}`}>
        {t(on ? 'explorer.school_hide' : 'explorer.school_show')}
      </button>
      {on && [t('school.lower'), t('school.upper')].map((l, i) => (
        <span key={l} className="inline-flex items-center gap-1 text-[11px]"><span className="h-2.5 w-2.5 rounded-full" style={{ background: SCHOOL_HEX[i] }} />{l}</span>
      ))}
    </div>
  );
};

/** The picked catchments on the map, framed; their schools as labelled dots. */
function useSchoolLayer(map: maplibregl.Map | null, pick: SchoolPick | null) {
  useEffect(() => {
    if (!map) return;
    if (!pick) { drop(map, ['sch-dot', 'sch-pt', 'sch-line', 'sch-fill'], ['sch', 'sch-pt']); return; }
    const { ids, data } = pick;
    // The Finnish-language catchments: the Swedish ones are far larger (a few schools serve a
    // whole city) and would frame half the region; the card still names them.
    const D = ids.map((i) => data.districts[i]).filter((d) => d.g < 3);
    setGeo(map, 'sch', { type: 'FeatureCollection', features: D.map((d) => ({ type: 'Feature', properties: { g: d.g }, geometry: { type: 'MultiPolygon', coordinates: d.geom } })) });
    setGeo(map, 'sch-pt', { type: 'FeatureCollection', features: D.flatMap((d) => d.k === 'school' ? (d.s ?? []).filter((id) => data.schools[id]).map((id) => ({ type: 'Feature' as const, properties: { n: d.n, g: d.g }, geometry: { type: 'Point' as const, coordinates: data.schools[id] } })) : []) });
    const col = ['match', ['get', 'g'], 1, SCHOOL_HEX[1], 2, SCHOOL_HEX[2], SCHOOL_HEX[0]] as maplibregl.ExpressionSpecification;
    if (!map.getLayer('sch-fill')) {
      map.addLayer({ id: 'sch-fill', type: 'fill', source: 'sch', paint: { 'fill-color': col, 'fill-opacity': 0.12 } }, 'self-fill');
      map.addLayer({ id: 'sch-line', type: 'line', source: 'sch', paint: { 'line-color': col, 'line-width': 2 } }, 'self-fill');
      map.addLayer({ id: 'sch-pt', type: 'symbol', source: 'sch-pt', layout: { 'text-field': ['get', 'n'], 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-offset': [0, 0.9], 'text-anchor': 'top', 'text-max-width': 9 }, paint: { 'text-color': '#0f172a', 'text-halo-color': '#fff', 'text-halo-width': 1.5 } }, 'pt');
      map.addLayer({ id: 'sch-dot', type: 'circle', source: 'sch-pt', paint: { 'circle-radius': 6, 'circle-color': col, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } }, 'sch-pt');
    }
    const b = D.reduce((a, d) => { const x = bboxOf({ type: 'MultiPolygon', coordinates: d.geom }); return [Math.min(a[0], x[0]), Math.min(a[1], x[1]), Math.max(a[2], x[2]), Math.max(a[3], x[3])]; }, [180, 90, -180, -90]);
    if (D.length) map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 40, duration: 900 });
  }, [map, pick]);
  useEffect(() => () => { if (map) drop(map, ['sch-dot', 'sch-pt', 'sch-line', 'sch-fill'], ['sch', 'sch-pt']); }, [map]);
}

export const AreaTab: React.FC<Props> = (tp) => {
  const { props: d, map, geom, feature, regionFeatures, point, pointMoved, pointLabel, finnish, region, intro, details, national } = tp;
  const [school, setSchool] = useState<SchoolPick | null>(null);
  useSchoolLayer(map, school);
  useEffect(() => setSchool(null), [feature]);
  const lang = getLang();
  const fmt = (v: number, digits = 0) => v.toLocaleString(lang, { maximumFractionDigits: digits });
  const pno = feature.properties?.pno as string;
  const facts: Array<[string, string]> = [];
  const pop = num(d.he_vakiy), inc = num(d.hr_mtu), price = num(d.property_price_sqm), unemp = num(d.unemployment_rate);
  if (pop != null) facts.push([t('explorer.fact_population'), fmt(pop)]);
  if (inc != null) facts.push([t('explorer.fact_income'), `${fmt(inc)} €`]);
  if (price != null) facts.push([t('explorer.fact_price'), `${fmt(price)} €/m²`]);
  if (unemp != null) facts.push([t('explorer.fact_unemployment'), `${fmt(unemp, 1)} %`]);

  const neighbours = useMemo(() => regionFeatures
    .filter((f) => f.properties?.pno !== pno && f.geometry && (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'))
    .map((f) => ({ pno: f.properties!.pno as string, name: (f.properties!.nimi as string) || '', d: distanceM(point, centreOf(f.geometry as GeoJSON.Polygon)) }))
    .sort((a, b) => a.d - b.d).slice(0, 8), [regionFeatures, pno, point]);

  // This tab's own cards: on a full profile they go among its sections (`details`).
  const cards = (
    <>
      {finnish && national && <Compare props={d} regionFeatures={regionFeatures} region={region} national={national} box={details && INSET} map={map} geom={geom} />}
      {finnish && (
        // The panel's own card, dressed as this sidebar's white cards (as is, inside the full profile).
        <div className={details ? '' : "[&>div]:rounded-2xl [&>div]:bg-white dark:[&>div]:bg-surface-950 [&>div]:border [&>div]:border-surface-200/80 dark:[&>div]:border-surface-800 [&>div]:shadow-sm [&>div]:p-5"}>
        <SchoolCatchmentCard kunta={d.kunta as string | null} pno={pno}
          address={pointMoved ? { lngLat: point, label: pointLabel } : null}
          mapButton={map ? (ids, data) => <SchoolMapToggle ids={ids} data={data} on={!!school} set={setSchool} /> : undefined} />
        </div>
      )}
      <SubareaCard {...tp} box={details && INSET} />
      <OriginCard pno={pno} kunta={feature.properties?.kunta} place={(feature.properties?.municipality as string) || ''} box={details && INSET} />
      <WeatherCard props={feature.properties ?? {}} box={details && INSET} />
      {finnish && <YieldCard key={`y${pno}`} props={{ ...feature.properties, ...d }} box={details && INSET} />}
      <ReviewsCard key={`r${pno}`} pno={pno} box={details && INSET} />
    </>
  );

  return (
    <div className="space-y-3">
      <div className={CARD}>
        {intro ?? (
          <div>
            <h3 className="font-display text-xl font-bold">{(d.nimi as string) || pno}</h3>
            <p className="text-xs text-surface-600 dark:text-surface-400 mt-0.5">{[pno, region ? t(`city.${region}`) : ''].filter(Boolean).join(' · ')}</p>
          </div>
        )}
        {!details && facts.length > 0 && (
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
            {facts.map(([k, v]) => (
              <div key={k}><dt className="text-[11px] text-surface-600">{k}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>
            ))}
          </dl>
        )}
        <Note>{t(finnish ? 'explorer.point_hint' : 'explorer.point_hint_abroad')}</Note>
      </div>
      {/* The centre is nobody's building: asked only once a spot is chosen. */}
      {pointMoved && <BuildingCard {...tp} />}
      {details ? details(cards) : <>{cards}
      {!(finnish && national) && neighbours.length > 0 && (
        <Panel title={t('explorer.neighbours')} sub={fillTemplate(t('explorer.neighbours_sub'), { place: pointLabel })}>
          <ul className="space-y-1">
            {neighbours.map((n) => (
              <li key={n.pno} className="flex justify-between gap-2 text-sm">
                <Link to={buildProfileUrl(n.pno, n.name)} className="hover:text-brand-600 underline decoration-dotted underline-offset-2 truncate">{n.name || n.pno}</Link>
                <span className="shrink-0 tabular-nums text-xs text-surface-600">{(n.d / 1000).toLocaleString(lang, { maximumFractionDigits: 1 })} km</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      </>}
    </div>
  );
};
