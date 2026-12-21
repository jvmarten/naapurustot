import React, { useEffect, useState } from 'react';
import { t, useI18nVersion } from '../utils/i18n';
import { CATCHMENT_KUNTA, loadCatchments, resolveCatchments, distanceM, type CatchmentData } from '../utils/schoolCatchments';

const yearLabel = (y: number | null) => (y ? `${y}–${y + 1}` : '');
const dim = 'text-surface-600 dark:text-surface-400';

/**
 * "Which school would a child here go to" — the published catchment for the
 * searched address, or the catchments the postal area overlaps. Renders nothing
 * outside the four covered cities, or while (or if) the asset fails to load.
 */
export const SchoolCatchmentCard: React.FC<{
  kunta: string | null | undefined;
  pno: string;
  address?: { lngLat: [number, number]; label: string } | null;
  /** Shown under the rows, handed each row's main district (the explorer's "show on map"). */
  mapButton?: (districts: number[], data: CatchmentData) => React.ReactNode;
}> = React.memo(({ kunta, pno, address, mapButton }) => {
  useI18nVersion();
  const city = kunta ? CATCHMENT_KUNTA[kunta] : undefined;
  const [data, setData] = useState<CatchmentData | null>(null);
  useEffect(() => {
    if (city) loadCatchments().then(setData, () => {});
  }, [city]);
  if (!city || !data) return null;

  const point = address?.lngLat ?? null;
  const { rows, year, nextYear } = resolveCatchments(data, city, pno, point, new Date());
  if (!rows.length) return null;
  const share = new Map(data.areas[pno]);
  const split = !point && rows.some((r) => r.cur.length > 1);
  const D = data.districts;

  // Names of a row's districts, the largest first; for an address, the school's distance.
  const names = (ix: number[], part?: 'lo' | 'up') => ix.map((i, n) => {
    const d = D[i];
    const s = point && d.s && data.schools[d.s[0]];
    const m = s ? distanceM(point, s) : 0;
    return (
      <span key={i} className={n ? dim : 'font-medium text-surface-900 dark:text-white'}>
        {n > 0 && ' · '}{(part && d[part]) || d.n}
        {m > 0 && (m < 1000 ? ` · ${Math.round(m / 10) * 10} m` : ` · ${(m / 1000).toFixed(1)} km`)}
        {split && ix.length > 1 && ` ${share.get(i)} %`}
      </span>
    );
  });

  const lines = rows.flatMap((r) => {
    const d = D[r.cur[0]];
    // Turku names an area's lower schools and its upper school: one line each.
    const parts: ('lo' | 'up' | undefined)[] = d.k === 'area' && d.lo ? ['lo', 'up'] : [undefined];
    return parts.filter((p) => !p || d[p]).map((p) => {
      const level = d.k === 'path' ? t('school.path') : r.g % 3 === 1 || p === 'up' ? t('school.upper') : t('school.lower');
      return (
        <div key={`${r.g}${p}`} className="flex gap-2 text-xs py-0.5">
          <span className={`w-28 shrink-0 ${dim}`}>{r.g > 2 ? `${t('school.sv')}, ${level.toLowerCase()}` : level}</span>
          <span className="min-w-0">
            {names(r.cur, p)}
            {d.k === 'path' && d.lo && <span className={`block text-[11px] ${dim}`}>{d.lo}</span>}
            {r.next && (
              <span className="block text-[11px] text-amber-700 dark:text-amber-400">
                {t('school.next').replace('{y}', yearLabel(nextYear))} {r.next.map((i) => D[i].n).join(' · ')}
              </span>
            )}
          </span>
        </div>
      );
    });
  });

  return (
    <div className="rounded-xl bg-surface-100 dark:bg-surface-900/60 p-4 space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-surface-600 dark:text-surface-400">{t('school.title')}</h3>
        {year && <span className={`text-[11px] ${dim}`}>{t('school.year').replace('{y}', yearLabel(year))}</span>}
      </div>
      <p className={`text-[11px] ${dim}`}>{address ? address.label : t(split ? 'note.school_split' : 'note.school_area')}</p>
      <div>{lines}</div>
      {mapButton?.(rows.map((r) => r.cur[0]), data)}
      <p className={`text-[10px] leading-snug ${dim}`}>
        {t('note.school_source')} {data.sources[city]}, {data.fetched.split('-').reverse().join('.')}.
      </p>
    </div>
  );
});
SchoolCatchmentCard.displayName = 'SchoolCatchmentCard';
