/**
 * Asunnot: homes for sale and for rent, read weekly from Oikotie (scripts/import_oikotie.mjs).
 * An admin-only pilot in one area (listings.ts); the server decides who is admin.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import maplibregl from 'maplibre-gl';
import { getLang } from '../../../utils/i18n';
import { t, fillTemplate } from './i18nBits';
import { getListings, isRental, type Listing } from './listings';
import { drop, setGeo } from './mapUtil';
import { Note, Panel, Pills, type TabProps } from './shared';

type Kind = 'sale' | 'rent';
const MAX_PRICE: Record<Kind, number[]> = {
  sale: [150_000, 200_000, 250_000, 300_000, 400_000, 500_000, 750_000],
  rent: [600, 700, 800, 900, 1000, 1250, 1500, 2000],
};
const MIN_SIZE = [20, 30, 40, 50, 60, 80, 100];
/** The last room choice stands for itself and everything larger. */
const ROOMS = [1, 2, 3, 4];

interface Filters { rooms: number[]; maxPrice: number; minSize: number }
/** 0 = no limit. */
const NO_FILTERS: Filters = { rooms: [], maxPrice: 0, minSize: 0 };

const num = (v: number) => v.toLocaleString(getLang());
const roomText = (n: number | string) => fillTemplate(t('explorer.homes_rooms'), { n: String(n) });
const priceText = (l: Listing) => `${num(l.price)} ${isRental(l) ? t('explorer.homes_month') : '€'}`;
const facts = (l: Listing) => [`${num(l.size)} m²`, l.rooms && roomText(l.rooms)].filter(Boolean).join(' · ');

const passes = (l: Listing, f: Filters) =>
  (!f.rooms.length || (l.rooms !== null && f.rooms.includes(Math.min(l.rooms, 4))))
  && (!f.maxPrice || l.price <= f.maxPrice) && l.size >= f.minSize;

const Limit: React.FC<{ label: string; value: number; options: number[]; unit: string; onChange: (v: number) => void }> = ({ label, value, options, unit, onChange }) => (
  <label className="block text-xs text-surface-600 dark:text-surface-400">
    {label}
    <select value={value} onChange={(e) => onChange(Number(e.target.value))}
      className="mt-1 block w-full rounded-lg border border-surface-300 dark:border-surface-700 bg-white dark:bg-surface-900 px-2 py-1.5 text-sm text-surface-900 dark:text-white">
      <option value={0}>{t('explorer.homes_any')}</option>
      {options.map((v) => <option key={v} value={v}>{num(v)} {unit}</option>)}
    </select>
  </label>
);

/** One home in the map's popup. A photo gone from Oikotie since the import leaves no hole. */
const HomeCard: React.FC<{ l: Listing }> = ({ l }) => {
  const [broken, setBroken] = useState(false);
  return (
    <a href={l.url} target="_blank" rel="noopener noreferrer" className="group block">
      {l.photo && !broken && <img src={l.photo} alt="" onError={() => setBroken(true)} className="block h-40 w-full object-cover bg-surface-200 dark:bg-surface-800" />}
      <span className="block px-4 py-3 text-sm leading-snug">
        <span className="block pr-6 text-lg font-bold tabular-nums">{priceText(l)}</span>
        <span className="block font-medium">{facts(l)}</span>
        <span className="block text-surface-600 dark:text-surface-400">{l.address}</span>
        <span className="mt-2 block text-xs font-semibold text-brand-700 dark:text-brand-300 group-hover:underline">{t('explorer.homes_open')} →</span>
      </span>
    </a>
  );
};

export const ListingsTab: React.FC<TabProps> = ({ map, feature }) => {
  const pno = feature.properties?.pno as string;
  // undefined = loading, null = failed (said so, never shown as "none").
  const [rows, setRows] = useState<Listing[] | null | undefined>(undefined);
  const [kind, setKind] = useState<Kind>('sale');
  const [filters, setFilters] = useState(NO_FILTERS);
  // The homes in the map's popup, which React draws into `popupBox`; `go` = picked from the list.
  const [opened, setOpened] = useState<{ homes: Listing[]; go?: boolean } | null>(null);
  const [popupBox] = useState(() => document.createElement('div'));

  useEffect(() => {
    let alive = true;
    setRows(undefined);
    getListings(pno).then((r) => alive && setRows(r.data?.listings ?? null));
    return () => { alive = false; };
  }, [pno]);

  const shown = useMemo(() => rows?.filter((l) => isRental(l) === (kind === 'rent') && passes(l, filters)), [rows, kind, filters]);
  const filter = (f: Partial<Filters>) => { setOpened(null); setFilters((old) => ({ ...old, ...f })); };

  useEffect(() => {
    if (!map || !shown) return;
    setGeo(map, 'homes', { type: 'FeatureCollection', features: shown.map((l, i) => ({ type: 'Feature', properties: { i }, geometry: { type: 'Point', coordinates: [l.lon, l.lat] } })) });
    if (!map.getLayer('homes')) {
      map.addLayer({ id: 'homes', type: 'circle', source: 'homes', paint: { 'circle-color': '#be123c', 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 4, 16, 8], 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 } });
    }
    const onClick = (e: maplibregl.MapLayerMouseEvent) => {
      // Homes in one building share a point: show them all.
      const hit = [...new Set(e.features?.map((f) => f.properties.i as number))].map((i) => shown[i]).filter(Boolean);
      if (hit.length) setOpened({ homes: hit });
    };
    const enter = () => { map.getCanvas().style.cursor = 'pointer'; };
    const leave = () => { map.getCanvas().style.cursor = ''; };
    map.on('click', 'homes', onClick);
    map.on('mouseenter', 'homes', enter);
    map.on('mouseleave', 'homes', leave);
    return () => { map.off('click', 'homes', onClick); map.off('mouseenter', 'homes', enter); map.off('mouseleave', 'homes', leave); };
  }, [map, shown]);

  useEffect(() => {
    if (!map || !opened) return;
    const at: [number, number] = [opened.homes[0].lon, opened.homes[0].lat];
    const popup = new maplibregl.Popup({
      maxWidth: '280px', offset: 10,
      className: 'plan-popup [&>.maplibregl-popup-content]:!p-0 [&>.maplibregl-popup-content]:w-[280px] [&>.maplibregl-popup-content]:overflow-hidden [&_.maplibregl-popup-close-button]:!bg-white/90 [&_.maplibregl-popup-close-button]:!text-surface-900',
    }).setLngLat(at).setDOMContent(popupBox).addTo(map);
    // The card opens above its pin, so the pin goes below the middle: a phone's map is short.
    const card = popup.getElement().getBoundingClientRect();
    const view = map.getContainer().getBoundingClientRect();
    if (opened.go || card.top < view.top || card.bottom > view.bottom || card.left < view.left || card.right > view.right) {
      map.easeTo({ center: at, offset: [0, 130], zoom: opened.go ? Math.max(map.getZoom(), 16) : map.getZoom() });
    }
    // Closed by the reader; when another home has replaced this one, that one stays.
    popup.on('close', () => setOpened((now) => (now === opened ? null : now)));
    return () => { popup.remove(); };
  }, [map, opened, popupBox]);

  useEffect(() => () => { if (map) drop(map, ['homes'], ['homes']); }, [map]);

  const sub = rows?.length ? fillTemplate(t('explorer.homes_sub'), { n: num(shown!.length), date: new Date(rows[0].importedAt).toLocaleDateString(getLang()) }) : undefined;
  return (
    <Panel title={t('explorer.tab_homes')} sub={sub}>
      {rows === undefined && <p>…</p>}
      {rows === null && <p className="text-xs text-red-600 dark:text-red-400">{t('explorer.homes_failed')}</p>}
      {rows?.length === 0 && <p>{t('explorer.homes_none')}</p>}
      {!!rows?.length && (
        <div className="space-y-3">
          {/* A price limit for one kind means nothing for the other. */}
          <Pills value={kind} options={[['sale', t('explorer.homes_sale')], ['rent', t('explorer.homes_rent')]]} onChange={(k) => { setKind(k); filter({ maxPrice: 0 }); }} />
          <div role="group" aria-label={t('explorer.homes_rooms_label')} className="grid grid-cols-4 overflow-hidden rounded-lg border border-surface-300 dark:border-surface-700 divide-x divide-surface-300 dark:divide-surface-700">
            {ROOMS.map((n) => {
              const on = filters.rooms.includes(n);
              return (
                <button key={n} type="button" aria-pressed={on} onClick={() => filter({ rooms: on ? filters.rooms.filter((r) => r !== n) : [...filters.rooms, n] })}
                  className={`py-1.5 text-xs font-medium transition-colors ${on ? 'bg-brand-700 text-white' : 'text-surface-700 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800'}`}>
                  {roomText(n === 4 ? '4+' : n)}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Limit label={t(kind === 'rent' ? 'explorer.homes_max_rent' : 'explorer.homes_max_price')} value={filters.maxPrice} options={MAX_PRICE[kind]} unit={kind === 'rent' ? t('explorer.homes_month') : '€'} onChange={(maxPrice) => filter({ maxPrice })} />
            <Limit label={t('explorer.homes_min_size')} value={filters.minSize} options={MIN_SIZE} unit="m²" onChange={(minSize) => filter({ minSize })} />
          </div>
          {(filters.rooms.length > 0 || filters.maxPrice > 0 || filters.minSize > 0) && (
            <button type="button" onClick={() => filter(NO_FILTERS)} className="text-xs text-brand-700 dark:text-brand-300 hover:underline">{t('explorer.homes_clear')}</button>
          )}
          {!shown!.length && <p>{t('explorer.homes_no_match')}</p>}
        </div>
      )}
      <ul className="divide-y divide-surface-200 dark:divide-surface-800">
        {shown?.map((l) => (
          <li key={l.url} className="py-3 space-y-0.5">
            <div className="flex items-baseline justify-between gap-3">
              <button type="button" onClick={() => setOpened({ homes: [l], go: true })} className="font-semibold hover:underline text-left">{l.address}</button>
              <span className="shrink-0 font-semibold tabular-nums">{priceText(l)}</span>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <span>{facts(l)}</span>
              <a href={l.url} target="_blank" rel="noopener noreferrer" className="shrink-0 text-xs text-brand-700 dark:text-brand-300 hover:underline">{t('explorer.homes_open')}</a>
            </div>
          </li>
        ))}
      </ul>
      <Note>{t('explorer.homes_note')}</Note>
      {opened && createPortal(<div className="max-h-80 overflow-y-auto divide-y divide-surface-200 dark:divide-surface-800">{opened.homes.map((l) => <HomeCard key={l.url} l={l} />)}</div>, popupBox)}
    </Panel>
  );
};
