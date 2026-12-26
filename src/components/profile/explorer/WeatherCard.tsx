/**
 * The area's weather, April to October: the score the map layer shows, the figures behind it
 * and the score month by month (scripts/fetch_weather.py, which defines all of them).
 */
import React from 'react';
import { getLang } from '../../../utils/i18n';
import { t, fillTemplate } from './i18nBits';
import { Note, Panel } from './shared';

const FIRST_MONTH = 3; // April, as Date counts

export const WeatherCard: React.FC<{ props: Record<string, unknown>; box?: string }> = ({ props: d, box }) => {
  if (typeof d.weather_score !== 'number' || typeof d.weather_detail !== 'string') return null;
  const [fine, sun, rain, ...months] = JSON.parse(d.weather_detail) as number[];
  const lang = getLang();
  const name = (i: number, month: 'short' | 'long') => new Date(Date.UTC(2025, FIRST_MONTH + i, 1)).toLocaleDateString(lang, { month, timeZone: 'UTC' });
  // Finnish has no short month but the long one's stem: "huhtikuu" → "huhti".
  const short = (i: number) => (lang === 'fi' ? name(i, 'long').replace(/kuu$/, '') : name(i, 'short').replace('.', ''));
  return (
    <Panel title={t('explorer.wx_title')} sub={fillTemplate(t('explorer.wx_sub'), { years: '2021–2025' })} box={box}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-semibold">{t('layer.weather_score')}</span>
        <span className="tabular-nums"><b className="text-2xl">{Math.round(d.weather_score)}</b> / 100</span>
      </div>
      <dl className="grid grid-cols-3 gap-2">
        {([['fine', fine], ['sun', sun], ['rain', rain]] as const).map(([k, v]) => (
          <div key={k} className="flex flex-col-reverse justify-end"><dt className="text-[11px] leading-tight text-surface-600 dark:text-surface-400">{t(`explorer.wx_${k}`)}</dt><dd className="text-lg font-bold tabular-nums">{v.toLocaleString(lang)}</dd></div>
        ))}
      </dl>
      <div>
        <div className="mb-1.5 text-xs font-semibold">{t('explorer.wx_months')}</div>
        <ul className="grid grid-cols-7 gap-1.5 text-center text-[11px]">
          {months.map((v, i) => (
            <li key={i} aria-label={`${name(i, 'long')} ${v}`}>
              <span className="block tabular-nums font-semibold">{v}</span>
              <span className="my-0.5 flex h-16 items-end rounded bg-surface-200/60 dark:bg-surface-800"><span className="block w-full rounded bg-amber-400 dark:bg-amber-500" style={{ height: `${v}%` }} /></span>
              <span className="block text-surface-600 dark:text-surface-400">{short(i)}</span>
            </li>
          ))}
        </ul>
      </div>
      <Note>{t('explorer.wx_note')}</Note>
    </Panel>
  );
};
