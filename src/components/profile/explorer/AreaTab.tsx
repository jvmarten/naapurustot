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
import { Note, Panel, type TabProps } from './shared';

type Props = TabProps & { props: Record<string, unknown>; pointMoved: boolean };

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export const AreaTab: React.FC<Props> = ({ props: d, feature, regionFeatures, point, pointMoved, pointLabel, finnish, region }) => {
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

  return (
    <div className="space-y-3">
      <Panel title={(d.nimi as string) || pno} sub={[pno, region ? t(`city.${region}`) : ''].filter(Boolean).join(' · ')}>
        {facts.length > 0 && (
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
            {facts.map(([k, v]) => (
              <div key={k}><dt className="text-[11px] text-surface-500">{k}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>
            ))}
          </dl>
        )}
        <Note>{t('explorer.point_hint')}</Note>
      </Panel>
      {finnish && (
        <SchoolCatchmentCard kunta={d.kunta as string | null} pno={pno}
          address={pointMoved ? { lngLat: point, label: pointLabel } : null} />
      )}
      {neighbours.length > 0 && (
        <Panel title={t('explorer.neighbours')} sub={fillTemplate(t('explorer.neighbours_sub'), { place: pointLabel })}>
          <ul className="space-y-1">
            {neighbours.map((n) => (
              <li key={n.pno} className="flex justify-between gap-2 text-sm">
                <Link to={buildProfileUrl(n.pno, n.name)} className="hover:text-brand-600 underline decoration-dotted underline-offset-2 truncate">{n.name || n.pno}</Link>
                <span className="shrink-0 tabular-nums text-xs text-surface-500">{(n.d / 1000).toLocaleString(lang, { maximumFractionDigits: 1 })} km</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
};
