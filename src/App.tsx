import React, { useState, useCallback, useEffect, useRef, useMemo, useReducer, lazy, Suspense } from 'react';
// #3 perf: the MapLibre-backed <Map> is the single largest eager chunk (~44% of app
// JS, ~1 MB raw). A static import blocks first App mount on its download+parse. Lazy-
// load it (like SplitMapView already is) so the App shell — header, search, selectors,
// legend — mounts and the initial region-data fetch runs in PARALLEL with the maplibre
// parse instead of serializing behind it. maplibre-* is excluded from the bundle-budget
// gate, so this is budget-neutral. Declared with the other lazy components below.
import { DEFAULT_CENTER, DEFAULT_ZOOM, CITY_VIEWPORTS } from './utils/mapConstants';
import { REGION_IDS, DEFAULT_CITY, type RegionId } from './utils/regions';
import { COUNTRY_IDS, HOME_COUNTRY, hasFineAreas, isCountryId, placeKey, regionCountry } from './utils/countries';
import type { CountryId } from './utils/areaId';
import { loadRegionData, loadAllData } from './utils/dataLoader';
import { LayerSelector } from './components/LayerSelector';
import { SearchBar } from './components/SearchBar';
import { ContactMenu } from './components/ContactMenu';
import { CitySelector, type CityFilter } from './components/CitySelector';
import { ComparisonScopeToggle } from './components/ComparisonScopeToggle';
import { scopeLabel, type ComparisonScope } from './utils/comparisonScope';
import { TooltipOverlay } from './components/TooltipOverlay';
import { RegionSwitchPrompt, RegionChips, BackToScope } from './components/RegionSwitch';
import { regionReducer, displayedRegions, regionKey, regionsViewport, averagesByRegion, scopeName } from './utils/regionSet';
import { getRegionOutlines, regionAt } from './utils/regionHit';
import { setTooltipData } from './utils/tooltipStore';
import { setMapHighlight } from './utils/mapHighlight';
import { Legend } from './components/Legend';
import { AreaHintPill } from './components/AreaHintPill';
import { SettingsDropdown } from './components/SettingsDropdown';
import { ToolsDropdown } from './components/ToolsDropdown';
import { ErrorBanner } from './components/ErrorBanner';
import { ErrorBoundary } from './components/ErrorBoundary';
import { computeMatchingPnos, type FilterCriterion } from './utils/filterUtils';
import { useFilterPresets } from './hooks/useFilterPresets';
import { useQualityWeights } from './hooks/useQualityWeights';
import { useWizardProfile, wizardAnswersToQualityWeights, type WizardAnswers } from './hooks/useWizardProfile';
import { useAssistAvailable } from './hooks/useAssistAvailable';
import { trackEvent } from './utils/analytics';
import type { Feature, FeatureCollection, Polygon, MultiPolygon, Position } from 'geojson';

// IN-6: Lazy load heavy conditionally-rendered components
// #3 perf: the always-rendered map is lazy too (see the import-site note above) — it is
// the largest chunk, so deferring it off the critical path is the biggest TTI win. Its
// muted overlay text (LayerSelector/Legend labels) was bumped to WCAG AA so the a11y gate
// no longer relies on the map canvas incidentally masking their contrast from axe.
const Map = lazy(() => import('./components/Map').then(m => ({ default: m.Map })));
const NeighborhoodPanel = lazy(() => import('./components/NeighborhoodPanel').then(m => ({ default: m.NeighborhoodPanel })));
const ComparisonPanel = lazy(() => import('./components/ComparisonPanel').then(m => ({ default: m.ComparisonPanel })));
const RankingTable = lazy(() => import('./components/RankingTable').then(m => ({ default: m.RankingTable })));
const FilterPanel = lazy(() => import('./components/FilterPanel').then(m => ({ default: m.FilterPanel })));
const CustomQualityPanel = lazy(() => import('./components/CustomQualityPanel').then(m => ({ default: m.CustomQualityPanel })));
const NeighborhoodWizard = lazy(() => import('./components/NeighborhoodWizard').then(m => ({ default: m.NeighborhoodWizard })));
const AssistantPanel = lazy(() => Promise.all([import('./components/AssistantPanel'), loadFiExtra()]).then(([m]) => ({ default: m.AssistantPanel })));
const SplitMapView = lazy(() => import('./components/SplitMapView').then(m => ({ default: m.SplitMapView })));
const AreaSummaryPanel = lazy(() => import('./components/AreaSummaryPanel').then(m => ({ default: m.AreaSummaryPanel })));
const CorrelationExplorer = lazy(() => import('./components/CorrelationExplorer').then(m => ({ default: m.CorrelationExplorer })));
const RegionRankingTable = lazy(() => import('./components/RegionRankingTable').then(m => ({ default: m.RegionRankingTable })));
import { useMapData } from './hooks/useMapData';
import { useSearchIndex } from './hooks/useSearchIndex';
import { useGridData, cellCentroid, clipGridToData, hasGridData, hasGridCells } from './hooks/useGridData';
import { usePlanningOverlay, regionHasPlanningGeometry } from './hooks/usePlanningData';
import { PlanningControls } from './components/PlanningControls';
import { useFavorites } from './hooks/useFavorites';

import { useRecentNeighborhoods } from './hooks/useRecentNeighborhoods';
import { useShortlist } from './hooks/useShortlist';
import { resetNotesStorage } from './hooks/useNotes';
import { useSelectedNeighborhood, MAX_PINNED } from './hooks/useSelectedNeighborhood';
import { useAffordability } from './hooks/useAffordability';
import { useSimilarityMetrics } from './hooks/useSimilarityMetrics';
import { useAuth } from './hooks/useAuth';
import { resetSyncStatus } from './utils/syncStatus';
const AuthModal = lazy(() => import('./components/AuthModal').then(m => ({ default: m.AuthModal })));
const FeedbackModal = lazy(() => import('./components/FeedbackModal').then(m => ({ default: m.FeedbackModal })));
// Its Finnish strings are in fi-extra.json.
const SupporterModal = lazy(() => Promise.all([import('./components/SupporterModal'), loadFiExtra()]).then(([m]) => ({ default: m.SupporterModal })));
const OnboardingTour = lazy(() => import('./components/OnboardingTour').then(m => ({ default: m.OnboardingTour })));
const ShortcutsOverlay = lazy(() => import('./components/ShortcutsOverlay').then(m => ({ default: m.ShortcutsOverlay })));
const TimeSlider = lazy(() => import('./components/TimeSlider').then(m => ({ default: m.TimeSlider })));
import { UserMenu, type FavoriteEntry } from './components/UserMenu';
import { FavoritesButton } from './components/FavoritesButton';
import { ShortlistTray } from './components/ShortlistTray';
import { type LayerId, type ColorblindType, layerInCountry, layerForCountry, DEFAULT_LAYER_BY_COUNTRY, getLayerById, getColorblindMode, setColorblindMode, rescaleLayerToData, clearRescaleCache, TIME_SERIES_LAYERS } from './utils/colorScales';
import { hasEstimates } from './utils/spatialEstimate';
import { readInitialUrlState, useSyncUrlState, buildViewportShareUrl, buildShortlistShareUrl, type UrlViewport, type UrlDraw } from './hooks/useUrlState';
import type { NeighborhoodProperties } from './utils/metrics';
import { computeMetroAverages, timeSeriesYearProp, getAvailableYears } from './utils/metrics';
import { t, getLang, setLang, useI18nVersion, getLocaleLoadError, retryLocaleLoad, loadFiExtra, type Lang } from './utils/i18n';
import { BRAND, DEFAULT_VIEW, HOME_ONLY, HOME_SCALE, PATHS, SITE_ORIGIN, beyondHome, pageUrl } from './utils/site';
import { openGlobal } from './utils/openGlobal';
import { Wordmark } from './components/Wordmark';
import { computeQualityIndices, getDefaultWeights, isCustomWeights, type QualityWeights } from './utils/qualityIndex';
import { applyQualityScale, getQualityScaleMode, setQualityScaleMode, type QualityScaleMode } from './utils/qualityScale';
import { getCountryRanges, loadScoreReference } from './utils/nationalRanges';
import { buildMetroAreaFeatures, buildMetroAreaFeaturesFromAggregates, clearMetroAreaCache } from './utils/metroAreas';
import { useAllCitiesUnionPreload } from './hooks/useAllCitiesUnionPreload';
import { useAllCitiesAggregates } from './hooks/useAllCitiesAggregates';
import { useBackGesture } from './hooks/useBackGesture';
import { IS_EMBED, buildEmbedSnippet, buildFullViewUrl, postEmbedHeight } from './utils/embed';
import { findNeighborhoodForPoint } from './utils/geocode';
import { loadHomeReference, saveHomeReference } from './utils/homeReference';
import { getFeatureCenter } from './utils/geometryFilter';
import { toSlug } from './utils/slug';
import { ISOCHRONE_ENABLED, fetchIsochrone, type IsochroneMode } from './utils/isochrone';

// T2: the URL snapshot is read per-mount inside <App> (see initialUrl below), NOT
// at module scope. App is statically imported, so a module-scope read would freeze
// to the document's FIRST URL and ignore later client-side navigations into `/?pno=`
// (e.g. the profile page's "Explore on the map" CTA), landing the user on the empty
// all-Finland view instead of their area.

// Region deep links (roadmap QW-3): the 69 seutukunta ids as a Set, so a
// `?pno=<regionId>` link — produced when a visitor clicks a region on the default view
// and then reloads or shares — is recognised at mount without a lookup into the
// postal-code-only search index (which contains no region ids).
const REGION_ID_SET = new Set<string>(REGION_IDS);
/** The World view's last picked shapes, 'regions' or 'countries'; on this device only. */
const WORLD_AREAS_KEY = 'naapurustot-world-areas';

// resolve which region's bounding box contains a coordinate. Region
// bounds can overlap (irregular seutukunnat → rectangular bboxes), so pick the
// most specific (smallest-area) containing region. Best-effort: the precise
// neighborhood is then found via point-in-polygon once that region loads.
function findRegionForCoords(lng: number, lat: number): CityFilter | null {
  // Exact once the seutukunta outlines have loaded (the map fetches them at idle in every
  // view). The bboxes below are narrowed viewport presets that misfile real places —
  // Hyvinkää and Lohja belong to helsinki_metro but fall outside its box.
  const hit = regionAt(getRegionOutlines(), lng, lat);
  if (hit && REGION_ID_SET.has(hit)) return hit as CityFilter;
  let best: CityFilter | null = null;
  let bestArea = Infinity;
  for (const id of REGION_IDS) {
    const vp = CITY_VIEWPORTS[id];
    if (!vp?.bounds) continue;
    const [minLng, minLat, maxLng, maxLat] = vp.bounds;
    if (lng < minLng || lng > maxLng || lat < minLat || lat > maxLat) continue;
    const area = (maxLng - minLng) * (maxLat - minLat);
    if (area < bestArea) { bestArea = area; best = id as CityFilter; }
  }
  return best;
}

// Convex hull over the selected postal codes' geometry, used to draw the
// AreaSummaryPanel boundary at the end of a select-areas session. A pure
// module-scope helper (NOT a useMemo) so it runs only when the selection is
// *finished* or restored from a URL — never on every select tap. As a memo keyed
// on the selection it re-ran the full Graham scan over the cumulative
// full-resolution exterior rings (tens of thousands of vertices in archipelago/
// Lappi postal codes) on every additional tap, all of it thrown away until
// "Finish". Output is byte-identical to the old memo (same algorithm).
function computeSelectionHull(pnos: string[], data: FeatureCollection | null): Feature<Polygon> | null {
  if (pnos.length === 0 || !data) return null;
  const pnoSet = new Set(pnos);
  const selectedFeatures = data.features.filter(
    (f) => f.properties?.pno && pnoSet.has(f.properties.pno as string)
  );
  if (selectedFeatures.length === 0) return null;

  // Collect all exterior ring coordinates from selected features. Append
  // vertices with a loop, not `push(...ring)` — a postal code's exterior
  // ring can hold ~11k vertices, and spreading that many call arguments
  // overflows the stack on iOS WebKit.
  const allCoords: Position[] = [];
  for (const f of selectedFeatures) {
    const geom = f.geometry;
    if (!geom) continue;
    if (geom.type === 'Polygon') {
      for (const c of geom.coordinates[0]) allCoords.push(c);
    } else if (geom.type === 'MultiPolygon') {
      for (const poly of geom.coordinates) {
        for (const c of poly[0]) allCoords.push(c);
      }
    }
  }
  if (allCoords.length < 3) return null;

  // Simple Graham scan for convex hull
  const points = allCoords.map(([x, y]) => [x, y] as [number, number]);
  let pivot = 0;
  for (let i = 1; i < points.length; i++) {
    if (points[i][1] < points[pivot][1] || (points[i][1] === points[pivot][1] && points[i][0] < points[pivot][0])) {
      pivot = i;
    }
  }
  [points[0], points[pivot]] = [points[pivot], points[0]];
  const p0 = points[0];
  const rest = points.slice(1).sort((a, b) => {
    const cross = (a[0] - p0[0]) * (b[1] - p0[1]) - (b[0] - p0[0]) * (a[1] - p0[1]);
    if (Math.abs(cross) < 1e-10) {
      const da = (a[0] - p0[0]) ** 2 + (a[1] - p0[1]) ** 2;
      const db = (b[0] - p0[0]) ** 2 + (b[1] - p0[1]) ** 2;
      return da - db;
    }
    return -cross;
  });
  const hull: [number, number][] = [p0];
  for (const pt of rest) {
    while (hull.length >= 2) {
      const a = hull[hull.length - 2];
      const b = hull[hull.length - 1];
      const cross = (b[0] - a[0]) * (pt[1] - a[1]) - (b[1] - a[1]) * (pt[0] - a[0]);
      // Use strict < 0 (not <= 0) to keep collinear points on the hull.
      if (cross < 0) hull.pop();
      else break;
    }
    hull.push(pt);
  }
  if (hull.length < 3) return null;
  hull.push(hull[0]);

  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Polygon', coordinates: [hull] },
  };
}

// L3: lightweight Suspense fallback for user-triggered lazy panels — a centered
// spinner (reusing the UserMenu animate-spin SVG markup) so opening a panel shows
// immediate feedback instead of nothing while its chunk downloads.
const PanelSkeleton: React.FC = () => (
  <div className="absolute inset-0 z-30 flex items-center justify-center pointer-events-none" aria-hidden="true">
    <svg className="w-6 h-6 animate-spin text-surface-500 dark:text-surface-400" viewBox="0 0 24 24" fill="none">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
    </svg>
  </div>
);

// L2: user-initiated lazy modals (AuthModal, ShortcutsOverlay, SplitMapView) were
// mounted with `fallback={null}`, so on a cold/slow connection the trigger felt dead
// until the chunk landed. Show a dimmed backdrop + spinner immediately instead.
const ModalFallback: React.FC = () => (
  <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-sm" aria-hidden="true">
    <svg className="w-8 h-8 animate-spin text-white/80" viewBox="0 0 24 24" fill="none">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
    </svg>
  </div>
);

// ER-2: the locale-load-failure notice must be readable in the language whose
// dictionary failed — using t() there returns the bundled Finnish fallback, i.e. the
// one language that user may not read. Hardcoded trilingual copy, keyed by the failed
// lang, sidesteps the broken dictionary entirely.
const LOCALE_FAIL_COPY: Record<Lang, { msg: string; retry: string; close: string }> = {
  fi: { msg: 'Kielen lataus epäonnistui.', retry: 'Yritä uudelleen', close: 'Sulje' },
  en: { msg: 'Failed to load the selected language.', retry: 'Retry', close: 'Close' },
  sv: { msg: 'Det gick inte att läsa in språket.', retry: 'Försök igen', close: 'Stäng' },
};

const App: React.FC = () => {
  // T2: snapshot the LIVE URL once per mount (not at module scope). Because react-router
  // unmounts/remounts <App> on a client-side navigation into `/`, this sees the real
  // `window.location.search` (e.g. `?pno=00100`) and every initialUrl.* consumer below
  // works for in-app navigations, not just hard document loads.
  const initialUrl = useRef(readInitialUrlState()).current;
  // CF-1: restore colorblind mode + language from a shared URL before first paint, so
  // getColorblindMode()/getLang() pick them up on this mount's first render. Ref-guarded
  // so it runs exactly once. (App is not yet an i18n subscriber during its own first
  // render, so setLang's notify() is a no-op here — no setState-during-render hazard.)
  const bootRef = useRef(false);
  if (!bootRef.current) {
    bootRef.current = true;
    if (initialUrl.colorblind) setColorblindMode(initialUrl.colorblind);
    if (initialUrl.lang) void setLang(initialUrl.lang);
  }

  // A URL naming no `city` lands on the site's own view (DEFAULT_VIEW): Finland, or World
  // (`city=all`) on kindofplace.com. A deep-linked ?pno= is routed to its own region below.
  const initialCountries: readonly CountryId[] | undefined = initialUrl.countries ?? (initialUrl.city == null && DEFAULT_VIEW !== 'all' ? [DEFAULT_VIEW] : undefined);

  // City filter — declared before useMapData so the hook can load the right region.
  // `city` is the primary region (or 'all'); `extra` are regions shown alongside it
  // (`city=helsinki_metro,lahti`, added from the region-tap prompt). Dispatching a bare
  // CityFilter is a plain switch that drops the extras, so every pre-existing switch path
  // (search, deep link, geolocation, favorites, CitySelector) keeps its single-region meaning.
  const [regionSel, setCityFilter] = useReducer(regionReducer, {
    city: (initialUrl.city as CityFilter) ?? DEFAULT_CITY,
    extra: initialUrl.extraCities,
    ...(initialCountries ? { countries: initialCountries } : {}),
  });
  const cityFilter = regionSel.city;
  const extraRegions = regionSel.extra;
  // `city=se` / `city=fi,es`: the national view showing only those countries' regions.
  const countryScope = regionSel.countries ?? null;
  const multiRegion = extraRegions.length > 0;
  const displayed = useMemo(() => displayedRegions(regionSel), [regionSel]);
  // The displayed set as one string ('lahti', 'helsinki_metro,lahti'): the `city` URL
  // value and the key for anything that must re-run when a region is added or removed.
  const regionParam = regionKey(regionSel);

  // CF-8: the all-Finland landing paints from the small region_aggregates.json, not
  // the ~10.6 MB national set. The full set is loaded only when a feature genuinely
  // needs per-postal-code data across regions: a deep-linked ?compare= on boot, or
  // custom quality weights / a national filter (the effects below flip this on).
  // A BARE ?pno= no longer forces it — that deep link is routed to its owning region
  // instead (the effect near the cross-subregion resolver), so the area draws its
  // polygon from a ~355 KB region file rather than the 10.6 MB geometry-stripped set.
  // Once true it stays true — the full set is then cached, so default-weight renders
  // from it are byte-equivalent to the aggregate render.
  const hadInitialNationalNeed = (initialUrl.compare?.length ?? 0) > 0;
  const [needFullNational, setNeedFullNational] = useState(hadInitialNationalNeed);
  const skipAllFetch = cityFilter === 'all' && !needFullNational;
  // A bare ?pno= deep link (no compare / national filter) is routed to its owning
  // region instead of pulling the national set (see the routing effect below).
  const bareDeepLink = !!initialUrl.pno && !hadInitialNationalNeed && (initialUrl.filters?.length ?? 0) === 0;
  // Hold URL writes until that async route selects the area, so the debounced empty
  // write can't clobber the deep link's pno first. True immediately when there is no
  // bare-pno link to wait for.
  const [deepLinkSettled, setDeepLinkSettled] = useState(!bareDeepLink);

  // Sweden's areas come in two sizes: the larger ones the map opens on, and the finer
  // ones inside them (`areas=small`). The size applies only while a region that has both
  // is on the map; the national views and their rankings always read the larger.
  const [fineWanted, setFineWanted] = useState(initialUrl.fine);
  const canFine = displayed.some(hasFineAreas);
  const fine = fineWanted && canFine;

  // The World view draws the regions, or each country whole (`areas=countries`). Without
  // `areas`, a link to a place opens on that place's kind, an embed on the regions, and
  // anything else on what this device last picked.
  const [worldRegions, setWorldRegions] = useState(() => {
    const { worldAreas, pno } = initialUrl;
    if (worldAreas) return worldAreas === 'regions';
    if (pno && isCountryId(pno)) return false;
    if (IS_EMBED || (pno && REGION_ID_SET.has(pno))) return true;
    try { return localStorage.getItem(WORLD_AREAS_KEY) !== 'countries'; } catch { return true; }
  });
  const isWorld = cityFilter === 'all' && !countryScope;
  const wholeCountries = isWorld && !worldRegions;

  // Load only the selected region's data (or combined data for "all" view)
  const { data, loading, error, metroAverages: rawMetroAverages, retry } = useMapData(cityFilter, { skipAllFetch, extra: extraRegions, fine, countries: hadInitialNationalNeed || !countryScope ? null : regionParam });

  // CF-8: prebuilt per-region aggregates for the all-cities first paint.
  const { aggregates, loading: aggLoading, error: aggError, retry: aggRetry } = useAllCitiesAggregates(cityFilter);

  // Lightweight all-areas index (pno + names + region) so search finds any area in
  // Finland regardless of the observed subregion. CF-8: a small dedicated artifact
  // (~40 KB gz), not the full national set, so it loads eagerly without bloating the
  // slim all-Finland landing.
  // ER-1: `failed`/`retry` let SearchBar replace a permanent fake "Ladataan…" with
  // a real retry when the 40 KB index request is dropped.
  const { index: searchIndex, failed: searchIndexFailed, retry: retrySearchIndex } = useSearchIndex();

  // CF-8: in aggregate mode (`data` is null) the all-cities "metro average" comes
  // from the prebuilt national averages; otherwise from the processed dataset.
  const metroAverages = useMemo(
    () => (cityFilter === 'all' && !data && aggregates ? aggregates.national : rawMetroAverages),
    [cityFilter, data, aggregates, rawMetroAverages],
  );

  // Auth
  const { user, loading: authLoading, login, signup, logout, exportData, deleteAccount, updateEmail, changePassword, refresh } = useAuth();
  const [showAuth, setShowAuth] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const openFeedback = useCallback(() => setShowFeedback(true), []);
  const closeFeedback = useCallback(() => setShowFeedback(false), []);
  // Supporter (paid tier) modal. `supporterSuccess` is set on the ?supporter=success
  // return from Stripe Checkout so the modal shows the "activating" state.
  const [showSupporter, setShowSupporter] = useState(false);
  const [supporterSuccess, setSupporterSuccess] = useState(false);
  // QW-1: Onboarding tour
  const [showTour, setShowTour] = useState(false);
  // E9: dismissible locale-load-error notice (non-blocking).
  const [localeErrorDismissed, setLocaleErrorDismissed] = useState(false);
  // QW-3: "Show my area" geolocation status (transient toast).
  const [geoStatus, setGeoStatus] = useState<null | 'loading' | 'denied' | 'outside' | 'unavailable'>(null);
  const pendingGeoRef = useRef<[number, number] | null>(null);
  // C4/C7/C8: one shared transient toast (mirrors the geoStatus role="status"
  // toast + its auto-dismiss timer) for scope-rescale, city-switch and
  // address-only notices. A bumped key restarts the auto-dismiss on repeats.
  const [toast, setToast] = useState<{ text: string; key: number } | null>(null);
  const showToast = useCallback((text: string) => setToast({ text, key: Date.now() }), []);
  // O3: a persistent, dismissible on-map hint teaching the central interaction.
  // Independent of the tour's "seen" flag so tour-skippers and returning visitors
  // who never selected an area still get a sighted cue (touch has no hover tooltip).
  const [areaHintDismissed, setAreaHintDismissed] = useState(() => {
    try { return localStorage.getItem('naapurustot-area-hint-seen') === '1'; } catch { return true; }
  });
  const dismissAreaHint = useCallback(() => {
    setAreaHintDismissed(true);
    try { localStorage.setItem('naapurustot-area-hint-seen', '1'); } catch { /* unavailable */ }
  }, []);
  // QW-2: keyboard shortcuts help overlay.
  const [showShortcuts, setShowShortcuts] = useState(false);
  // AY-7 (WCAG 2.1.4): single-key shortcuts must be turn-off-able. Persisted; default on.
  const [shortcutsEnabled, setShortcutsEnabled] = useState(() => {
    try { return localStorage.getItem('shortcuts_enabled') !== '0'; } catch { return true; }
  });
  useEffect(() => {
    try { localStorage.setItem('shortcuts_enabled', shortcutsEnabled ? '1' : '0'); } catch { /* unavailable */ }
  }, [shortcutsEnabled]);
  // Read inside the (mount-once) window keydown handler without re-registering it.
  const shortcutsEnabledRef = useRef(shortcutsEnabled);
  shortcutsEnabledRef.current = shortcutsEnabled;
  // CF-3: whether the shortlist tray is expanded over an open panel (vs the compact chip).
  const [shortlistExpanded, setShortlistExpanded] = useState(false);
  // PO-2: time slider / historical playback.
  const [timeYear, setTimeYear] = useState<number | null>(initialUrl.year);
  const [timePlaying, setTimePlaying] = useState(false);
  // CF-3: correlation / scatter explorer.
  const [showScatter, setShowScatter] = useState(false);
  const handleToggleScatter = useCallback(() => { setShowScatter((v) => { if (!v) trackEvent('open-scatter'); return !v; }); }, []);
  // CF-4: region comparison & ranking.
  const [showRegionRanking, setShowRegionRanking] = useState(false);
  // DT-1: mutually exclusive with the other top-28 left-4 panels (filter, ranking).
  const handleToggleRegionRanking = useCallback(() => { setShowRegionRanking((v) => { if (!v) { setShowRanking(false); setShowFilter(false); trackEvent('open-region-ranking'); } return !v; }); }, []);
  // CF-5: travel-time isochrone overlay.
  const [isochronePolygon, setIsochronePolygon] = useState<Feature<Polygon | MultiPolygon> | null>(null);
  const [isochroneMode, setIsochroneMode] = useState<IsochroneMode>('walk');
  const [isochroneBudget, setIsochroneBudget] = useState(20);
  const [isochroneLoading, setIsochroneLoading] = useState(false);
  // E1: distinguishes a genuine fetch failure (network/HTTP) from an empty area,
  // so the panel can surface an error + retry rather than silently showing nothing.
  const [isochroneError, setIsochroneError] = useState(false);

  // CF-2: kaavat & hankkeet additive map overlay (shareable via ?plan=1). The
  // overlay coexists with any active choropleth; the hook lazy-fetches only the
  // active region's planning shards while the toggle is on.
  const [planningEnabled, setPlanningEnabled] = useState<boolean>(!!initialUrl.planning);
  // ER-3: `loading`/`error` were discarded, so a flaky shard rendered as an empty
  // overlay that reads "nothing is planned here" — the opposite of the truth for
  // someone checking a prospective home. The failed result is no longer cached, so
  // a retry is just a remount of the hook's fetch: bump a nonce to force it.
  const [planningRetryNonce, setPlanningRetryNonce] = useState(0);
  const { features: planningOverlay, loading: planningLoading, error: planningError } =
    usePlanningOverlay(cityFilter, planningEnabled, planningRetryNonce);
  const handlePlanningToggle = useCallback(() => setPlanningEnabled((v) => !v), []);
  const handlePlanningRetry = useCallback(() => setPlanningRetryNonce((n) => n + 1), []);

  // Build a PNO→Feature lookup Map for O(1) feature access.
  // Replaces multiple O(n) .find() scans after quality index recomputation
  // and URL restoration (~200 features × 4+ lookups = ~800 iterations saved).
  const pnoFeatureMap = useMemo(() => {
    if (!data) return new globalThis.Map<string, GeoJSON.Feature>();
    const m = new globalThis.Map<string, GeoJSON.Feature>();
    for (const f of data.features) {
      const pno = f.properties?.pno;
      if (pno) m.set(pno as string, f);
    }
    return m;
  }, [data]);

  // Map every postal code to the region (`city`) that owns it, from the global
  // search index. Lets a cross-subregion search resolve which region to switch
  // to so the area's geometry can load.
  const pnoRegionMap = useMemo(() => {
    const m = new globalThis.Map<string, CityFilter>();
    if (!searchIndex) return m;
    for (const f of searchIndex.features) {
      const pno = f.properties?.pno;
      const city = f.properties?.city;
      if (pno && city) m.set(pno as string, city as CityFilter);
    }
    return m;
  }, [searchIndex]);

  // Areas that exist only at the finer size; opening one by link, favourite or search has
  // to bring that size with it, as opening a larger area (`…R…`) has to leave it.
  const fineOnly = useMemo(
    () => new globalThis.Map(searchIndex?.features.filter((f) => f.properties?.fine).map((f) => [f.properties!.pno as string, f.properties!.city as RegionId])),
    [searchIndex],
  );
  // Where every larger area is a single small one (14 of Sweden's regions) there is no choice.
  const showAreaSize = useMemo(() => {
    const regions = new Set(fineOnly.values());
    return canFine && displayed.some((r) => regions.has(r));
  }, [fineOnly, canFine, displayed]);
  const fineOnlyRef = useRef(fineOnly);
  fineOnlyRef.current = fineOnly;
  const matchAreaSize = useCallback((pno: string) => {
    if (fineOnlyRef.current.has(pno)) setFineWanted(true);
    else if (pno.includes('R')) setFineWanted(false);
  }, []);
  // Search offers the size on the map.
  const searchData = useMemo(
    () => searchIndex && { ...searchIndex, features: searchIndex.features.filter((f) => (fine ? !String(f.properties?.pno).includes('R') : !f.properties?.fine)) },
    [searchIndex, fine],
  );

  // ES-1: pno→name from the eagerly-loaded global search index (geometry-stripped,
  // carries nimi/namn). On the default `?city=all` view `data` is null so pnoFeatureMap
  // is empty — without this fallback every postal-code favorite would vanish from the
  // header until the user drilled into its region.
  const pnoNameMap = useMemo(() => {
    const m = new globalThis.Map<string, { nimi?: string; namn?: string }>();
    if (!searchIndex) return m;
    for (const f of searchIndex.features) {
      const pno = f.properties?.pno as string | undefined;
      if (pno) m.set(pno, { nimi: f.properties?.nimi as string | undefined, namn: f.properties?.namn as string | undefined });
    }
    return m;
  }, [searchIndex]);

  const { selected, select, deselect, pinned, pin, unpin, clearPinned, refreshPinned } = useSelectedNeighborhood();
  const [activeLayer, setActiveLayerRaw] = useState<LayerId>(initialUrl.layer ?? 'quality_index');
  const setActiveLayer = useCallback((layer: LayerId) => { trackEvent('change-layer', { layer }); setActiveLayerRaw(layer); }, []);
  // Countries whose data is on the map — their borders are the ones drawn strong.
  const dataCountries = useMemo<readonly CountryId[]>(() => {
    if (cityFilter === 'all') return countryScope ?? COUNTRY_IDS;
    return [...new Set(displayed.map(regionCountry))];
  }, [cityFilter, countryScope, displayed]);
  // The country on the map, or null when both are (the national view, or a mixed
  // selection). Sweden publishes a different set of metrics, so a one-country view whose
  // layer that country has no data for opens on its default layer instead of a blank map.
  const viewCountry = dataCountries.length === 1 ? dataCountries[0] : null;
  // The national view a region view returns to (BackToScope): the one last shown, while
  // it still holds what is on the map — World always does, countries only their own regions.
  // A region view reached directly (deep link) returns to its own country.
  const [lastNationalScope, setLastNationalScope] = useState<string | null>(null);
  useEffect(() => {
    if (cityFilter === 'all') setLastNationalScope(regionParam);
  }, [cityFilter, regionParam]);
  const backScope = lastNationalScope && (lastNationalScope === 'all' || dataCountries.every((c) => lastNationalScope.split(',').includes(c)))
    ? lastNationalScope
    : dataCountries.length === 1 ? dataCountries[0] : 'all';
  // Regions of both countries on the map (a mixed multi-region view).
  useEffect(() => {
    if (!layerInCountry(activeLayer, dataCountries)) setActiveLayerRaw(DEFAULT_LAYER_BY_COUNTRY[dataCountries[0]]);
  }, [dataCountries, activeLayer]);
  // Every grid is HOME's (light pollution's 500 m cells, Helsinki's air and transit).
  // Another country's view has no shard to fetch, so it would fall back to the whole
  // Finnish file (11 MB for light) only to clip every cell away; it draws its areas instead.
  const gridEnabled = !multiRegion && (!viewCountry || viewCountry === HOME_COUNTRY);
  const { gridData: rawGridData, loading: gridLoading, error: gridError } = useGridData(activeLayer, cityFilter, gridEnabled);
  // Clip grid cells to the loaded region so a region-scoped view (e.g. Helsinki
  // Metro) doesn't leak grid cells from other regions (e.g. Turku, Tampere).
  // For the all-cities view this is effectively a no-op (the region covers all
  // of Finland). IN-2: the test is on each cell's CENTROID, not an arbitrary
  // first ring vertex, so boundary cells no longer leak or clip incorrectly on
  // the ~50k-cell grids.
  //
  // Two-stage clip:
  //  1. `gridClipGeometry` (sync): the region bbox + each region polygon's ring
  //     coordinates and bbox, computed once per loaded dataset.
  //  2. bbox fast-path (sync) → exact point-in-polygon refine (async): a cheap
  //     bbox prefilter keeps us off an O(cells × polygons) PIP sweep, then
  //     @turf/boolean-point-in-polygon (lazy-loaded) refines the survivors
  //     against the actual region outline.
  const gridClipGeometry = useMemo(() => {
    if (!data) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    // Per-polygon outer/holes rings + bbox, for the point-in-polygon refine step.
    const polygons: { rings: Position[][]; bbox: [number, number, number, number] }[] = [];
    for (const feat of data.features) {
      const g = feat.geometry;
      if (!g) continue;
      const multi = g.type === 'MultiPolygon' ? g.coordinates : g.type === 'Polygon' ? [g.coordinates] : null;
      if (!multi) continue;
      for (const poly of multi) {
        let pMinX = Infinity, pMinY = Infinity, pMaxX = -Infinity, pMaxY = -Infinity;
        for (const ring of poly) {
          for (const [x, y] of ring) {
            if (x < pMinX) pMinX = x;
            if (y < pMinY) pMinY = y;
            if (x > pMaxX) pMaxX = x;
            if (y > pMaxY) pMaxY = y;
          }
        }
        if (!isFinite(pMinX)) continue;
        polygons.push({ rings: poly as Position[][], bbox: [pMinX, pMinY, pMaxX, pMaxY] });
        if (pMinX < minX) minX = pMinX;
        if (pMinY < minY) minY = pMinY;
        if (pMaxX > maxX) maxX = pMaxX;
        if (pMaxY > maxY) maxY = pMaxY;
      }
    }
    if (!isFinite(minX)) return null;
    return { bbox: [minX, minY, maxX, maxY] as [number, number, number, number], polygons };
  }, [data]);

  // Stage 1: synchronous bbox-of-centroid clip. Serves as the immediate render
  // value (no flash of out-of-region cells) and as the candidate set the async
  // point-in-polygon pass refines. `null` cells fall through to the raw grid.
  const gridDataBboxClipped = useMemo(() => {
    if (!rawGridData) return rawGridData;
    if (!gridClipGeometry) return rawGridData;
    const [minX, minY, maxX, maxY] = gridClipGeometry.bbox;
    const features = rawGridData.features.filter((f) => {
      const c = cellCentroid(f);
      if (!c) return false;
      return c[0] >= minX && c[0] <= maxX && c[1] >= minY && c[1] <= maxY;
    });
    return { ...rawGridData, features };
  }, [rawGridData, gridClipGeometry]);

  // Stage 2: refine the bbox-clipped candidates against the actual region
  // polygon(s). Lazy-loads @turf/boolean-point-in-polygon to keep it out of the
  // main bundle. Until it resolves (and on failure) we render the bbox-clipped
  // set, which is already centroid-correct at the bbox level.
  const [gridData, setGridData] = useState<typeof rawGridData>(gridDataBboxClipped);
  useEffect(() => {
    // Nothing to refine: no grid, or no region geometry → use bbox-clipped value as-is.
    if (!gridDataBboxClipped || !gridClipGeometry || gridClipGeometry.polygons.length === 0) {
      setGridData(gridDataBboxClipped);
      return;
    }
    // Show the bbox-clipped set immediately while the precise pass loads.
    setGridData(gridDataBboxClipped);
    let cancelled = false;
    import('@turf/boolean-point-in-polygon')
      .then(({ booleanPointInPolygon }) => {
        if (cancelled) return;
        const { polygons } = gridClipGeometry;
        const features = gridDataBboxClipped.features.filter((f) => {
          const c = cellCentroid(f);
          if (!c) return false;
          const [cx, cy] = c;
          for (const { rings, bbox } of polygons) {
            // Per-polygon bbox reject keeps PIP off polygons that can't contain the cell.
            if (cx < bbox[0] || cx > bbox[2] || cy < bbox[1] || cy > bbox[3]) continue;
            try {
              if (booleanPointInPolygon(c, { type: 'Polygon', coordinates: rings })) return true;
            } catch { /* skip invalid ring */ }
          }
          return false;
        });
        setGridData({ ...gridDataBboxClipped, features });
      })
      .catch(() => {
        // Lazy import failed — keep the bbox-clipped fallback already set.
      });
    return () => { cancelled = true; };
  }, [gridDataBboxClipped, gridClipGeometry]);
  // CF-1: a regional grid (air quality, transit reachability — Helsinki bbox only)
  // clipped to another region leaves an empty-but-non-null FeatureCollection. That
  // is *not* an active grid: the map draws the postal choropleth instead, so every
  // grid-conditional surface (fade-out opacity ramp, ▦ legend badge, "filter can't
  // apply to grid cells" note) must key off cell count, not object identity.
  const gridCellsVisible = hasGridCells(gridData);
  const [wizardResultPnos, setWizardResultPnos] = useState<string[]>([]);
  const [flyTarget, setFlyTarget] = useState<{ center: [number, number]; zoom?: number; bounds?: [number, number, number, number] } | null>(() => {
    // CF-1: an explicit shared viewport takes precedence over the city preset.
    if (initialUrl.viewport) {
      return { center: initialUrl.viewport.center, zoom: initialUrl.viewport.zoom };
    }
    const city = (initialUrl.city as CityFilter) ?? DEFAULT_CITY;
    // The national views frame every region they show (as handleScope does).
    const vp = city === 'all'
      ? regionsViewport(REGION_IDS.filter((id) => !initialCountries || initialCountries.includes(regionCountry(id))))
      : initialUrl.extraCities.length ? regionsViewport([city, ...initialUrl.extraCities]) : CITY_VIEWPORTS[city];
    if (vp?.bounds) {
      return { center: vp.center, zoom: vp.zoom, bounds: vp.bounds };
    }
    return null;
  });
  // CF-1: latest map camera, captured on moveend (no re-render, no URL churn) so the
  // "copy link to this view" affordance can embed the exact viewport on demand.
  const cameraRef = useRef<UrlViewport | null>(initialUrl.viewport);
  const handleMapMoveEnd = useCallback((cam: UrlViewport) => { cameraRef.current = cam; }, []);
  // Subscribe to i18n changes (language switch + lazy-loaded dictionary arrivals)
  // so App and its non-memoized children re-render whenever translations may
  // have changed. Memoized children call useI18nVersion themselves.
  const i18nVersion = useI18nVersion();
  const lang = getLang();
  const [showRanking, setShowRanking] = useState(false);
  const [showFilter, setShowFilter] = useState(false);
  const [showCustomQuality, setShowCustomQuality] = useState(false);
  const [filters, setFilters] = useState<FilterCriterion[]>(initialUrl.filters);
  // CF-2: Quality weights persist to localStorage and (when logged in) sync to the backend.
  const { weights: qualityWeights, setWeights: setQualityWeights, seedWeights: seedQualityWeights, resetLocal: resetQualityWeightsLocal } = useQualityWeights(user?.id ?? null);
  // Memoize isCustomWeights to avoid iterating all QUALITY_FACTORS on every App render
  // (called twice in JSX: LayerSelector + NeighborhoodPanel).
  const customWeights = useMemo(() => isCustomWeights(qualityWeights), [qualityWeights]);

  // CF-8: custom quality weights need per-postal-code recomputation, which the
  // default-weight aggregates can't provide — so load the full national set when
  // custom weights are active in the all-cities view. Monotonic: once loaded it
  // stays (the full set is cached; default-weight renders from it match the aggregates).
  useEffect(() => {
    if (cityFilter === 'all' && customWeights) setNeedFullNational(true);
  }, [cityFilter, customWeights]);
  // The areas a changed weighting is centred on; the recompute below runs again once they land.
  const [scoreReference, setScoreReference] = useState(false);
  useEffect(() => {
    if (customWeights) void loadScoreReference().then(() => setScoreReference(true));
  }, [customWeights]);

  // National filtering: on the all-Finland view the map paints from the 69 region
  // aggregates, but an active filter should rank all 3,018 postal areas — so pull the
  // full national set (the same opt-in load custom weights use) as soon as the user
  // adds a filter. Monotonic, and the per-postal data is needed only for the panel,
  // not the map, so the region choropleth is undisturbed.
  useEffect(() => {
    if (cityFilter === 'all' && filters.length > 0) setNeedFullNational(true);
  }, [cityFilter, filters.length]);
  const [colorblind, setColorblind] = useState(getColorblindMode);
  const [qualityScale, setQualityScale] = useState(getQualityScaleMode);
  const [showWizard, setShowWizard] = useState(false);
  // AS-1: the AI housing assistant panel.
  const [showAssistant, setShowAssistant] = useState(false);
  // CF-4: persistent, shareable wizard priority profile (localStorage + cloud sync).
  const { profile: wizardProfile, setProfile: setWizardProfile, seedProfile: seedWizardProfile, resetLocal: resetWizardProfileLocal } = useWizardProfile(user?.id ?? null);
  const { presets: savedPresets, addPreset: saveFilterPreset, removePreset: removeFilterPreset, resetLocal: resetFilterPresetsLocal } = useFilterPresets(user?.id ?? null);
  const [fillOpacity, setFillOpacity] = useState(() => {
    try {
      const saved = localStorage.getItem('naapurustot-fill-opacity');
      if (saved !== null) {
        const n = Number(saved);
        if (isFinite(n) && n >= 0 && n <= 1) return n;
      }
    } catch { /* localStorage unavailable */ }
    return 1;
  });
  // QW-4: Split map view state
  const [splitMode, setSplitMode] = useState(false);
  const [secondaryLayer, setSecondaryLayer] = useState<LayerId>('median_income');
  // IN-1: second grid fetch for the split view's right pane. The hook is lazy —
  // it only fetches when `secondaryLayer` actually has a grid dataset (most don't),
  // so this is free for the common case. Clipped to the loaded region's bbox so a
  // region view doesn't leak national grid cells (cheaper sync clip than the main
  // pane's async point-in-polygon refine, which is overkill for a comparison pane).
  const { gridData: rawSecondaryGrid, loading: secondaryGridLoading } = useGridData(secondaryLayer, cityFilter, gridEnabled);
  const secondaryGridData = useMemo(
    () => clipGridToData(rawSecondaryGrid, data),
    [rawSecondaryGrid, data],
  );
  const { favorites, isFavorite, toggleFavorite, resetLocal: resetFavoritesLocal } = useFavorites(user?.id);
  const { recent, addRecent, clearRecent } = useRecentNeighborhoods();
  // QW-2: durable shortlist (distinct from one-tap favorites). QW-2b: cloud-syncs when signed in.
  const { shortlist, isInShortlist, toggleShortlist, removeFromShortlist, clearShortlist, mergeIntoShortlist, resetLocal: resetShortlistLocal } = useShortlist(user?.id);
  // AC-2: shared-device logout — wipe this device's local copy of EVERY private,
  // server-synced store (favorites, shortlist, notes, wizard "Fit for you" profile,
  // custom quality weights, saved filter presets) plus the local browsing history
  // (recent areas) before clearing the session, so the previous user's data can't
  // linger in the signed-out UI or get merged into the NEXT account's cloud store on
  // their login. Each resetLocal writes no new tombstones (so the same user re-syncing
  // later is unaffected), clears existing ones, and suppresses the server echo so
  // logout never pushes an emptied store into the still-authenticated session.
  const handleLogout = useCallback(async () => {
    resetFavoritesLocal();
    resetShortlistLocal();
    resetNotesStorage();
    resetWizardProfileLocal();
    resetQualityWeightsLocal();
    resetFilterPresetsLocal();
    clearRecent();
    // AC-1: clear sync errors/retries too — a stale "Session expired" indicator
    // otherwise survives logout (and the subsequent re-login, since the merge
    // usually equals the server and no clearing save ever fires).
    resetSyncStatus();
    await logout();
  }, [logout, resetFavoritesLocal, resetShortlistLocal, resetWizardProfileLocal, resetQualityWeightsLocal, resetFilterPresetsLocal, clearRecent]);
  // AC-1: also reset on the login transition, covering paths that don't go through
  // handleLogout (e.g. the session expiring while signed in, then logging back in).
  const prevUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    const id = user?.id ?? null;
    if (id != null && prevUserIdRef.current !== id) resetSyncStatus();
    prevUserIdRef.current = id;
  }, [user?.id]);
  // CF-3: "Delete account" promised "this permanently deletes your account and all
  // saved data (favorites, shortlist, notes, presets)" but `deleteAccount` was passed
  // straight through, so none of the six local stores were cleared — every starred
  // area, note and shortlist entry survived on the device, and useFavorites' merge
  // then uploaded those survivors into the *next* account created there. Wrap it
  // exactly like handleLogout (server-side deletion already worked; this is the
  // local residue and the re-upload).
  const handleDeleteAccount = useCallback(async (): Promise<string | null> => {
    const error = await deleteAccount();
    if (error) return error;
    resetFavoritesLocal();
    resetShortlistLocal();
    resetNotesStorage();
    resetWizardProfileLocal();
    resetQualityWeightsLocal();
    resetFilterPresetsLocal();
    clearRecent();
    resetSyncStatus();
    return null;
  }, [deleteAccount, resetFavoritesLocal, resetShortlistLocal, resetWizardProfileLocal, resetQualityWeightsLocal, resetFilterPresetsLocal, clearRecent]);
  // AC-1: the "Session expired — log in again" notice needs a matching control:
  // clear the dead session's local state, then open the login modal.
  const handleReLogin = useCallback(async () => {
    await handleLogout();
    setShowAuth(true);
  }, [handleLogout]);
  // CF-14: affordability inputs (localStorage + URL-shared). Hydrates from a shared link;
  // consumed read-only by the wizard's budget fold since the panel calculator was removed.
  const { state: affordabilityState, urlValue: affordabilityUrl } = useAffordability(initialUrl.affordability);
  // CF-5: per-metric similarity weights (localStorage + URL-shared). Lifted here so the
  // URL writer can carry them; the panel drives the controls via the passed props.
  const {
    weights: similarityWeights,
    setWeight: setSimilarityWeight,
    toggle: toggleSimilarityMetric,
    urlWeights: similarityUrlWeights,
  } = useSimilarityMetrics(initialUrl.simWeights);
  const restoredPno = useRef(false);
  // Monotonic version counter to force re-renders when quality indices change
  const [qualityVersion, setQualityVersion] = useState(0);
  // Version counter that bumps once the pre-baked seutukunta outlines fetch
  // resolves, triggering a re-run of buildMetroAreaFeatures with full region boundaries.
  const unionReady = useAllCitiesUnionPreload(cityFilter);
  const [ariaAnnouncement, setAriaAnnouncement] = useState('');
  const [isOffline, setIsOffline] = useState(() => typeof navigator !== 'undefined' && !navigator.onLine);

  // 'region' with several regions on the map means all of them together: every
  // region-scoped consumer (colour rescale, quality index, ranking, legend) reads the
  // merged `filteredData`, i.e. the union of the displayed regions.
  // 'country' (each country on its own scale) is offered only where it differs from 'all':
  // everywhere but on naapurustot.fi, where Finland is only ever compared with itself.
  const [scopeState, setComparisonScope] = useState<ComparisonScope>(initialUrl.scope ?? 'all');
  const ownOffered = !HOME_ONLY;
  const comparisonScope = scopeState === 'country' && !ownOffered ? 'all' : scopeState;
  const scopeOptions = useMemo<ComparisonScope[] | undefined>(
    () => (ownOffered ? (cityFilter === 'all' ? ['all', 'country'] : ['all', 'country', 'region']) : undefined), [ownOffered, cityFilter]);

  // C4: explain the region-scoping rescale the FIRST time the user switches to
  // 'region' (persisted flag mirrors the fill-opacity localStorage try/catch).
  // Wrap setComparisonScope so both ComparisonScopeToggle instances trigger it.
  const handleScopeChange = useCallback((next: ComparisonScope) => {
    if (next === 'region') {
      try {
        if (!localStorage.getItem('naapurustot-scope-hint-seen')) {
          localStorage.setItem('naapurustot-scope-hint-seen', '1');
          showToast(t(multiRegion ? 'scope.rescale_note_multi' : 'scope.rescale_note'));
        }
      } catch { /* localStorage unavailable */ }
    }
    setComparisonScope(next);
  }, [showToast, multiRegion]);

  // With per-region loading, single-region data is already scoped — no client-side filter needed.
  // Only the "all" view needs metro area aggregation.
  const singleCityData = useMemo(() => {
    if (!data || cityFilter === 'all') return null;
    return data;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- qualityVersion signals in-place data mutation
  }, [data, cityFilter, qualityVersion]);

  // CF-8: in the all-cities view, build the 69 region features from whichever source
  // is available — the full national dataset once it has loaded (custom weights /
  // deep link), otherwise the prebuilt aggregates for the slim first paint. Both
  // attach the same per-region props to the same pre-baked outlines, so the upgrade
  // from aggregates → full is seamless (no colour shift).
  const allCitiesData = useMemo(() => {
    if (cityFilter !== 'all') return null;
    const fc = data
      ? buildMetroAreaFeatures(data.features, wholeCountries)
      : aggregates ? buildMetroAreaFeaturesFromAggregates((wholeCountries && aggregates.countries) || aggregates.regions, aggregates, HOME_SCALE || comparisonScope === 'country', wholeCountries && !!aggregates.countries) : null;
    // Countries picked in the region selector: only their regions are on the map.
    if (!fc || !countryScope) return fc;
    return { ...fc, features: fc.features.filter((f) => countryScope.includes(regionCountry(String(f.properties?.city)))) };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- i18nVersion triggers rebuild so region names follow the language: it bumps on a switch AND when the lazy en/sv dictionary lands (keying on `lang` alone left a non-Finnish first load with the Finnish fallback names for good); unionReady signals the pre-baked region outlines fetch resolved; qualityVersion signals in-place data mutation
  }, [data, aggregates, cityFilter, countryScope, i18nVersion, unionReady, qualityVersion, comparisonScope, wholeCountries]);
  // An open region panel follows its region's score (new weights, another comparison).
  useEffect(() => {
    if (!selected?._isMetroArea) return;
    const p = allCitiesData?.features.find((f) => f.properties?.pno === selected.pno)?.properties as NeighborhoodProperties | undefined;
    if (p && p.quality_index !== selected.quality_index) select(p);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only a rebuilt set can carry another score
  }, [allCitiesData]);

  const filteredData = cityFilter === 'all' ? allCitiesData : singleCityData;

  // CF-8: a unified loading/error/retry surface across the two all-cities data paths.
  // In aggregate mode (`data` is null) the view is "ready" once the metro features
  // are built (aggregates + outlines), and errors/retries come from the aggregates
  // fetch; otherwise they track the full-dataset load as before.
  const aggMode = cityFilter === 'all' && !data;
  const allViewReady = !!filteredData && filteredData.features.length > 0;
  const effectiveLoading = aggMode ? (!aggError && !allViewReady) : loading;
  const effectiveError: boolean = aggMode ? aggError : !!error;
  const effectiveRetry = aggMode ? aggRetry : retry;
  // LP-1: on `?city=all`, the first custom-weight nudge flips needFullNational and
  // triggers loadAllData() for the ~10.6 MB national set. Throughout that fetch `data`
  // stays null so aggMode keeps effectiveLoading false — the slim bar never showed and
  // the map sat with stale colors for seconds. Surface a pending flag so the existing
  // progress bar appears while the bytes arrive.
  const fullNationalPending = cityFilter === 'all' && needFullNational && !data && !error;
  void aggLoading; // aggregate spinner is derived from allViewReady (covers outline load too)

  // C1: the cold first load may show the full-screen wordmark overlay (nothing
  // is behind it yet), but every later region/scope switch must NOT — a full
  // takeover that also sits above the header reads like a hard page reload and
  // locks the toolbar. After the first settle, switches show only a slim,
  // non-blocking top progress bar so the previous map and all chrome stay usable.
  const [firstLoadDone, setFirstLoadDone] = useState(false);
  // LP-3: an auto-detected en/sv first-timer has the right lang set immediately but the
  // dictionary is lazy-fetched, so t() returns the bundled Finnish fallback until it
  // lands. Gate first paint on locale readiness so the cold overlay + chrome don't flash
  // Finnish then swap. fi is bundled (ready at once); tests default to fi, so unaffected.
  const [localeReady, setLocaleReady] = useState(() => getLang() === 'fi');
  const localeMountVersionRef = useRef(i18nVersion);
  useEffect(() => {
    if (localeReady) return;
    // Any bump past the mount version means the lazily-fetched dict settled…
    if (i18nVersion !== localeMountVersionRef.current) { setLocaleReady(true); return; }
    // …with a hard cap so a slow/failed locale fetch never blocks first paint.
    const id = setTimeout(() => setLocaleReady(true), 1500);
    return () => clearTimeout(id);
  }, [i18nVersion, localeReady]);
  // LO-1: whether MapLibre has actually put the choropleth on screen. The cold
  // overlay used to lift purely on `allViewReady` — the data path is ~180 KB of
  // pre-quantized JSON, the map path is maplibre-gl (~260 KB gz) plus parse, WebGL
  // context creation, style load and first tiles, so on a mid-range phone the data
  // reliably won that race and the overlay unmounted onto an empty page.
  const [mapReady, setMapReady] = useState(false);
  const handleMapReady = useCallback(() => setMapReady(true), []);
  // LO-1 safety valve: the overlay is a courtesy, never a trap. If the map can't
  // report ready (WebGL blocked, context lost, the lazy chunk failing into the
  // ErrorBoundary), stop waiting — an empty map with working chrome beats an
  // indefinite shimmer, and LO-2's stall notice below then covers a data stall.
  useEffect(() => {
    if (mapReady) return;
    const id = setTimeout(() => setMapReady(true), 8000);
    return () => clearTimeout(id);
  }, [mapReady]);
  // The split view renders SplitMapView instead of <Map>, so nothing would ever
  // report ready for a cold `?…s` arrival.
  const mapPainted = mapReady || splitMode;
  useEffect(() => {
    if (!effectiveLoading && localeReady && mapPainted) setFirstLoadDone(true);
  }, [effectiveLoading, localeReady, mapPainted]);

  // LO-2: `loadAllAggregates`/`useMapData` have no timeout and no AbortController,
  // so a request that *stalls* rather than fails — the normal flaky-mobile failure
  // mode — never resolves or rejects. effectiveLoading stayed true, firstLoadDone
  // never flipped, and the full-screen shimmer stayed mounted forever with no
  // banner (nothing rejected), no retry and no changing copy. Mirrors the grace
  // timers already used for this class of hang elsewhere in this file.
  const coldOverlayVisible = (effectiveLoading || !localeReady || !mapPainted) && !firstLoadDone;
  const [loadStalled, setLoadStalled] = useState(false);
  useEffect(() => {
    if (!coldOverlayVisible) { setLoadStalled(false); return; }
    const id = setTimeout(() => setLoadStalled(true), 12000);
    return () => clearTimeout(id);
  }, [coldOverlayVisible]);

  // Recompute metro averages for the selected city.
  // qualityVersion is included so that averages are recalculated after custom quality weight changes
  // (computeQualityIndices mutates features in-place, so we need this signal to trigger recomputation).
  // For single-city views with no in-place mutations yet (qualityVersion === 0),
  // reuse the pre-computed averages from useMapData — saves iterating ~200 features × ~30 metrics.
  const cityAverages = useMemo(() => {
    if (!filteredData) return metroAverages;
    if (cityFilter !== 'all' && qualityVersion === 0) return metroAverages;
    return computeMetroAverages(filteredData.features);
  }, [filteredData, qualityVersion, cityFilter, metroAverages]);

  // Multi-region view: each region's own averages, so "vs. seutu" in the panel, peek and
  // tooltip still means the area's OWN seutukunta, not a blend of every region shown.
  // `cityAverages` (the union) stays for the surfaces that describe the whole map.
  const regionAverages = useMemo(
    () => (multiRegion && filteredData ? averagesByRegion(filteredData.features) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- qualityVersion signals in-place data mutation
    [multiRegion, filteredData, qualityVersion],
  );

  // CF-5: custom reference baseline — compare the panel's diffs + radar overlay
  // against a user-pinned neighbourhood instead of the region average. Falls back to
  // the average when no reference is set or when viewing the reference area itself.
  // QW-2: a shared `ref` link wins; otherwise restore the user's persisted "my home".
  const [referencePno, setReferencePno] = useState<string | null>(() => initialUrl.ref ?? loadHomeReference());
  const referenceProps = useMemo(
    () => (referencePno ? (pnoFeatureMap.get(referencePno)?.properties as NeighborhoodProperties | undefined) : undefined),
    [referencePno, pnoFeatureMap],
  );
  const referenceName = referenceProps?.nimi ?? null;
  const effectiveBaseline = useMemo(
    () =>
      referenceProps && referencePno !== selected?.pno
        ? (referenceProps as unknown as Record<string, number>)
        : (selected?.city && regionAverages?.[selected.city]) || cityAverages,
    [referenceProps, referencePno, selected?.pno, selected?.city, regionAverages, cityAverages],
  );

  const selectedRegionName = selected?.city ? t('city.' + selected.city) : '';
  // The cohort a region-scoped standing is ranked within: with several regions on the
  // map that is all of them, not the area's own seutukunta.
  const scopeRegionName = multiRegion ? displayed.map((r) => t('city.' + r)).join(' + ') : selectedRegionName;

  const handleSetReference = useCallback((pno: string | null) => {
    setReferencePno(pno);
    // QW-2: mirror to localStorage so "my home" survives reloads (URL `ref` still
    // carries it for sharing; this restores it when no link is present).
    saveHomeReference(pno);
    trackEvent(pno ? 'set-reference' : 'clear-reference');
  }, []);

  // Rescale layer stops when comparison scope is 'region' and a specific city is selected.
  // Uses a ref to return the same object identity when stops haven't changed,
  // avoiding unnecessary Map layer color transition effects.
  // PO-2: years available for the active time-series metric (single-region only).
  const timeHistoryProp = TIME_SERIES_LAYERS[activeLayer];
  const availableYears = useMemo(() => {
    if (!timeHistoryProp || cityFilter === 'all' || !filteredData) return [];
    return getAvailableYears(filteredData.features, timeHistoryProp);
  }, [timeHistoryProp, cityFilter, filteredData]);

  const latestYear = availableYears.length ? availableYears[availableYears.length - 1] : null;
  // In a region view, a layer with neighbour estimates paints its no-data areas from
  // them (hatched); the legend says what the hatch means. Not in the national views
  // (region aggregates, no per-area gaps). An earlier year of a time series has its own
  // per-year estimates (spatialEstimate.ESTIMATED_HISTORIES).
  const showsEstimates = cityFilter !== 'all' && hasEstimates(
    timeYear != null && timeHistoryProp && timeYear !== latestYear
      ? timeSeriesYearProp(timeHistoryProp, timeYear)
      : getLayerById(activeLayer).property);

  const prevEffectiveLayerRef = useRef<ReturnType<typeof getLayerById> | null>(null);
  const effectiveLayer = useMemo(() => {
    const base = layerForCountry(getLayerById(activeLayer), viewCountry);
    const scaled = comparisonScope === 'region' && cityFilter !== 'all' && filteredData
      ? rescaleLayerToData(base, filteredData.features) : base;
    // PO-2: scrub the choropleth to a single year's value on the scale of the CURRENT
    // values, national or region alike (so the animation shows change, not a rescale).
    // The latest year IS the current measured value (spatialEstimate.test pins that), and
    // the current key covers more areas than the series and carries neighbour estimates
    // — draw it, on the same scale, rather than the thinner series.
    const next = timeYear != null && timeHistoryProp && !(timeYear === latestYear && hasEstimates(base.property))
      ? { ...scaled, property: timeSeriesYearProp(timeHistoryProp, timeYear) } : scaled;
    const prev = prevEffectiveLayerRef.current;
    // Return previous object if nothing drawn differs, to preserve referential equality
    if (prev && prev.id === next.id && prev.property === next.property && prev.colors === next.colors &&
        prev.labelKey === next.labelKey && prev.byCountry === next.byCountry &&
        prev.stops.length === next.stops.length && prev.stops.every((s, i) => s === next.stops[i])) {
      return prev;
    }
    prevEffectiveLayerRef.current = next;
    return next;
  // colorblind: getLayerById() applies the colorblind palette substitution, so the
  // effective layer must recompute when the mode changes — otherwise the choropleth
  // keeps the old palette until a reload (the cache is cleared in setColorblindMode).
  // eslint-disable-next-line react-hooks/exhaustive-deps -- qualityVersion signals in-place data mutation for quality_index layer
  }, [activeLayer, comparisonScope, cityFilter, filteredData, qualityVersion, timeYear, timeHistoryProp, latestYear, colorblind, viewCountry]);

  // CF-2: effective config for the split view's SECONDARY (right) pane — same region
  // rescale + colorblind palette as effectiveLayer, so split mode no longer renders a
  // metric with a different (national) colour scale than the main map shows. The time
  // slider is a primary-map control, so it is intentionally not applied to this pane.
  const effectiveSecondaryLayer = useMemo(() => {
    const base = getLayerById(secondaryLayer);
    if (comparisonScope !== 'region' || cityFilter === 'all' || !filteredData) return base;
    return rescaleLayerToData(base, filteredData.features);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- qualityVersion signals in-place quality mutation
  }, [secondaryLayer, comparisonScope, cityFilter, filteredData, qualityVersion, colorblind]);

  // PO-1: clear every transient area-analysis state — draw/select modes, in-progress
  // vertices, a captured selection AND any finished polygon — in one place. Called
  // whenever the view switches to all-Finland, where the Draw/Select tools are hidden
  // and can't capture a postal area. Leaving any of these set strands dead UI on the
  // region-outline view: a Finish button that silently no-ops, or an empty
  // AreaSummaryPanel plus a phantom polygon painted over Finland, with no way to dismiss.
  const resetAreaTools = useCallback(() => {
    setDrawMode(false);
    setDrawVertices([]);
    drawVerticesRef.current = [];
    setSelectMode(false);
    setSelectedAreaPnos([]);
    setDrawnPolygon(null);
  }, []);

  const handleCityChange = useCallback((city: CityFilter) => {
    if (HOME_ONLY && regionCountry(city) !== HOME_COUNTRY) { void openGlobal(`city=${city}`); return; }
    trackEvent('switch-city', { city });
    setCityFilter(city);
    if (city === 'all') {
      setComparisonScope((s) => (s === 'region' ? 'all' : s));
      resetAreaTools();
    }
    deselect();
    const vp = CITY_VIEWPORTS[city];
    if (vp) {
      setFlyTarget({ center: vp.center, zoom: vp.zoom, bounds: vp.bounds });
    } else {
      setFlyTarget({ center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM });
    }
  }, [deselect, resetAreaTools]);

  // The selector's top level: World ('all') and any set of countries ('es', 'fi,es') are all
  // the national view — a set shows only its own regions, framed on their union.
  // naapurustot.fi shows Finland: World and other countries open kindofplace.com.
  const handleScope = useCallback((scope: string) => {
    if (HOME_ONLY && scope !== HOME_COUNTRY) { void openGlobal(scope === 'all' ? '' : `city=${scope}`); return; }
    handleCityChange('all');
    const countries = scope.split(',').filter(isCountryId);
    setCityFilter({ countries });
    const vp = regionsViewport(REGION_IDS.filter((id) => !countries.length || countries.includes(regionCountry(id))));
    if (vp) setFlyTarget(vp);
  }, [handleCityChange]);

  // CF-6: Draw polygon state
  const [drawMode, setDrawMode] = useState(false);
  const [drawVertices, setDrawVertices] = useState<Position[]>([]);
  const drawVerticesRef = useRef<Position[]>([]);
  const [drawnPolygon, setDrawnPolygon] = useState<Feature<Polygon> | null>(null);

  // Select-areas mode: tap neighborhoods to multi-select them
  const [selectMode, setSelectMode] = useState(false);
  const [selectedAreaPnos, setSelectedAreaPnos] = useState<string[]>([]);

  const handleToggleDraw = useCallback(() => {
    // Exit select mode if entering draw mode
    setSelectMode(false);
    setSelectedAreaPnos([]);
    setDrawMode((v) => {
      if (v) {
        // Exiting draw mode — clear in-progress vertices
        setDrawVertices([]);
        drawVerticesRef.current = [];
      }
      return !v;
    });
  }, []);

  const handleToggleSelectMode = useCallback(() => {
    // Exit draw mode if entering select mode
    setDrawMode(false);
    setDrawVertices([]);
    drawVerticesRef.current = [];
    setSelectMode((v) => {
      if (v) {
        setSelectedAreaPnos([]);
      }
      return !v;
    });
  }, []);

  const handleDrawClick = useCallback((lngLat: [number, number]) => {
    setDrawVertices((prev) => {
      const next = [...prev, lngLat];
      drawVerticesRef.current = next;
      return next;
    });
  }, []);

  const handleDrawDoubleClick = useCallback(() => {
    // Read current vertices from the ref (avoids impure side-effects inside
    // a state updater, which violates React's contract and can break under
    // concurrent rendering).
    const vertices = drawVerticesRef.current;
    setDrawVertices([]);
    drawVerticesRef.current = [];
    if (vertices.length >= 3) {
      const closed = [...vertices, vertices[0]];
      setDrawnPolygon({
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [closed],
        },
      });
      setDrawMode(false);
    }
  }, []);

  // Finish draw with explicit button (mobile-friendly alternative to double-click)
  const handleFinishDraw = useCallback(() => {
    handleDrawDoubleClick();
  }, [handleDrawDoubleClick]);

  // The selected-areas hull is computed on demand by computeSelectionHull (module
  // scope) at "Finish" / URL-restore — see handleFinishSelect and the restore
  // effect below. It is intentionally NOT a useMemo: as a memo it re-ran the full
  // Graham scan on every select tap (each tap gives selectedAreaPnos a fresh
  // identity), wasting growing per-tap work that is only ever consumed once.

  // Compute PNOs of neighborhoods intersecting with drawn polygon (for boundary snapping).
  // booleanIntersects is lazily imported to keep @turf/boolean-intersects out of the main bundle.
  const [drawnAreaPnos, setDrawnAreaPnos] = useState<string[]>([]);
  useEffect(() => {
    if (!drawnPolygon || !data) { setDrawnAreaPnos([]); return; }
    if (selectedAreaPnos.length > 0) { setDrawnAreaPnos(selectedAreaPnos); return; }
    let cancelled = false;
    import('@turf/boolean-intersects').then(({ booleanIntersects }) => {
      if (cancelled) return;
      const pnos: string[] = [];
      for (const feature of data.features) {
        if (!feature.geometry || !feature.properties?.pno) continue;
        const geom = feature.geometry as Polygon | MultiPolygon;
        if (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon') continue;
        try {
          if (booleanIntersects(drawnPolygon, feature as Feature<Polygon | MultiPolygon>)) {
            pnos.push(feature.properties.pno as string);
          }
        } catch { /* Skip features with invalid geometry */ }
      }
      setDrawnAreaPnos(pnos);
    }).catch(() => {
      if (!cancelled) setDrawnAreaPnos([]);
    });
    return () => { cancelled = true; };
  }, [drawnPolygon, data, selectedAreaPnos]);

  // CF-9: encode the active analysis area for the share URL. A select-areas
  // selection (pnos present) serializes as a pno list; a free-hand drawn polygon
  // serializes as its ring vertices. Null when no area is active. Tracked via its
  // own key in useSyncUrlState, so this only drives the URL — never a render loop.
  const drawUrlValue = useMemo<UrlDraw | null>(() => {
    if (!drawnPolygon) return null;
    if (selectedAreaPnos.length > 0) return { mode: 'select', pnos: selectedAreaPnos };
    const ring = drawnPolygon.geometry.coordinates[0];
    if (!ring || ring.length < 4) return null; // closed ring needs >=4 points (3 distinct + close)
    // Drop the duplicated closing vertex; deserializeDraw re-closes the ring.
    const vertices = ring.slice(0, -1).map(([lng, lat]) => [lng, lat] as [number, number]);
    return vertices.length >= 3 ? { mode: 'polygon', vertices } : null;
  }, [drawnPolygon, selectedAreaPnos]);

  const handleSelectAreaClick = useCallback((props: NeighborhoodProperties) => {
    const pno = props.pno;
    setSelectedAreaPnos((prev) => {
      const idx = prev.indexOf(pno);
      if (idx >= 0) {
        const next = prev.slice();
        next.splice(idx, 1);
        return next;
      }
      return [...prev, pno];
    });
  }, []);

  const handleFinishSelect = useCallback(() => {
    const poly = computeSelectionHull(selectedAreaPnos, data);
    if (poly) {
      setDrawnPolygon(poly);
      setSelectMode(false);
    }
  }, [selectedAreaPnos, data]);

  const handleClearDraw = useCallback(() => {
    setDrawnPolygon(null);
    setDrawVertices([]);
    drawVerticesRef.current = [];
    setDrawMode(false);
    setSelectMode(false);
    setSelectedAreaPnos([]);
  }, []);

  // Recompute quality indices when comparison scope changes or new data loads.
  // Without `data` in the dependency array, switching regions would use quality indices
  // computed with default weights in processTopology, ignoring custom user weights.
  const prevScopeRef = useRef(comparisonScope);
  const prevCityFilterRef = useRef(regionParam);
  useEffect(() => {
    if (!data) return;
    // Skip the expensive recomputation on initial data load when scope is 'all'
    // and weights are default — processTopology already computed identical indices.
    // Only recompute when scope/city actually changed, or when custom weights are active.
    const scopeChanged = prevScopeRef.current !== comparisonScope;
    // Keyed on the whole displayed set, not the primary: adding or removing a region
    // must re-derive the quality scale over the union actually on screen (loading a
    // region re-points the global cohort at that region alone).
    const cityChanged = prevCityFilterRef.current !== regionParam;
    prevScopeRef.current = comparisonScope;
    prevCityFilterRef.current = regionParam;
    // The region scope is never what dataLoader computed (it scores nationally), so a
    // region-scoped view recomputes on every load — including the first, where a shared
    // `scope=region` link otherwise showed national scores under a "within" label.
    const needsRecompute = scopeChanged || cityChanged || customWeights || comparisonScope !== 'all';

    if (needsRecompute) {
      // Default ("all") normalizes against national ranges so scores are
      // comparable across regions; "region" scope re-normalizes within the
      // loaded region only.
      rescore(data.features, qualityWeights);
    }
    // Only quality_index changed (computeQualityIndices mutates nothing else),
    // so recompute just the metro-area quality_index averages, not all ~46.
    clearMetroAreaCache({ qualityIndexOnly: true });
    clearRescaleCache();
    setQualityVersion((v) => v + 1);
    // Refresh selected/pinned with updated quality index values (O(1) Map lookups)
    if (selected) {
      const feature = pnoFeatureMap.get(selected.pno);
      if (feature?.properties) select(feature.properties as NeighborhoodProperties);
    }
    if (pinned.length > 0) {
      const updated = pinned
        .map((p) => pnoFeatureMap.get(p.pno)?.properties as NeighborhoodProperties | undefined)
        .filter((p): p is NeighborhoodProperties => p != null);
      refreshPinned(updated);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- qualityWeights changes are handled by the debounced handleQualityWeightsChange; selected/pinned/pnoFeatureMap are read from current render values
  }, [comparisonScope, regionParam, data, scoreReference]);

  // Restore neighborhood selection and pinned comparisons from URL once data is loaded
  useEffect(() => {
    if (!data || restoredPno.current) return;
    // Only latch the "restored" flag once the requested pno/compare pins actually
    // resolve (or there was nothing to restore). A deep link can target a region
    // other than the initially-loaded one — e.g. ?pno=20100 (Turku) under the
    // default helsinki_metro view — in which case the lookup misses. Latching
    // unconditionally would permanently skip the restore; leaving the flag unset
    // lets this effect retry when the matching region's data later arrives.
    let restoredSomething = !initialUrl.pno && (!initialUrl.compare || initialUrl.compare.length === 0);
    if (initialUrl.pno) {
      const feature = pnoFeatureMap.get(initialUrl.pno);
      if (feature?.properties) {
        select(feature.properties as NeighborhoodProperties);
        restoredSomething = true;
      }
    }
    // QW-3: Restore pinned comparisons from URL
    if (initialUrl.compare && initialUrl.compare.length > 0) {
      for (const pno of initialUrl.compare) {
        const feature = pnoFeatureMap.get(pno);
        if (feature?.properties) {
          pin(feature.properties as NeighborhoodProperties);
          restoredSomething = true;
        }
      }
    }
    if (restoredSomething) restoredPno.current = true;
  }, [data, select, pin, pnoFeatureMap, initialUrl]);

  // CF-1 / QW-2: apply shared analytical state from the URL once on mount. CF-6:
  // shared weights and wizard profile are *seeded* — reproduced for this session so
  // the link shows the author's index, but never written to the recipient's
  // localStorage or synced to their account until they edit them. The shortlist is
  // merged so the recipient keeps their own.
  useEffect(() => {
    if (initialUrl.weights) seedQualityWeights(initialUrl.weights);
    if (initialUrl.shortlist.length > 0) mergeIntoShortlist(initialUrl.shortlist);
    // CF-4: restore a shared wizard priority profile so the finder reopens pre-filled.
    if (initialUrl.wizardProfile) seedWizardProfile(initialUrl.wizardProfile);
    // CF-9: restore a shared drawn/selected analysis area so AreaSummaryPanel reopens.
    // Free-hand polygons reconstruct immediately (no data needed); select-areas
    // selections only set the pnos here — the latched effect below promotes them
    // to a hull polygon once the region's geometry has loaded.
    const draw = initialUrl.draw;
    if (draw) {
      if (draw.mode === 'polygon') {
        const closed = [...draw.vertices, draw.vertices[0]];
        setDrawnPolygon({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [closed] } });
      } else {
        setSelectedAreaPnos(draw.pnos);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
  }, []);

  // CF-9: promote a restored select-areas selection to a drawn polygon once the
  // selected-areas hull can be computed (needs the region geometry to be loaded).
  // Latches after the first promotion so later selection edits aren't overridden.
  const drawRestoredRef = useRef(initialUrl.draw?.mode !== 'select');
  useEffect(() => {
    if (drawRestoredRef.current) return;
    const poly = computeSelectionHull(selectedAreaPnos, data);
    if (poly) {
      drawRestoredRef.current = true;
      setDrawnPolygon(poly);
    }
  }, [selectedAreaPnos, data]);

  // Memoize pinned PNO array to avoid new references on every render.
  // Without this, Map's pinnedPnos useEffect fires on every App re-render,
  // recreating the pinned highlight layer unnecessarily.
  const pinnedPnos = useMemo(() => pinned.map((p) => p.pno), [pinned]);

  // Memoize isPinned to avoid creating a new boolean on every render,
  // which would defeat React.memo on NeighborhoodPanel.
  const isPinned = useMemo(() => pinned.some((p) => p.pno === selected?.pno), [pinned, selected?.pno]);

  // Stable features array for similarity computation in NeighborhoodPanel.
  // filteredData?.features changes reference on every qualityVersion/lang bump,
  // but similarity only depends on structural metrics (income, unemployment, etc.)
  // that don't change. Without this, findSimilarNeighborhoods (O(n×m)) re-runs
  // on every quality weight adjustment.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally keyed on data/cityFilter, not filteredData, to avoid re-running similarity on qualityVersion bumps
  const allFeatures = useMemo(() => filteredData?.features ?? undefined, [data, cityFilter, wholeCountries]);

  // Keep URL in sync with current state (including pinned comparisons)
  // Suppress URL writes until the view is ready and initial URL state (pno, compare) has been
  // consumed by the restoration effect. Without this, the debounced write fires with empty values
  // during loading and clears the initial URL params before they can be restored.
  // CF-8: gate on the rendered view, not the raw national `data` — in the all-cities
  // aggregate mode `data` is null by design, and gating on it would freeze the URL so
  // layer/selection/scope changes never serialize. BUT when a deep link needs the full
  // national set (`?pno=`/`?compare=`/custom weights → needFullNational), wait for it
  // too: `filteredData` goes non-null early from the aggregates, and writing the URL
  // before the full set loads + the restoration effect runs would clobber the deep
  // link's pno/compare before they can be restored.
  useSyncUrlState(selected?.pno ?? null, activeLayer, pinnedPnos, regionParam, !!filteredData && (!needFullNational || !!data) && deepLinkSettled, {
    scope: comparisonScope,
    fine,
    worldCountries: wholeCountries,
    year: timeYear,
    colorblind,
    lang,
    ref: referencePno,
    filters,
    // CF-1: carry custom quality weights and an active isochrone, plus the QW-2 shortlist.
    weights: qualityWeights,
    isochrone: isochronePolygon ? { mode: isochroneMode, budget: isochroneBudget } : null,
    shortlist,
    affordability: affordabilityUrl,
    simWeights: similarityUrlWeights,
    // CF-9: shared drawn/selected analysis area.
    draw: drawUrlValue,
    // CF-4: the wizard priority profile is intentionally NOT passed here — it is a
    // private local preference that never changes the default map view, so it is no
    // longer broadcast into the address bar (see serializeUrlParams). It is still
    // *read* from an incoming ?wp= link and seeded above (seedWizardProfile).
    // CF-2: kaavat & hankkeet overlay toggle.
    planning: planningEnabled,
  });

  // Recompute quality indices when custom weights change.
  // The slider state updates immediately for responsiveness, but the expensive
  // recomputation (iterates all features) is debounced to avoid jank during drags.
  const qualityDebounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Use refs for values read inside the debounced timeout to avoid stale closures.
  // Without this, selecting a new neighborhood during the 150ms debounce window
  // would cause the timeout to overwrite the new selection with the old one.
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const pinnedRef = useRef(pinned);
  pinnedRef.current = pinned;
  const filteredDataRef = useRef(filteredData);
  filteredDataRef.current = filteredData;
  const cityFilterRef = useRef(cityFilter);
  cityFilterRef.current = cityFilter;
  // Regions on the map: a target region already among them needs no switch (a pno in an
  // added region selects in place instead of collapsing the view to that region).
  const displayedRef = useRef<readonly string[]>(displayed);
  displayedRef.current = displayed;
  const pnoFeatureMapRef = useRef(pnoFeatureMap);
  pnoFeatureMapRef.current = pnoFeatureMap;
  const pnoRegionMapRef = useRef(pnoRegionMap);
  pnoRegionMapRef.current = pnoRegionMap;
  // Postal code awaiting selection after a cross-subregion search switches
  // regions — resolved once the target region's geometry finishes loading.
  const pendingSearchRef = useRef<string | null>(null);
  // Score `features` under the picked comparison: on the scale all countries share, each
  // country against itself, or within the regions on the map.
  const scopeRef = useRef({ comparisonScope, cityFilter, filteredData });
  scopeRef.current = { comparisonScope, cityFilter, filteredData };
  const rescore = useCallback((features: GeoJSON.Feature[], weights: QualityWeights) => {
    const { comparisonScope: scope, cityFilter: city, filteredData: shown } = scopeRef.current;
    if (scope === 'region' && city !== 'all' && shown) computeQualityIndices(shown.features, weights, null, getCountryRanges());
    else computeQualityIndices(features, weights, getCountryRanges(scope === 'country'));
  }, []);

  // CF-2: track the latest weights set via slider edits so a server-sync update
  // from useQualityWeights can be detected and routed through the same recompute path.
  const lastInteractiveWeightsRef = useRef(qualityWeights);
  const handleQualityWeightsChange = useCallback(
    (newWeights: QualityWeights) => {
      lastInteractiveWeightsRef.current = newWeights;
      setQualityWeights(newWeights);
      if (qualityDebounceRef.current) clearTimeout(qualityDebounceRef.current);
      qualityDebounceRef.current = setTimeout(() => {
        if (data) {
          rescore(data.features, newWeights);
          clearMetroAreaCache({ qualityIndexOnly: true });
          clearRescaleCache();
          setQualityVersion((v) => v + 1);
          // Update selected neighborhood if it exists (O(1) Map lookup)
          const sel = selectedRef.current;
          const lookup = pnoFeatureMapRef.current;
          if (sel) {
            const feature = lookup.get(sel.pno);
            if (feature?.properties) {
              select(feature.properties as NeighborhoodProperties);
            }
          }
          // Update pinned neighborhoods so comparison panel reflects new quality indices
          const pins = pinnedRef.current;
          if (pins.length > 0) {
            const updated = pins
              .map((p) => lookup.get(p.pno)?.properties as NeighborhoodProperties | undefined)
              .filter((p): p is NeighborhoodProperties => p != null);
            refreshPinned(updated);
          }
        }
      }, 150);
    },
    [data, select, refreshPinned, setQualityWeights, rescore],
  );
  const handleResetQuality = useCallback(() => handleQualityWeightsChange(getDefaultWeights()), [handleQualityWeightsChange]);
  // Clean up debounce timer on unmount
  useEffect(() => () => { if (qualityDebounceRef.current) clearTimeout(qualityDebounceRef.current); }, []);

  // CF-2: when qualityWeights changes from outside the slider handler
  // (e.g., adopted from server on login), recompute quality indices.
  useEffect(() => {
    if (lastInteractiveWeightsRef.current === qualityWeights) return;
    lastInteractiveWeightsRef.current = qualityWeights;
    if (!data) return;
    rescore(data.features, qualityWeights);
    clearMetroAreaCache({ qualityIndexOnly: true });
    clearRescaleCache();
    setQualityVersion((v) => v + 1);
    const sel = selectedRef.current;
    const lookup = pnoFeatureMapRef.current;
    if (sel) {
      const feature = lookup.get(sel.pno);
      if (feature?.properties) select(feature.properties as NeighborhoodProperties);
    }
    const pins = pinnedRef.current;
    if (pins.length > 0) {
      const updated = pins
        .map((p) => lookup.get(p.pno)?.properties as NeighborhoodProperties | undefined)
        .filter((p): p is NeighborhoodProperties => p != null);
      refreshPinned(updated);
    }
  }, [qualityWeights, data, select, refreshPinned, rescore]);

  const handleHover = useCallback(
    (props: NeighborhoodProperties | null, x: number, y: number, gridValue?: number | null) => {
      // Hover keeps reading the active layer while an area's panel is open, so the
      // map can still be compared area by area without opening each one.
      setTooltipData(props ? { props, x, y, gridValue } : null);
    },
    [],
  );

  // M4: touch has no hover tooltip, so reading a value otherwise requires opening
  // the heavy sheet. On coarse pointers a tap shows a compact peek bar (below)
  // instead of the full panel, so users can compare areas tap-by-tap.
  //
  // The peek bar is rendered `md:hidden`, i.e. only on the narrow (mobile) layout.
  // A touch tablet is a coarse pointer but is usually wide enough for the desktop
  // (`md+`) layout, where the peek bar is hidden — so gating the peek path on the
  // pointer type alone made tablet taps highlight the border (hover) and then call
  // setPeek into a hidden bar, never opening the panel. Require BOTH a coarse
  // pointer AND a narrow viewport (matching the bar's `md` breakpoint) so wide
  // touch layouts fall through to the desktop tap-opens-panel behavior. Tracked
  // reactively so rotating a tablet between layouts switches behavior correctly.
  const isCoarsePointer = useMemo(
    () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches,
    [],
  );
  const [isNarrowViewport, setIsNarrowViewport] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(max-width: 767px)').matches,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = () => setIsNarrowViewport(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  // Peek preview only applies where the peek bar can actually show (narrow + touch).
  const usePeekOnTap = isCoarsePointer && isNarrowViewport;
  const [peek, setPeek] = useState<NeighborhoodProperties | null>(null);
  // A tap on a neighbouring seutukunta in a region view → "switch / show both" prompt.
  const [regionPrompt, setRegionPrompt] = useState<RegionId | null>(null);
  // The prompt belongs to the view it was raised over: a switch of the primary region
  // (CitySelector, search, deep link, geolocation, favorites), a new selection by any
  // path, or entering split/draw/select mode retires it (render-phase reset, so a stale
  // prompt never paints over the new view, even for a frame). Keyed on the primary, not
  // the whole displayed set: an earlier "show both" landing in the background must not
  // yank away a prompt the user has just opened for a third region (promptRegion hides
  // it once that region itself is on the map; removing a chip clears it explicitly).
  const promptScope = `${cityFilter === 'all' ? regionParam : cityFilter}|${selected?.pno ?? ''}|${splitMode || drawMode || selectMode}`;
  const [promptScopeSeen, setPromptScopeSeen] = useState(promptScope);
  if (promptScopeSeen !== promptScope) {
    setPromptScopeSeen(promptScope);
    setRegionPrompt(null);
  }

  const handleClick = useCallback(
    (props: NeighborhoodProperties) => {
      setRegionPrompt(null);
      // On narrow touch layouts, a first tap previews; "details" (or a tap while a
      // panel is already open) selects. Desktop / wide / fine-pointer is unchanged
      // (tap opens the panel directly).
      if (usePeekOnTap && !selectedRef.current) {
        setPeek(props);
        setTooltipData(null);
        return;
      }
      select(props);
      setPeek(null);
      setTooltipData(null);
      setAriaAnnouncement(`${t('aria.neighborhood_selected')}: ${props.nimi}`);
    },
    [select, usePeekOnTap],
  );

  const handlePeekDetails = useCallback(() => {
    if (peek) { select(peek); setPeek(null); }
  }, [peek, select]);

  // Clear first, set next frame: a repeated message (reopening the same prompt, removing
  // the same region twice) must still change the live region's text to be announced.
  // `still` drops it if what it describes is gone by then (e.g. a double-click zoom
  // closes the prompt its first click opened).
  const regionPromptRef = useRef(regionPrompt);
  regionPromptRef.current = regionPrompt;
  const announce = useCallback((msg: string, still?: () => boolean) => {
    setAriaAnnouncement('');
    requestAnimationFrame(() => { if (!still || still()) setAriaAnnouncement(msg); });
  }, []);

  // Map reports the seutukunta under any click that hit no postal area (null over sea
  // or on a double-click zoom). One already on the map needs no prompt.
  // In a national view of some countries only the OTHER countries' ground prompts (a
  // country-level switch / show both); the view's own regions are already drawn and selectable.
  const countryScopeRef = useRef(countryScope);
  countryScopeRef.current = countryScope;
  const handleRegionClick = useCallback((r: string | null) => {
    if (!r || displayedRef.current.includes(r)) { setRegionPrompt(null); return; }
    const scope = cityFilterRef.current === 'all' ? countryScopeRef.current : null;
    const abroad = HOME_ONLY && regionCountry(r) !== HOME_COUNTRY;
    if (cityFilterRef.current === 'all' && (!scope || scope.includes(regionCountry(r)))) { setRegionPrompt(null); return; }
    setPeek(null);
    setRegionPrompt(r as RegionId);
    const name = scope || abroad ? t('city.scope.' + regionCountry(r)) : t('city.' + r);
    announce(abroad ? `${name}. ${t('region_switch.global_note')}` : t('region_switch.prompt').replace('{city}', name), () => regionPromptRef.current === r);
  }, [announce]);
  // The country prompt's two answers: that country alone, or beside the ones shown.
  const handleCountrySwitch = useCallback((scope: string) => {
    setRegionPrompt(null);
    handleScope(scope);
    setAriaAnnouncement(t('city.switched_to').replace('{city}', scopeName(scope)));
  }, [handleScope]);
  // What the chips under the search bar list: the regions on the map, or the countries.
  const onMap = cityFilter === 'all' ? dataCountries : displayed;
  const handleRemoveCountry = (c: string) => {
    handleScope(dataCountries.filter((x) => x !== c).join(','));
    announce(t('region_switch.removed').replace('{city}', scopeName(c)));
  };
  const handleRegionSwitch = useCallback((r: RegionId) => {
    setRegionPrompt(null);
    handleCityChange(r);
    setAriaAnnouncement(t('city.switched_to').replace('{city}', t('city.' + r)));
  }, [handleCityChange]);
  const [addsInFlight, setAddsInFlight] = useState(0);
  // Regions being added. A second pick of one still loading is a no-op, and a switch of
  // the primary empties the set (effect below), which voids those adds — so switching
  // away and back (A → all → A) doesn't resurrect one the user walked away from.
  const addsPendingRef = useRef(new Set<RegionId>());
  useEffect(() => { addsPendingRef.current.clear(); }, [cityFilter]);
  const handleAddRegion = useCallback((r: RegionId) => {
    setRegionPrompt(null);
    const pending = addsPendingRef.current;
    if (displayedRef.current.includes(r) || pending.has(r)) return;
    pending.add(r);
    setAddsInFlight((n) => n + 1);
    // Load BEFORE committing: useMapData errors the whole merged set when any region
    // fails, so an unreachable region must not take the working view down with it. The
    // per-region cache then makes the merge that follows immediate.
    loadRegionData(r)
      .then(() => {
        // A compatible add or remove that landed meanwhile keeps the add; a switch voided it.
        if (!pending.delete(r) || displayedRef.current.includes(r)) return;
        // The comparison scope is kept: "within region" now spans the added region too.
        setCityFilter({ add: r });
        const vp = regionsViewport([...displayedRef.current, r]);
        if (vp) setFlyTarget(vp);
        showToast(t('region_switch.added').replace('{city}', t('city.' + r)));
        trackEvent('add-region', { city: r });
      }, () => { pending.delete(r); showToast(t('error.load_failed')); })
      .finally(() => setAddsInFlight((n) => n - 1));
  }, [showToast]);
  const handleRemoveRegion = useCallback((r: string) => {
    setCityFilter({ remove: r as RegionId });
    setRegionPrompt(null);
    if (selectedRef.current?.city === r) deselect();
    setPeek((p) => (p?.city === r ? null : p));
    // A drawn / multi-selected area may reach into the region leaving the map.
    resetAreaTools();
    announce(t('region_switch.removed').replace('{city}', t('city.' + r)));
    trackEvent('remove-region', { city: r });
  }, [deselect, resetAreaTools, announce]);

  // Refs for values read inside handleSearch — avoids recreating the callback
  // when filteredData/cityFilter change (which would defeat React.memo on SearchBar).
  const dataRef = useRef(data);
  dataRef.current = data;
  // Select a neighborhood feature (with geometry) and fly the map to its extent.
  const selectAndFly = useCallback(
    (feature: GeoJSON.Feature) => {
      const props = feature.properties as NeighborhoodProperties;
      select(props);
      trackEvent('view-neighborhood', { pno: props.pno, name: props.nimi || props.pno });
      const center = getFeatureCenter(feature);
      addRecent({ pno: props.pno, name: props.nimi || props.pno, center });
      // Use feature bounding box for a better zoom fit (lazy-load @turf/bbox).
      import('@turf/bbox').then(({ bbox }) => {
        const [minLng, minLat, maxLng, maxLat] = bbox(feature);
        setFlyTarget({ center, bounds: [minLng, minLat, maxLng, maxLat] });
      }).catch(() => {
        setFlyTarget({ center });
      });
    },
    [select, addRecent],
  );

  // The street address last picked in search, so the area panel can answer
  // point-level questions (the school catchment) for it. It belongs to the area
  // the search opened: `pno` is filled in when that area is selected (an
  // address-only hit resolves asynchronously), and the pin is dropped as soon as
  // another area is selected.
  const [addressPin, setAddressPin] = useState<{ pno: string | null; lngLat: [number, number]; label: string } | null>(null);
  const selectedPnoForPin = selected?.pno ?? null;
  useEffect(() => {
    setAddressPin((pin) => {
      if (!pin || !selectedPnoForPin) return pin;
      if (pin.pno == null) return { ...pin, pno: selectedPnoForPin };
      return pin.pno === selectedPnoForPin ? pin : null;
    });
  }, [selectedPnoForPin]);

  const handleSearch = useCallback(
    (pno: string, center: [number, number], address?: string) => {
      setAddressPin(address ? { pno: pno || null, lngLat: center, label: address } : null);
      // Address-only result (no postal code). C2: on the default all-Finland view
      // the loaded dataset is geometry-stripped, so the geocoder can't name the
      // owning postal area — but the area IS covered, it just isn't loaded. Derive
      // the owning region from the coords and resolve the neighborhood the same way
      // "Show my area" does, rather than wrongly reporting "no neighborhood data".
      if (!pno) {
        const target = findRegionForCoords(center[0], center[1]);
        if (!target) {
          // Genuinely outside coverage — keep the honest fallback.
          setFlyTarget({ center });
          showToast(t('address.no_neighborhood'));
          return;
        }
        if (!displayedRef.current.includes(target)) {
          // Switch to the owning region; the geolocation resolver effect selects
          // the containing neighborhood once that region's geometry loads.
          pendingGeoRef.current = center;
          setFlyTarget({ center, zoom: 12 });
          setCityFilter(target);
          deselect();
          showToast(t('city.switched_to').replace('{city}', t('city.' + target)));
          return;
        }
        // Already viewing the right region with geometry — resolve immediately.
        const current = dataRef.current;
        if (current) {
          findNeighborhoodForPoint(center, current.features).then((f) => {
            if (f?.properties) {
              const props = f.properties as NeighborhoodProperties;
              select(props);
              addRecent({ pno: props.pno, name: props.nimi || props.pno, center: getFeatureCenter(f) });
              setFlyTarget({ center: getFeatureCenter(f) });
            } else {
              setFlyTarget({ center });
              showToast(t('address.no_neighborhood'));
            }
          }).catch(() => { setFlyTarget({ center }); });
          return;
        }
        setFlyTarget({ center });
        return;
      }

      const currentFiltered = filteredDataRef.current;
      const lookup = pnoFeatureMapRef.current;
      // Feature with geometry from the currently loaded region, if present.
      const localFeature = lookup.get(pno)
        ?? currentFiltered?.features.find((f) => f.properties?.pno === pno);

      if (localFeature?.properties && localFeature.geometry) {
        // Geometry is already loaded — select and fly immediately.
        selectAndFly(localFeature);
        return;
      }

      // No geometry loaded for this area: it lives in a different subregion, or
      // we're in the all-cities view (which holds properties only). Resolve its
      // owning region, switch to it, and defer selection until geometry loads.
      // This both enables cross-subregion search and avoids flying to [0,0],
      // which getFeatureCenter returns for the index's null-geometry features.
      const targetRegion = pnoRegionMapRef.current.get(pno)
        ?? (localFeature?.properties?.city as CityFilter | undefined);
      matchAreaSize(pno);
      if (targetRegion && !displayedRef.current.includes(targetRegion)) {
        pendingSearchRef.current = pno;
        setCityFilter(targetRegion);
        deselect();
        // C7: surface the forced region switch so the map jump isn't a surprise.
        showToast(t('city.switched_to').replace('{city}', t('city.' + targetRegion)));
        return;
      }
      // Its region is on the map but its geometry is still loading (a region was just
      // added): the resolver below selects it once the merged set lands.
      if (targetRegion) pendingSearchRef.current = pno;

      // Same region but geometry isn't available yet (or region unknown) —
      // best-effort fly to the provided center, but never to the [0,0] sentinel.
      if (center[0] !== 0 || center[1] !== 0) {
        setFlyTarget({ center });
      }
    },
    [selectAndFly, deselect, showToast, select, addRecent, matchAreaSize],
  );

  // Resolve a pending cross-subregion search once the target region's geometry
  // has loaded (analogous to the geolocation resolver). pendingSearchRef is
  // cleared on first resolution so later data changes re-run this as a no-op.
  useEffect(() => {
    const pno = pendingSearchRef.current;
    if (!pno || !filteredData) return;
    const feature = pnoFeatureMap.get(pno);
    if (!feature?.properties || !feature.geometry) {
      // Still loading — unless the region it waits for has left the map (chip removed,
      // switched away): forget it then, or it fires the next time that region is shown.
      const r = pnoRegionMapRef.current.get(pno);
      if (r && !displayedRef.current.includes(r)) pendingSearchRef.current = null;
      return;
    }
    pendingSearchRef.current = null;
    selectAndFly(feature);
  }, [filteredData, pnoFeatureMap, selectAndFly]);

  // Deep-link region routing (perf + UX): a bare ?pno= link must NOT pull the
  // geometry-stripped ~10.6 MB national set — it can't even draw the area's polygon.
  // Resolve the owning region from the eager search index and load just that region's
  // geometry, exactly like a cross-subregion search (pendingSearchRef → the resolver
  // above selects + flies once it lands). ?compare needs the national set, and an
  // active national filter is meant to rank all 3,018 areas, so both keep that load;
  // custom weights are fine — they recompute on the routed region. Runs once.
  const deepLinkRoutedRef = useRef(false);
  useEffect(() => {
    if (deepLinkRoutedRef.current) return;
    const pno = initialUrl.pno;
    if (!bareDeepLink || !pno) return;
    // QW-3: a region-id deep link is restored by the resolver effect below from the
    // already-loaded 69-region aggregate set — never route it through pnoRegionMap
    // (postal-only, always a miss), which would fall back to the 12.3 MB national fetch.
    if (REGION_ID_SET.has(pno) || isCountryId(pno)) return;
    if (!searchIndex) return; // wait for the eager index that backs pnoRegionMap
    deepLinkRoutedRef.current = true; // resolve once, hit or miss
    const region = pnoRegionMap.get(pno);
    if (!region) {
      // Not in the index (unknown/garbage pno) → fall back to the national set so the
      // existing URL-restore path can still try (its prior behavior).
      setNeedFullNational(true);
      return;
    }
    // Defer selection to the resolver above; no toast — this is a silent route, not a
    // user-initiated city switch.
    pendingSearchRef.current = pno;
    matchAreaSize(pno);
    if (!displayedRef.current.includes(region)) setCityFilter(region);
  }, [searchIndex, pnoRegionMap, bareDeepLink, initialUrl.pno, matchAreaSize]);

  // A shared comparison names its areas too, and an older link carries no `areas`.
  useEffect(() => {
    if (initialUrl.compare.some((p) => fineOnly.has(p))) setFineWanted(true);
  }, [fineOnly, initialUrl.compare]);

  // The size switch keeps the reader's place: a small area gives way to the larger one
  // holding it, while a larger one, which is several small ones, is closed.
  const handleAreaSize = useCallback((small: boolean) => {
    setFineWanted(small);
    trackEvent('area-size', { size: small ? 'small' : 'large' });
    if (!selected || selected._isMetroArea) return;
    if (small ? selected.pno.includes('R') : fineOnlyRef.current.has(selected.pno)) {
      if (!small) pendingSearchRef.current = (selected as unknown as { regso?: string }).regso ?? null;
      deselect();
    }
  }, [selected, deselect]);
  const handleWorldAreas = useCallback((regions: boolean) => {
    const size = regions ? 'regions' : 'countries';
    setWorldRegions(regions);
    try { localStorage.setItem(WORLD_AREAS_KEY, size); } catch { /* unavailable */ }
    trackEvent('area-size', { size });
    setPeek(null);
    deselect();
  }, [deselect]);
  const sizeSwitch = (labels: [string, string], second: boolean, onPick: (second: boolean) => void) => (
    <div role="group" aria-label={t('areas.label')} className="pointer-events-auto flex h-11 md:h-[46px] gap-0.5 rounded-xl p-1 bg-white/90 dark:bg-surface-900/90 backdrop-blur-md border border-surface-200 dark:border-surface-700/40 shadow-2xl">
      {labels.map((label, i) => (
        <button key={label} type="button" aria-pressed={second === !!i} onClick={() => second !== !!i && onPick(!!i)}
          className={`rounded-lg px-2 md:px-2.5 text-xs md:text-sm font-medium whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 ${second === !!i ? 'bg-brand-500/15 text-brand-700 dark:text-brand-300' : 'text-surface-600 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800'}`}>
          {t(label)}
        </button>
      ))}
    </div>
  );
  const areaSizeSwitch = isWorld && !HOME_ONLY ? sizeSwitch(['areas.countries', 'areas.regions'], worldRegions, handleWorldAreas)
    : showAreaSize && sizeSwitch(['areas.large', 'areas.small'], fine, handleAreaSize);

  // QW-3: restore a region-id deep link (?pno=<regionId>) from the already-built 69-
  // region aggregate set, with no national fetch. buildMetroAreaFeaturesFromAggregates
  // only emits a region feature once its outline geometry has loaded, so `find` waits
  // naturally; selectAndFly then opens the region panel (firing the RU-B region prefetch)
  // and flies to its outline. Without this, the routing effect above routed a region id
  // into pnoRegionMap (always a miss) and pulled the 12.3 MB region_properties.json whose
  // map also lacks region ids — so the selection was lost AND a large fetch was wasted.
  useEffect(() => {
    if (deepLinkRoutedRef.current) return;
    const pno = initialUrl.pno;
    if (!bareDeepLink || !pno || !(REGION_ID_SET.has(pno) || isCountryId(pno))) return;
    if (!filteredData) return; // wait for the aggregate features (+ region outlines)
    const feature = filteredData.features.find((f) => f.properties?.pno === pno);
    if (!feature?.properties) return; // outline not loaded yet — re-run on next data change
    deepLinkRoutedRef.current = true;
    selectAndFly(feature);
  }, [filteredData, bareDeepLink, initialUrl.pno, selectAndFly]);

  // Robustness: if the search index never loads (network failure → it stays null), a
  // bare ?pno= deep link would otherwise never resolve. After a short grace period,
  // fall back to the national set so the area still opens (matching prior behavior).
  useEffect(() => {
    if (!bareDeepLink || searchIndex || deepLinkRoutedRef.current) return;
    // QW-3: a region-id link is resolved by the aggregate resolver above, not by the
    // search index, so a slow or failed index must not drag it into the national fetch.
    if (initialUrl.pno && (REGION_ID_SET.has(initialUrl.pno) || isCountryId(initialUrl.pno))) return;
    const id = setTimeout(() => {
      if (!deepLinkRoutedRef.current) {
        deepLinkRoutedRef.current = true;
        setNeedFullNational(true);
      }
    }, 5000);
    return () => clearTimeout(id);
  }, [searchIndex, bareDeepLink, initialUrl.pno]);

  // Mark the bare-pno deep link "settled" once its routed selection lands (or we fall
  // back to the national set, or a grace period elapses), so the gated URL writes can
  // resume without first clobbering the deep link's pno.
  useEffect(() => {
    if (deepLinkSettled) return;
    if (needFullNational || selected?.pno === initialUrl.pno) { setDeepLinkSettled(true); return; }
    const id = setTimeout(() => setDeepLinkSettled(true), 8000);
    return () => clearTimeout(id);
  }, [deepLinkSettled, needFullNational, selected, initialUrl.pno]);

  // "Set your priorities" deep link: the Fit-for-you CTA on profile pages links to
  // /?finder=1 for visitors without a saved profile — open the Finder on arrival.
  useEffect(() => {
    try {
      if (new URLSearchParams(window.location.search).get('finder') === '1') setShowWizard(true);
    } catch { /* window.location unavailable */ }
  }, []);

  // Return from Stripe Checkout / the customer portal — a full-page redirect back to
  // APP_BASE_URL/?supporter=success|cancelled|portal. Strip the param so a reload can't
  // re-trigger, and on success open the supporter modal and re-poll /auth/me a couple
  // of times: the entitlement is written by an async webhook that can land a beat after
  // the redirect (the full page load already re-runs useAuth's /me once).
  useEffect(() => {
    let params: URLSearchParams;
    try { params = new URLSearchParams(window.location.search); } catch { return; }
    const status = params.get('supporter');
    if (!status) return;
    try {
      params.delete('supporter');
      const qs = params.toString();
      window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`);
    } catch { /* history unavailable */ }
    // A profile page's "about PRO" link.
    if (status === 'open') setShowSupporter(true);
    if (status === 'success') {
      setSupporterSuccess(true);
      setShowSupporter(true);
      refresh();
      const t1 = setTimeout(refresh, 2500);
      const t2 = setTimeout(refresh, 6000);
      return () => { clearTimeout(t1); clearTimeout(t2); };
    }
  }, [refresh]);

  // QW-3: "Show my area" — geolocate the visitor, switch to their region if
  // needed, and select the containing neighborhood. Graceful fallbacks for
  // denied permission, missing geolocation, and points outside coverage.
  const handleUseLocation = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoStatus('unavailable');
      return;
    }
    trackEvent('use-location');
    setGeoStatus('loading');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const coords: [number, number] = [pos.coords.longitude, pos.coords.latitude];
        const target = findRegionForCoords(coords[0], coords[1]);
        if (!target) { setGeoStatus('outside'); return; }
        // Already viewing the right region with geometry loaded → resolve now.
        const current = dataRef.current;
        if (displayedRef.current.includes(target) && current) {
          try {
            const f = await findNeighborhoodForPoint(coords, current.features);
            if (f?.properties) {
              const props = f.properties as NeighborhoodProperties;
              select(props);
              addRecent({ pno: props.pno, name: props.nimi || props.pno, center: getFeatureCenter(f) });
              setFlyTarget({ center: getFeatureCenter(f) });
              setGeoStatus(null);
              return;
            }
          } catch {
            // The point-in-polygon helper dynamically imports @turf chunks; if that
            // load fails the await would otherwise reject unhandled and leave the
            // status stuck on 'loading'. Fall through to the region-switch path below.
          }
        }
        // Otherwise switch to the user's region; the deferred resolver below
        // selects the neighborhood once that region's data finishes loading.
        pendingGeoRef.current = coords;
        setFlyTarget({ center: coords, zoom: 12 });
        if (!displayedRef.current.includes(target)) {
          setCityFilter(target);
          deselect();
        }
        setGeoStatus(null);
      },
      (err) => {
        // E2: TIMEOUT / POSITION_UNAVAILABLE are device/permission failures, not
        // out-of-coverage coordinates — only genuinely off-map coords say 'outside'.
        setGeoStatus(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable');
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
  }, [select, addRecent, deselect]);

  // QW-3: resolve a pending geolocation once the target region's data loads.
  // pendingGeoRef is cleared after the first resolution, so later filteredData
  // changes (quality recompute, language) re-run this as a no-op.
  useEffect(() => {
    if (!pendingGeoRef.current || !filteredData) return;
    const coords = pendingGeoRef.current;
    let cancelled = false;
    findNeighborhoodForPoint(coords, filteredData.features).then((f) => {
      if (cancelled) return;
      pendingGeoRef.current = null;
      if (f?.properties) {
        const props = f.properties as NeighborhoodProperties;
        select(props);
        addRecent({ pno: props.pno, name: props.nimi || props.pno, center: getFeatureCenter(f) });
        setFlyTarget({ center: getFeatureCenter(f) });
      } else {
        setGeoStatus('outside');
      }
    }).catch(() => { if (!cancelled) { pendingGeoRef.current = null; } });
    return () => { cancelled = true; };
  }, [filteredData, select, addRecent]);

  // QW-3: auto-dismiss transient geolocation status toasts (errors only).
  useEffect(() => {
    if (!geoStatus || geoStatus === 'loading') return;
    const id = setTimeout(() => setGeoStatus(null), 4000);
    return () => clearTimeout(id);
  }, [geoStatus]);

  // C4/C7/C8: auto-dismiss the shared transient toast (re-armed on each new key).
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(id);
  }, [toast]);

  // E8: surface toasts dispatched from non-React utilities (e.g. export.ts's
  // popup-blocked notice) through the same styled top-center toast channel.
  useEffect(() => {
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (typeof detail === 'string') showToast(detail);
    };
    window.addEventListener('app-toast', onToast);
    return () => window.removeEventListener('app-toast', onToast);
  }, [showToast]);

  // O3: once the user has selected any area they've learned the core interaction —
  // retire the hint pill permanently.
  useEffect(() => {
    if (selected) dismissAreaHint();
  }, [selected, dismissAreaHint]);

  // M4: a full selection (search, ranking, deep link) supersedes the touch peek.
  useEffect(() => {
    if (selected) setPeek(null);
  }, [selected]);

  // PO-2: when the active time-series metric (or its years) changes, snap the
  // slider to the most recent year; deactivate (and stop playback) otherwise.
  useEffect(() => {
    if (timeHistoryProp && cityFilter !== 'all' && availableYears.length > 1) {
      setTimeYear(availableYears[availableYears.length - 1]);
    } else {
      setTimeYear(null);
      setTimePlaying(false);
    }
  }, [timeHistoryProp, cityFilter, availableYears]);

  // PO-2: playback loop — advance through years while playing.
  useEffect(() => {
    if (!timePlaying || availableYears.length < 2) return;
    const id = setInterval(() => {
      setTimeYear((y) => {
        const i = y == null ? -1 : availableYears.indexOf(y);
        return availableYears[(i + 1) % availableYears.length];
      });
    }, 900);
    return () => clearInterval(id);
  }, [timePlaying, availableYears]);

  // PO-2: manual scrub pauses playback.
  const handleScrubYear = useCallback((year: number) => {
    setTimePlaying(false);
    setTimeYear(year);
  }, []);
  const handleToggleTimePlay = useCallback(() => setTimePlaying((p) => !p), []);

  // CF-5: fetch and show a travel-time isochrone for the selected neighborhood.
  const handleIsochroneChange = useCallback(async (mode: IsochroneMode, budget: number) => {
    const sel = selectedRef.current;
    if (!sel) return;
    const feature = pnoFeatureMapRef.current.get(sel.pno);
    if (!feature?.geometry) return;
    const [lng, lat] = getFeatureCenter(feature);
    setIsochroneMode(mode);
    setIsochroneBudget(budget);
    setIsochroneLoading(true);
    setIsochroneError(false);
    const result = await fetchIsochrone(sel.pno, lng, lat, mode, budget);
    // Ignore a stale response if the selection changed mid-request.
    if (selectedRef.current?.pno !== sel.pno) { setIsochroneLoading(false); return; }
    if (result.ok) {
      setIsochronePolygon(result.feature);
      setIsochroneError(false);
    } else {
      // E1: genuine fetch failure — keep any prior overlay cleared and flag the error.
      setIsochronePolygon(null);
      setIsochroneError(true);
    }
    setIsochroneLoading(false);
  }, []);
  const handleIsochroneClear = useCallback(() => { setIsochronePolygon(null); setIsochroneError(false); }, []);

  // CF-5: clear the isochrone overlay whenever the selected neighborhood changes
  // (or is deselected) so a stale reachable-area doesn't linger on a new area.
  useEffect(() => { setIsochronePolygon(null); setIsochroneError(false); }, [selected?.pno]);

  // CF-1: re-fetch a shared isochrone once its neighbourhood has been restored. Runs
  // once; the clear-on-selection effect above fires first for this same pno change.
  const isoRestoredRef = useRef(false);
  useEffect(() => {
    if (isoRestoredRef.current) return;
    if (!initialUrl.isochrone || !initialUrl.pno) { isoRestoredRef.current = true; return; }
    if (selected?.pno === initialUrl.pno) {
      isoRestoredRef.current = true;
      void handleIsochroneChange(initialUrl.isochrone.mode, initialUrl.isochrone.budget);
    }
  }, [selected?.pno, handleIsochroneChange, initialUrl]);

  // C6: full reset — return to the default region AND clear all transient state
  // (selection, pins, drawn/selected area, filters, panels, wizard highlight, scope).
  const handleResetView = useCallback(() => {
    handleScope(DEFAULT_VIEW);
    deselect();
    clearPinned();
    handleClearDraw();
    setFilters([]);
    setShowFilter(false);
    setShowRanking(false);
    setWizardResultPnos([]);
    setComparisonScope('all');
  }, [handleScope, deselect, clearPinned, handleClearDraw]);

  const handleLangChange = useCallback((next: Lang): Promise<void> => {
    if (next === lang) return Promise.resolve();
    trackEvent('switch-language', { lang: next });
    // E7: re-arm the locale-error banner. It's dismissed-once otherwise, so a user
    // who dismissed one failed en/sv load would never again be told a later switch
    // failed — silently stranded in Finnish. Every new switch is a fresh attempt.
    setLocaleErrorDismissed(false);
    // setLang notifies useI18nVersion subscribers synchronously (so the active
    // button highlight updates immediately) and again when the lazy-loaded
    // dictionary arrives (so memoized children re-render with real translations
    // instead of staying on the Finnish fallback). L3: return the promise so the
    // settings dropdown can show an in-flight spinner until the dictionary lands.
    return setLang(next);
  }, [lang]);

  const handleColorblindChange = useCallback((mode: ColorblindType) => {
    setColorblindMode(mode);
    setColorblind(mode);
  }, []);

  // Switching the display scale re-presents the SAME composite, so it re-derives
  // quality_display in place rather than re-running the ~50-factor weighting. The
  // caches keyed on the features array's identity can't see an in-place mutation, so
  // they are cleared and qualityVersion bumped exactly as a weight change does.
  const handleQualityScaleChange = useCallback((next: QualityScaleMode) => {
    setQualityScaleMode(next);
    setQualityScale(next);
    // POSTAL areas only. `filteredData` in the all-Finland view is the 69 regional
    // means, and re-scaling those against each other would derive the transform from
    // 69 aggregates instead of the 3,018 areas underneath them — a region would then
    // change number depending on which view you were in. They pick up the new scale
    // from the qualityVersion rebuild below, which re-runs scaleComposite against this
    // cohort. When no postal set is loaded at all (the aggregate landing),
    // setQualityScaleMode has already re-derived from the shipped cohort.
    if (data) applyQualityScale(data.features, { national: comparisonScope !== 'region' && !isCustomWeights(qualityWeights), pooled: !HOME_SCALE && comparisonScope === 'all' });
    clearMetroAreaCache({ qualityIndexOnly: true });
    clearRescaleCache();
    setQualityVersion((v) => v + 1);
    if (selected) {
      const feature = pnoFeatureMap.get(selected.pno);
      if (feature?.properties) select(feature.properties as NeighborhoodProperties);
    }
  }, [data, selected, pnoFeatureMap, select, comparisonScope, qualityWeights]);

  const opacityPersistRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const handleFillOpacityChange = useCallback((v: number) => {
    setFillOpacity(v);
    if (opacityPersistRef.current) clearTimeout(opacityPersistRef.current);
    opacityPersistRef.current = setTimeout(() => {
      try { localStorage.setItem('naapurustot-fill-opacity', String(v)); } catch { /* unavailable */ }
    }, 300);
  }, []);

  // Compute matching neighborhood PNOs for filter-aware map rendering.
  // computeMatchingPnos returns a stable empty Set when filters are empty,
  // so Map's filter effect won't re-run unnecessarily.
  const filterMatchPnos = useMemo(
    () => computeMatchingPnos(showFilter ? filteredData : null, filters),
    [filteredData, filters, showFilter],
  );

  // PO-3: announce the percentile-filter / wizard result count to the global ARIA
  // live region — the count is otherwise shown only visually (FilterPanel / chip),
  // so screen-reader users get no spoken feedback as 3,018 areas are narrowed.
  const filterActiveForAria = showFilter && filters.length > 0;
  useEffect(() => {
    if (filterActiveForAria) {
      setAriaAnnouncement(t('aria.filter_results').replace('{n}', String(filterMatchPnos.size)));
    }
  }, [filterMatchPnos.size, filterActiveForAria]);
  useEffect(() => {
    if (wizardResultPnos.length > 0) {
      setAriaAnnouncement(t('aria.wizard_results').replace('{n}', String(wizardResultPnos.length)));
    }
  }, [wizardResultPnos.length]);

  // Close the other left-anchored tools when opening one — DT-1: all three
  // (filter, ranking, region ranking) render at the same top-28 left-4 slot, so
  // any two open at once would stack pixel-for-pixel.
  const toggleFilter = useCallback(() => {
    setShowFilter((v) => {
      if (!v) { setShowRanking(false); setShowRegionRanking(false); trackEvent('open-filter'); }
      return !v;
    });
  }, []);

  const toggleRanking = useCallback(() => {
    setShowRanking((v) => {
      if (!v) { setShowFilter(false); setShowRegionRanking(false); trackEvent('open-ranking'); }
      return !v;
    });
  }, []);

  // Stable callbacks for memoized children (avoids new refs on every App re-render)
  const handleOpenWizard = useCallback(() => { trackEvent('open-wizard'); setShowWizard(true); }, []);
  const handleClearWizardHighlight = useCallback(() => setWizardResultPnos([]), []);
  const handleToggleSplitMode = useCallback(() => { trackEvent('toggle-split-view'); setSplitMode((v) => !v); }, []);
  const handleToggleCustomQuality = useCallback(() => setShowCustomQuality((v) => !v), []);
  const handleCloseRanking = useCallback(() => setShowRanking(false), []);
  const handleCloseFilter = useCallback(() => setShowFilter(false), []);
  const handleCloseCustomQuality = useCallback(() => setShowCustomQuality(false), []);
  const handleCloseWizard = useCallback(() => setShowWizard(false), []);
  const handleOpenAssistant = useCallback(() => { trackEvent('open-assistant'); setShowAssistant(true); }, []);
  const { available: assistAvailable, probe: probeAssist } = useAssistAvailable();
  const handleCloseAssistant = useCallback(() => setShowAssistant(false), []);
  const handleWizardShowOnMap = useCallback((pnos: string[]) => {
    setWizardResultPnos(pnos);
    setShowWizard(false);
  }, []);
  // CF-4: persist the wizard's priority profile (localStorage + cloud + share URL).
  const handleSaveWizardProfile = useCallback((answers: WizardAnswers) => {
    setWizardProfile(answers);
  }, [setWizardProfile]);
  // CF-4: map the wizard's stated priorities onto the live Quality Index weights, so
  // the headline map score reflects them continuously. Persists the profile too.
  const handleApplyWizardToMap = useCallback((answers: WizardAnswers) => {
    setWizardProfile(answers);
    handleQualityWeightsChange(wizardAnswersToQualityWeights(answers));
  }, [setWizardProfile, handleQualityWeightsChange]);
  const handleFlyTo = useCallback((center: [number, number]) => setFlyTarget({ center }), []);

  // Memoize the headerSlot to avoid creating new React elements on every App render.
  // Without this, LayerSelector (React.memo) re-renders on every unrelated state change.
  const layerSelectorHeaderSlot = useMemo(() => (
    // DT-4: the comparison-scope toggle is meaningless on the all-Finland view (no
    // sub-region to compare within), so hide it entirely there rather than showing a
    // greyed-out control whose only tooltip restates the current scope.
    // With several regions on the map, "within" means all of them together.
    // Beside it, the desktop "add to map" list — the keyboard (and discoverable) path to
    // the multi-region view; mobile has the per-row "+" in the header region list.
    isWorld ? areaSizeSwitch || null : cityFilter === 'all' && !scopeOptions ? null : (
      // Below xl the size switch drops under the others: in a row they reach the search box.
      <div className="flex flex-col-reverse xl:flex-row items-end gap-1.5">
        {areaSizeSwitch}
        <div className="flex gap-1.5">
        <CitySelector addOnly value={cityFilter} countries={countryScope} onChange={handleCityChange} onScope={handleScope} displayed={displayed} onAdd={handleAddRegion} lang={lang} />
        {/* pointer-events-auto: re-enables events on this child of LayerSelector's
            pointer-events-none wrapper (which lets map drags pass through the gap). */}
        <div className="pointer-events-auto rounded-xl bg-white/90 dark:bg-surface-900/90 backdrop-blur-md border border-surface-200 dark:border-surface-700/40 shadow-2xl overflow-hidden">
          <ComparisonScopeToggle
            scope={comparisonScope}
            onChange={handleScopeChange}
            disabled={false}
            multi={multiRegion}
            country={viewCountry}
            options={scopeOptions}
          />
        </div>
        </div>
      </div>
    )
  // eslint-disable-next-line react-hooks/exhaustive-deps -- areaSizeSwitch is the rest of the list's end
  ), [comparisonScope, cityFilter, multiRegion, handleScopeChange, handleCityChange, handleScope, countryScope, displayed, handleAddRegion, lang, viewCountry, scopeOptions, fine, showAreaSize, handleAreaSize, isWorld, worldRegions, handleWorldAreas]);
  // Mobile-only planning overlay controls, folded into the Layers sheet. On desktop
  // the same PlanningControls render as a standalone floating panel below (see the
  // `hidden md:block` block near the LayerSelector); LayerSelector renders this slot
  // only in its `md:hidden` sheet, so there's no duplication. Region-scoped: null on
  // the all-Finland view and for regions without any plan/project geometry.
  const layerSelectorPlanningSlot = useMemo(() => (
    cityFilter !== 'all' && regionHasPlanningGeometry(cityFilter) ? (
      <PlanningControls enabled={planningEnabled} region={cityFilter} onToggle={handlePlanningToggle} loading={planningLoading} error={planningError} onRetry={handlePlanningRetry} />
    ) : null
  ), [cityFilter, planningEnabled, handlePlanningToggle, planningLoading, planningError, handlePlanningRetry]);
  // Stable callbacks for NeighborhoodPanel props — prevents new closures on every render
  // which would defeat React.memo on the panel.
  const handleToggleFavorite = useCallback(() => {
    if (selected) toggleFavorite(selected.pno);
  }, [selected, toggleFavorite]);
  // Stable shortlist toggle — an inline arrow here would be a fresh prop every App
  // render, defeating NeighborhoodPanel's React.memo (and re-rendering the largest
  // mounted subtree on every unrelated state change, e.g. time-slider playback).
  const handleToggleShortlist = useCallback(() => {
    if (selected) toggleShortlist(selected.pno);
  }, [selected, toggleShortlist]);
  const handleExploreCity = useCallback((cityId: string) => {
    if (isCountryId(cityId)) handleScope(cityId);
    else handleCityChange(cityId as CityFilter);
  }, [handleCityChange, handleScope]);

  // Build favorite entries with names for UserMenu.
  // Uses pnoFeatureMap for real neighborhoods and i18n for metro area region IDs.
  // Does NOT depend on filteredData/qualityVersion since favorites only need names.
  const regionIdSet = useMemo(() => new Set<string>([...REGION_IDS, ...COUNTRY_IDS]), []);
  const favoriteEntries: FavoriteEntry[] = useMemo(() => {
    return favorites
      .map(pno => {
        const feature = pnoFeatureMap.get(pno);
        if (feature) {
          const name = (feature.properties?.nimi as string) ?? pno;
          return { pno, name };
        }
        // Metro area or region ID — resolve name from i18n
        if (regionIdSet.has(pno)) {
          return { pno, name: t(placeKey(pno)) };
        }
        // ES-1: fall back to the global search index so postal-code favorites resolve a
        // name on the all-Finland view (where pnoFeatureMap is empty). Lang-aware for sv.
        const idx = pnoNameMap.get(pno);
        if (idx) {
          const name = (lang === 'sv' ? (idx.namn ?? idx.nimi) : (idx.nimi ?? idx.namn)) ?? pno;
          return { pno, name };
        }
        return null;
      })
      .filter((e): e is FavoriteEntry => e !== null);
    // `lang` is in deps so favorite names re-localize on language change.
  }, [favorites, pnoFeatureMap, regionIdSet, pnoNameMap, lang]);

  const pendingFavoritePno = useRef<string | null>(null);
  const handleSelectFavorite = useCallback((pno: string) => {
    // Geometry is only present in the loaded single-region data (pnoFeatureMap); the
    // all-Finland view is geometry-stripped. If it's already loaded, select and fly
    // to the area in place.
    // One saved on the other site (same account) may be abroad: it opens there.
    const place = `${regionIdSet.has(pno) ? 'city' : 'pno'}=${pno}`;
    if (HOME_ONLY && beyondHome(place)) { void openGlobal(place); return; }
    const localFeature = pnoFeatureMapRef.current.get(pno);
    if (localFeature?.properties && localFeature.geometry) {
      selectAndFly(localFeature);
      return;
    }
    // Metro-area aggregate favorite (a seutukunta id) — it exists only in the
    // all-Finland view as a null-geometry feature, so switch there and defer
    // selection until that data is available.
    if (regionIdSet.has(pno)) {
      pendingFavoritePno.current = pno;
      setWorldRegions(!isCountryId(pno));
      resetAreaTools(); // PO-1: this path jumps to the all view without handleCityChange, so mirror its reset
      setCityFilter({ countries: HOME_ONLY ? [HOME_COUNTRY] : [] });
      return;
    }
    // A postal-code favorite whose subregion isn't loaded: either a different region
    // than the one in view, or the all-Finland view. Resolve its owning region from
    // the global index, switch to it, and defer the select-and-fly until that
    // region's geometry loads — so clicking a favorite always takes you to the area,
    // mirroring cross-subregion search. (Previously this silently did nothing when
    // the favorite lived in another subregion.)
    const targetRegion = pnoRegionMapRef.current.get(pno)
      ?? (filteredDataRef.current?.features.find(f => f.properties?.pno === pno)
        ?.properties?.city as CityFilter | undefined);
    if (targetRegion) {
      pendingFavoritePno.current = pno;
      matchAreaSize(pno);
      if (!displayedRef.current.includes(targetRegion)) {
        setCityFilter(targetRegion);
        deselect();
        // C7: surface the forced region switch (mirrors handleSearch).
        showToast(t('city.switched_to').replace('{city}', t('city.' + targetRegion)));
      }
      return;
    }
    // Fallback: a feature exists without geometry and we can't resolve its region —
    // select it so the panel still opens.
    const fallback = filteredDataRef.current?.features.find(f => f.properties?.pno === pno);
    if (fallback?.properties) select(fallback.properties as NeighborhoodProperties);
  }, [selectAndFly, select, deselect, setCityFilter, regionIdSet, showToast, resetAreaTools, matchAreaSize]);

  // RU-B: prefetch a region's postal-code dataset the moment its aggregate is selected
  // on the all-Finland view (drill-in intent). loadRegionData shares cached in-flight
  // promises, so the subsequent "Explore this region" click reuses this fetch instead of
  // starting it cold — the first drill-in is the slowest step to the app's differentiator.
  // No-op when the region is already loaded/loading, or when a real postal area is selected.
  useEffect(() => {
    if (selected?._isMetroArea && selected.pno && REGION_ID_SET.has(selected.pno)) {
      loadRegionData(selected.pno as RegionId).catch(() => { /* prewarm only; the real load surfaces errors */ });
    }
  }, [selected]);

  // QW-2: shortlist tray entries (pno → name) and the "compare" action, which pins
  // the shortlist up to the comparison max (pin() dedupes + caps internally).
  // ES-1: resolve names with the same fallback chain favorites use — loaded region
  // feature → region id → the global search index — so chips read as area names on the
  // geometry-stripped all-Finland view (where pnoFeatureMap is empty) instead of bare
  // codes. Unlike favorites, an unresolved pno keeps a chip (falls back to the code) so
  // it stays removable rather than silently vanishing from the tray.
  const shortlistEntries = useMemo(
    () => shortlist.map((pno) => {
      const feature = pnoFeatureMap.get(pno);
      if (feature) return { pno, name: (feature.properties?.nimi as string) ?? pno };
      if (regionIdSet.has(pno)) return { pno, name: t(placeKey(pno)) };
      const idx = pnoNameMap.get(pno);
      if (idx) return { pno, name: (lang === 'sv' ? (idx.namn ?? idx.nimi) : (idx.nimi ?? idx.namn)) ?? pno };
      return { pno, name: pno };
    }),
    [shortlist, pnoFeatureMap, regionIdSet, pnoNameMap, lang],
  );
  // CF-10: resolve a pno's map feature/geometry for the GeoJSON data exports
  // (shortlist tray + comparison set). Geometry lives only in pnoFeatureMap.
  const featureFor = useCallback(
    (pno: string): GeoJSON.Feature | null => pnoFeatureMap.get(pno) ?? null,
    [pnoFeatureMap],
  );
  const geometryFor = useCallback(
    (pno: string): GeoJSON.Geometry | null => pnoFeatureMap.get(pno)?.geometry ?? null,
    [pnoFeatureMap],
  );
  // CF-3: the shortlist decision table needs each area's full properties (QI / fit / active
  // metric). On the ?city=all landing pnoFeatureMap is empty (skipAllFetch), so lazily load
  // region_properties — via the SHARED loadAllData cache, NOT needFullNational (which would
  // switch the whole map into national mode) — the first time the user opens the table.
  const [shortlistWantsProps, setShortlistWantsProps] = useState(false);
  const [shortlistNationalProps, setShortlistNationalProps] = useState<Map<string, NeighborhoodProperties> | null>(null);
  useEffect(() => {
    if (!shortlistWantsProps || !skipAllFetch || shortlist.length === 0 || shortlistNationalProps) return;
    let cancelled = false;
    loadAllData()
      .then((res) => {
        if (cancelled) return;
        const m = new globalThis.Map<string, NeighborhoodProperties>();
        for (const f of res.data.features) {
          const p = f.properties as NeighborhoodProperties | null;
          if (p?.pno) m.set(String(p.pno), p);
        }
        setShortlistNationalProps(m);
      })
      .catch(() => { /* table columns fall back to the "no data" cell */ });
    return () => { cancelled = true; };
  }, [shortlistWantsProps, skipAllFetch, shortlist.length, shortlistNationalProps]);
  const shortlistPropsFor = useCallback(
    (pno: string): NeighborhoodProperties | null =>
      (pnoFeatureMap.get(pno)?.properties as NeighborhoodProperties | undefined)
      ?? shortlistNationalProps?.get(pno) ?? null,
    [pnoFeatureMap, shortlistNationalProps],
  );
  const handleCompareShortlist = useCallback(() => {
    // PO-1: Compare must be idempotent (replace, not append to whatever is already
    // pinned) and honest about the MAX_PINNED cap. A shortlist can span regions, so
    // some pnos won't resolve to a loaded feature — "n of total" is over comparable
    // areas (resolved.length), not shortlist.length.
    const resolved = shortlist
      .map((pno) => pnoFeatureMapRef.current.get(pno)?.properties as NeighborhoodProperties | undefined)
      .filter((p): p is NeighborhoodProperties => !!p);
    trackEvent('shortlist-compare', { count: resolved.length });
    if (resolved.length === 0) {
      // None of the shortlisted areas belong to the loaded region (a shortlist can span
      // regions). Do NOT clearPinned() for nothing — that would silently wipe the user's
      // existing comparison. Say why instead of no-op'ing.
      showToast(t('shortlist.compare_none'));
      return;
    }
    clearPinned();
    resolved.slice(0, MAX_PINNED).forEach((p) => pin(p));
    if (resolved.length > MAX_PINNED) {
      showToast(
        t('shortlist.compare_truncated')
          .replace('{n}', String(MAX_PINNED))
          .replace('{total}', String(resolved.length)),
      );
    }
  }, [shortlist, pin, clearPinned, showToast]);
  // CF-11: a MINIMAL share link carrying ONLY the shortlist + city, so a recipient
  // gets the candidate set on a clean view (none of the author's layer/filter/weight state).
  const shortlistShareUrl = useMemo(
    () => buildShortlistShareUrl(shortlist, regionParam),
    [shortlist, regionParam],
  );

  // Resolve a pending favorite once its region's data becomes available. Prefer the
  // geometry-bearing feature from the loaded single region so we can fly to it; fall
  // back to the null-geometry all-view feature (metro-area aggregates) and just select.
  useEffect(() => {
    if (!pendingFavoritePno.current || !filteredData) return;
    const pno = pendingFavoritePno.current;
    const geoFeature = pnoFeatureMap.get(pno);
    if (geoFeature?.properties && geoFeature.geometry) {
      pendingFavoritePno.current = null;
      selectAndFly(geoFeature);
      return;
    }
    const feature = filteredData.features.find(f => f.properties?.pno === pno);
    if (feature?.properties) {
      pendingFavoritePno.current = null;
      select(feature.properties as NeighborhoodProperties);
    }
  }, [filteredData, pnoFeatureMap, select, selectAndFly]);

  // IN-5: Dynamic SEO — update document title, meta, and canonical when neighborhood selected.
  // Cache meta element refs once to avoid 5 × document.querySelector on every selection change.
  const seoRefs = useRef<{ canonical: Element | null; ogUrl: Element | null; desc: Element | null; ogTitle: Element | null; ogDesc: Element | null } | null>(null);
  useEffect(() => {
    if (!seoRefs.current) {
      seoRefs.current = {
        canonical: document.querySelector('link[rel="canonical"]'),
        ogUrl: document.querySelector('meta[property="og:url"]'),
        desc: document.querySelector('meta[name="description"]'),
        ogTitle: document.querySelector('meta[property="og:title"]'),
        ogDesc: document.querySelector('meta[property="og:description"]'),
      };
    }
    const { canonical, ogUrl, desc, ogTitle, ogDesc } = seoRefs.current;
    if (selected) {
      const qi = selected.quality_index != null ? ` — ${t('panel.quality_index')}: ${selected.quality_index}` : '';
      document.title = `${selected.nimi} (${selected.pno})${qi} | ${BRAND.name}`;
      if (desc) {
        const name = lang === 'sv' ? (selected.namn ?? selected.nimi) : selected.nimi;
        desc.setAttribute('content', `${name} (${selected.pno}): ${t('meta.area_description_tail')}`);
      }
      if (ogTitle) ogTitle.setAttribute('content', `${selected.nimi} — ${BRAND.name}`);
      if (ogDesc) ogDesc.setAttribute('content', `${selected.nimi} (${selected.pno}) — ${t('panel.quality_index')}: ${selected.quality_index ?? '—'}`);
      // CF-10: canonicalise to the prerendered, trailing-slash profile URL for the
      // current language — NOT `?pno=` (a non-prerendered query-param duplicate of
      // the same page, which re-opens the duplicate-content signal the 59946a4
      // de-indexing fix closed). Mirrors getShareUrl's path map.
      const slug = toSlug(selected.pno, selected.nimi);
      const profileUrl = pageUrl('area', lang, slug);
      if (canonical) canonical.setAttribute('href', profileUrl);
      if (ogUrl) ogUrl.setAttribute('content', profileUrl);
    } else {
      document.title = BRAND.title;
      if (desc) desc.setAttribute('content', t('meta.site_description'));
      if (canonical) canonical.setAttribute('href', `${SITE_ORIGIN}/`);
      if (ogUrl) ogUrl.setAttribute('content', `${SITE_ORIGIN}/`);
    }
    // i18nVersion in deps so the description re-renders when the lazy en/sv
    // dictionary arrives — otherwise non-FI first paint keeps the FI fallback.
  }, [selected, lang, i18nVersion]);

  // Dynamic HTML lang attribute for SEO
  useEffect(() => {
    document.documentElement.lang = lang;
    // PO-2: the skip-link (the first focusable element, outside #root) is hardcoded
    // Finnish in index.html; localize its text + lang so EN/SV SR users don't hear
    // the Finnish phrase in a Finnish voice on every page's first focus stop.
    const skip = document.querySelector<HTMLAnchorElement>('a.skip-link');
    if (skip) {
      skip.textContent = t('aria.skip_to_content');
      skip.lang = lang;
    }
  }, [lang, i18nVersion]);

  // CF-3: re-collapse the shortlist tray to its compact chip on each new selection.
  useEffect(() => { setShortlistExpanded(false); }, [selected?.pno]);

  // ARIA: announce layer changes (skip initial mount to avoid spurious announcement)
  const layerMountedRef = useRef(false);
  useEffect(() => {
    if (!layerMountedRef.current) {
      layerMountedRef.current = true;
      return;
    }
    const layer = getLayerById(activeLayer);
    setAriaAnnouncement(`${t('aria.layer_changed')} ${t(layer.labelKey)}`);
  }, [activeLayer]);

  // QW-1: Show onboarding tour on first visit, after data has loaded.
  // Skip when the user deep-linked to a specific neighborhood — they're here
  // for that area, not for a chrome walkthrough. Also skip under browser
  // automation (Playwright/WebDriver) so e2e tests aren't blocked by the
  // tour's click-capturing overlay. Manual launch via Settings still works.
  // QW-7: Also skip in embed mode — the chrome the tour points at isn't visible.
  useEffect(() => {
    if (IS_EMBED) return;
    // O6: the welcome step is anchorless and the tour (z-[100]) renders above the
    // loading overlay, so start it immediately on a first visit instead of gating
    // the whole walkthrough behind the heaviest download. The anchored steps resolve
    // their targets lazily (rAF retry) — by the time a first-timer reads the welcome
    // and clicks Next, the data has loaded and the chrome is interactive.
    // O5: skip the generic walkthrough whenever the visitor arrived via a shared/
    // configured link — not just a deep-linked pno. A link carrying a filter,
    // comparison, shortlist, wizard profile, drawn area, custom weights, isochrone,
    // reference or viewport was meant to present that content, not an orientation
    // tour over it.
    //
    // ON-1: `city` and `layer` are deliberately NOT in that list. The largest cold
    // cohort arrives from Google on one of the ~9,000 prerendered pages and enters
    // through a generic "open this on the map" CTA (/?city=tampere&layer=quality_index,
    // built in scripts/prerender-hubs.mjs). That is not a personal, configured link —
    // it is the front door, and treating it as one dropped exactly the visitors who
    // most need orienting into an unfamiliar choropleth with a header of unlabeled
    // icon menus and a 76-layer selector. A pno deep link still bails: those visitors
    // came for one specific area.
    const u = initialUrl;
    const hasConfiguredState =
      !!u.pno ||
      u.compare.length > 0 ||
      u.filters.length > 0 ||
      u.shortlist.length > 0 ||
      !!u.weights ||
      !!u.isochrone ||
      !!u.draw ||
      !!u.wizardProfile ||
      !!u.simWeights ||
      !!u.ref ||
      !!u.affordability ||
      !!u.viewport;
    if (hasConfiguredState) return;
    if (typeof navigator !== 'undefined' && navigator.webdriver) return;
    try {
      if (localStorage.getItem('naapurustot-onboarding-seen')) return;
    } catch { /* localStorage unavailable */ }
    setShowTour(true);
    // Run once on mount: the start condition no longer depends on load state.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initialUrl is a stable mount-time snapshot, read once
  }, []);

  const handleCloseTour = useCallback(() => {
    try { localStorage.setItem('naapurustot-onboarding-seen', '1'); } catch { /* unavailable */ }
    setShowTour(false);
  }, []);

  const handleShowTour = useCallback(() => {
    setShowTour(true);
  }, []);

  // QW-2: open the keyboard shortcuts overlay from Settings.
  const handleShowShortcuts = useCallback(() => {
    setShowShortcuts(true);
  }, []);

  // QW-7: build the iframe embed snippet for the current map state. X1: exposed as
  // a getter so SettingsDropdown can reveal it for a manual select-all copy fallback.
  const worldAreas = !isWorld || HOME_ONLY ? undefined : worldRegions ? 'regions' as const : 'countries' as const;
  const getEmbedSnippet = useCallback((): string => buildEmbedSnippet({
    pno: selected?.pno ?? null,
    layer: activeLayer,
    city: regionParam,
    compare: pinnedPnos,
    scope: comparisonScope,
    areas: worldAreas,
    year: timeYear,
    colorblind,
    lang,
  }), [selected?.pno, activeLayer, regionParam, pinnedPnos, comparisonScope, worldAreas, timeYear, colorblind, lang]);

  // CF-1: build a shareable link to the exact configured view — selection, layer,
  // comparison, scope, year, filters, custom weights, isochrone and shortlist are
  // already kept in window.location by useSyncUrlState; here we additionally bake in
  // the current map camera (viewport) so the link reproduces the pan/zoom.
  // X1/X3: exposed as a getter so both the header Share control and SettingsDropdown's
  // manual-copy fallback can read the exact same URL.
  // X4: when an area is selected, share its localized profile URL instead — that
  // route already has correct, prerendered, per-area OG/Twitter cards (generated by
  // scripts/prerender.mjs), so deep links unfurl as the right area/metric/language
  // card. The path shape mirrors NeighborhoodProfilePage's canonicalByLang map
  // (src/pages/NeighborhoodProfilePage.tsx:238-242). With nothing selected we keep
  // the existing root viewport-share URL (which still serves generic root OG).
  const getShareUrl = useCallback((): string => {
    if (selected && !selected._isMetroArea) {
      const slug = toSlug(selected.pno, selected.nimi);
      return `${window.location.origin}${PATHS.area[lang]}/${slug}/`;
    }
    // Said outright: without it the reader's own last pick would decide.
    return buildViewportShareUrl(cameraRef.current, worldAreas);
  }, [selected, lang, worldAreas]);

  // QW-7: Copy an iframe embed snippet for the current map state.
  const handleCopyEmbed = useCallback(async (): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(getEmbedSnippet());
      trackEvent('copy-embed', { layer: activeLayer });
      return true;
    } catch {
      return false;
    }
  }, [getEmbedSnippet, activeLayer]);

  const handleCopyShareLink = useCallback(async (): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(getShareUrl());
      trackEvent('copy-share-link', { layer: activeLayer });
      return true;
    } catch {
      return false;
    }
  }, [getShareUrl, activeLayer]);

  // QW-3: from inside an embedded iframe, post the content height so a host page
  // can auto-size the iframe (no-op outside an iframe).
  useEffect(() => {
    if (!IS_EMBED) return;
    postEmbedHeight();
    window.addEventListener('resize', postEmbedHeight);
    return () => window.removeEventListener('resize', postEmbedHeight);
  }, []);

  // IN-6: Reactive offline detection
  useEffect(() => {
    const goOffline = () => setIsOffline(true);
    const goOnline = () => setIsOffline(false);
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, []);

  // QW-4 / QW-2: global keydown — Escape cascade + power-user shortcuts.
  // Uses refs to avoid re-subscribing the listener on every state change
  // (the previous version had a 10-item dependency array that churned constantly).
  // The region-tap prompt, while it still applies: gone once that region is on the map
  // (added, or reached by any other switch path) and outside the modes it can't serve.
  const promptAbroad = HOME_ONLY && !!regionPrompt && regionCountry(regionPrompt) !== HOME_COUNTRY;
  const promptRegion = regionPrompt && !promptAbroad && cityFilter !== 'all' && !displayed.includes(regionPrompt) && !splitMode && !drawMode && !selectMode
    ? regionPrompt : null;
  // In a national view of some countries a tap on another offers the same choice at
  // country level: switch to that country, or show it beside them. On naapurustot.fi the
  // other country is on the other site, from any view.
  const promptCountry = regionPrompt && (promptAbroad || (cityFilter === 'all' && countryScope && !countryScope.includes(regionCountry(regionPrompt))))
    && !splitMode && !drawMode && !selectMode
    ? regionCountry(regionPrompt) : null;
  const promptOpen = promptRegion ?? promptCountry;
  // Narrow touch layouts with no panel open show it in the peek bar's bottom slot (thumb
  // reach, and the top stack would cover the search bar); otherwise the top-centre stack.
  const promptAtBottom = !!promptOpen && usePeekOnTap && !selected;
  const regionPromptEl = promptRegion ? (
    <RegionSwitchPrompt
      region={promptRegion}
      shownCount={displayed.length}
      onSwitch={() => handleRegionSwitch(promptRegion)}
      onAdd={() => handleAddRegion(promptRegion)}
      onClose={() => setRegionPrompt(null)}
    />
  ) : promptCountry ? (
    <RegionSwitchPrompt
      region={promptCountry}
      name={t('city.scope.' + promptCountry)}
      shownCount={dataCountries.length}
      onSwitch={() => handleCountrySwitch(promptCountry)}
      onAdd={promptAbroad ? undefined : () => handleCountrySwitch([...dataCountries, promptCountry].join(','))}
      onClose={() => setRegionPrompt(null)}
    />
  ) : null;
  const escapeStateRef = useRef({ selectMode, drawMode, drawnPolygon, showAssistant, showWizard, showCustomQuality, promptOpen, selected, showFilter, showRanking, showRegionRanking, splitMode });
  escapeStateRef.current = { selectMode, drawMode, drawnPolygon, showAssistant, showWizard, showCustomQuality, promptOpen, selected, showFilter, showRanking, showRegionRanking, splitMode };
  const escapeActionsRef = useRef({ deselect, handleClearDraw });
  escapeActionsRef.current = { deselect, handleClearDraw };
  // QW-2: shortcut state + actions, read at keypress time to keep the listener stable.
  const shortcutsRef = useRef({ showShortcuts, showAuth, toggleFilter, toggleRanking, handleOpenWizard, handleToggleCustomQuality, handleToggleSplitMode, handleUseLocation, select });
  shortcutsRef.current = { showShortcuts, showAuth, toggleFilter, toggleRanking, handleOpenWizard, handleToggleCustomQuality, handleToggleSplitMode, handleUseLocation, select };
  const filterMatchPnosRef = useRef(filterMatchPnos);
  filterMatchPnosRef.current = filterMatchPnos;
  useEffect(() => {
    // [ / ] step through the current filter-match results (no-op when filter inactive).
    const stepResults = (dir: number) => {
      const matches = [...filterMatchPnosRef.current];
      if (matches.length === 0) return;
      const cur = selectedRef.current ? matches.indexOf(selectedRef.current.pno) : -1;
      let next = cur + dir;
      if (next < 0) next = matches.length - 1;
      if (next >= matches.length) next = 0;
      const feat = pnoFeatureMapRef.current.get(matches[next]);
      if (feat?.properties) {
        shortcutsRef.current.select(feat.properties as NeighborhoodProperties);
        setFlyTarget({ center: getFeatureCenter(feat) });
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      const sc = shortcutsRef.current;
      if (e.key === 'Escape') {
        const s = escapeStateRef.current;
        const a = escapeActionsRef.current;
        if (sc.showShortcuts) { setShowShortcuts(false); return; }
        if (s.selectMode) { setSelectMode(false); setSelectedAreaPnos([]); return; }
        if (s.drawMode) { setDrawMode(false); setDrawVertices([]); drawVerticesRef.current = []; return; }
        if (s.drawnPolygon) { a.handleClearDraw(); return; }
        if (s.showAssistant) { setShowAssistant(false); return; }
        if (s.showWizard) { setShowWizard(false); return; }
        if (s.showCustomQuality) { setShowCustomQuality(false); return; }
        if (s.promptOpen) { setRegionPrompt(null); return; }
        if (s.selected) { a.deselect(); return; }
        if (s.showFilter) { setShowFilter(false); return; }
        if (s.showRanking) { setShowRanking(false); return; }
        // MO-2: the region-comparison table covers most of the map but ignored
        // Escape entirely — its only exit was a 28 px × icon. Mirrors this key's
        // position in the back-gesture cascade.
        if (s.showRegionRanking) { setShowRegionRanking(false); return; }
        if (s.splitMode) { setSplitMode(false); return; } // MO-3: Escape leaves Compare layers
        return;
      }

      // Power-user shortcuts: ignore while typing in a field or holding a chord modifier.
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      // AY-2: SELECT belongs here. The desktop region picker is a native <select>
      // with ~70 options, so the natural way to reach "Salon seutukunta" is to Tab
      // to it and type the first letters — and keydown bubbles to this window
      // listener. Typing to find a region was firing s (split view), l (login),
      // g (geolocate), c (quality weights), f/r/w (filter/ranking/wizard).
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      // AY-7 (WCAG 2.1.4): single-key shortcuts are off when the user disabled them.
      // The Escape cascade above is unaffected (it returns before reaching here).
      if (!shortcutsEnabledRef.current) return;

      if (e.key === '?') { e.preventDefault(); setShowShortcuts((v) => !v); return; }
      // Remaining shortcuts shouldn't fire behind the auth modal.
      if (sc.showAuth) return;

      switch (e.key) {
        case '/':
          e.preventDefault();
          (document.querySelector('input[role="combobox"]') as HTMLInputElement | null)?.focus();
          break;
        case '[': stepResults(-1); break;
        case ']': stepResults(1); break;
        default:
          switch (e.key.toLowerCase()) {
            case 'f': sc.toggleFilter(); break;
            case 'r': sc.toggleRanking(); break;
            case 'w': sc.handleOpenWizard(); break;
            case 'c': sc.handleToggleCustomQuality(); break;
            case 's': sc.handleToggleSplitMode(); break;
            case 'g': sc.handleUseLocation(); break;
            case 'l': setShowAuth(true); break;
            default: return;
          }
      }
      // A handled shortcut dismisses the help overlay so it feels responsive.
      setShowShortcuts(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // CF-5: Back-gesture dismissal of mobile overlays. Any back-dismissable surface
  // open ⇒ arm a history sentinel so Android Back / iOS edge-swipe closes the
  // topmost surface instead of leaving the site. Mirrors the Escape cascade order,
  // with the auth modal (its own document-Escape listener) at the very top.
  const anyOverlayOpen =
    showAuth || showShortcuts || selectMode || drawMode || !!drawnPolygon ||
    showWizard || showCustomQuality || showScatter || !!promptOpen || !!selected || !!peek ||
    pinned.length > 0 || showFilter || showRanking || showRegionRanking || splitMode;
  useBackGesture(anyOverlayOpen, () => {
    if (showAuth) { setShowAuth(false); return; }
    if (showShortcuts) { setShowShortcuts(false); return; }
    if (selectMode) { setSelectMode(false); setSelectedAreaPnos([]); return; }
    if (drawMode) { setDrawMode(false); setDrawVertices([]); drawVerticesRef.current = []; return; }
    if (drawnPolygon) { handleClearDraw(); return; }
    if (showWizard) { setShowWizard(false); return; }
    if (showCustomQuality) { setShowCustomQuality(false); return; }
    // PO-1: CorrelationExplorer is a z-40 full-screen modal that can cover the
    // selected panel, so close it before `selected`.
    if (showScatter) { setShowScatter(false); return; }
    if (promptOpen) { setRegionPrompt(null); return; }
    if (selected) { deselect(); return; }
    // PO-1: the mobile peek strip (z-30) and the compare tray (z-20, ComparisonPanel)
    // are back-dismissable surfaces too — without these, Back exits the site while they
    // show. Both render only when !selected, so they sit just below `selected`; peek is
    // above the tray, and clearPinned mirrors the tray's own onClear.
    if (peek) { setPeek(null); return; }
    if (pinned.length) { clearPinned(); return; }
    if (showFilter) { setShowFilter(false); return; }
    if (showRanking) { setShowRanking(false); return; }
    if (showRegionRanking) { setShowRegionRanking(false); return; } // PO-1: region ranking table
    if (splitMode) { setSplitMode(false); return; } // MO-3: Android Back leaves Compare layers
  });

  // C6: any transient state worth a one-tap reset. Drives the "Clear all" chip.
  // Work the user built up, not a lone selection: the area panel has its own close
  // button, and a loud "Clear all" after a single click read as if something needed
  // undoing — while its reset also jumps a region view back to all of Finland.
  const isDirty =
    pinned.length > 0 ||
    !!drawnPolygon ||
    filters.length > 0 ||
    wizardResultPnos.length > 0 ||
    comparisonScope !== 'all';

  // O3's "click an area" hint is for someone who has not engaged yet: once there is
  // state to clear, they have, and on desktop the hint sat directly over "Clear all".
  const showAreaHint = !effectiveLoading && mapPainted && !selected && !peek && !promptAtBottom && !splitMode && !drawMode && !showTour && !areaHintDismissed && !isDirty;

  // E9: surface a failed locale dictionary fetch (re-render via useI18nVersion above).
  const localeLoadError = getLocaleLoadError();

  return (
    // AY-1: the layout root is a plain div again. It used to carry id="main"
    // tabIndex={-1} — the target of index.html's "Siirry sisältöön" skip link —
    // but it *is* the whole app, header included, so activating the link focused
    // the very wrapper the user was trying to skip past and the next Tab landed on
    // the header controls. The <main> landmark now starts after </header> below.
    <div className="h-dvh w-screen overflow-hidden relative" data-testid="app-root" data-loaded={!effectiveLoading} aria-busy={effectiveLoading}>
      {/* A1: screen-reader entry point — names the map and points to the keyboard-accessible selection paths (search combobox + ranking table). */}
      <p className="sr-only">{t('aria.map_instructions')}</p>
      {/* Map — QW-4: Conditional split view */}
      <ErrorBoundary>
        {splitMode ? (
          <Suspense fallback={<ModalFallback />}>
            <SplitMapView
              data={filteredData}
              dataCountries={dataCountries}
              leftLayer={activeLayer}
              rightLayer={secondaryLayer}
              leftLayerConfig={effectiveLayer}
              rightLayerConfig={effectiveSecondaryLayer}
              onLeftLayerChange={setActiveLayer}
              onRightLayerChange={setSecondaryLayer}
              colorblind={colorblind}
              fillOpacity={fillOpacity}
              selectedPno={selected?.pno ?? null}
              leftGridData={gridData}
              rightGridData={secondaryGridData}
              leftGridLoading={gridLoading && hasGridData(activeLayer)}
              rightGridLoading={secondaryGridLoading && hasGridData(secondaryLayer)}
              metroAverages={cityAverages}
              regionAverages={regionAverages}
              onSelectNeighborhood={handleClick}
            />
          </Suspense>
        ) : (
          // #3 perf: fallback={null} — the App shell (header/search/selectors/legend)
          // renders around this while the maplibre chunk loads, and the cold-load overlay
          // (below, z-50) already covers the map area during the initial data fetch, so the
          // brief empty map slot is never seen on first paint. This is what lets the shell
          // become interactive before ~1 MB of maplibre has parsed.
          <Suspense fallback={null}>
          <Map
            data={filteredData}
            activeLayer={activeLayer}
            onHover={handleHover}
            onClick={handleClick}
            flyTo={flyTarget}
            selectedPno={selected?.pno ?? null}
            pinnedPnos={pinnedPnos}
            filterActive={showFilter && filters.length > 0}
            filterMatchPnos={filterMatchPnos}
            qualityVersion={qualityVersion}
            colorblind={colorblind}
            wizardHighlightPnos={wizardResultPnos}
            fillOpacity={fillOpacity}
            gridData={gridData}
            drawMode={drawMode}
            onDrawClick={handleDrawClick}
            onDrawDoubleClick={handleDrawDoubleClick}
            drawVertices={drawVertices}
            drawnPolygon={drawnPolygon}
            drawnAreaPnos={drawnAreaPnos}
            selectMode={selectMode}
            selectedAreaPnos={selectedAreaPnos}
            onSelectAreaClick={handleSelectAreaClick}
            layerConfig={effectiveLayer}
            isochrone={isochronePolygon}
            planningData={planningOverlay}
            onMoveEnd={handleMapMoveEnd}
            onReady={handleMapReady}
            onRegionClick={(cityFilter === 'all' && !countryScope) || IS_EMBED ? undefined : handleRegionClick}
            countries={wholeCountries ? 'none' : cityFilter === 'all' ? countryScope : null}
            dataCountries={dataCountries}
          />
          </Suspense>
        )}
      </ErrorBoundary>

      {/* C1: cold first load — full-screen wordmark overlay (nothing behind it yet).
          LO-1: also held until the map reports it has drawn the choropleth, so the
          overlay never lifts onto a blank page. LO-2: `pointer-events-none` — this
          was a plain div that swallowed clicks on the header, search bar and layer
          FAB behind it for however long the load took. */}
      {coldOverlayVisible && (
        <div data-testid="loading-overlay" role="status" aria-live="polite" className="absolute inset-0 z-50 flex items-center justify-center bg-white/80 dark:bg-surface-950/80 backdrop-blur-sm pointer-events-none">
          <div className="text-center space-y-4">
            {/* Shimmer placeholder blocks */}
            <div className="flex flex-col items-center gap-3">
              <div className="w-48 h-5 rounded-md bg-surface-200 dark:bg-surface-700 animate-pulse" />
              <div className="w-32 h-3 rounded-md bg-surface-200 dark:bg-surface-700 animate-pulse" />
              <div className="w-10 h-10 rounded-full bg-surface-200 dark:bg-surface-700 animate-pulse mt-2" />
            </div>
            <h1 className="text-xl font-display font-bold text-surface-900 dark:text-white"><Wordmark /></h1>
            <p className="text-surface-500 dark:text-surface-400 text-sm">{t(cityFilter === 'all' ? 'loading.nationwide' : 'loading.title')}</p>
            {/* LO-2: a stalled fetch never rejects, so no banner ever fires. After the
                grace period, say so and offer the retry the overlay already had access
                to but never exposed. */}
            {loadStalled && (
              <div className="pointer-events-auto space-y-2" data-testid="loading-stalled">
                <p className="text-surface-600 dark:text-surface-300 text-sm max-w-xs mx-auto leading-snug">{t('loading.slow')}</p>
                <button
                  onClick={effectiveRetry}
                  className="px-3 py-2 min-h-[44px] md:min-h-0 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold transition-colors"
                >
                  {t('error.retry')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* C1: subsequent region/scope switches — slim, non-blocking progress bar
          just below the header. The previous map stays visible and all chrome
          (search, settings, tools, city selector) stays interactive. */}
      {(effectiveLoading || fullNationalPending || addsInFlight > 0) && firstLoadDone && (
        <div
          data-testid="loading-progress"
          className="absolute top-12 left-0 right-0 z-40 pointer-events-none"
          role="status"
          aria-label={t(cityFilter === 'all' ? 'loading.nationwide' : 'loading.title')}
        >
          <div className="h-0.5 w-full overflow-hidden bg-brand-500/20">
            <div className="loading-bar-indeterminate h-full bg-brand-500" />
          </div>
        </div>
      )}

      {/* E4: the data-load ErrorBanner now lives in the shared top-center
          notification stack near the other notices (below), so they can't overlap. */}

      {/* QW-7: Header is hidden in embed mode so the map renders edge-to-edge. */}
      {!IS_EMBED && (
      // Three columns, 1fr | auto | 1fr: the wordmark sits at the true centre while both
      // control groups fit beside it, and is pushed aside (then truncated) rather than
      // painted over when they do not. Absolute centring overlapped the right group on
      // every phone width (320–414 px) and on 768 px tablets. Mobile drops the group
      // gaps and most of the side padding — the 44 px tap boxes already space the icons.
      <header onPointerDownCapture={() => setRegionPrompt(null)} className="absolute top-0 left-0 right-0 z-20 h-12 grid grid-cols-[1fr_auto_1fr] items-center gap-x-1 md:gap-x-3 px-1 md:px-4 bg-white/80 dark:bg-surface-950/80 backdrop-blur-md border-b border-surface-200/50 dark:border-white/10">
        {/* Left: settings & tools */}
        <div className="flex items-center md:gap-2 justify-self-start">
          <SettingsDropdown
            colorblind={colorblind}
            onColorblindChange={handleColorblindChange}
            qualityScale={qualityScale}
            onQualityScaleChange={handleQualityScaleChange}
            lang={lang}
            onLangChange={handleLangChange}
            fillOpacity={fillOpacity}
            onFillOpacityChange={handleFillOpacityChange}
            onShowTour={handleShowTour}
            onShowShortcuts={handleShowShortcuts}
            onCopyEmbed={handleCopyEmbed}
            onCopyShareLink={handleCopyShareLink}
            getShareUrl={getShareUrl}
            getEmbedSnippet={getEmbedSnippet}
            onFeedback={openFeedback}
          />
          <ToolsDropdown
            showFilter={showFilter}
            showRanking={showRanking}
            onToggleFilter={toggleFilter}
            onToggleRanking={toggleRanking}
            onOpenWizard={handleOpenWizard}
            onOpenAssistant={handleOpenAssistant}
            assistAvailable={assistAvailable}
            onAssistProbe={probeAssist}
            wizardHighlightActive={wizardResultPnos.length > 0}
            onClearWizardHighlight={handleClearWizardHighlight}
            splitMode={splitMode}
            onToggleSplitMode={handleToggleSplitMode}
            drawMode={drawMode}
            hasPolygon={!!drawnPolygon}
            // PO-1: on the all-Finland view the map shows seutukunta outlines whose
            // ids are not postal pnos, so Draw / Select can never capture an area
            // there (data is null and the hull always resolves empty). Hide the dead
            // tools rather than offer a silent no-op — mirrors the ShortlistTray
            // hasGeometry gating. onClearDraw stays so a carried-over polygon clears.
            onToggleDraw={cityFilter === 'all' ? undefined : handleToggleDraw}
            onClearDraw={handleClearDraw}
            selectMode={selectMode}
            onToggleSelectMode={cityFilter === 'all' ? undefined : handleToggleSelectMode}
            onUseLocation={handleUseLocation}
            showScatter={showScatter}
            onToggleScatter={handleToggleScatter}
            showRegionRanking={showRegionRanking}
            onToggleRegionRanking={handleToggleRegionRanking}
            lang={lang}
          />
        </div>

        {/* Center: brand. min-w-0 lets the auto track shrink below the wordmark's
            width, so on the narrowest phones it truncates instead of overlapping. */}
        <div className="min-w-0 flex justify-center">
          <button
            onClick={handleResetView}
            className="min-w-0 max-w-full cursor-pointer bg-transparent border-none"
            title={t('map.reset_view')}
          >
            <h1 className="text-base md:text-lg font-display font-bold text-surface-900 dark:text-white/90 tracking-tight whitespace-nowrap truncate">
              <Wordmark />
            </h1>
          </button>
        </div>

        {/* Right: city selector & auth */}
        <div className="flex items-center md:gap-1.5 justify-self-end">
          {/* EM1: signed-out users get a favorites surface too — the star toggle
              persists to localStorage, so they need somewhere to see saved areas. */}
          {!user && favoriteEntries.length > 0 && (
            <FavoritesButton
              favorites={favoriteEntries}
              onSelectFavorite={handleSelectFavorite}
              onToggleFavorite={toggleFavorite}
              onSignIn={() => setShowAuth(true)}
            />
          )}
          {/* PRO upgrade CTA — shown to everyone who isn't already PRO (logged out or
              in), hidden while the session is still restoring so a returning PRO user
              never flashes "Upgrade". Opens the same modal as the account-menu row. */}
          {!authLoading && !user?.supporter && (
            <button
              onClick={() => setShowSupporter(true)}
              className="flex items-center justify-center gap-1 px-2.5 py-2 rounded-lg text-xs font-semibold transition-all
                         min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0
                         text-brand-700 dark:text-brand-300 bg-brand-500/10 hover:bg-brand-500/20 border border-brand-500/30"
              aria-label={t('supporter.cta.open')}
              title={t('supporter.cta.open')}
            >
              <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904 9 18.75l-.813-2.846a4.5 4.5 0 0 0-3.09-3.09L2.25 12l2.847-.813a4.5 4.5 0 0 0 3.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 0 0 3.09 3.09L15.75 12l-2.847.813a4.5 4.5 0 0 0-3.09 3.09Z" />
              </svg>
              {/* lg, not md: with the label, the right group alone is ~410 px and a
                  768 px tablet header could not fit the wordmark between the groups. */}
              <span className="hidden lg:inline">{t('supporter.cta.open')}</span>
            </button>
          )}
          {user ? (
            <UserMenu user={user} onLogout={handleLogout} favorites={favoriteEntries} onSelectFavorite={handleSelectFavorite} onToggleFavorite={toggleFavorite} onExportData={exportData} onDeleteAccount={handleDeleteAccount} onReLogin={handleReLogin} onUpdateEmail={updateEmail} onChangePassword={changePassword} onOpenSupporter={() => setShowSupporter(true)} />
          ) : authLoading ? (
            // L7: while restoring a returning user's session, show a placeholder
            // instead of the Sign-in button to avoid a flash of "Sign in".
            <div
              aria-hidden="true"
              className="min-w-[44px] min-h-[44px] md:min-w-[64px] md:min-h-[36px] rounded-lg bg-surface-200 dark:bg-surface-700 animate-pulse"
            />
          ) : (
            <button
              data-tour-id="auth"
              onClick={() => setShowAuth(true)}
              className="flex px-2.5 py-2 rounded-lg text-xs font-semibold transition-all items-center justify-center
                         min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0
                         text-surface-600 dark:text-white/70 hover:text-surface-900 dark:hover:text-white hover:bg-surface-100 dark:hover:bg-white/10 border border-transparent"
              aria-label={t('auth.login')}
              title={t('auth.login')}
            >
              {/* Mobile: user icon only */}
              <svg className="w-4 h-4 md:hidden" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
              </svg>
              {/* Desktop: text only */}
              <span className="hidden md:inline">{t('auth.login')}</span>
            </button>
          )}
          <CitySelector value={cityFilter} countries={countryScope} onChange={handleCityChange} onScope={handleScope} lang={lang} displayed={displayed} onAdd={cityFilter === 'all' ? undefined : handleAddRegion} />
        </div>
      </header>
      )}

      {/* AY-1: the real main landmark, and the skip link's target. It starts here —
          after </header> — so "Siirry sisältöön" actually skips the header controls
          it was supposed to bypass, and screen-reader users finally have a main
          landmark to jump to (there were zero <main> elements in this file). All
          children are absolutely/fixed-positioned, so this wrapper adds no box of
          its own and the layout is unchanged. */}
      <main id="main" tabIndex={-1} className="focus:outline-none">

      {/* Search bar (hidden in embed mode) */}
      {/* MO-1: suppress the global search while the split-compare view is open — it
          renders directly over the left pane's layer picker (and is meaningless there). */}
      {!IS_EMBED && !splitMode && (
        <div className="absolute top-[3.5rem] left-3 md:left-4 z-10 w-52 md:w-72 pointer-events-none">
        <div data-tour-id="search" className="pointer-events-auto">
          <SearchBar
            data={data}
            searchData={searchData}
            searchDataFailed={searchIndexFailed}
            onRetrySearchData={retrySearchIndex}
            onSelect={handleSearch}
            recent={recent}
            onClearRecent={clearRecent}
            lang={lang}
            homePno={referencePno}
            homeName={referenceName}
            onSetHome={handleSetReference}
          />
          {/* The filter / ranking panels open over this column (top-28): hide the chips
              rather than leave a sliver of them poking out above the panel. */}
          {!isWorld && !showFilter && !showRanking && !showRegionRanking && (
            <>
              {onMap.length > 1 && <RegionChips regions={onMap} onRemove={cityFilter === 'all' ? handleRemoveCountry : handleRemoveRegion} />}
              {cityFilter !== 'all' && <BackToScope
                name={scopeName(backScope)}
                onBack={() => handleScope(backScope)}
              />}
            </>
          )}
        </div>
        {/* CF-2: kaavat & hankkeet overlay toggle (desktop; mobile folds it into the Layers
            sheet) — region scope only (the overlay is per-region), hidden behind the open
            area panel. In flow under the search column, so wrapped region chips or the home
            chip push it down instead of painting over it (mt-2.5 keeps the single-region
            position at 6.75rem). */}
        {!selected && cityFilter !== 'all' && regionHasPlanningGeometry(cityFilter) && (
          <div className="hidden md:block mt-2.5 md:w-64 pointer-events-auto">
            <PlanningControls enabled={planningEnabled} region={cityFilter} onToggle={handlePlanningToggle} loading={planningLoading} error={planningError} onRetry={handlePlanningRetry} />
          </div>
        )}
        </div>
      )}

      {/* Comparison scope toggle — mobile only (desktop rendered inside LayerSelector via headerSlot).
          DT-4: hidden in embed mode and on the all-Finland view (no sub-region to compare within). */}
      {/* The hint stacks UNDER the button: beside it, it ran into the search column
          (w-52) on phones up to ~390px wide. */}
      {!IS_EMBED && (cityFilter !== 'all' || scopeOptions || areaSizeSwitch) && (
        <div className="absolute top-[3.5rem] right-3 z-10 md:hidden flex flex-col items-end gap-1.5">
          {!isWorld && <ComparisonScopeToggle
            scope={comparisonScope}
            onChange={handleScopeChange}
            disabled={false}
            multi={multiRegion}
            country={viewCountry}
            options={scopeOptions}
          />}
          {/* A row lower on a phone: the way back to the country sits beside it. */}
          {areaSizeSwitch && <div className={isWorld ? '' : 'mt-14'}>{areaSizeSwitch}</div>}
          {comparisonScope !== 'all' && (
            <div className="px-2.5 py-1 rounded-lg bg-amber-500/90 text-white text-[10px] font-semibold backdrop-blur-sm">
              {scopeLabel(comparisonScope, viewCountry, multiRegion)}
            </div>
          )}
        </div>
      )}

      {/* Ranking table */}
      {showRanking && (
        <ErrorBoundary>
          <Suspense fallback={<PanelSkeleton />}>
            <RankingTable
              data={filteredData}
              activeLayer={activeLayer}
              layerConfig={effectiveLayer}
              onSelect={handleSearch}
              onClose={handleCloseRanking}
              city={regionParam}
              scope={comparisonScope}
              selectedPno={selected?.pno ?? null}
              onHoverArea={setMapHighlight}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Filter panel */}
      {showFilter && (
        <ErrorBoundary>
          <Suspense fallback={<PanelSkeleton />}>
            <FilterPanel
              // All-Finland view ranks the full national set (3,018 postal areas,
              // loaded on demand once a filter is active) rather than the 69 region
              // aggregates that `filteredData` collapses to; let the panel compute its
              // own matches over that set (the parent `filterMatchPnos` is region-scoped
              // for the map highlight). `data` is null until the national load resolves.
              data={cityFilter === 'all' ? data : filteredData}
              filters={filters}
              matchingPnos={cityFilter === 'all' ? undefined : filterMatchPnos}
              onFiltersChange={setFilters}
              onSelect={handleSearch}
              onClose={handleCloseFilter}
              savedPresets={savedPresets}
              onSavePreset={saveFilterPreset}
              onRemovePreset={removeFilterPreset}
              isAggregate={cityFilter === 'all'}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Layer selector — hidden in embed mode so the map is uncluttered. */}
      {!IS_EMBED && (
        <LayerSelector
          activeLayer={activeLayer}
          onLayerChange={setActiveLayer}
          onCustomizeQuality={handleToggleCustomQuality}
          isCustomWeights={customWeights}
          onResetQuality={handleResetQuality}
          headerSlot={layerSelectorHeaderSlot}
          planningSlot={layerSelectorPlanningSlot}
          lang={lang}
          // UX MO-2: hide during the touch peek too — a long peeked area name can
          // reach the bottom-right Layers FAB.
          hidden={!!selected || !!peek || promptAtBottom || splitMode}
          areaOpen={!!selected}
          country={viewCountry}
          countries={dataCountries}
        />
      )}

      {/* O3: persistent, dismissible on-map hint teaching the core "click an area"
          interaction — shown only in the no-selection idle state, gone once an area
          is selected or it's explicitly dismissed (persisted). */}
      {/* LO-1: gated on mapPainted too — this pill told first-timers to tap a map
          that had not been drawn yet. */}
      {/* Desktop only: on phones Legend stacks it above the legend card. */}
      {showAreaHint && (
        <AreaHintPill onDismiss={dismissAreaHint} className="hidden md:flex absolute bottom-8 left-1/2 -translate-x-1/2 z-20" />
      )}

      {/* Region-tap prompt in the peek bar's slot (narrow touch, no panel open). The two
          never show together: opening the prompt clears the peek and vice versa. */}
      {promptAtBottom && (
        <div className="fixed bottom-[calc(1.5rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-30">
          {regionPromptEl}
        </div>
      )}

      {/* M4: lightweight touch "peek" bar — a single tap shows name + active-layer
          value + vs-avg so mobile users can compare areas without opening the full
          sheet each time; "details" opens the panel. Touch/mobile only. */}
      {peek && !selected && (() => {
        const prop = effectiveLayer.property;
        const v = (peek as unknown as Record<string, number | null | undefined>)[prop];
        const avgV = (regionAverages?.[peek.city ?? ''] ?? cityAverages)[prop];
        const delta = (typeof v === 'number' && typeof avgV === 'number') ? v - avgV : null;
        return (
          <div className="fixed md:hidden bottom-[calc(1.5rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-30
                         flex items-center gap-3 px-3 py-2 rounded-xl shadow-2xl backdrop-blur-sm max-w-[92vw]
                         bg-surface-900/95 dark:bg-white/95 text-white dark:text-surface-900" role="status">
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">{peek.nimi || peek.pno}</div>
              {/* MO-1: name the metric. The Legend and the Layers FAB — the only two
                  on-map elements carrying the active layer's name — are both hidden
                  while this bar is up, and many formatters emit a bare number with no
                  unit (`age` is reused for air quality *and* the health index; also
                  gini, score). Without this line the user saw "Kallio / 23.7 ▲ vs.
                  keskiarvo" with nothing on screen saying what 23.7 measures — and the
                  polarity-coloured arrow implied a verdict about an unnamed quantity. */}
              <div className="text-[10px] uppercase tracking-wide opacity-60 truncate">{t(effectiveLayer.labelKey)}</div>
              <div className="text-[11px] opacity-80 flex items-center gap-1 tabular-nums">
                <span>{typeof v === 'number' ? effectiveLayer.format(v) : '—'}</span>
                {delta != null && (
                  // RU-C: color the vs-avg direction by metric polarity (green = better,
                  // red = worse), matching the desktop tooltip. For lower-is-better layers
                  // (unemployment, crime, pollution, …) a ▲ above the average is *worse*,
                  // so a neutral gray arrow was misleading.
                  <span
                    aria-hidden="true"
                    className={
                      delta === 0
                        ? ''
                        : (delta > 0) === (effectiveLayer.higherIsBetter !== false)
                          ? 'text-emerald-400 dark:text-emerald-600'
                          : 'text-rose-400 dark:text-rose-500'
                    }
                  >
                    {delta > 0 ? '▲' : delta < 0 ? '▼' : '＝'} {t('tooltip.vs_avg')}
                  </span>
                )}
              </div>
            </div>
            <button
              onClick={handlePeekDetails}
              className="shrink-0 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-brand-600 text-white hover:bg-brand-700 transition-colors min-h-[44px] md:min-h-0"
            >
              {t('peek.details')}
            </button>
            <button onClick={() => setPeek(null)} aria-label={t('aria.close')} className="shrink-0 flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 text-white/60 dark:text-surface-900/60 hover:text-white dark:hover:text-surface-900">
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </div>
        );
      })()}

      {/* Legend — repositioned for mobile (MO2: suppressed on mobile when an area panel covers it;
          UX MO-2: also during the touch peek — the peek bar paints over the same bottom band) */}
      <Legend layerId={activeLayer} colorblind={colorblind} layerConfig={effectiveLayer} lang={lang} gridLoading={gridLoading && hasGridData(activeLayer)} gridError={gridError && hasGridData(activeLayer)} hidden={!!selected || !!peek || promptAtBottom} neighbourEstimate={showsEstimates} gridFilterInactive={gridCellsVisible && ((showFilter && filters.length > 0) || wizardResultPnos.length > 0)} gridActive={gridCellsVisible} areaHint={showAreaHint} onDismissAreaHint={dismissAreaHint} country={viewCountry} countries={dataCountries} comparison={!HOME_ONLY ? scopeLabel(comparisonScope, viewCountry, multiRegion) : undefined} onResetQuality={customWeights ? handleResetQuality : undefined} />

      {/* PO-2: Time slider / historical playback (only when a time-series metric is active) */}
      {!IS_EMBED && timeYear != null && availableYears.length > 1 && (
        <Suspense fallback={null}>
          <TimeSlider
            years={availableYears}
            currentYear={timeYear}
            onYearChange={handleScrubYear}
            playing={timePlaying}
            onTogglePlay={handleToggleTimePlay}
            hidden={!!selected || promptAtBottom}
          />
        </Suspense>
      )}

      {/* Tooltip — hidden on touch devices via CSS.
           Reads from external store so mouse-move doesn't re-render App. */}
      <TooltipOverlay
        effectiveLayer={effectiveLayer}
        metroAverage={(comparisonScope === 'region' ? cityAverages : metroAverages)[effectiveLayer.property]}
        regionAverages={regionAverages}
      />

      {/* Custom quality sliders panel */}
      {showCustomQuality && (
        <ErrorBoundary>
          <Suspense fallback={<PanelSkeleton />}>
            <CustomQualityPanel
              weights={qualityWeights}
              onChange={handleQualityWeightsChange}
              onClose={handleCloseCustomQuality}
            />
          </Suspense>
        </ErrorBoundary>
      )}


      {/* Neighborhood detail panel */}
      {selected && (
        <ErrorBoundary>
          <Suspense fallback={<PanelSkeleton />}>
          <NeighborhoodPanel
            data={selected}
            metroAverages={effectiveBaseline}
            onClose={deselect}
            onPin={pin}
            onUnpin={unpin}
            isPinned={isPinned}
            pinCount={pinned.length}
            onCustomize={handleToggleCustomQuality}
            isCustomWeights={customWeights}
            qualityWeights={customWeights ? qualityWeights : undefined}
            allFeatures={allFeatures}
            activeLayer={activeLayer}
            timeYear={timeYear != null && timeHistoryProp && timeYear !== latestYear ? timeYear : null}
            onFlyTo={handleFlyTo}
            isFavorite={isFavorite(selected.pno)}
            onToggleFavorite={handleToggleFavorite}
            isInShortlist={isInShortlist(selected.pno)}
            onToggleShortlist={handleToggleShortlist}
            referencePno={referencePno}
            referenceName={referenceName}
            onSetReference={handleSetReference}
            regionName={selectedRegionName}
            scopeRegionName={scopeRegionName}
            wizardProfile={wizardProfile}
            onOpenWizard={handleOpenWizard}
            qualityScope={comparisonScope}
            qualityScopeMulti={multiRegion}
            onExploreCity={handleExploreCity}
            userId={user?.id ?? null}
            isochroneEnabled={ISOCHRONE_ENABLED}
            isochroneMode={isochroneMode}
            isochroneBudget={isochroneBudget}
            isochroneLoading={isochroneLoading}
            isochroneError={isochroneError}
            isochroneActive={isochronePolygon != null}
            onIsochroneChange={handleIsochroneChange}
            onIsochroneClear={handleIsochroneClear}
            similarityWeights={similarityWeights}
            onSimilarityWeightChange={setSimilarityWeight}
            onSimilarityToggle={toggleSimilarityMetric}
            addressPin={addressPin && addressPin.pno === selected.pno ? addressPin : null}
          />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* CF-3: Correlation / scatter explorer */}
      {showScatter && (
        <ErrorBoundary>
          <Suspense fallback={<PanelSkeleton />}>
            <CorrelationExplorer
              data={filteredData}
              onSelect={handleSearch}
              onClose={() => setShowScatter(false)}
              qualityWeights={qualityWeights}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* CF-4: Region comparison & ranking */}
      {showRegionRanking && (
        <ErrorBoundary>
          <Suspense fallback={<PanelSkeleton />}>
            <RegionRankingTable
              activeLayer={activeLayer}
              layerConfig={getLayerById(activeLayer)}
              onSelectRegion={handleExploreCity}
              onClose={() => setShowRegionRanking(false)}
              qualityWeights={qualityWeights}
              ownCountry={comparisonScope === 'country'}
              selectedRegion={selected?.city ?? null}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* AS-1: AI housing assistant */}
      {showAssistant && (
        <ErrorBoundary>
          <Suspense fallback={null}>
            <AssistantPanel
              lang={lang}
              userId={user?.id ?? null}
              openArea={selected?.pno ?? null}
              onSelect={handleSearch}
              onNeedLogin={() => setShowAuth(true)}
              onUpgrade={() => setShowSupporter(true)}
              onClose={handleCloseAssistant}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Neighborhood wizard */}
      {showWizard && (
        <ErrorBoundary>
          <Suspense fallback={<PanelSkeleton />}>
            <NeighborhoodWizard
              data={filteredData}
              onSelect={handleSearch}
              onClose={handleCloseWizard}
              onShowOnMap={handleWizardShowOnMap}
              initialAnswers={wizardProfile}
              onSaveProfile={handleSaveWizardProfile}
              onApplyToMap={handleApplyWizardToMap}
              affordability={affordabilityState}
              qualityWeights={qualityWeights}
              cityFilter={cityFilter}
              onAddToShortlist={mergeIntoShortlist}
              onToggleShortlist={toggleShortlist}
              isInShortlist={isInShortlist}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* QW-2 / CF-3: shortlist tray. On the idle home view it shows in full. While a
          panel is open (an area selected or a comparison running) it collapses to a
          compact count chip (desktop only — mobile reaches the shortlist via the
          bottom-sheet header buttons) so the flagship synced feature stays reachable
          during the very compare workflow it exists for. */}
      {/* The `data &&` guard was dropped so the tray also shows on the default
          all-Finland view (skipAllFetch → data is null there), where returning users,
          ?sl= link recipients, and wizard "add all" land — otherwise the flagship synced
          shortlist was invisible on its highest-traffic surface. */}
      {!IS_EMBED && !showTour && !promptAtBottom && shortlist.length > 0 && (() => {
        const idle = !selected && pinned.length === 0;
        // Geometry/props live only in a loaded region set (pnoFeatureMap); the default
        // all-Finland view is geometry-stripped, so Compare (pins loaded features) and the
        // GeoJSON/CSV/PDF/image exports would silently no-op. Hide them there rather than
        // show dead controls — chips, select, share-link, remove and clear all still work.
        const hasGeometry = pnoFeatureMap.size > 0;
        if (idle || shortlistExpanded) {
          return (
            <ShortlistTray
              entries={shortlistEntries}
              onSelect={handleSelectFavorite}
              onRemove={removeFromShortlist}
              onCompare={handleCompareShortlist}
              onClear={clearShortlist}
              featureFor={hasGeometry ? featureFor : undefined}
              canCompare={hasGeometry}
              shareUrl={shortlistShareUrl}
              onCollapse={idle ? undefined : () => setShortlistExpanded(false)}
              propsFor={shortlistPropsFor}
              layerConfig={effectiveLayer}
              wizardProfile={wizardProfile}
              onExpand={() => setShortlistWantsProps(true)}
            />
          );
        }
        return (
          <button
            onClick={() => setShortlistExpanded(true)}
            className="hidden md:flex items-center gap-1.5 fixed bottom-24 left-1/2 -translate-x-1/2 z-10
                       px-3.5 py-1.5 rounded-full text-xs font-semibold
                       bg-white/95 dark:bg-surface-900/95 backdrop-blur-md text-surface-600 dark:text-surface-300
                       border border-surface-200 dark:border-surface-700/40 shadow-lg
                       hover:text-brand-600 dark:hover:text-brand-300 transition-colors"
            title={t('shortlist.title')}
          >
            {t('shortlist.title')} ({shortlist.length})<span aria-hidden>⌃</span>
          </button>
        );
      })()}

      {/* Comparison panel (shows hint at 1 pinned, full panel at 2+). Hidden in embed mode. */}
      {!IS_EMBED && pinned.length >= 1 && (
        <ErrorBoundary>
          <Suspense fallback={null}>
            <ComparisonPanel pinned={pinned} onUnpin={unpin} onClear={clearPinned} reference={referenceProps ?? null} referenceName={referenceName} geometryFor={geometryFor} areaPanelOpen={!!selected} wizardProfile={wizardProfile} />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* CF-6: Area summary panel for drawn polygon */}
      {drawnPolygon && filteredData && (
        <ErrorBoundary>
          <Suspense fallback={<PanelSkeleton />}>
            <AreaSummaryPanel
              polygon={drawnPolygon}
              data={filteredData}
              metroAverages={cityAverages}
              onClose={handleClearDraw}
              selectedPnos={selectedAreaPnos.length > 0 ? selectedAreaPnos : drawnAreaPnos.length > 0 ? drawnAreaPnos : undefined}
              suppressMobile={!!selected}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* CF-6: Draw mode hint with Done button */}
      {drawMode && (
        <div className="absolute bottom-[calc(5rem+env(safe-area-inset-bottom))] md:bottom-8 left-1/2 -translate-x-1/2 z-10 flex items-center gap-3 px-4 py-2 rounded-xl
                       bg-violet-600 text-white text-xs font-medium backdrop-blur-sm shadow-lg">
          <span className="hidden md:inline">{t('draw.hint_desktop')}</span>
          <span className="md:hidden">{t('draw.hint')}</span>
          {drawVertices.length >= 3 && (
            <button
              onClick={handleFinishDraw}
              className="px-3 py-1 rounded-lg bg-white/25 hover:bg-white/40 transition-colors font-semibold text-xs"
            >
              {t('draw.finish')}
            </button>
          )}
        </div>
      )}

      {/* Select areas mode hint with Done button */}
      {selectMode && (
        <div className="absolute bottom-[calc(5rem+env(safe-area-inset-bottom))] md:bottom-8 left-1/2 -translate-x-1/2 z-10 flex items-center gap-3 px-4 py-2 rounded-xl
                       bg-violet-600 text-white text-xs font-medium backdrop-blur-sm shadow-lg">
          <span>{t('draw.select_hint')}</span>
          {selectedAreaPnos.length > 0 && (
            <>
              <span className="px-1.5 py-0.5 rounded-md bg-white/25 tabular-nums">{selectedAreaPnos.length}</span>
              <button
                onClick={handleFinishSelect}
                className="px-3 py-1 rounded-lg bg-white/25 hover:bg-white/40 transition-colors font-semibold text-xs"
              >
                {t('draw.finish')}
              </button>
            </>
          )}
        </div>
      )}


      {/* C6: one-tap "Clear all" reset chip — shown only when transient state is dirty.
          Suppressed while actively drawing/selecting so it doesn't stack on those hint pills. */}
      {isDirty && !drawMode && !selectMode && (
        // MO-4: when the full shortlist tray is showing on mobile (bottom-24, growing
        // upward) lift this chip clear of its footprint so they don't pile up. On phones
        // it sits right-aligned just above the Layers FAB (bottom 2rem + 3.5rem): centred
        // at 5rem it printed over the legend card.
        <div className={`absolute ${shortlist.length > 0 ? 'bottom-[calc(11rem+env(safe-area-inset-bottom))]' : 'bottom-[calc(6rem+env(safe-area-inset-bottom))]'} right-3 md:right-auto md:bottom-8 md:left-1/2 md:-translate-x-1/2 z-10`}>
          <button
            onClick={handleResetView}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-700
                       text-white text-xs font-medium backdrop-blur-sm shadow-lg transition-colors"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
            </svg>
            {t('map.clear_all')}
          </button>
        </div>
      )}

      {/* C10: persistent wizard-results chip — shows the highlighted count with a
          one-tap Clear. Offset above the "Clear all"/draw pills so it doesn't overlap. */}
      {!IS_EMBED && wizardResultPnos.length > 0 && (
        <div className={`absolute ${shortlist.length > 0 ? 'bottom-[calc(14rem+env(safe-area-inset-bottom))]' : 'bottom-[calc(8rem+env(safe-area-inset-bottom))]'} md:bottom-[4.5rem] left-1/2 -translate-x-1/2 z-10 flex items-center gap-2.5 pl-3 pr-2 py-1.5 rounded-xl
                       bg-amber-500/90 text-white text-xs font-medium backdrop-blur-sm shadow-lg`}>
          <span className="whitespace-nowrap">{t('wizard.results')} · <span className="tabular-nums">{wizardResultPnos.length}</span></span>
          <button
            onClick={handleClearWizardHighlight}
            aria-label={t('wizard.clear_highlights')}
            title={t('wizard.clear_highlights')}
            className="p-1 rounded-md hover:bg-white/25 transition-colors"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      )}

      {/* E4: single top-center notification stack. One container positions every
          transient notice and lays them out vertically (priority top→bottom), so
          realistic combinations (offline + region-load error, geolocation prompt +
          locale error) no longer render on top of each other at one coordinate.
          The container is click-through; each notice re-enables pointer events. */}
      <div className="absolute top-12 left-1/2 -translate-x-1/2 z-50 flex flex-col items-center gap-2 w-full max-w-md px-4 pointer-events-none">
        {/* Data-load failure (highest priority) */}
        {effectiveError && <ErrorBanner onRetry={effectiveRetry} />}

        {/* IN-6: Offline indicator. ER-5: announce the state change to screen readers. */}
        {isOffline && (
          <div role="status" aria-live="polite" className="pointer-events-auto px-3 py-1.5 rounded-lg bg-amber-500/90 text-white text-xs font-medium backdrop-blur-sm">
            {t('offline.indicator')}
          </div>
        )}

        {/* QW-3: Geolocation status toast */}
        {geoStatus && (
          <div
            role="status"
            className={`pointer-events-auto px-3 py-1.5 rounded-lg text-white text-xs font-medium backdrop-blur-sm
                       ${geoStatus === 'loading' ? 'bg-brand-700/90' : 'bg-amber-500/90'}`}
          >
            {geoStatus === 'loading'
              ? t('geolocation.using')
              : geoStatus === 'denied'
                ? t('geolocation.denied')
                : geoStatus === 'unavailable'
                  ? t('geolocation.unavailable')
                  : t('geolocation.outside')}
          </div>
        )}

        {/* C4/C7/C8: shared transient toast (scope rescale note, city switch, address-only) */}
        {toast && (
          <div
            role="status"
            className="pointer-events-auto max-w-[90vw] px-3 py-1.5 rounded-lg
                       bg-brand-700/90 text-white text-xs font-medium text-center backdrop-blur-sm shadow-lg"
          >
            {toast.text}
          </div>
        )}

        {!promptAtBottom && regionPromptEl}

        {/* E9: locale dictionary load failure — non-blocking notice with retry + dismiss.
            ER-2: copy comes from the hardcoded trilingual constant (NOT t()), since by
            definition the failed language's dictionary is the one that's unavailable. */}
        {localeLoadError && !localeErrorDismissed && (() => {
        const copy = LOCALE_FAIL_COPY[localeLoadError] ?? LOCALE_FAIL_COPY.fi;
        return (
        <div
          role="status"
          className="pointer-events-auto flex items-center gap-2 px-3 py-1.5 rounded-lg
                     bg-amber-500/90 text-white text-xs font-medium backdrop-blur-sm shadow-lg"
        >
          <span>{copy.msg}</span>
          <button
            onClick={retryLocaleLoad}
            className="px-2 py-0.5 rounded-md bg-white/25 hover:bg-white/40 transition-colors font-semibold"
          >
            {copy.retry}
          </button>
          <button
            onClick={() => setLocaleErrorDismissed(true)}
            aria-label={copy.close}
            title={copy.close}
            className="p-0.5 rounded-md hover:bg-white/25 transition-colors"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        );
        })()}
      </div>

      {/* Footer links (hidden in embed mode). The per-source credit list lives on the
          data sources page (source + licence per layer, which CC BY 4.0 allows to be
          a link) and OSM is credited by the map's attribution control — spelled out
          here it was a run-on line of agency names across the bottom of the map. */}
      {!IS_EMBED && (
        <div className="absolute bottom-2 left-1/2 -translate-x-1/2 z-10 hidden md:block">
          <p className="text-[10px] text-surface-600 dark:text-surface-400">
            {/* CF-9: link to the public data sources & methodology page (lang-aware) */}
            <a
              href={PATHS.sources[lang]}
              className="underline hover:text-brand-600 dark:hover:text-brand-300"
            >
              {t('footer.sources')}
            </a>
            {' · '}
            {/* PO-14: link to the public privacy & data-handling notice (lang-aware) */}
            <a
              href={PATHS.privacy[lang]}
              className="underline hover:text-brand-600 dark:hover:text-brand-300"
            >
              {t('privacy.link')}
            </a>
            {' · '}
            <ContactMenu className="underline hover:text-brand-600 dark:hover:text-brand-300" />
          </p>
        </div>
      )}

      {/* QW-3: Embed watermark — "open full view" deep link carrying the full configured state */}
      {IS_EMBED && (
        <>
        <a
          href={buildFullViewUrl(
            {
              pno: selected?.pno ?? null,
              layer: activeLayer,
              city: regionParam,
              compare: pinnedPnos,
              scope: comparisonScope,
              areas: worldAreas,
              year: timeYear,
              colorblind,
              lang,
            },
            SITE_ORIGIN,
          )}
          target="_top"
          rel="noopener"
          title={t('embed.open_full')}
          aria-label={t('embed.open_full')}
          className="absolute bottom-2 right-2 z-30 px-2.5 py-1 rounded-md text-[11px] font-semibold
                     bg-white/85 dark:bg-surface-900/85 backdrop-blur-sm border border-surface-200/60 dark:border-surface-700/40
                     text-surface-700 dark:text-surface-200 hover:text-brand-600 dark:hover:text-brand-300
                     shadow-md transition-colors"
        >
          <Wordmark />
          <span className="ml-1 opacity-60" aria-hidden="true">↗</span>
        </a>
        {/* DX-4: an embed on a third-party site must still credit the CC BY 4.0 upstream
            publishers — the full footer attribution is stripped in embed mode. */}
        <a
          href={PATHS.sources[lang]}
          target="_top"
          rel="noopener"
          className="absolute bottom-2 left-2 z-30 max-w-[60%] truncate px-2 py-1 rounded-md text-[10px]
                     bg-white/85 dark:bg-surface-900/85 backdrop-blur-sm border border-surface-200/60 dark:border-surface-700/40
                     text-surface-600 dark:text-surface-300 hover:text-brand-600 dark:hover:text-brand-300 shadow-md transition-colors"
        >
          {t('embed.attribution')}
        </a>
        </>
      )}

      {/* Auth modal (hidden in embed mode) */}
      {!IS_EMBED && showFeedback && (
        <ErrorBoundary>
          <Suspense fallback={<ModalFallback />}>
            <FeedbackModal onClose={closeFeedback} />
          </Suspense>
        </ErrorBoundary>
      )}
      {!IS_EMBED && showAuth && (
        <ErrorBoundary>
          <Suspense fallback={<ModalFallback />}>
            <AuthModal
              onClose={() => setShowAuth(false)}
              onLogin={login}
              onSignup={signup}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Supporter (paid tier) modal (hidden in embed mode) */}
      {!IS_EMBED && showSupporter && (
        <ErrorBoundary>
          <Suspense fallback={<ModalFallback />}>
            <SupporterModal
              user={user}
              justSubscribed={supporterSuccess}
              onClose={() => { setShowSupporter(false); setSupporterSuccess(false); }}
              onRefresh={refresh}
              onNeedLogin={() => { setShowSupporter(false); setSupporterSuccess(false); setShowAuth(true); }}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* QW-1: Onboarding tour (hidden in embed mode) */}
      {!IS_EMBED && showTour && (
        <Suspense fallback={null}>
          <OnboardingTour onComplete={handleCloseTour} skipAuthStep={!!user} lang={lang} onLangChange={handleLangChange} onLaunchFinder={handleOpenWizard} chromeReady={firstLoadDone} />
        </Suspense>
      )}

      {/* QW-2: Keyboard shortcuts overlay (hidden in embed mode) */}
      {!IS_EMBED && showShortcuts && (
        <Suspense fallback={<ModalFallback />}>
          <ShortcutsOverlay onClose={() => setShowShortcuts(false)} enabled={shortcutsEnabled} onToggleEnabled={() => setShortcutsEnabled((v) => !v)} />
        </Suspense>
      )}

      {/* ARIA live region for screen readers */}
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {ariaAnnouncement}
      </div>
      </main>
    </div>
  );
};

export default App;
