/**
 * The profile page's area explorer: a large interactive map of the area beside six tabs —
 * Alue, Palvelut, Tulossa, Ympäristö, Reitti, Aurinko — that each measure from one point:
 * the area's centre until the reader clicks the map somewhere else. On Alue, Palvelut and
 * Tulossa a click in another area opens that area, the point on the clicked spot; on
 * Ympäristö and Aurinko it only moves the point, and Reitti takes it as the destination.
 *
 * Its own lazy chunk with its own bundle budget (`EXPLORER_BUDGET` in
 * scripts/check-bundle-size.mjs): only a profile visitor downloads it, so it must not
 * spend the map's critical-path budget. Its strings live in fi-extra.json, which the lazy
 * import awaits. Each tab owns its map layers (added on mount, removed on unmount) and
 * documents its sources; every value shown is the publisher's own (explorer/*.ts[x]).
 */
import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Feature, FeatureCollection, Geometry, Polygon, MultiPolygon } from 'geojson';
import { useTheme } from '../../hooks/useTheme';
import { useI18nVersion } from '../../utils/i18n';
import { t, fillTemplate } from './explorer/i18nBits';
import { basemapStyleUrl, BASEMAP_STYLE_LIGHT, baseInsertBeforeId, addBasemapAttribution } from '../../utils/basemap';
import { SOFT_LIGHT, View3dControl } from '../../utils/map3d';
import { guardRepeatedContextLoss } from '../../utils/contextLossGuard';
import { useResizableWidth, RESIZE_HANDLE_CLASS } from '../../hooks/useResizableWidth';
import { bboxOf, centreOf, type LngLat } from './explorer/geo';
import { areaIn, areaAt } from './explorer/areaAt';
import { buildProfileUrl } from '../../utils/profileUrl';
import { Panel, type TabProps } from './explorer/shared';
import { AreaTab } from './explorer/AreaTab';
import { ServicesTab } from './explorer/ServicesTab';
import { ComingTab } from './explorer/ComingTab';
import { EnvTab } from './explorer/EnvTab';
import { RouteTab } from './explorer/RouteTab';
import { SunTab } from './explorer/SunTab';
import { ProfileSearch } from './explorer/ProfileSearch';
import { LISTING_PILOT, getListings, hasSession, rememberListings, sawListings, type Listing } from './explorer/listings';

// Homes for sale and for rent: an admin-only pilot in one area, so its code loads only for a
// signed-in reader there, and its tab appears only once the server has answered that they are admin
// (on a device where it has said so before, at once).
const importListingsTab = () => import('./explorer/ListingsTab');
const ListingsTab = lazy(() => importListingsTab().then((m) => ({ default: m.ListingsTab })));

/** `?p=lon,lat&osoite=…`: the header search sends an address in another area here. */
function pointFromUrl(search: string): { p: LngLat; label?: string } | null {
  const q = new URLSearchParams(search);
  const [lon, lat] = (q.get('p') ?? '').split(',').map(Number);
  return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lat) <= 90 ? { p: [lon, lat], label: q.get('osoite') ?? undefined } : null;
}

function isPolygonal(g: Geometry | null | undefined): g is Polygon | MultiPolygon {
  return g?.type === 'Polygon' || g?.type === 'MultiPolygon';
}

/** The sidebar may take up to 70 % of the window, never past 960 px: the map must stay usable. */
const sidebarMaxWidth = (w: number) => Math.min(960, w * 0.7);

type Tab = 'area' | 'services' | 'coming' | 'env' | 'route' | 'sun' | 'homes';
const TABS: Tab[] = ['area', 'services', 'coming', 'env', 'route', 'sun'];
/** Tabs about the area, where a click in another one opens it; the rest measure a point. */
const SWITCHES: Tab[] = ['area', 'services', 'coming'];

interface Props {
  feature: Feature<Polygon | MultiPolygon>;
  regionFeatures: Feature[];
  region?: string;
  /** Finland only: most sources here are Finnish. */
  finnish: boolean;
  /** The area's national-dataset properties (the figures the page shows). */
  props: Record<string, unknown>;
  /** The page's title block (h1, code, actions), shown at the top of the Alue tab's card. */
  intro?: React.ReactNode;
  /** The area's full profile, the body of the Alue tab; handed this tab's own cards
   *  (comparison, point-aware school card) to place among its sections. */
  details?: (extra: React.ReactNode) => React.ReactNode;
  /** National (Finland) averages, for the comparison card. */
  national?: Record<string, number>;
}

export const AreaExplorer: React.FC<Props> = ({ feature, regionFeatures, region, finnish, props, intro, details, national }) => {
  useI18nVersion();
  const { theme } = useTheme();
  const dark = theme === 'dark';
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<maplibregl.Map | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(true);
  // Dragged wider or narrower at its right edge, remembered across pages.
  const sidebar = useResizableWidth('naapurustot-profile-sidebar-width', 480, 352, sidebarMaxWidth);
  const geom = isPolygonal(feature.geometry) ? feature.geometry : null;
  const centre = useMemo<LngLat | null>(() => (geom ? centreOf(geom) : null), [geom]);
  const location = useLocation();
  const navigate = useNavigate();
  // An area opened from the map in another region remounts this: keep the tab it was on.
  const [chosen, setTab] = useState<Tab>(() => (location.state as { tab?: Tab } | null)?.tab ?? 'area');
  // The server's answer for an area: its listings, or why there are none (null = not for this reader).
  const [homes, setHomes] = useState<{ pno: string; rows?: Listing[]; error?: string | null } | null>(null);
  const areaId = feature.properties?.pno as string;
  const answer = homes?.pno === areaId ? homes : null;
  const canHomes = areaId === LISTING_PILOT && hasSession() && (answer ? answer.error !== null : sawListings());
  const tab = chosen === 'homes' && !canHomes ? 'area' : chosen;
  useEffect(() => {
    if (areaId !== LISTING_PILOT || !hasSession()) return;
    let alive = true;
    const known = sawListings();
    if (known) importListingsTab().catch(() => { /* asked for again when the tab opens */ });
    getListings(areaId).then((r) => {
      if (!alive) return;
      const refused = r.status === 401 || r.status === 403;
      if (r.data || refused) rememberListings(!!r.data);
      // A failed request says so in a tab already shown; it never makes one appear.
      setHomes({ pno: areaId, rows: r.data?.listings, error: r.data ? undefined : refused || !known ? null : r.error });
    });
    return () => { alive = false; };
  }, [areaId]);
  const [pick, setPick] = useState<{ p: LngLat; label?: string } | null>(() => pointFromUrl(location.search));
  const picked = pick?.p ?? null;
  const setPicked = (p: LngLat | null) => setPick(p && { p });
  const point = picked ?? centre;
  const clickRef = useRef<((p: LngLat) => void) | null>(null);
  const name = (feature.properties?.nimi as string) || (feature.properties?.pno as string);
  const pointLabel = pick ? pick.label ?? t('explorer.point_picked') : fillTemplate(t('explorer.point_centre'), { name });
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById('profile-search')), []);

  // A new area, or the header search landing an address here.
  useEffect(() => { setPick(pointFromUrl(location.search)); }, [feature, location.search]);

  const neighbours = useMemo<FeatureCollection>(
    () => ({ type: 'FeatureCollection', features: regionFeatures.filter((f) => f.properties?.pno !== feature.properties?.pno && f.geometry) }),
    [regionFeatures, feature],
  );

  // What the map's own handlers read: the map outlives an area change.
  const live = useRef({ feature, geom, neighbours, regionFeatures, tab });
  useEffect(() => { live.current = { feature, geom, neighbours, regionFeatures, tab }; });
  const framed = useRef<unknown>(null);
  const clicks = useRef(0);

  // A click on the map with no tab claiming it: move the point there and, on the tabs about
  // the area, open the area it landed in.
  const onMapClick = (p: LngLat) => {
    setPicked(p);
    const n = ++clicks.current;
    const { feature: self, regionFeatures: near, tab: from } = live.current;
    if (!SWITCHES.includes(from)) return;
    const go = (f: Feature | undefined) => {
      const d = f?.properties;
      // A later click, or a tab changed while a region was loading, wins.
      if (!d || d.pno === self.properties?.pno || n !== clicks.current || live.current.tab !== from) return;
      navigate(`${buildProfileUrl(d.pno, d.nimi)}?p=${p[0].toFixed(5)},${p[1].toFixed(5)}`, { state: { tab: from } });
    };
    const here = areaIn(near, p);
    if (here) go(here);
    else areaAt(p).then(go, () => { /* the point has moved; the area stays */ });
  };
  const onMapClickRef = useRef(onMapClick);
  useEffect(() => { onMapClickRef.current = onMapClick; });
  // Another area opened, or the page left: a lookup still loading must not navigate.
  useEffect(() => () => { clicks.current++; }, [feature]);

  // Build the map once per theme; a new area only swaps its data (below).
  const hasGeom = !!geom;
  useEffect(() => {
    if (!box.current || !geom) return;
    framed.current = feature.properties?.pno;
    let m: maplibregl.Map;
    try {
      m = new maplibregl.Map({
        container: box.current,
        // In light theme a full-colour street map (water, parks, roads) rather than the
        // main map's grey base, which exists to sit under a choropleth this map doesn't draw.
        style: dark ? basemapStyleUrl(theme) : BASEMAP_STYLE_LIGHT.replace(/positron$/, 'bright'),
        bounds: bboxOf(geom),
        fitBoundsOptions: { padding: 48 },
        attributionControl: false,
        // Building edges need it on an ordinary screen; a dense one hides the steps itself.
        canvasContextAttributes: { antialias: window.devicePixelRatio < 2 },
        // On a phone the page scrolls past this map, so one finger must keep scrolling it.
        // On a desktop the map fills the view beside its own scrolling sidebar, as an app.
        cooperativeGestures: !window.matchMedia?.('(min-width: 768px)').matches,
        locale: {
          'CooperativeGesturesHandler.WindowsHelpText': t('explorer.coop_desktop'),
          'CooperativeGesturesHandler.MacHelpText': t('explorer.coop_mac'),
          'CooperativeGesturesHandler.MobileHelpText': t('explorer.coop_mobile'),
        },
      });
    } catch {
      setFailed(true);
      return;
    }
    guardRepeatedContextLoss(m);
    addBasemapAttribution(m, maplibregl.AttributionControl, 'bottom-right');
    // 3D tilts, turns and comes down to where the buildings stand; 2D levels the camera
    // and goes back to the whole area, not staying at street level.
    const v3 = new View3dControl(() => dark, true);
    const set3d = v3.set.bind(v3);
    v3.set = (three) => {
      set3d(three);
      m.easeTo(three
        ? { pitch: 60, bearing: -25, zoom: Math.max(m.getZoom(), 16), duration: 1600 }
        : { ...m.cameraForBounds(bboxOf(live.current.geom ?? geom), { padding: 48 }), pitch: 0, bearing: 0, duration: 1200 });
    };
    m.addControl(v3, 'top-right');
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    m.on('load', () => {
      try {
        const before = baseInsertBeforeId(m);
        m.setLight(SOFT_LIGHT);
        const blue = dark ? '#36adf6' : '#0074c5'; // brand-400 / brand-600
        m.addSource('nb', { type: 'geojson', data: neighbours });
        m.addLayer({ id: 'nb-fill', type: 'fill', source: 'nb', paint: { 'fill-color': dark ? '#475569' : '#94a3b8', 'fill-opacity': 0.06 } }, before);
        m.addLayer({ id: 'nb-line', type: 'line', source: 'nb', paint: { 'line-color': dark ? '#64748b' : '#94a3b8', 'line-width': 1 } }, before);
        m.addLayer({ id: 'nb-hover', type: 'fill', source: 'nb', filter: ['==', ['get', 'pno'], ''], paint: { 'fill-color': blue, 'fill-opacity': 0.18 } }, before);
        m.addSource('self', { type: 'geojson', data: feature });
        m.addLayer({ id: 'self-fill', type: 'fill', source: 'self', paint: { 'fill-color': blue, 'fill-opacity': 0.06 } }, before);
        m.addLayer({ id: 'self-line', type: 'line', source: 'self', paint: { 'line-color': blue, 'line-width': 2.5, 'line-dasharray': [3, 2] } }, before);
        // The point every tab measures from, above everything.
        m.addSource('pt', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        m.addLayer({ id: 'pt', type: 'circle', source: 'pt', paint: { 'circle-radius': 6, 'circle-color': '#0f172a', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } });
        setMap(m);
      } catch {
        setFailed(true);
      }
    });
    // The neighbour under the pointer lights up with its name: a click opens it.
    const tip = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 14, className: 'plan-popup [&>*]:!pointer-events-none' });
    let over = '';
    const hover = (f?: Feature) => {
      const pno = (f && SWITCHES.includes(live.current.tab) && (f.properties?.pno as string)) || '';
      if (pno === over) return;
      over = pno;
      m.setFilter('nb-hover', ['==', ['get', 'pno'], pno]);
      m.getCanvas().style.cursor = pno ? 'pointer' : '';
      if (pno) tip.setText(`${f!.properties?.nimi || ''} ${pno}`.trim()).trackPointer().addTo(m);
      else tip.remove();
    };
    m.on('mousemove', 'nb-fill', (e) => hover(e.features?.[0]));
    m.on('mouseleave', 'nb-fill', () => hover());
    // A click moves the point (and may open another area), unless a tab (Reitti) has taken clicks over.
    m.on('click', (e) => {
      if (m.queryRenderedFeatures(e.point, { layers: ['svc', 'homes', 'plan-fill', 'plan-line'].filter((l) => m.getLayer(l)) }).length) return;
      hover();
      const p: LngLat = [e.lngLat.lng, e.lngLat.lat];
      if (clickRef.current) clickRef.current(p);
      else onMapClickRef.current(p);
    });
    return () => { setMap(null); m.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new area is swapped in below
  }, [hasGeom, theme]);

  // A new area on the same map: its shapes, and the camera moved to frame it (or, tilted or
  // on Aurinko, moved to its point at the same zoom).
  useEffect(() => {
    if (!map || !geom || !point) return;
    (map.getSource('nb') as maplibregl.GeoJSONSource | undefined)?.setData(neighbours);
    (map.getSource('self') as maplibregl.GeoJSONSource | undefined)?.setData(feature);
    const pno = feature.properties?.pno;
    if (framed.current === pno) return;
    framed.current = pno;
    if (tab === 'sun' || map.getPitch() > 0) map.easeTo({ center: point, duration: 800 });
    else map.fitBounds(bboxOf(geom), { padding: 48, duration: 800 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the camera moves for a new area only
  }, [map, feature, neighbours]);

  // The sidebar starts from the top for a new area.
  const side = useRef<HTMLDivElement>(null);
  useEffect(() => { if (side.current) side.current.scrollTop = 0; }, [areaId]);

  // The footer sits under the full-height explorer, shown once the sidebar runs out. Without
  // this it would stay until the sidebar was back at its very top; any scroll up hides it.
  const lastTop = useRef(0);
  const onSideScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    // Clamped: Safari's rubber band at the end is not a scroll up.
    const top = Math.min(el.scrollTop, el.scrollHeight - el.clientHeight);
    const d = top - lastTop.current;
    lastTop.current = top;
    if (d < 0 && window.scrollY > 0) window.scrollBy(0, d);
  };

  // The sidebar folding or being dragged changes the map's width.
  useEffect(() => { map?.resize(); }, [map, open, sidebar.width]);

  useEffect(() => {
    if (!map || !point) return;
    (map.getSource('pt') as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'Point', coordinates: point });
  }, [map, point]);

  if (!geom || !point) return null;

  const tp: TabProps = { map, point, pointLabel, geom, feature, regionFeatures, region, finnish, dark, clickRef };
  const label: Record<Tab, string> = {
    area: t('explorer.tab_area'), services: t('explorer.tab_services'), coming: t('explorer.tab_coming'),
    env: t('explorer.tab_env'), route: t('explorer.tab_route'), sun: t('explorer.tab_sun'),
    homes: t('explorer.tab_homes'),
  };

  const spinner = <span className="h-4 w-4 animate-spin rounded-full border-2 border-brand-600 border-t-transparent" />;
  const homesWait = <Panel title={label.homes}><p role="status" className="flex items-center gap-2">{spinner}{t('loading')}</p></Panel>;

  const search = slot && createPortal(
    <ProfileSearch pno={feature.properties?.pno as string} regionFeatures={regionFeatures}
      onPoint={(p, label) => { setPick({ p, label }); map?.easeTo({ center: p, zoom: Math.max(map.getZoom(), 15), duration: 800 }); }} />,
    slot,
  );

  return (
    <section aria-labelledby="explorer-title"
      // The column template only takes effect on md+, where the section is a grid.
      style={{ gridTemplateColumns: open ? `${sidebar.width}px 1fr` : '0 1fr' }}
      className="relative flex flex-col md:grid md:h-[calc(100dvh-4rem)] md:min-h-[32rem] border-b border-surface-200 dark:border-surface-800">
      <h2 id="explorer-title" className="sr-only">{t('explorer.title')}</h2>
      {search}
      <div ref={side} onScroll={onSideScroll} className={`min-w-0 bg-surface-100/70 dark:bg-surface-900/70 md:overflow-y-auto md:border-r border-surface-200 dark:border-surface-800 ${open ? '' : 'md:invisible'}`}>
        <div className="p-4 md:p-5 space-y-4">
          <div role="tablist" aria-label={t('explorer.title')} className="grid grid-cols-3 gap-1 rounded-2xl bg-surface-200/70 dark:bg-surface-800/70 p-1.5">
            {(canHomes ? [...TABS, 'homes' as const] : TABS).map((id) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
                className={`rounded-xl px-2 py-2.5 text-sm font-bold transition-colors ${tab === id
                  ? 'bg-white dark:bg-surface-950 text-surface-900 dark:text-white shadow-sm border-b-2 border-brand-600'
                  : 'text-surface-700 dark:text-surface-300 hover:text-surface-900 dark:hover:text-white'}`}>
                {label[id]}
              </button>
            ))}
          </div>
          {picked && (
            <button type="button" onClick={() => setPicked(null)} className="text-xs text-brand-700 dark:text-brand-300 hover:underline">
              {fillTemplate(t('explorer.point_reset'), { name })}
            </button>
          )}
          <div role="tabpanel" aria-label={label[tab]}>
            {tab === 'area' && <AreaTab {...tp} props={props} pointMoved={!!picked} intro={intro} details={details} national={national} />}
            {tab === 'services' && <ServicesTab {...tp} />}
            {tab === 'coming' && <ComingTab {...tp} />}
            {tab === 'env' && <EnvTab {...tp} />}
            {tab === 'route' && <RouteTab {...tp} />}
            {tab === 'sun' && <SunTab {...tp} />}
            {tab === 'homes' && (answer?.rows
              ? <Suspense fallback={homesWait}><ListingsTab {...tp} rows={answer.rows} /></Suspense>
              : answer ? <Panel title={label.homes}><p role="alert">{answer.error}</p></Panel> : homesWait)}
          </div>
        </div>
      </div>
      {open && (
        <div {...sidebar.handleProps} aria-label={t('aria.resize_panel')} title={t('aria.resize_panel')}
          className={RESIZE_HANDLE_CLASS} style={{ left: sidebar.width - 6 }} />
      )}
      <div className="relative order-first md:order-none min-w-0">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={t(open ? 'explorer.hide_panel' : 'explorer.show_panel')}
          className="hidden md:flex absolute left-0 top-6 z-10 h-16 w-8 items-center justify-center rounded-r-lg bg-white dark:bg-surface-900 shadow text-lg text-surface-700 dark:text-surface-200 hover:bg-surface-50">
          {open ? '«' : '»'}
        </button>
        {failed ? (
          <div className="h-[55vh] md:h-full bg-surface-100 dark:bg-surface-900/60 flex items-center justify-center px-6 text-center text-sm text-surface-600 dark:text-surface-400">
            {t('error.webgl_unavailable')}
          </div>
        ) : (
          <div ref={box} role="region" aria-label={`${t('aria.minimap')}: ${name}`} className="h-[55vh] md:h-full" />
        )}
        {/* The homes' pins wait for the map. */}
        {tab === 'homes' && !map && !failed && (
          <p role="status" className="absolute left-1/2 top-6 -translate-x-1/2 flex items-center gap-2 rounded-full bg-white dark:bg-surface-900 px-4 py-2 text-sm font-medium shadow-lg">
            {spinner}{t('loading')}
          </p>
        )}
      </div>
    </section>
  );
};
