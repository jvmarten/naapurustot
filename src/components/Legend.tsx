import React, { useState, useRef, useEffect } from 'react';
import { getLayerById, countryStops, ownScaleCountries, type LayerId, type LayerConfig } from '../utils/colorScales';
import { COUNTRY_IDS, HOME_COUNTRY } from '../utils/countries';
import { t, useI18nVersion, type Lang } from '../utils/i18n';
import { AreaHintPill } from './AreaHintPill';
import { getGridInfo } from '../hooks/useGridData';
import type { CountryId } from '../utils/areaId';
import { getMetricSource, getCoveragePct, isPartialCoverage, isLowCoverage, formatCoveragePct } from '../utils/metrics';

interface LegendProps {
  layerId: LayerId;
  colorblind?: string;
  /** When provided, overrides the static layer config (used for region-scoped color scales) */
  layerConfig?: LayerConfig;
  /** Pass current language to trigger re-render on language change */
  lang?: Lang;
  /** L1: true while the active layer's fine-grained grid dataset is still fetching */
  gridLoading?: boolean;
  /** E2: true when the grid dataset failed to load — drop the grid-detail badge
   *  and show a "showing postal estimate" note rather than asserting fine resolution. */
  gridError?: boolean;
  /** MO2: on mobile, suppress the legend when a full-width panel covers it (desktop is md:absolute and unaffected). */
  hidden?: boolean;
  /** True when the map paints no-data areas from neighbour estimates (hatched) — show
   *  a note explaining the hatched estimate fills. */
  neighbourEstimate?: boolean;
  /** PO-4: true when a percentile filter / wizard highlight is active over a grid
   *  layer — the filter can't apply to (non-pno-keyed) grid cells, so say so. */
  gridFilterInactive?: boolean;
  /** CF-1: false when the layer *has* a grid in the manifest but none of its cells
   *  fall inside the current region (regional grids cover the Helsinki bbox only).
   *  The map then draws the postal choropleth, so the ▦ "fine-grained grid" badge
   *  must not claim ~250 m detail. Undefined = no grid concern (unit tests, no data yet). */
  gridActive?: boolean;
  /** Phones: show the "click an area" hint directly above the legend card. */
  areaHint?: boolean;
  onDismissAreaHint?: () => void;
  /** The one country on the map: a shared key's source, proxy flag and coverage are
   *  per country (Sweden's turnout is not Finland's municipal proxy). Null = both. */
  country?: CountryId | null;
  /** Every country on the map: only their scales are printed. */
  countries?: readonly CountryId[];
  /** What a quality score is a standing in, where that is a choice ("All countries"). */
  comparison?: string;
  /** Set while the quality index is on the reader's own weights: says so, and goes back. */
  onResetQuality?: () => void;
}

// colorblind prop triggers re-render when mode changes (getLayerById reads global state)
export const Legend: React.FC<LegendProps> = React.memo(({ layerId, colorblind: _colorblind, layerConfig, lang: _lang, gridLoading, gridError, hidden, neighbourEstimate, gridFilterInactive, gridActive, areaHint, onDismissAreaHint, country, countries = COUNTRY_IDS, comparison, onResetQuality }) => {
  useI18nVersion();
  const layer = layerConfig ?? getLayerById(layerId);

  // ON-3: the Quality Index "i" opens a small inline popover explaining the
  // composite — it no longer links out to the data-sources page. Closes on
  // outside-click or Escape.
  const [helpOpen, setHelpOpen] = useState(false);
  const helpRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!helpOpen) return;
    const onPointer = (e: MouseEvent) => {
      if (helpRef.current && !helpRef.current.contains(e.target as Node)) setHelpOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      // Stop the event so closing this help popover doesn't also trigger App's
      // window-level Escape cascade; document fires before window when bubbling.
      if (e.key === 'Escape') { e.stopPropagation(); setHelpOpen(false); }
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [helpOpen]);

  // Not comparable across a border, with several countries on the map: each is coloured
  // on its own scale, so print every range and say why.
  const ownScales = country ? [] : ownScaleCountries(layer).filter((c) => countries.includes(c));
  const perCountry = ownScales.length > 0;
  // The layer's own stops are HOME's, and any other country's without a scale of its own.
  const shared = countries.find((c) => !ownScales.includes(c));

  // Show only first and last tick values
  const n = layer.stops.length;
  const tickIndices = [0, n - 1];

  // A5: the color ramp is otherwise bare swatch divs with no accessible text.
  // Give the swatch container role="img" + a data-bearing label (mirrors the
  // role="img" pattern on CorrelationExplorer/NeighborhoodPanel charts).
  const rampAria = t('legend.ramp_aria')
    .replace('{label}', t(layer.labelKey))
    .replace('{min}', layer.format(layer.stops[0]))
    .replace('{max}', layer.format(layer.stops[layer.stops.length - 1]));

  // IN-1: when the active layer has a fine-grained grid dataset, surface its
  // coverage scope so a "regional" (e.g. Helsinki-only) grid is visibly limited
  // rather than silently masquerading as full-map resolution.
  // CF-1: ...but only while cells are actually on screen. Outside a regional
  // grid's coverage the map falls back to the postal choropleth, and the badge
  // would then assert detail the user is not looking at.
  const grid = gridActive === false ? undefined : getGridInfo(layerId);

  // PO-2: badge layers whose value is a proxy/derived model rather than a direct
  // measurement. Data freshness (vintage) is intentionally NOT shown here — it
  // lives in the settings menu ("data last updated") and the data-sources page,
  // so the on-map legend stays clean and uncluttered.
  const c = country ?? 'fi';
  const src = getMetricSource(layer.property, c);

  // PO-2: surface real per-layer coverage. Partial layers (<95% of postal codes)
  // get a subtle caption; genuinely sparse ones (<50%) get a warning banner instead,
  // since the gray no-data polygons (PO-1 hatch) then dominate the choropleth.
  const coverage = getCoveragePct(layer.property, c);
  const partial = isPartialCoverage(layer.property, c);
  const lowCoverage = isLowCoverage(layer.property, c);
  const coverageLabel = coverage != null ? formatCoveragePct(coverage) : null;

  return (
    <div className={`fixed md:absolute bottom-[calc(1.25rem+env(safe-area-inset-bottom))] md:bottom-8 left-3 md:left-4 z-10 flex-col items-start ${hidden ? 'hidden md:flex' : 'flex'}`}>
      {/* In the same container, so the hint rides above the card however tall its notes
          make it. Centred over the map (as on desktop) it overprinted the legend. */}
      {areaHint && onDismissAreaHint && (
        <AreaHintPill onDismiss={onDismissAreaHint} className="md:hidden max-w-[calc(100vw-1.5rem)] mb-2" />
      )}
      <div className="rounded-xl bg-white/90 dark:bg-surface-900/90 backdrop-blur-md border border-surface-200 dark:border-surface-700/40 shadow-2xl px-4 py-3">
        <div className="text-xs font-semibold text-surface-500 dark:text-surface-400 uppercase tracking-wider mb-2 flex items-center gap-1">
          <span>{t(layer.labelKey)}</span>
          {/* ON-3: composite/derived layers (Quality Index) get an "i" that opens a
              short popover — the headline metric is a weighted composite where higher
              = better. The default landing otherwise shows colored blobs with no hint. */}
          {layerId === 'quality_index' && (
            <span className="relative inline-block" ref={helpRef}>
              <button
                type="button"
                onClick={() => setHelpOpen((v) => !v)}
                aria-haspopup="dialog"
                aria-expanded={helpOpen}
                title={t('legend.composite_help')}
                aria-label={t('legend.composite_help')}
                className="cursor-help text-surface-400 hover:text-brand-600 dark:hover:text-brand-400 normal-case bg-transparent border-0 p-0 m-0 leading-none align-middle"
              >
                ⓘ
              </button>
              {helpOpen && (
                <div
                  role="dialog"
                  aria-label={t(layer.labelKey)}
                  className="absolute bottom-full left-0 mb-2 z-50 w-max max-w-[16rem] rounded-xl
                             bg-white dark:bg-surface-900 border border-surface-200 dark:border-surface-700/40
                             shadow-2xl px-3 py-2.5 text-left normal-case"
                >
                  <p className="text-xs font-normal text-surface-700 dark:text-surface-200 leading-snug whitespace-normal">
                    {t('legend.composite_help')}
                  </p>
                </div>
              )}
            </span>
          )}
        </div>
        <div className="flex items-center gap-0" role="img" aria-label={rampAria}>
          {layer.colors.map((color, i) => (
            <div key={i} aria-hidden="true" className="w-6 h-3 first:rounded-l last:rounded-r" style={{ backgroundColor: color }} />
          ))}
        </div>
        {(perCountry
          ? [...(shared ? [shared] : []), ...ownScales].map((c) => [c.toUpperCase(), countryStops(layer, c)] as const)
          : [[null, layer.stops] as const]).map(([cc, stops]) => (
          <div key={cc ?? 'all'} className="flex justify-between mt-1.5" style={{ width: `${layer.colors.length * 24}px` }}>
            {tickIndices.map((idx) => (
              <span
                key={idx}
                className="text-[10px] text-surface-500"
              >
                {idx === 0 && cc ? `${cc} ` : ''}{layer.format(stops[idx])}
              </span>
            ))}
          </div>
        ))}
        {comparison && layerId === 'quality_index' && (
          <div className="mt-1.5 text-[11px] text-surface-600 dark:text-surface-300">{t('panel.quality_scope_label')}: {comparison}</div>
        )}
        {onResetQuality && layerId === 'quality_index' && (
          <div className="mt-2 text-[11px] text-surface-600 dark:text-surface-300">
            <span aria-hidden="true" className="mr-1 inline-block h-2 w-2 rounded-full bg-amber-500" />
            {t('custom_quality.active')}
            <button type="button" onClick={onResetQuality} className="block mt-0.5 font-semibold text-brand-700 dark:text-brand-300 hover:underline">
              ↺ {t('custom_quality.reset')}
            </button>
          </div>
        )}
        {perCountry && (
          <div className="mt-1.5 text-[10px] text-surface-500 dark:text-surface-400 max-w-[220px] leading-snug">
            {t('note.per_country')}
          </div>
        )}
        {grid && !gridError && (
          <div className="mt-2 flex items-center gap-1 text-[10px] text-surface-500 dark:text-surface-400">
            <span aria-hidden="true">▦</span>
            <span>{t(grid.scope === 'national' ? 'grid.scope_national' : 'grid.scope_regional')}</span>
          </div>
        )}
        {/* PO-4: a filter/wizard set is active but can't apply to grid cells — say so. */}
        {grid && gridFilterInactive && (
          <div className="mt-2 flex items-start gap-1 text-[10px] text-surface-500 dark:text-surface-400 max-w-[170px] leading-snug" role="status">
            <span aria-hidden="true">ⓘ</span>
            <span>{t('grid.filter_inactive')}</span>
          </div>
        )}
        {/* E2: grid file failed — say so instead of leaving the ▦ badge asserting
            detail that never loaded. */}
        {grid && gridError && (
          <div className="mt-2 flex items-start gap-1 text-[10px] text-amber-600 dark:text-amber-400 max-w-[160px] leading-snug" role="status" aria-live="polite">
            <span aria-hidden="true">⚠</span>
            <span>{t('grid.unavailable')}</span>
          </div>
        )}
        {/* L1: feedback while the fine-grained grid dataset is still loading. */}
        {gridLoading && (
          <div className="mt-2 flex items-center gap-1 text-[10px] text-surface-500 dark:text-surface-400" role="status">
            <svg className="w-3 h-3 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
            <span>{t('grid.loading')}</span>
          </div>
        )}
        {src?.isProxy && (
          <div className="mt-2 flex items-center text-[10px]">
            {/* X4: explain the modeled value on hover, matching the panel's badge
                (which pairs the same badge with an estimate explanation). */}
            <span
              title={t('data.estimate_desc')}
              className="inline-flex items-center rounded px-1 py-px text-[8px] font-semibold uppercase tracking-wide cursor-help
                             bg-amber-400/15 text-amber-600 dark:text-amber-400 border border-amber-400/30">
              {t('data.estimate')}
            </span>
          </div>
        )}
        {/* Two countries' related but differently defined measures on one scale: say so
            wherever Sweden is on the map. */}
        {/* '' until fi-detail.json lands (i18n.ts), so no empty box before it does. */}
        {layer.crossCountryNoteKey && country !== HOME_COUNTRY && t(layer.crossCountryNoteKey) && (
          <div className="mt-2 text-[10px] text-surface-500 dark:text-surface-400 max-w-[220px] leading-snug">
            {t(layer.crossCountryNoteKey)}
          </div>
        )}
        {/* PO-6: frozen/retired upstream source — postal rents can never refresh */}
        {src?.discontinued != null && (
          <div className="mt-2 flex items-start gap-1 text-[10px] text-amber-600 dark:text-amber-400 max-w-[160px] leading-snug">
            <span aria-hidden="true">⚠</span>
            <span>{t('source.discontinued').replace('{year}', String(src.discontinued))}</span>
          </div>
        )}
        {/* PO-2: low-coverage banner for sparse layers (<50%) — explains the gray
            (PO-1 no-data hatch) polygons that dominate the choropleth. */}
        {lowCoverage && coverageLabel != null && (
          <div className="mt-2 flex items-start gap-1 text-[10px] text-amber-600 dark:text-amber-400 max-w-[160px] leading-snug">
            <span aria-hidden="true">▦</span>
            <span>{t('coverage.low_banner').replace('{pct}', coverageLabel)}</span>
          </div>
        )}
        {/* PO-2: subtle caption for partial-but-not-sparse layers (50–95%). */}
        {partial && !lowCoverage && coverageLabel != null && (
          <div className="mt-2 text-[10px] text-surface-500 dark:text-surface-400 max-w-[160px] leading-snug">
            {t('coverage.caption').replace('{pct}', coverageLabel)}
          </div>
        )}
        {/* Explain the hatched fills that carry a neighbour estimate (spatialEstimate.ts). */}
        {neighbourEstimate && (
          <div className="mt-2 flex items-start gap-1 text-[10px] text-amber-600 dark:text-amber-400 max-w-[170px] leading-snug">
            <span aria-hidden="true">▦</span>
            <span>{t('legend.neighbour_estimate')}</span>
          </div>
        )}
      </div>
    </div>
  );
});
