/**
 * The most common countries of origin in the area's municipality (Finland and Norway, the
 * two that publish single countries), from src/data/origin_countries.json
 * (scripts/fetch_origin.py). The figures are the municipality's, which the card says.
 */
import React, { useEffect, useState } from 'react';
import { getLang } from '../../../utils/i18n';
import { countryOfId } from '../../../utils/areaId';
import originUrl from '../../../data/origin_countries.json?url';
import { t, fillTemplate } from './i18nBits';
import { Note, Panel } from './shared';

interface Origins { year: number; areas: Record<string, { pop: number; top: Array<[iso: string, people: number]> }> }

let all: Promise<Record<string, Origins | undefined>> | null = null;
const load = () => (all ??= fetch(originUrl).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
  .catch((e) => { all = null; throw e; }));

/** Intl calls the Soviet Union "Russia" and Yugoslavia "Serbia": former states have our own names. */
const FORMER = ['SU', 'YU', 'CS'];

export const OriginCard: React.FC<{ pno: string; kunta: unknown; place: string; box?: string }> = ({ pno, kunta, place, box }) => {
  const country = countryOfId(pno);
  const has = country === 'fi' || country === 'no';
  const [data, setData] = useState<Origins>();
  useEffect(() => {
    let alive = true;
    if (has) load().then((d) => { if (alive) setData(d[country]); }, () => {});
    return () => { alive = false; };
  }, [has, country]);
  const row = has && data?.areas[kunta as string];
  if (!row || !row.top.length) return null;
  const lang = getLang();
  const names = new Intl.DisplayNames([lang], { type: 'region' });
  return (
    <Panel box={box} title={t('explorer.origin_title')} sub={`${place} · ${data.year}`}>
      <ul className="space-y-2">
        {row.top.map(([iso, n]) => (
          <li key={iso} className="text-xs">
            <div className="flex justify-between gap-2">
              <span className="font-semibold">{FORMER.includes(iso) ? t(`explorer.land_${iso}`) : names.of(iso)}</span>
              <span className="shrink-0 tabular-nums">{n.toLocaleString(lang)} · {((100 * n) / row.pop).toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %</span>
            </div>
            <div className="mt-1 h-2 rounded-full bg-surface-200/70 dark:bg-surface-800">
              <div className="h-2 rounded-full bg-brand-600" style={{ width: `${(100 * n) / row.top[0][1]}%` }} />
            </div>
          </li>
        ))}
      </ul>
      <Note>{fillTemplate(t('explorer.origin_note'), { place })} {t(`explorer.origin_note_${country}`)}</Note>
    </Panel>
  );
};
