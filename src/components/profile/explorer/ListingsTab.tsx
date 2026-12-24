/**
 * Asunnot: homes for sale and for rent, read weekly from Oikotie (scripts/import_oikotie.mjs).
 * A public pilot in one area (listings.ts).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import maplibregl from 'maplibre-gl';
import { getLang } from '../../../utils/i18n';
import { t, fillTemplate } from './i18nBits';
import { isRental, loadHidden, saveHidden, type Listing } from './listings';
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
const HomeCard: React.FC<{ l: Listing; children?: React.ReactNode }> = ({ l, children }) => {
  const [photo, setPhoto] = useState<'loading' | 'shown' | 'broken'>('loading');
  return (
    <div className="relative">
      <a href={l.url} target="_blank" rel="noopener noreferrer" className="group block">
        {l.photo && photo !== 'broken' && (
          <span className={`block h-40 bg-surface-200 dark:bg-surface-800 ${photo === 'loading' ? 'animate-pulse' : ''}`}>
            <img src={l.photo} alt="" onLoad={() => setPhoto('shown')} onError={() => setPhoto('broken')}
              className={`block h-full w-full object-cover transition-opacity duration-300 ${photo === 'loading' ? 'opacity-0' : ''}`} />
          </span>
        )}
        <span className="block px-4 py-3 text-sm leading-snug">
          <span className="block pr-6 text-lg font-bold tabular-nums">{priceText(l)}</span>
          <span className="block font-medium">{facts(l)}</span>
          <span className="block text-surface-600 dark:text-surface-400">{l.address}</span>
          <span className="mt-2 block text-xs font-semibold text-brand-700 dark:text-brand-300 group-hover:underline">{t('explorer.homes_open')} →</span>
        </span>
      </a>
      {children && <span className="absolute bottom-3 right-4 text-xs leading-snug">{children}</span>}
    </div>
  );
};

/** `go` = picked from the list: the camera goes there. */
interface Opened { homes: Listing[]; go?: boolean }

/**
 * The card over a pin; React draws its content into MapLibre's popup. Without `onClose` it is
 * the hover preview: it moves neither the camera nor the focus, and the pointer goes through it.
 */
const HomePopup: React.FC<{ map: maplibregl.Map; at: Opened; onClose?: (at: Opened) => void; children: React.ReactNode }> = ({ map, at, onClose, children }) => {
  const [box] = useState(() => document.createElement('div'));
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const pinned = !!close.current;
    const lngLat: [number, number] = [at.homes[0].lon, at.homes[0].lat];
    const popup = new maplibregl.Popup({
      maxWidth: '280px', offset: 10, closeButton: pinned, closeOnClick: pinned, focusAfterOpen: pinned,
      // MapLibre splits this on spaces and throws on a trailing one.
      className: `plan-popup [&>.maplibregl-popup-content]:!p-0 [&>.maplibregl-popup-content]:w-[280px] [&>.maplibregl-popup-content]:overflow-hidden [&_.maplibregl-popup-close-button]:!bg-white/90 [&_.maplibregl-popup-close-button]:!text-surface-900${pinned ? '' : ' z-10 [&>*]:!pointer-events-none'}`,
    }).setLngLat(lngLat).setDOMContent(box).addTo(map);
    if (pinned) {
      // The card opens above its pin, so the pin goes below the middle: a phone's map is short.
      const card = popup.getElement().getBoundingClientRect();
      const view = map.getContainer().getBoundingClientRect();
      if (at.go || card.top < view.top || card.bottom > view.bottom || card.left < view.left || card.right > view.right) {
        map.easeTo({ center: lngLat, offset: [0, 130], zoom: at.go ? Math.max(map.getZoom(), 16) : map.getZoom() });
      }
    }
    popup.on('close', () => close.current?.(at));
    return () => { popup.remove(); };
  }, [map, at, box]);
  return createPortal(<div className="max-h-80 overflow-y-auto divide-y divide-surface-200 dark:divide-surface-800">{children}</div>, box);
};

export const ListingsTab: React.FC<Pick<TabProps, 'map'> & { rows: Listing[] }> = ({ map, rows }) => {
  const [kind, setKind] = useState<Kind>('sale');
  const [filters, setFilters] = useState(NO_FILTERS);
  // Clicked open, which stays; and under a mouse, which goes when the pointer does.
  const [opened, setOpened] = useState<Opened | null>(null);
  const [hovered, setHovered] = useState<Opened | null>(null);
  // Homes the reader has crossed out, and whether they are shown all the same.
  const [hidden, setHidden] = useState(() => new Set(loadHidden()));
  const [showHidden, setShowHidden] = useState(false);

  const matching = useMemo(() => rows.filter((l) => isRental(l) === (kind === 'rent') && passes(l, filters)), [rows, kind, filters]);
  const shown = useMemo(() => (showHidden ? matching : matching.filter((l) => !hidden.has(l.url))), [matching, hidden, showHidden]);
  const nHidden = matching.filter((l) => hidden.has(l.url)).length;
  // Whatever the filters: "restore all" takes in the other kind too, and says how many.
  const allHidden = rows.filter((l) => hidden.has(l.url)).length;
  const filter = (f: Partial<Filters>) => { setOpened(null); setFilters((old) => ({ ...old, ...f })); };
  const cross = (l: Listing) => {
    const next = new Set(hidden);
    if (!next.delete(l.url)) next.add(l.url);
    setHidden(next);
    saveHidden([...next]);
    // Nothing left to show: the box goes, and must not come back ticked.
    if (!next.size) setShowHidden(false);
    // The card goes with its last home; a building's other homes stay open.
    if (!showHidden && opened?.homes.every((h) => next.has(h.url))) setOpened(null);
  };
  const restoreAll = () => {
    setHidden(new Set());
    saveHidden([]);
    setShowHidden(false);
  };
  const crossButton = (l: Listing) => (
    <button type="button" onClick={() => cross(l)} aria-label={`${t(hidden.has(l.url) ? 'explorer.homes_restore' : 'explorer.homes_hide')}: ${l.address}`}
      className="text-surface-600 dark:text-surface-400 hover:underline">
      {t(hidden.has(l.url) ? 'explorer.homes_restore' : 'explorer.homes_hide')}
    </button>
  );
  const cards = (at: Opened, buttons: boolean) => at.homes.filter((l) => shown.includes(l)).map((l) => <HomeCard key={l.url} l={l}>{buttons && crossButton(l)}</HomeCard>);

  useEffect(() => {
    if (!map) return;
    setGeo(map, 'homes', { type: 'FeatureCollection', features: shown.map((l, i) => ({ type: 'Feature', properties: { i, off: hidden.has(l.url) }, geometry: { type: 'Point', coordinates: [l.lon, l.lat] } })) });
    if (!map.getLayer('homes')) {
      map.addLayer({ id: 'homes', type: 'circle', source: 'homes',
        // Crossed-out homes are grey, under the others.
        layout: { 'circle-sort-key': ['case', ['get', 'off'], 0, 1] },
        paint: { 'circle-color': ['case', ['get', 'off'], '#94a3b8', '#be123c'], 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 4, 16, 8], 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 } });
    }
    // Homes in one building share a point: show them all.
    const homesAt = (e: maplibregl.MapLayerMouseEvent) => [...new Set(e.features?.map((f) => f.properties.i as number))].map((i) => shown[i]).filter(Boolean);
    const onClick = (e: maplibregl.MapLayerMouseEvent) => {
      const homes = homesAt(e);
      setHovered(null);
      if (homes.length) setOpened({ homes });
    };
    // A tap also sends mouse events: only a pointer that can hover gets the preview.
    const hovers = window.matchMedia?.('(hover: hover)').matches;
    const onMove = (e: maplibregl.MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = 'pointer';
      if (!hovers) return;
      const homes = homesAt(e);
      setHovered((old) => (old && old.homes.length === homes.length && old.homes.every((l, i) => l === homes[i]) ? old : homes.length ? { homes } : null));
    };
    const leave = () => { map.getCanvas().style.cursor = ''; setHovered(null); };
    map.on('click', 'homes', onClick);
    map.on('mousemove', 'homes', onMove);
    map.on('mouseleave', 'homes', leave);
    return () => { map.off('click', 'homes', onClick); map.off('mousemove', 'homes', onMove); map.off('mouseleave', 'homes', leave); };
  }, [map, shown, hidden]);

  useEffect(() => () => { if (map) drop(map, ['homes'], ['homes']); }, [map]);

  const sub = rows.length ? fillTemplate(t('explorer.homes_sub'), { n: num(matching.length - nHidden), date: new Date(rows[0].importedAt).toLocaleDateString(getLang()) }) : undefined;
  return (
    <Panel title={t('explorer.tab_homes')} sub={sub}>
      {rows.length === 0 && <p>{t('explorer.homes_none')}</p>}
      {rows.length > 0 && (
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
          {allHidden > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs">
              {nHidden > 0 && (
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={showHidden} onChange={(e) => { setOpened(null); setShowHidden(e.target.checked); }} className="h-4 w-4 accent-brand-600" />
                  {fillTemplate(t('explorer.homes_show_hidden'), { n: num(nHidden) })}
                </label>
              )}
              <button type="button" onClick={restoreAll} className="text-brand-700 dark:text-brand-300 hover:underline">
                {fillTemplate(t('explorer.homes_restore_all'), { n: num(allHidden) })}
              </button>
            </div>
          )}
          {!matching.length && <p>{t('explorer.homes_no_match')}</p>}
        </div>
      )}
      <ul className="divide-y divide-surface-200 dark:divide-surface-800">
        {shown.map((l) => (
          <li key={l.url} className="py-3 space-y-0.5">
            <div className="flex items-baseline justify-between gap-3">
              <button type="button" onClick={() => setOpened({ homes: [l], go: true })} className={`font-semibold hover:underline text-left ${hidden.has(l.url) ? 'line-through text-surface-600 dark:text-surface-400' : ''}`}>{l.address}</button>
              <span className="shrink-0 font-semibold tabular-nums">{priceText(l)}</span>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <span>{facts(l)}</span>
              <span className="flex shrink-0 gap-3 text-xs">
                {crossButton(l)}
                <a href={l.url} target="_blank" rel="noopener noreferrer" className="text-brand-700 dark:text-brand-300 hover:underline">{t('explorer.homes_open')}</a>
              </span>
            </div>
          </li>
        ))}
      </ul>
      <Note>{t('explorer.homes_note')}</Note>
      {/* Closed by the reader; when another home has replaced this one, that one stays. */}
      {map && opened && <HomePopup map={map} at={opened} onClose={(at) => setOpened((now) => (now === at ? null : now))}>{cards(opened, true)}</HomePopup>}
      {map && hovered && hovered.homes[0] !== opened?.homes[0] && <HomePopup map={map} at={hovered}>{cards(hovered, false)}</HomePopup>}
    </Panel>
  );
};
