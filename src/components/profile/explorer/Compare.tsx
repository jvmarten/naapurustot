/**
 * The area beside its region and all of Finland, a few key figures as bars. The region
 * figure is computed here from the region file's own areas with the same weighting the
 * map uses (`computeMetroAverages`), the national one is the page's dataset average —
 * both read only measured keys, never a neighbour estimate.
 */
import React, { useMemo } from 'react';
import type { Feature } from 'geojson';
import { computeMetroAverages } from '../../../utils/metrics';
import { getLang } from '../../../utils/i18n';
import { t } from './i18nBits';
import { Panel } from './shared';

const ROWS: Array<[key: string, label: string, unit: string, digits: number]> = [
  ['hr_mtu', 'layer.median_income', ' €', 0],
  ['unemployment_rate', 'layer.unemployment', ' %', 1],
  ['higher_education_rate', 'layer.education', ' %', 1],
  ['he_kika', 'layer.avg_age', '', 1],
  ['property_price_sqm', 'layer.property_price', ' €/m²', 0],
  ['tree_canopy_pct', 'layer.tree_canopy', ' %', 1],
];

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export const Compare: React.FC<{ props: Record<string, unknown>; regionFeatures: Feature[]; region?: string; national: Record<string, number>; box?: string }> = ({ props: d, regionFeatures, region, national, box }) => {
  const lang = getLang();
  const regional = useMemo(() => computeMetroAverages(regionFeatures), [regionFeatures]);
  const cols: Array<[string, Record<string, unknown>, string]> = [
    [(d.nimi as string) || (d.pno as string), d, 'bg-brand-600'],
    [region ? t(`city.${region}`) : '', regional, 'bg-surface-400'],
    [t('explorer.cmp_finland'), national, 'bg-surface-300 dark:bg-surface-600'],
  ];
  const rows = ROWS.map(([k, label, unit, digits]) => {
    const v = cols.map(([, src]) => num(src[k]));
    return { k, label, unit, digits, v, max: Math.max(...v.map((x) => x ?? 0)) };
  }).filter((r) => r.v[0] != null && r.max > 0);
  if (!rows.length) return null;
  return (
    <Panel box={box} title={t('explorer.cmp_title')} sub={cols.map((c) => c[0]).filter(Boolean).join(' · ')}>
      <div className="space-y-4">
        {rows.map((r) => (
          <div key={r.k}>
            <div className="text-xs font-semibold mb-1.5">{t(r.label)}</div>
            {r.v.map((x, i) => x != null && cols[i][0] && (
              <div key={i} className="grid grid-cols-[7rem_1fr_5.5rem] items-center gap-2 text-xs py-0.5">
                <span className="truncate text-surface-600 dark:text-surface-400">{cols[i][0]}</span>
                <span className="h-2 rounded-full bg-surface-200/70 dark:bg-surface-800">
                  <span className={`block h-2 rounded-full ${cols[i][2]}`} style={{ width: `${(x / r.max) * 100}%` }} />
                </span>
                <span className={`text-right tabular-nums ${i ? '' : 'font-semibold'}`}>{x.toLocaleString(lang, { maximumFractionDigits: r.digits })}{r.unit}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </Panel>
  );
};
