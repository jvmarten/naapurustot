import React, { useEffect, useRef, useState, lazy, Suspense } from 'react';
import { useParams, useLocation, useNavigate, Link } from 'react-router-dom';
import type { Feature, Polygon, MultiPolygon } from 'geojson';
import { loadNeighborhoodData, loadRegionData } from '../utils/dataLoader';
import { parseSlug, toSlug } from '../utils/slug';
import { computeMetroAverages, type NeighborhoodProperties } from '../utils/metrics';
import type { NeighbourhoodPercentiles } from '../utils/percentileRanks';
import type { RegionId } from '../utils/regions';
import { t, getLang, setLang, loadFiExtra, useI18nVersion, type Lang } from '../utils/i18n';
import { getFeatureCenter } from '../utils/geometryFilter';
import { ContactMenu } from '../components/ContactMenu';
import { LanguagePicker } from '../components/LanguagePicker';
import { JsonLd } from '../components/profile/JsonLd';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { useFavorites } from '../hooks/useFavorites';
import { countryOfId } from '../utils/areaId';

// Its strings are page-only (fi-extra.json), so the chunk waits for them like the other page routes do.
const NeighborhoodPanel = lazy(() => import('../components/NeighborhoodPanel').then((m) => ({ default: m.NeighborhoodPanel })));
const noop = () => {};
const AreaExplorer = lazy(() => Promise.all([import('../components/profile/AreaExplorer'), loadFiExtra()]).then(([m]) => ({ default: m.AreaExplorer })));

/** Render-ready payload embedded in prerendered profile pages (see prerender.mjs). */
interface EmbeddedProfile {
  /** This neighbourhood's fully processed properties (quality_index included). */
  p: NeighborhoodProperties;
  /** Dataset-wide averages, keyed by property name. */
  avg: Record<string, number>;
  /**
   * Precomputed national+regional percentile bundle (prerender.mjs). Lets the profile
   * keep its FAQPage / percentile structured data without fetching the ~2 MB national
   * dataset. Optional so pre-existing pages (older payloads) still parse.
   */
  pct?: NeighbourhoodPercentiles;
  /**
   * CF-1: reverse-nav links into the ranking / compare / municipality / planning hub mesh for
   * this area (from the build-time manifest). Present only on prerendered / hard-loaded pages,
   * so a rendering crawler follows them into the otherwise-orphaned mesh. Optional/nullable.
   */
  nav?: {
    muni?: { href: string; label: string };
    rankings?: { href: string; label: string }[];
    compares?: { href: string; label: string }[];
    planning?: { href: string; label: string };
  } | null;
}

/** CF-1: the directory ("all areas") hub, per language — always linked from a profile. */
const DIRECTORY_URL: Record<Lang, string> = {
  fi: '/kaupungit/',
  en: '/en/cities/',
  sv: '/sv/stader/',
};

/**
 * Read the data payload embedded by the prerenderer. Returns null when the page
 * was not prerendered or — crucially — on client-side navigation, where the
 * embedded payload still describes the originally loaded neighbourhood. The
 * `pno` check guards that case so we fall back to fetching instead.
 */
function readEmbeddedProfile(pno: string): EmbeddedProfile | null {
  const el = document.getElementById('__naapurustot_profile__');
  if (!el?.textContent) return null;
  try {
    const data = JSON.parse(el.textContent) as EmbeddedProfile;
    if (data?.p?.pno === pno) return data;
  } catch {
    // Malformed payload — fall back to fetching the dataset.
  }
  return null;
}

interface LoadedState {
  // `feature` holds national-dataset properties: the quality index is
  // dataset-relative, so every displayed stat must come from the national set.
  // `geoFeature` is the same neighborhood from its region's TopoJSON, loaded
  // only for the area explorer's geometry — null when the region file fails to load.
  feature: Feature;
  geoFeature: Feature<Polygon | MultiPolygon> | null;
  regionFeatures: Feature[];
  allFeatures: Feature[];
  metroAverages: Record<string, number>;
  // Precomputed percentile bundle from the prerendered payload (fast path). Null on the
  // client-side-navigation / non-prerendered path, where <JsonLd /> derives percentiles
  // from the national cohort (`allFeatures`) that path loads anyway.
  percentiles: NeighbourhoodPercentiles | null;
  /**
   * True when `feature` came from the prerendered embedded payload, which is always
   * built with getDefaultWeights(). False on the two in-app paths, which read the
   * dataLoader cache that App.tsx mutates in place with the visitor's own quality
   * weights — so the headline score there may be a private lens, not the published one.
   */
  defaultWeighted: boolean;
}

/**
 * LP-2: build a render-ready LoadedState synchronously from a prerendered page's
 * embedded payload, so a hard load of a profile page paints content on the FIRST
 * frame instead of flashing the bare "Ladataan…" loading view (the page does not
 * hydrate — main.tsx renders fresh — so without this the static HTML is replaced
 * by a spinner → loading text → content). Returns null when there is no embedded
 * payload (the genuine in-app fetch path), leaving the loading frame intact there.
 */
function initialStateFromEmbedded(slug: string | undefined): LoadedState | null {
  const pno = slug ? parseSlug(slug) : null;
  if (!pno) return null;
  const embedded = readEmbeddedProfile(pno);
  if (!embedded) return null;
  const feat = { type: 'Feature', properties: embedded.p, geometry: null } as unknown as Feature;
  return { feature: feat, geoFeature: null, regionFeatures: [], allFeatures: [], metroAverages: embedded.avg, percentiles: embedded.pct ?? null, defaultWeighted: true };
}

export const NeighborhoodProfilePage: React.FC = () => {
  useI18nVersion();
  const { slug } = useParams<{ slug: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  // LP-2: seed synchronously from the prerendered payload so prerendered pages skip
  // the loading frame entirely (the post-paint effect below re-confirms it).
  const [state, setState] = useState<LoadedState | null>(() => initialStateFromEmbedded(slug));
  const [loading, setLoading] = useState(() => initialStateFromEmbedded(slug) == null);
  // Hold an error *code*, not a pre-translated string, so the message re-localizes
  // on language toggle and never leaks a raw English exception to the user.
  const [error, setError] = useState<'invalid_url' | 'not_found' | 'load_failed' | null>(null);
  // True once the region geometry load has settled (loaded or failed). Until
  // then the area explorer slot shows a placeholder so its arrival doesn't shift layout.
  const [mapResolved, setMapResolved] = useState(false);
  // Bumped by the Retry button on a `load_failed` error; included in the load
  // effect's deps so incrementing it cleanly re-runs the fetch.
  const [retryCount, setRetryCount] = useState(0);
  // #2: one-tap Save on the profile page (the highest-traffic, indexed surface),
  // no account required. Pure-local (no userId) — the value persists to localStorage
  // and is merged up to the user's cloud favorites the next time they sign in inside
  // the app, so the profile→app return loop closes without pulling auth onto this page.
  // Declared above the early returns so the hook order stays stable.
  const { isFavorite, toggleFavorite } = useFavorites();

  // Detect language from URL path:
  //   /sv/omrade/… → Swedish
  //   /en/area/…   → English
  //   /alue/…      → Finnish (default)
  const pathLang: Lang = location.pathname.startsWith('/sv/')
    ? 'sv'
    : location.pathname.startsWith('/en/')
      ? 'en'
      : 'fi';
  useEffect(() => {
    if (getLang() !== pathLang) void setLang(pathLang);
  }, [pathLang]);

  // Path prefix per language for building neighborhood links from this page.
  const langPathPrefix: Record<Lang, string> = {
    fi: '/alue',
    en: '/en/area',
    sv: '/sv/omrade',
  };
  // QW-5: language-aware regional-hub path. The hubs are standalone prerendered
  // HTML outside the SPA router, so the breadcrumb links to them with a plain
  // <a> (a Link would 404 against react-router). Mirrors scripts/prerender-hubs.mjs.
  const cityHubPrefix: Record<Lang, string> = {
    fi: '/kaupunki',
    en: '/en/city',
    sv: '/sv/stad',
  };

  const [lang, setLangState] = useState<Lang>(pathLang);
  // Sync local lang state when the URL language changes (e.g., navigating from /alue/ to /en/area/)
  useEffect(() => {
    setLangState(pathLang);
  }, [pathLang]);

  const pno = slug ? parseSlug(slug) : null;

  // LP-1: mirror of `state` for the load effect, so a client-side profile→profile
  // navigation can resolve the target from the PREVIOUS page's already-loaded
  // region features instead of pulling the multi-MB national dataset for one area.
  const stateRef = useRef(state);
  useEffect(() => { stateRef.current = state; }, [state]);

  // #1: captured once at mount — the pno + language the page was prerendered for (null pno
  // when the page was not prerendered). The head effect uses these to leave the richer
  // prerendered <title>/description/OG/hreflang untouched on the initial prerendered view,
  // and only take over on client-side navigation to another profile or a language toggle.
  const [prerenderedPno] = useState<string | null>(() => (pno && readEmbeddedProfile(pno) ? pno : null));
  // CF-1: reverse-nav links embedded on prerendered pages (mount-stable; null on SPA nav).
  const [prerenderedNav] = useState(() => (pno ? readEmbeddedProfile(pno)?.nav ?? null : null));
  const [prerenderedLang] = useState<Lang>(() => pathLang);
  // Flips true the first time we take over the <head>; from then on we always manage it,
  // so navigating back to the originally prerendered area doesn't re-skip onto a now-stale
  // head that an intervening navigation/toggle left behind.
  const headMutatedRef = useRef(false);

  useEffect(() => {
    if (!pno) {
      setError('invalid_url');
      setLoading(false);
      setState(null);
      return;
    }

    // Reset state when pno changes so stale data/errors from the previous
    // neighborhood don't remain visible while the new data loads.
    setLoading(true);
    setError(null);
    setMapResolved(false);

    let cancelled = false;

    // Load the neighbourhood's region TopoJSON for the area explorer geometry and
    // surrounding polygons, then merge it into state. Runs in the background
    // so it never blocks first paint; the profile renders fine without a map.
    const loadGeometry = async (regionId: RegionId | null | undefined) => {
      if (!regionId) {
        if (!cancelled) setMapResolved(true);
        return;
      }
      try {
        const region = await loadRegionData(regionId);
        if (cancelled) return;
        const geoFeat = region.data.features.find(
          f => f.properties?.pno === pno && f.geometry != null,
        ) as Feature<Polygon | MultiPolygon> | undefined;
        setState(prev => prev
          ? { ...prev, geoFeature: geoFeat ?? null, regionFeatures: region.data.features }
          : prev);
      } catch {
        // Region geometry unavailable — render the profile without the map.
      } finally {
        if (!cancelled) setMapResolved(true);
      }
    };

    // Fast path: prerendered pages embed a render-ready payload (props + averages +
    // precomputed percentiles). Paint the profile from it immediately, then hydrate ONLY
    // the region geometry in the background (for the area explorer and the region-scoped
    // "similar neighbourhoods" grid). Crucially we no longer fetch the ~2 MB national
    // dataset here: the percentile structured data comes from the baked `pct`, and the
    // similar grid is sourced from the region's features — so the highest-traffic surface
    // (SEO landings) drops a 2 MB fetch + 12 MB JSON.parse long-task off the main thread.
    // The national set is pulled only on genuine in-app profile→profile navigation (the
    // fallback path below), which needs it to resolve the target feature.
    const embedded = readEmbeddedProfile(pno);
    if (embedded) {
      const feat = { type: 'Feature', properties: embedded.p, geometry: null } as unknown as Feature;
      // Back on the prerendered area after opening a neighbour: its region is already
      // here, so keep the explorer (map, open tab) mounted instead of refetching.
      const known = stateRef.current?.regionFeatures ?? [];
      const geo = known.find(f => f.properties?.pno === pno && f.geometry != null) as Feature<Polygon | MultiPolygon> | undefined;
      setState({
        feature: feat,
        geoFeature: geo ?? null,
        regionFeatures: geo ? known : [],
        allFeatures: [],
        metroAverages: embedded.avg,
        percentiles: embedded.pct ?? null,
        defaultWeighted: true,
      });
      setLoading(false);

      if (geo) setMapResolved(true);
      else void loadGeometry(embedded.p.city);

      return () => { cancelled = true; };
    }

    // LP-1: client-side profile→profile navigation (e.g. a tap on the
    // "Similar neighbourhoods" grid — region-scoped by construction). The target
    // usually sits in the previous page's already-loaded region features, geometry
    // included — resolve it from there instead of downloading + parsing the
    // multi-MB national dataset to look up one area on a low-powered device.
    const prev = stateRef.current;
    const regionFeat = prev?.regionFeatures.find(f => f.properties?.pno === pno);
    if (regionFeat?.properties) {
      setState({
        feature: regionFeat,
        geoFeature: regionFeat.geometry != null ? (regionFeat as Feature<Polygon | MultiPolygon>) : null,
        regionFeatures: prev!.regionFeatures,
        // Carry the national cohort forward if a previous fallback load fetched it;
        // otherwise JsonLd simply derives what it can from the region features.
        allFeatures: prev!.allFeatures,
        metroAverages: prev!.metroAverages,
        percentiles: null,
        defaultWeighted: prev!.defaultWeighted,
      });
      setLoading(false);
      setMapResolved(true);
      return () => { cancelled = true; };
    }

    // Fallback: no usable embedded payload (client-side navigation, or a page
    // that was not prerendered). Load the national dataset, then render — on
    // client-side navigation this resolves instantly from the in-memory cache.
    void (async () => {
      try {
        const { data, metroAverages } = await loadNeighborhoodData();
        if (cancelled) return;
        const feat = data.features.find(f => f.properties?.pno === pno);
        if (!feat) {
          setError('not_found');
          setLoading(false);
          return;
        }
        setState({
          feature: feat,
          geoFeature: null,
          regionFeatures: [],
          allFeatures: data.features,
          metroAverages,
          // No baked bundle on this path — <JsonLd /> derives percentiles from the
          // national cohort (`allFeatures`) we just loaded.
          percentiles: null,
          defaultWeighted: false,
        });
        setLoading(false);
        void loadGeometry(feat.properties?.city as RegionId | undefined);
      } catch {
        // Don't surface the raw exception text (English, unlocalized) to the user.
        if (cancelled) return;
        setError('load_failed');
        setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [pno, retryCount]);

  // Update document title + hreflang + meta description.
  // Reuse existing elements from index.html where possible to avoid duplicates.
  useEffect(() => {
    if (state?.feature.properties) {
      const d = state.feature.properties as NeighborhoodProperties;
      // #1: on the initial prerendered view, the static <head> the prerenderer baked is
      // already correct AND richer (keyword-front-loaded title + percentile-led meta
      // description) than anything we can rebuild here — especially now the fast path no
      // longer loads the national dataset the rich description is derived from. Leave it
      // untouched; only take over on client-side navigation to a different profile or a
      // language toggle. Once we DO take over, keep managing it (headMutatedRef) so a
      // later return to this area/lang doesn't re-skip onto a stale head.
      if (!headMutatedRef.current && d.pno === prerenderedPno && lang === prerenderedLang) {
        return undefined;
      }
      headMutatedRef.current = true;
      const slug = toSlug(d.pno, d.nimi);
      // Use Swedish name in title when viewing on the Swedish route (falls back to nimi).
      const titleName = lang === 'sv' && d.namn ? d.namn : d.nimi;
      // Save the previous title so unmount restores the user's actual context
      // (e.g. the App's main title) instead of clobbering it with a hardcoded value.
      const prevTitle = document.title;
      const docTitle = `${titleName} (${d.pno}) – naapurustot.fi`;
      document.title = docTitle;

      // Meta description — update existing or create
      const existingMeta = document.querySelector('meta[name="description"]');
      const descContent = d.quality_index != null
        ? `${titleName} (${d.pno}) – ${t('panel.quality_index')}: ${Math.round(d.quality_index)}/100`
        : `${titleName} (${d.pno})`;
      let prevMetaContent: string | null = null;
      let createdMeta: HTMLMetaElement | null = null;
      if (existingMeta) {
        prevMetaContent = existingMeta.getAttribute('content');
        existingMeta.setAttribute('content', descContent);
      } else {
        createdMeta = document.createElement('meta');
        createdMeta.name = 'description';
        createdMeta.content = descContent;
        document.head.appendChild(createdMeta);
      }

      // Canonical — update existing or create
      const existingCanonical = document.querySelector('link[rel="canonical"]');
      let prevCanonicalHref: string | null = null;
      let createdCanonical: HTMLLinkElement | null = null;
      const canonicalByLang: Record<Lang, string> = {
        fi: `https://naapurustot.fi/alue/${slug}/`,
        en: `https://naapurustot.fi/en/area/${slug}/`,
        sv: `https://naapurustot.fi/sv/omrade/${slug}/`,
      };
      const canonicalHref = canonicalByLang[lang];
      if (existingCanonical) {
        prevCanonicalHref = existingCanonical.getAttribute('href');
        existingCanonical.setAttribute('href', canonicalHref);
      } else {
        createdCanonical = document.createElement('link');
        createdCanonical.rel = 'canonical';
        createdCanonical.href = canonicalHref;
        document.head.appendChild(createdCanonical);
      }

      // Hreflang — index.html and the prerenderer already ship fi/en/sv alternates, so
      // UPDATE the existing links rather than always appending (which previously left a
      // duplicate set on the client-navigation/toggle path). Create only if truly absent.
      const hreflangCleanup: Array<() => void> = [];
      for (const hl of ['fi', 'en', 'sv'] as const) {
        const href = canonicalByLang[hl];
        const existing = document.querySelector(`link[rel="alternate"][hreflang="${hl}"]`);
        if (existing) {
          const prev = existing.getAttribute('href');
          existing.setAttribute('href', href);
          hreflangCleanup.push(() => { if (prev != null) existing.setAttribute('href', prev); });
        } else {
          const link = document.createElement('link');
          link.rel = 'alternate';
          link.hreflang = hl;
          link.href = href;
          document.head.appendChild(link);
          hreflangCleanup.push(() => link.remove());
        }
      }

      // OG/Twitter tags: the prerenderer rewrites these per page, but client-side
      // navigation between profiles (e.g. via "similar neighborhoods") must keep
      // them in sync too — some social unfurlers/crawlers read the live DOM. Update
      // existing tags only (never create them), then restore on cleanup. Mirror the
      // prerender values: titles → docTitle, descriptions → descContent, og:url →
      // canonicalHref.
      const metaUpdates: { el: Element; prev: string | null }[] = [];
      const setMeta = (selector: string, value: string) => {
        const el = document.querySelector(selector);
        if (!el) return;
        metaUpdates.push({ el, prev: el.getAttribute('content') });
        el.setAttribute('content', value);
      };
      setMeta('meta[property="og:title"]', docTitle);
      setMeta('meta[property="og:description"]', descContent);
      setMeta('meta[property="og:url"]', canonicalHref);
      setMeta('meta[name="twitter:title"]', docTitle);
      setMeta('meta[name="twitter:description"]', descContent);

      return () => {
        document.title = prevTitle;
        for (const { el, prev } of metaUpdates) {
          if (prev != null) el.setAttribute('content', prev);
        }
        // Restore previous values for existing elements, remove created ones
        if (existingMeta && prevMetaContent != null) {
          existingMeta.setAttribute('content', prevMetaContent);
        }
        createdMeta?.remove();
        if (existingCanonical && prevCanonicalHref != null) {
          existingCanonical.setAttribute('href', prevCanonicalHref);
        }
        createdCanonical?.remove();
        for (const undo of hreflangCleanup) undo();
      };
    }
    // No state yet → no head mutations happened, so no cleanup needed.
    return undefined;
  // lang is included so meta description updates when the user toggles language
  // (t() reads the current global language, which changes when lang state changes).
  // prerenderedPno/prerenderedLang are mount-stable (never change after first render),
  // so listing them satisfies exhaustive-deps without adding any re-runs.
  }, [state, lang, prerenderedPno, prerenderedLang]);

  const changeLang = (next: Lang) => {
    if (next === lang) return;
    void setLang(next);
    setLangState(next);
    if (slug) navigate(`${langPathPrefix[next]}/${slug}`, { replace: true });
  };


  // LP-1: full-page spinner only when there is nothing to show yet (hard load of a
  // non-prerendered page). During client-side navigation the previous profile stays
  // visible under a light overlay (below) instead of blanking the whole page.
  if (loading && !state) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white dark:bg-surface-950">
        <div className="animate-pulse text-surface-600">{t('loading')}</div>
      </div>
    );
  }

  if (error || !state) {
    // Translate at render time so the heading follows the active language and
    // re-localizes on toggle (useI18nVersion above forces the re-render).
    const heading = error ? t(`error.${error}`) : t('error.generic');
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-white dark:bg-surface-950 text-surface-900 dark:text-white px-4">
        <h1 className="text-2xl font-bold mb-4">{heading}</h1>
        {error === 'load_failed' && (
          <button
            onClick={() => setRetryCount(c => c + 1)}
            className="inline-flex items-center px-6 py-3 mb-4 bg-brand-700 text-white rounded-lg hover:bg-brand-800 transition-colors font-medium"
          >
            {t('error.retry')}
          </button>
        )}
        <Link to="/" className="text-brand-600 hover:underline">{t('notfound.back_to_map')}</Link>
      </div>
    );
  }

  const d = state.feature.properties as NeighborhoodProperties;
  // Sweden: SCB's metrics, not Paavo's — its own sections below and no fit score. The
  // region link goes to its FA25 hub (scripts/prerender-hubs-se.mjs), as Finland's does.
  const isSe = countryOfId(d.pno) === 'se';
  const saved = isFavorite(d.pno);
  const avg = state.metroAverages;
  const center = getFeatureCenter(state.geoFeature ?? state.feature);

  // Fall back to the same city the breadcrumb href defaults to, so a record
  // missing `city` still renders visible, consistent link text (rather than '').
  const cityName = t(`city.${d.city ?? 'helsinki_metro'}`);

  // SearchBar/NeighborhoodProfilePage display Swedish name when on the Swedish route.
  const displayName = lang === 'sv' && d.namn ? d.namn : d.nimi;
  const altName = lang === 'sv'
    ? (d.nimi && d.nimi !== displayName ? d.nimi : '')
    : (d.namn && d.namn !== displayName ? d.namn : '');

  const profileSlug = toSlug(d.pno, d.nimi);
  const canonicalUrl = `https://naapurustot.fi${langPathPrefix[lang]}/${profileSlug}/`;

  const intro = (
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-bold tracking-[0.2em] text-brand-700 dark:text-brand-300">{d.pno}</p>
                <h1 className="font-display text-4xl font-bold">{displayName}</h1>
              </div>
              {/* #2: one-tap Save (favorite) — closes the profile→app return loop. */}
              <button
                onClick={() => toggleFavorite(d.pno)}
                aria-pressed={saved}
                aria-label={saved ? t('favorites.remove') : t('favorites.add')}
                title={saved ? t('favorites.remove') : t('favorites.add')}
                className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors ${
                  saved
                    ? 'bg-amber-400/15 text-amber-700 dark:text-amber-400 border-amber-400/40 hover:bg-amber-400/25'
                    : 'border-surface-300 dark:border-surface-700 text-surface-600 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800'
                }`}
              >
                <svg className="w-4 h-4" fill={saved ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z" />
                </svg>
                <span className="hidden sm:inline">{saved ? t('favorites.remove') : t('favorites.add')}</span>
              </button>
            </div>
            <p className="text-base text-surface-700 dark:text-surface-300">
              {altName ? `${altName} · ` : ''}{cityName}
            </p>
            {/* #1 conversion: primary app entry points, above the fold on DESKTOP — the
                mobile sticky bar (bottom of the tree) already covers small screens, but
                desktop's only CTA was the very last element in <main>. Main CTA opens the
                live map for THIS area (/?pno=); secondary opens the "Fit for you" finder. */}
            <div className="hidden md:flex flex-wrap mt-4 gap-2">
              <Link
                to={`/?pno=${d.pno}`}
                className="inline-flex items-center gap-2 px-4 py-2 bg-brand-700 text-white rounded-full hover:bg-brand-800 transition-colors font-medium"
              >
                {t('profile.explore_on_map')}
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13 7l5 5m0 0l-5 5m5-5H6" />
                </svg>
              </Link>
              {/* The finder ranks Finland's areas only. */}
              {!isSe && (
              <Link
                to="/?finder=1"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-surface-300 dark:border-surface-700 text-surface-700 dark:text-surface-200 hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors font-medium"
              >
                {t('fit.cta')}
              </Link>
              )}
            </div>
          </div>
  );
  // The area's whole profile: the map panel's full variant (quality index, strengths and
  // weaknesses, prices, trends, every section, similar areas), its own lazy chunk shared
  // with the map. The region file's copy adds the neighbour estimates the payload lacks.
  const regionAvg = state.regionFeatures.length ? computeMetroAverages(state.regionFeatures) : avg;
  const details = (extra: React.ReactNode) => (
    <section className="rounded-2xl bg-white dark:bg-surface-950 border border-surface-200/80 dark:border-surface-800 shadow-sm p-5" aria-labelledby="profile-full">
      {/* The panel's cards are h3s: this keeps the outline h1 → h2 → h3. */}
      <h2 id="profile-full" className="sr-only">{displayName}</h2>
      <Suspense fallback={<div className="h-96 animate-pulse" />}>
        <NeighborhoodPanel variant="profile" onClose={noop} extra={extra}
          data={{ ...(state.geoFeature?.properties as NeighborhoodProperties | undefined), ...d }}
          metroAverages={regionAvg} regionName={cityName}
          allFeatures={state.allFeatures.length ? state.allFeatures : state.regionFeatures} />
      </Suspense>
    </section>
  );

  const explorerShell = (
    <div className="flex flex-col md:grid md:grid-cols-[minmax(22rem,30rem)_1fr] md:h-[calc(100dvh-4rem)] border-b border-surface-200 dark:border-surface-800">
      <div className="p-5 md:pt-24">{intro}</div>
      <div className="order-first md:order-none h-[55vh] md:h-full bg-surface-100 dark:bg-surface-900 animate-pulse" />
    </div>
  );

  return (
    <div className="min-h-screen bg-white dark:bg-surface-950 text-surface-900 dark:text-white" aria-busy={loading}>
      {/* LP-1: lightweight loading veil over the still-visible previous profile
          during client-side navigation — replaces the jarring full-page blank. */}
      {loading && (
        <div className="fixed inset-0 z-40 bg-white/60 dark:bg-surface-950/60 flex items-center justify-center" role="status">
          <div className="animate-pulse text-surface-600 dark:text-surface-300">{t('loading')}</div>
        </div>
      )}
      {!isSe && <JsonLd properties={d} center={center} url={canonicalUrl} lang={lang} percentiles={state.percentiles} nationalFeatures={state.allFeatures} regionFeatures={state.regionFeatures} />}

      {/* Header: one slim full-width bar, so the area explorer under it fills the view. */}
      <header className="border-b border-surface-200 dark:border-surface-800 md:h-16 px-4 md:px-6 py-2 md:py-0 flex items-center justify-between gap-3">
        <Link to="/" aria-label="naapurustot.fi" className="shrink-0 flex items-center gap-2 text-xl font-display font-extrabold text-brand-700 dark:text-brand-300">
          <img src="/favicon.svg" alt="" width={32} height={32} className="rounded-lg" />
          <span className="hidden sm:inline">naapurustot.fi</span>
        </Link>
        {/* The explorer portals its address / postal code / area search in here (its own chunk). */}
        <div id="profile-search" className="min-w-0 flex-1 max-w-md" />
        {/* DX-1: the shared three-option picker, not a cycle-button. */}
        <div className="shrink-0 w-36">
          <LanguagePicker lang={lang} onLangChange={changeLang} showLabel={false} />
        </div>
      </header>

      <main id="main" tabIndex={-1} className="focus:outline-none">
        {/* The area explorer, app-style: tabs and cards in a sidebar beside a map that fills
            the view. Its own chunk and budget; the title block rides in its first card, and
            the placeholder below holds the same shape (and the h1) while the chunk loads or
            if it fails, so nothing shifts. */}
        {state.geoFeature ? (
          <ErrorBoundary fallback={explorerShell}>
            <Suspense fallback={explorerShell}>
              <AreaExplorer feature={state.geoFeature} regionFeatures={state.regionFeatures} region={d.city ?? undefined} finnish={!isSe} props={d as unknown as Record<string, unknown>} intro={intro} details={details} national={isSe ? undefined : avg} />
            </Suspense>
          </ErrorBoundary>
        ) : (!mapResolved && d.city != null) && explorerShell}
        {!state.geoFeature && (mapResolved || d.city == null) && (
          <div className="max-w-3xl mx-auto px-4 py-8 space-y-4">{intro}{details(null)}</div>
        )}
      </main>

      {/* Footer — extra bottom padding on mobile so its content clears the sticky CTA bar. */}
      <footer className="border-t border-surface-200 dark:border-surface-800 pt-6 pb-24 md:pb-6">
        <div className="max-w-5xl mx-auto px-4 text-center text-xs text-surface-600 dark:text-surface-400">
          {/* Breadcrumb and the hub-mesh links: kept for crawlers and the curious, out of the way down here. */}
          <nav className="mb-2">
            <Link to="/" className="hover:text-brand-600">{t('app.title')}</Link>
            <span className="mx-2">/</span>
            <a href={`${cityHubPrefix[lang]}/${d.city ?? 'helsinki_metro'}/`} className="hover:text-brand-600">{cityName}</a>
            {prerenderedNav?.muni && (
              <>
                <span className="mx-2">/</span>
                <a href={prerenderedNav.muni.href} className="hover:text-brand-600">{prerenderedNav.muni.label}</a>
              </>
            )}
            <span className="mx-2">/</span>
            <span className="text-surface-900 dark:text-white">{displayName}</span>
          </nav>

          {/* CF-1: reverse-nav into the ranking / compare / municipality / planning hub mesh.
              The directory link always shows; the rest render from the prerendered manifest so a
              crawler (and a returning user) can reach the otherwise-orphaned SEO pages. A <div>,
              not a second <nav> landmark — the breadcrumb above is the page's only nav landmark
              (two unlabelled navigation landmarks fail axe's landmark-unique / Lighthouse a11y). */}
          <div className="mb-4 flex flex-wrap justify-center gap-x-4 gap-y-1.5">
            <a href={DIRECTORY_URL[lang]} className="hover:text-brand-600">{t('profile.nav_all_areas')}</a>
            {prerenderedNav?.rankings && prerenderedNav.rankings.length > 0 && (
              <span>{t('profile.nav_rankings')}:{' '}
                {prerenderedNav.rankings.slice(0, 6).map((r, i) => (
                  <span key={r.href}>{i > 0 && ' · '}<a href={r.href} className="hover:text-brand-600">{r.label}</a></span>
                ))}
              </span>
            )}
            {prerenderedNav?.compares && prerenderedNav.compares.length > 0 && (
              <span>{t('profile.nav_compare')}:{' '}
                {prerenderedNav.compares.slice(0, 4).map((c, i) => (
                  <span key={c.href}>{i > 0 && ' · '}<a href={c.href} className="hover:text-brand-600">{c.label}</a></span>
                ))}
              </span>
            )}
            {prerenderedNav?.planning && (
              <a href={prerenderedNav.planning.href} className="hover:text-brand-600">{t('profile.nav_planning')}</a>
            )}
          </div>

          {/* QW-5: link to the full, per-language sources page instead of a stale
              hardcoded four-source list (the app now ships ~59 layers from many sources). */}
          <p>
            <Link
              to={lang === 'en' ? '/en/data-sources' : lang === 'sv' ? '/sv/datakallor' : '/tietolahteet'}
              className="hover:text-brand-600"
            >
              {t('profile.data_sources')}
            </Link>
          </p>
          <p className="mt-1">
            <Link to="/" className="hover:text-brand-600">naapurustot.fi</Link>
            {' · '}
            <ContactMenu className="hover:text-brand-600" />
          </p>
        </div>
      </footer>

      {/* #2: mobile sticky CTA bar — hoists the two app entry points above the fold on
          the highest-traffic, indexed surface. Rendered by React only (NOT baked into the
          prerendered <noscript> HTML), so crawlers and SEO are unaffected. Primary routes
          to the live map for this area (/?pno=), secondary opens the "Fit for you" finder. */}
      <div className="md:hidden fixed bottom-0 inset-x-0 z-40 flex gap-2 px-3 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]
                      bg-white/95 dark:bg-surface-950/95 backdrop-blur-md border-t border-surface-200 dark:border-surface-800">
        <Link
          to={`/?pno=${d.pno}`}
          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-brand-700 text-white font-medium text-sm hover:bg-brand-800 transition-colors"
        >
          {t('profile.explore_on_map')}
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M13 7l5 5m0 0l-5 5m5-5H6" />
          </svg>
        </Link>
        {!isSe && (
        <Link
          to="/?finder=1"
          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-surface-300 dark:border-surface-700 text-surface-700 dark:text-surface-200 font-medium text-sm hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors"
        >
          {t('fit.cta')}
        </Link>
        )}
      </div>
    </div>
  );
};

