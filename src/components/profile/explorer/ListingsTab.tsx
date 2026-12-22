/**
 * Myynnissä: homes for sale, read weekly from Oikotie (scripts/import_oikotie.mjs).
 * An admin-only pilot in one area (listings.ts); the server decides who is admin.
 */
import React, { useEffect, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { getLang } from '../../../utils/i18n';
import { t, fillTemplate } from './i18nBits';
import { getListings, type Listing } from './listings';
import { drop, esc, setGeo } from './mapUtil';
import { Note, Panel, type TabProps } from './shared';

const num = (v: number) => v.toLocaleString(getLang());
const facts = (l: Listing) => [`${num(l.price)} €`, `${num(l.size)} m²`, l.rooms && fillTemplate(t('explorer.sale_rooms'), { n: String(l.rooms) })].filter(Boolean).join(' · ');

export const ListingsTab: React.FC<TabProps> = ({ map, feature }) => {
  const pno = feature.properties?.pno as string;
  // undefined = loading, null = failed (said so, never shown as "none").
  const [rows, setRows] = useState<Listing[] | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    setRows(undefined);
    getListings(pno).then((r) => alive && setRows(r.data?.listings ?? null));
    return () => { alive = false; };
  }, [pno]);

  useEffect(() => {
    if (!map || !rows) return;
    setGeo(map, 'sale', { type: 'FeatureCollection', features: rows.map((l, i) => ({ type: 'Feature', properties: { i }, geometry: { type: 'Point', coordinates: [l.lon, l.lat] } })) });
    if (!map.getLayer('sale')) {
      map.addLayer({ id: 'sale', type: 'circle', source: 'sale', paint: { 'circle-color': '#be123c', 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 4, 16, 8], 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 } });
    }
    const onClick = (e: maplibregl.MapLayerMouseEvent) => {
      // Homes in one building share a point: show them all.
      const hit = [...new Set(e.features?.map((f) => f.properties.i as number))].map((i) => rows[i]);
      if (!hit.length) return;
      new maplibregl.Popup({ maxWidth: '280px' }).setLngLat([hit[0].lon, hit[0].lat]).setHTML(`<div style="max-height:260px;overflow-y:auto">${hit.map((l) =>
        `<p><strong>${esc(l.address)}</strong><br>${esc(facts(l))}<br><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" class="underline">${esc(t('explorer.sale_open'))}</a></p>`).join('')}</div>`).addTo(map);
    };
    const enter = () => { map.getCanvas().style.cursor = 'pointer'; };
    const leave = () => { map.getCanvas().style.cursor = ''; };
    map.on('click', 'sale', onClick);
    map.on('mouseenter', 'sale', enter);
    map.on('mouseleave', 'sale', leave);
    return () => { map.off('click', 'sale', onClick); map.off('mouseenter', 'sale', enter); map.off('mouseleave', 'sale', leave); };
  }, [map, rows]);

  useEffect(() => () => { if (map) drop(map, ['sale'], ['sale']); }, [map]);

  const sub = rows?.length ? fillTemplate(t('explorer.sale_sub'), { n: num(rows.length), date: new Date(rows[0].importedAt).toLocaleDateString(getLang()) }) : undefined;
  return (
    <Panel title={t('explorer.tab_sale')} sub={sub}>
      {rows === undefined && <p>…</p>}
      {rows === null && <p className="text-xs text-red-600 dark:text-red-400">{t('explorer.sale_failed')}</p>}
      {rows?.length === 0 && <p>{t('explorer.sale_none')}</p>}
      <ul className="divide-y divide-surface-200 dark:divide-surface-800">
        {rows?.map((l) => (
          <li key={l.url} className="py-3 space-y-0.5">
            <button type="button" onClick={() => map?.easeTo({ center: [l.lon, l.lat], zoom: Math.max(map.getZoom(), 16) })} className="font-semibold hover:underline text-left">{l.address}</button>
            <p>{facts(l)}</p>
            <a href={l.url} target="_blank" rel="noopener noreferrer" className="text-xs text-brand-700 dark:text-brand-300 hover:underline">{t('explorer.sale_open')}</a>
          </li>
        ))}
      </ul>
      <Note>{t('explorer.sale_note')}</Note>
    </Panel>
  );
};
