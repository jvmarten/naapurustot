/** The Aurinko tab's clear-sky UV index: now, and through the chosen day under the clock. */
import React from 'react';
import { getLang } from '../../../utils/i18n';
import { uvTheoryRgb } from '../../../live/uvTheory';
import { t, fillTemplate } from './i18nBits';
import { Note } from './shared';

/** WHO's exposure bands, by their upper edge. From 3 up it advises sun protection. */
const BANDS: Array<[number, string]> = [[3, 'low'], [6, 'moderate'], [8, 'high'], [11, 'very_high'], [Infinity, 'extreme']];
const PROTECT = 3;
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}.${String(m % 60).padStart(2, '0')}`;

/** `day`: the index every ten minutes from midnight; `now`: at `minute`. */
export const UvDay: React.FC<{ day: number[]; minute: number; now: number }> = ({ day, minute, now }) => {
  const f = (v: number) => v.toLocaleString(getLang(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  // By the number as printed, so 2.96 reads "3.0 · Moderate" and not "3.0 · Low".
  const shown = Math.round(now * 10) / 10;
  const peak = Math.max(...day);
  if (peak < 0.05) return null; // the sun stays down, or barely clears the horizon
  const from = day.findIndex((v) => v >= PROTECT), to = day.findLastIndex((v) => v >= PROTECT);
  // Drawn against at least 6, so a winter day looks as weak as it is.
  const top = Math.max(6, peak);
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-surface-600 dark:text-surface-400">{t('explorer.uv_title')}</span>
        <span className="font-semibold tabular-nums">{f(shown)} · {t(`live.uv.band_${BANDS.find(([max]) => shown < max)![1]}`)}</span>
      </div>
      {/* Indented past the play button, so its marker stands under the time slider's thumb. */}
      <svg viewBox="0 0 144 26" preserveAspectRatio="none" className="ml-10 h-10 w-[calc(100%-2.5rem)] rounded bg-surface-100 dark:bg-surface-900" aria-hidden="true">
        {day.slice(0, 144).map((v, i) => v > 0 && <rect key={i} x={i} width={1.05} y={26 - (v / top) * 24} height={(v / top) * 24} fill={`rgb(${uvTheoryRgb(v).join()})`} />)}
        <line x1={minute / 10} x2={minute / 10} y1={0} y2={26} stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </svg>
      <p className="text-xs">
        {fillTemplate(t('explorer.uv_day'), { v: f(peak), time: clock(day.indexOf(peak) * 10) })}{' '}
        {from < 0 ? t('explorer.uv_low_day') : fillTemplate(t('explorer.uv_protect'), { from: clock(from * 10), to: clock(to * 10) })}
      </p>
      <Note>{t('explorer.uv_note')}</Note>
    </div>
  );
};
