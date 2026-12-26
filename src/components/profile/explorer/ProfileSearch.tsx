/**
 * The profile page's header search: a postal code, an area's name or a street address.
 * Areas come from the eager search index (`loadSearchIndex`, fetched on first focus); a
 * street address from Digitransit's geocoder (`geocode.ts`, the map's own address search).
 * An area opens its profile. An address inside this area moves the explorer's point there;
 * one elsewhere opens the profile of the area that holds it with the point already on it
 * (`?p=lon,lat&osoite=…`, read by AreaExplorer).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Feature, Polygon, MultiPolygon } from 'geojson';
import { getLang } from '../../../utils/i18n';
import { loadSearchIndex } from '../../../utils/dataLoader';
import { geocodeAddressDetailed, type GeocodeResult } from '../../../utils/geocode';
import { inArea } from '../../../utils/servicePoints';
import { fold } from '../../../utils/slug';
import { buildProfileUrl } from '../../../utils/profileUrl';
import { t } from './i18nBits';
import type { LngLat } from './geo';

type Row = Record<string, string>;
type Hit = { area: Row } | { addr: GeocodeResult };

interface Props {
  pno: string;
  regionFeatures: Feature[];
  /** An address in this very area: move the point there. */
  onPoint: (p: LngLat, label: string) => void;
}

export const ProfileSearch: React.FC<Props> = ({ pno, regionFeatures, onPoint }) => {
  const navigate = useNavigate();
  const sv = getLang() === 'sv';
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [index, setIndex] = useState<Row[] | null>(null);
  const [addrs, setAddrs] = useState<GeocodeResult[]>([]);
  const [pending, setPending] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const name = (r: Row) => (sv && r.namn) || r.nimi || r.pno;

  const load = () => { if (!index) loadSearchIndex().then((fc) => setIndex(fc.features.map((f) => f.properties as Row)), () => {}); };

  const areas = useMemo(() => {
    const f = fold(q.trim());
    if (!index || !f) return [];
    const starts: Row[] = [], has: Row[] = [];
    for (const r of index) {
      if (r.fine) continue; // the smaller areas are reached from the map
      if (r.pno.startsWith(f) || fold(name(r)).startsWith(f)) starts.push(r);
      else if (fold(`${r.nimi} ${r.namn ?? ''} ${r.muni ?? ''}`).includes(f)) has.push(r);
      if (starts.length >= 6) break;
    }
    return [...starts, ...has].slice(0, 6);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- name() reads only the language
  }, [index, q, sv]);

  // Addresses: debounced, the in-flight lookup dropped when the text changes.
  useEffect(() => {
    const s = q.trim();
    setAddrs([]);
    setPending(false);
    if (s.length < 3 || /^\d+$/.test(s)) return;
    const ac = new AbortController();
    setPending(true);
    const id = setTimeout(() => geocodeAddressDetailed(s, ac.signal).then((o) => { if (!ac.signal.aborted) { setAddrs(o.results); setPending(false); } }), 250);
    return () => { clearTimeout(id); ac.abort(); };
  }, [q]);

  useEffect(() => {
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, []);

  const hits: Hit[] = [...areas.map((area) => ({ area })), ...addrs.map((addr) => ({ addr }))];

  const go = (h: Hit) => {
    setOpen(false);
    if ('area' in h) { setQ(''); navigate(buildProfileUrl(h.area.pno, h.area.nimi)); return; }
    const { coordinates: p, label, postalcode } = h.addr;
    setQ(label);
    const here = regionFeatures.find((f) => (f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon') && inArea(p[0], p[1], f.geometry as Polygon | MultiPolygon));
    const target = (here?.properties?.pno as string | undefined) ?? postalcode;
    if (target === pno) { onPoint(p, label); return; }
    if (!target) return;
    const nimi = (here?.properties?.nimi as string | undefined) ?? index?.find((r) => r.pno === target)?.nimi ?? target;
    navigate(`${buildProfileUrl(target, nimi)}?p=${p[0].toFixed(5)},${p[1].toFixed(5)}&osoite=${encodeURIComponent(label)}`);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => (hits.length ? (a + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length : 0));
    } else if (e.key === 'Enter' && hits[active]) go(hits[active]);
    else if (e.key === 'Escape') setOpen(false);
  };

  const show = open && q.trim().length > 0;
  return (
    <div ref={box} className="relative">
      <svg aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-surface-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" d="M21 21l-4.3-4.3M10.5 18a7.5 7.5 0 110-15 7.5 7.5 0 010 15z" />
      </svg>
      <input type="search" value={q} placeholder={t('explorer.search_placeholder')} aria-label={t('explorer.search_placeholder')}
        role="combobox" aria-expanded={show} aria-controls="profile-search-list" aria-autocomplete="list"
        onFocus={() => { load(); setOpen(true); }} onChange={(e) => { setQ(e.target.value); setActive(0); setOpen(true); load(); }} onKeyDown={onKey}
        className="w-full rounded-full border border-surface-300 dark:border-surface-700 bg-white dark:bg-surface-900 py-2 pl-10 pr-4 text-sm placeholder:text-surface-600 focus:outline-none focus:ring-2 focus:ring-brand-500" />
      {show && (
        <ul id="profile-search-list" role="listbox" className="absolute left-0 right-0 top-full z-50 mt-1.5 max-h-96 overflow-y-auto rounded-2xl border border-surface-200 dark:border-surface-700 bg-white dark:bg-surface-900 p-1.5 shadow-xl">
          {hits.map((h, i) => (
            <li key={'area' in h ? h.area.pno : `a${i}`} role="option" aria-selected={i === active}
              onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); go(h); }}
              className={`flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 ${i === active ? 'bg-surface-100 dark:bg-surface-800' : ''}`}>
              <span aria-hidden="true" className="w-4 shrink-0 text-center text-brand-600">{'area' in h ? '◫' : '⌂'}</span>
              {'area' in h ? (
                <span className="min-w-0"><span className="block truncate text-sm font-medium">{name(h.area)}</span>
                  <span className="block text-xs text-surface-600 dark:text-surface-400">{h.area.pno}{h.area.muni && ` · ${h.area.muni}`}</span></span>
              ) : (
                <span className="min-w-0 truncate text-sm">{h.addr.label}</span>
              )}
            </li>
          ))}
          {!hits.length && <li className="px-3 py-2 text-sm text-surface-600 dark:text-surface-400">{index && !pending ? t('explorer.search_none') : '…'}</li>}
        </ul>
      )}
    </div>
  );
};
