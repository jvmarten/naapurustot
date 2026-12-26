import React, { lazy, Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom';
import { registerSW } from 'virtual:pwa-register';
import { ThemeProvider } from './hooks/useTheme';
import { ErrorBoundary } from './components/ErrorBoundary';
import { setErrorReporter } from './utils/errorReporter';
import { installChunkReloadHandler, isChunkReloadPending } from './utils/chunkReload';
import { installPointerKindTracking } from './utils/pointerKind';
import { isInjectedPageScriptError, isInjectedScriptSyntaxError } from './utils/sentryFilters';
import { detectBrowserLang, getLang, setLang, loadFiExtra, loadFiDetail } from './utils/i18n';
import { HOME_ONLY, PATHS, ROOT_LANG, beyondHome } from './utils/site';
import { loadRegionTables } from './utils/regionTables';
import { Wordmark } from './components/Wordmark';
import './index.css';

// O2: first-visit language auto-detection. Runs only in the browser entry (tests
// render <App/> directly, so they keep the Finnish default) and only on the map
// route, when the visitor has neither a stored choice nor an explicit ?lang — so a
// non-Finnish first-timer isn't dropped into Finnish-only onboarding. A stored
// choice or ?lang always wins (both are applied before this point). An address asking
// naapurustot.fi for another country goes on to kindofplace.com.
try {
  const { pathname, search } = window.location;
  if (pathname === '/') {
    if (HOME_ONLY && beyondHome(search)) void import('./utils/openGlobal').then((m) => m.openGlobal(search));
    if (!localStorage.getItem('lang') && !new URLSearchParams(search).get('lang')) {
      const detected = detectBrowserLang() ?? ROOT_LANG;
      if (detected !== getLang()) void setLang(detected);
    }
  }
} catch { /* localStorage / URL unavailable */ }

// Recover from failed dynamic imports caused by stale chunk references after a
// deployment — installed before any dynamic import fires so the first failure
// is caught.
installChunkReloadHandler();

// Hover tooltips follow the pointer in use, not the device class (pointerKind.ts).
installPointerKindTracking();

// Code-split the whole App shell off the entry chunk. App (~157KB source) statically
// pulls the entire map experience — LayerSelector, SearchBar, CitySelector, the Map +
// maplibre, filter/metroAreas/geocode/isochrone — none of which the ~9,000 prerendered
// profile pages (which clone dist/index.html) ever execute. Making it lazy keeps that
// code, plus maplibre's modulepreload and render-blocking CSS, out of the entry's static
// graph, so profile pages download & parse a far smaller entry. The home route is kept
// off a waterfall by a build-time modulepreload for the App + maplibre chunks (see the
// injectHomePreloads plugin in vite.config.ts), which prerender.mjs then strips from the
// profile pages that don't need them.
// The other countries' region tables come first: regions.ts reads them as it is evaluated.
// eslint-disable-next-line react-refresh/only-export-components
const App = lazy(() => loadRegionTables().then(() => import('./App')).then(async (m) => {
  // The names of Sweden's regions are in the detail file, and naapurustot.fi shows none.
  if (!HOME_ONLY && getLang() === 'fi') await loadFiDetail();
  return m;
}));

// Lazy-load route-specific pages — most users only interact with the main map.
// NeighborhoodProfilePage (~21KB source) imports dataLoader, similarity, qualityIndex,
// formatting, etc. Deferring it avoids downloading & parsing that code on initial load.
// Its stat cards print source caveats (note.*), so it waits for fi-detail.json — already
// in flight since startup — rather than painting them in a moment later.
// eslint-disable-next-line react-refresh/only-export-components
const NeighborhoodProfilePage = lazy(() =>
  Promise.all([loadRegionTables().then(() => import('./pages/NeighborhoodProfilePage')), loadFiDetail()]).then(([m]) => ({ default: m.NeighborhoodProfilePage })));
// eslint-disable-next-line react-refresh/only-export-components
const NotFoundPage = lazy(() => import('./pages/NotFoundPage').then(m => ({ default: m.NotFoundPage })));
// CF-9: prerendered public data-sources & methodology page (FI/EN/SV).
// eslint-disable-next-line react-refresh/only-export-components
const DataSourcesPage = lazy(() =>
  // IN-7: await the page-only fi strings (fi-extra.json) alongside the chunk so the
  // page never first-paints raw i18n keys. loadFiExtra never rejects (catch → no-op).
  Promise.all([loadRegionTables().then(() => import('./pages/DataSourcesPage')), loadFiExtra(), loadFiDetail()]).then(([m]) => ({ default: m.DataSourcesPage })));
// PO-14: prerendered public privacy & data-handling notice (FI/EN/SV).
// eslint-disable-next-line react-refresh/only-export-components
const PrivacyPage = lazy(() =>
  Promise.all([import('./pages/PrivacyPage'), loadFiExtra()]).then(([m]) => ({ default: m.PrivacyPage })));
// Landing page for the link in a password-reset email. Prerendered as a real
// directory (scripts/prerender.mjs) so it answers 200 + noindex rather than
// leaning on the SPA 404 fallback, which serves `index, follow` and a canonical
// pointing at `/`.
// eslint-disable-next-line react-refresh/only-export-components
const ResetPasswordPage = lazy(() =>
  Promise.all([import('./pages/ResetPasswordPage'), loadFiExtra()]).then(([m]) => ({ default: m.ResetPasswordPage })));
// /live/ — the realtime surface (sun & shadows first). Rolldown names this lazy
// chunk `LivePage-*` and folds every live-only module into it, which is what
// check-bundle-size.mjs holds to a separate budget: the map route never imports
// it, so its bytes are not on the map's critical path.
// eslint-disable-next-line react-refresh/only-export-components
const LivePage = lazy(() =>
  Promise.all([import('./live/LivePage'), loadFiExtra()]).then(([m]) => ({ default: m.LivePage })));

// /live/uv/ — the theoretical-UV year view. Its own lazy chunk (`UvPage-*`), held
// to the /live/ budget by check-bundle-size.mjs: only this route reaches it.
// eslint-disable-next-line react-refresh/only-export-components
const UvPage = lazy(() =>
  Promise.all([import('./live/UvPage'), loadFiExtra()]).then(([m]) => ({ default: m.UvPage })));

// /visa/ (/en/quiz/, /sv/fragesport/) — Naapurustovisa, the local-knowledge quiz. Its own
// lazy chunk (`QuizPage-*`, and `QuizMap-*` for its map), held to QUIZ_BUDGET by
// check-bundle-size.mjs. Its words are its own JSON assets, so it needs no site locale.
// eslint-disable-next-line react-refresh/only-export-components
const QuizPage = lazy(() => import('./quiz/QuizPage').then((m) => ({ default: m.QuizPage })));


// An <ErrorBoundary> latches `hasError` until something clears it, so a crash on one
// route otherwise renders the error screen on every route the user visits afterwards.
// Feeding it the current pathname clears the fallback on navigation — which is also
// what makes the fallback's own "Go back" button land on a rendered page.
// eslint-disable-next-line react-refresh/only-export-components
const RouteErrorBoundary: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { pathname } = useLocation();
  return <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>;
};

// Apply a freshly-deployed service worker WITHOUT yanking the page out from
// under an active user. The PWA is registered in `prompt` mode (vite.config.ts),
// so a new SW installs and then *waits* — it does not take control (and trigger
// vite-plugin-pwa's built-in force-reload) on its own. onNeedRefresh fires while
// it waits, and we choose when to activate it: only once the tab is hidden, so
// the unavoidable reload never discards draw polygons, notes, or mid-comparison
// work. (Under the previous `autoUpdate` config onNeedRefresh never ran and the
// page reloaded ~tens of seconds into a session, resetting whatever the user was
// doing.) Check for updates every 60 seconds so returning tabs pick up deploys.
let pendingRefresh = false;
const updateSW = registerSW({
  immediate: true,
  onRegisteredSW(_swUrl, registration) {
    if (!registration) return;
    setInterval(() => {
      // registration.update() rejects with InvalidStateError ("newestWorker
      // is null") when the registration has no installing/waiting/active
      // worker, or TypeError when it has been unregistered. The returned
      // promise is otherwise unhandled, which surfaces as a noisy error
      // report — swallow it; a later tick recovers once a worker is available.
      void registration.update().catch(() => {});
    }, 60_000);
  },
  onNeedRefresh() {
    // New content available — defer activation until the user isn't actively
    // interacting with the page (tab hidden) to avoid losing unsaved state like
    // draw polygons, notes, or mid-comparison work. updateSW(true) tells the
    // waiting SW to skipWaiting and reloads the page once it takes control, so
    // the user comes back to the fresh version instead of being interrupted.
    if (document.hidden) {
      void updateSW(true);
    } else if (!pendingRefresh) {
      pendingRefresh = true;
      const onVisChange = () => {
        if (document.hidden) {
          document.removeEventListener('visibilitychange', onVisChange);
          void updateSW(true);
        }
      };
      document.addEventListener('visibilitychange', onVisChange);
    }
  },
  onOfflineReady() {
    // Silently ready for offline use, no action needed.
  },
  onRegisterError(error) {
    // Registering /sw.js can fail transiently (network error, blocked
    // request). The app works fine without the service worker, so log
    // quietly instead of letting it surface as an unhandled error.
    console.warn('Service worker registration failed:', error);
  },
});

// Sentry is dynamically imported so that builds without VITE_SENTRY_DSN
// (e.g. CI bundle-size check, local dev) tree-shake the package out entirely.
const SENTRY_DSN = import.meta.env.VITE_SENTRY_DSN as string | undefined;
if (SENTRY_DSN) {
  void import('@sentry/react').then((Sentry) => {
    Sentry.init({
      dsn: SENTRY_DSN,
      integrations: [Sentry.browserTracingIntegration()],
      tracesSampleRate: 0.1,
      environment: import.meta.env.MODE,
      release: import.meta.env.VITE_SENTRY_RELEASE as string | undefined,
      // Filter out noise thrown by third-party browser extensions injected
      // into the page (most often on Mobile Safari). These are not our bugs —
      // they originate in the extension's own code and surface here only
      // because Sentry's global onunhandledrejection handler catches every
      // rejected promise on the page. Examples:
      //   "Invalid call to runtime.sendMessage(). Tab not found."
      //   "Extension context invalidated."
      //   "The message port closed before a response was received."
      ignoreErrors: [
        /runtime\.sendMessage/i,
        /runtime\.connect/i,
        /Extension context invalidated/i,
        /message port closed/i,
        /Receiving end does not exist/i,
        // MapLibre aborts in-flight tile fetches on every pan/zoom; on Safari
        // the aborted fetch rejects with an unhandled "AbortError: Fetch is
        // aborted" that Sentry's global onunhandledrejection handler captures.
        // It is library-internal noise, not a bug — every fetch we abort
        // ourselves (SearchBar, ShortlistTray, NeighborhoodPanel, useGridData)
        // already catches its own AbortError. Match the type so we drop it
        // regardless of each browser's wording ("Fetch is aborted" on Safari,
        // "The user aborted a request" on Chrome, etc.).
        /AbortError/,
        // Snapchat's iOS in-app browser calls into its native bridge from injected
        // top-level code before defining it (NAAPURUSTOT-WEB-11). Its frame is the
        // page's "global code" at 1:16, so only the variable name tells it apart.
        /SCDynimacBridge/,
      ],
      // Drop events whose stack frames all point at extension URLs. Different
      // browsers use different protocols for injected extension scripts.
      denyUrls: [
        /^chrome-extension:\/\//i,
        /^moz-extension:\/\//i,
        /^safari-(web-)?extension:\/\//i,
      ],
      // Android in-app browsers inject their own scripts with
      // WebView.evaluateJavascript(), whose parse errors the engine attributes to
      // the *page* URL rather than to a script file — so an unfixable "SyntaxError:
      // Unexpected token 'else'" from a stale WebView reads as a bug on whichever
      // profile page it was injected into. denyUrls can't express this (the
      // filename is our own page), so match on the missing script frame instead.
      // Syntax errors in code we actually shipped keep their /assets/*.js frame
      // and still report — see src/utils/sentryFilters.ts.
      beforeSend: (event) => {
        // A recovery reload is already navigating the page away: any crash now is a
        // transient of that teardown, most often React.lazy hitting a `__vitePreload`
        // import we deliberately let resolve to `undefined` (NAAPURUSTOT-WEB-S). Drop it.
        if (isChunkReloadPending()) return null;
        // iOS browsers inject named functions into the page the same way, and their
        // runtime errors land on the page URL too (NAAPURUSTOT-WEB-12/-13).
        return isInjectedScriptSyntaxError(event) || isInjectedPageScriptError(event) ? null : event;
      },
    });
    // React swallows anything an ErrorBoundary catches, so those crashes never
    // reached Sentry's global handlers — the boundary's fallback was the only
    // evidence they happened. Route them in explicitly, with the component stack.
    setErrorReporter((error, info) => {
      Sentry.captureException(error, {
        contexts: { react: { componentStack: info?.componentStack ?? undefined } },
        tags: { source: 'error-boundary' },
      });
    });
  });
}

// IN-2: Core Web Vitals — LCP, INP, CLS, FCP, TTFB.
// In dev: console.debug for quick local feedback.
// In prod: route through trackEvent → Umami so we can correlate UX regressions
// to deploys. Lazy-loaded so the metrics library never appears on the critical
// path of the initial render.
void import('./utils/webVitals').then((m) => m.reportWebVitals());

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider>
      <BrowserRouter>
        {/* Top-level boundary: guards the lazy routes (DataSources, Privacy,
            NotFound) so a chunk-load failure that chunkReload can't recover
            degrades to the localized fallback instead of a blank white page.
            Per-profile-route boundaries below remain for tighter in-place
            recovery. */}
        <RouteErrorBoundary>
          {/* L3: minimal full-page centered spinner while a route chunk loads,
              so a lazy page navigation shows feedback instead of a blank screen. */}
          <Suspense fallback={
            <div className="fixed inset-0 flex items-center justify-center bg-white dark:bg-surface-950" aria-hidden="true">
              <svg className="w-8 h-8 animate-spin text-surface-500 dark:text-surface-400" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
            </div>
          }>
            <Routes>
              {/* App is now a lazy chunk. Give the home route its own Suspense with
                  the branded first-paint placeholder (reusing index.html's .app-boot
                  styles) so a cold load shows the wordmark, not the bare route
                  spinner, while the App chunk streams in (modulepreloaded — see
                  vite.config.ts injectHomePreloads). */}
              <Route path="/" element={
                <Suspense fallback={
                  <div className="app-boot" aria-hidden="true">
                    <div className="app-boot__mark"><Wordmark accent="" /></div>
                    <div className="app-boot__bar"></div>
                  </div>
                }>
                  <App />
                </Suspense>
              } />
              {/* Profile routes are wrapped in an ErrorBoundary so a render-phase
                  crash (e.g. a "Maximum call stack size exceeded" RangeError seen
                  on memory-constrained mobile engines) degrades to a recoverable
                  fallback instead of an uncaught error + blank page. */}
              <Route path={`${PATHS.area.fi}/:slug`} element={<RouteErrorBoundary><NeighborhoodProfilePage /></RouteErrorBoundary>} />
              <Route path={`${PATHS.area.en}/:slug`} element={<RouteErrorBoundary><NeighborhoodProfilePage /></RouteErrorBoundary>} />
              <Route path="/sv/omrade/:slug" element={<RouteErrorBoundary><NeighborhoodProfilePage /></RouteErrorBoundary>} />
              <Route path={PATHS.sources.fi} element={<DataSourcesPage lang="fi" />} />
              <Route path={PATHS.sources.en} element={<DataSourcesPage lang="en" />} />
              <Route path="/sv/datakallor" element={<DataSourcesPage lang="sv" />} />
              {/* One route for all three languages — the email link carries ?lang. */}
              <Route path="/uusi-salasana" element={<ResetPasswordPage />} />
              {/* One word in all three languages (`/live/`, not nyt/now/nu), but
                  still three distinct URLs — a single URL switching language on
                  localStorage gives crawlers nothing to hang hreflang on.
                  The prefix has to REACH the page, which it did not: all three
                  routes rendered whatever language localStorage held, so an
                  English visitor arriving on /en/live/ from an English title and
                  description got a Finnish interface. Same `lang` prop the
                  privacy and data-source routes below already carry. */}
              <Route path={PATHS.live.fi} element={<LivePage lang="fi" />} />
              <Route path={PATHS.live.en} element={<LivePage lang="en" />} />
              <Route path="/sv/live" element={<LivePage lang="sv" />} />
              <Route path={`${PATHS.live.fi}/uv`} element={<UvPage lang="fi" />} />
              <Route path={`${PATHS.live.en}/uv`} element={<UvPage lang="en" />} />
              <Route path="/sv/live/uv" element={<UvPage lang="sv" />} />
              {/* One element for all three: the page reads its language from the path. */}
              <Route path={PATHS.quiz.fi} element={<RouteErrorBoundary><QuizPage /></RouteErrorBoundary>} />
              <Route path={PATHS.quiz.en} element={<RouteErrorBoundary><QuizPage /></RouteErrorBoundary>} />
              <Route path="/sv/fragesport" element={<RouteErrorBoundary><QuizPage /></RouteErrorBoundary>} />
              <Route path={PATHS.privacy.fi} element={<PrivacyPage lang="fi" />} />
              <Route path={PATHS.privacy.en} element={<PrivacyPage lang="en" />} />
              <Route path="/sv/integritet" element={<PrivacyPage lang="sv" />} />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </Suspense>
        </RouteErrorBoundary>
      </BrowserRouter>
    </ThemeProvider>
  </React.StrictMode>,
);
