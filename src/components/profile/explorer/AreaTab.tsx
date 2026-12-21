/**
 * Alue: who and where — the area's key figures, the school catchment for the chosen point
 * (the panel's own card, handed the point as its "address"), and the neighbouring areas.
 */
import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { t, fillTemplate } from './i18nBits';
import { getLang } from '../../../utils/i18n';
import { SchoolCatchmentCard } from '../../SchoolCatchmentCard';
import { buildProfileUrl } from '../../../utils/profileUrl';
import { centreOf, distanceM } from './geo';
import { CARD, INSET, Note, Panel, type TabProps } from './shared';
import { Compare } from './Compare';

type Props = TabProps & { props: Record<string, unknown>; pointMoved: boolean; intro?: React.ReactNode; details?: (extra: React.ReactNode) => React.ReactNode; national?: Record<string, number> };

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export const AreaTab: React.FC<Props> = ({ props: d, feature, regionFeatures, point, pointMoved, pointLabel, finnish, region, intro, details, national }) => {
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
      {finnish && national && <Compare props={d} regionFeatures={regionFeatures} region={region} national={national} box={details && INSET} />}
      {finnish && (
        // The panel's own card, dressed as this sidebar's white cards (as is, inside the full profile).
        <div className={details ? '' : "[&>div]:rounded-2xl [&>div]:bg-white dark:[&>div]:bg-surface-950 [&>div]:border [&>div]:border-surface-200/80 dark:[&>div]:border-surface-800 [&>div]:shadow-sm [&>div]:p-5"}>
        <SchoolCatchmentCard kunta={d.kunta as string | null} pno={pno}
          address={pointMoved ? { lngLat: point, label: pointLabel } : null} />
        </div>
      )}
    </>
  );

  return (
    <div className="space-y-3">
      <div className={CARD}>
        {intro ?? (
          <div>
            <h3 className="font-serif text-xl font-bold">{(d.nimi as string) || pno}</h3>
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
        <Note>{t('explorer.point_hint')}</Note>
      </div>
      {details ? details(cards) : <>{cards}
      {neighbours.length > 0 && (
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
