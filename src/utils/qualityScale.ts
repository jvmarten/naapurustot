/**
 * Selectable display scales for the composite Quality Index.
 *
 * The composite is an absolute 0–100 weighted average that, measured over all 3,018
 * postal areas on the shipped weights, actually spans roughly **23–74**. Nothing scores
 * near either end. Every difficulty the score has had on screen traces back to that one
 * fact:
 *
 *   - fixed 0–20/…/80–100 bands put the overwhelming majority of the country in
 *     "Okay" and leave "Avoid" and "Excellent" empty;
 *   - a 0–100 colour ramp paints the whole map in its middle third;
 *   - moving the bands to cohort quantiles fixes both, but then the number is on an
 *     absolute scale while its verdict is on a relative one, and they disagree in
 *     public ("Excellent (54–100)" on a mediocre-looking colour);
 *   - replacing the number with its rank makes all of it consistent, but detaches the
 *     number from the score it came from — 61 displayed as 97.
 *
 * Rather than argue the trade-off further, this module makes it switchable so the
 * options can be compared on the real map. Each mode maps a composite to the 0–100
 * number that is displayed and coloured by; `raw` is the historical behaviour, so the
 * default changes nothing.
 *
 * National band occupancy (Avoid → Excellent) as the app actually assigns it — i.e.
 * through getQualityCategories(), which is cohort quantiles under `raw` and the fixed
 * fifths otherwise. Measured over the shipped cohort in region_aggregates.json:
 *
 *   raw        20.3 / 19.7 / 20.3 / 19.8 / 19.8   (bands are cohort-relative here)
 *   stretch     0.5 / 15.8 / 58.2 / 24.0 /  1.5
 *   winsorized 10.8 / 23.5 / 33.9 / 21.7 / 10.1
 *   percentile 19.8 / 20.2 / 20.3 / 19.8 / 19.8
 *
 * Distinct values each mode can actually reach, over the same cohort: raw and stretch
 * 341, percentile 305, winsorized 274. Those were 46 / 46 / 46 / 28 while the composite
 * was rounded to an integer — and `raw` read 23.7 / 17.0 / 25.0 / 14.5 / 19.7, because
 * the quantile cuts had to fall between 200-way ties and could not land on fifths even
 * though that is exactly what they were asking for. They land there now.
 *
 * The trade runs: `raw` keeps the number honest and needs relative bands to say
 * anything; `stretch` and `winsorized` keep magnitude and spacing; `percentile` is
 * perfectly uniform but discards magnitude entirely.
 *
 * None of them ADDS information — the composite's resolution is the ceiling on what any
 * of them can express. That ceiling used to be the binding constraint: the composite was
 * rounded to an integer, which left 46 attainable values for 3,018 areas, 207 of them
 * tied on exactly 51, and every mode above inherited the ties (stretching merely spread
 * them into visible holes). computeQualityIndices now keeps one decimal, so the ties are
 * the data's own rather than an artefact of rounding, and the choice between these modes
 * is finally about presentation instead of about which one hides the collapse best.
 *
 * The numbers above are reproducible without a browser: expand `qualityCohort` from
 * src/data/region_aggregates.json, feed it to setQualityScaleCohort, and classify
 * scaleComposite() of every value with getQualityCategories().
 */

import { setQualityCohort } from './qualityBands.ts';

export type QualityScaleMode = 'raw' | 'stretch' | 'winsorized' | 'percentile';

export const QUALITY_SCALE_MODES: QualityScaleMode[] = ['raw', 'stretch', 'winsorized', 'percentile'];

/**
 * A cohort of composites shipped as ascending `[composite, count]` pairs.
 *
 * The composite is an integer, so all 3,018 postal areas compress to ~30 pairs —
 * small enough to ride along with `region_aggregates.json` and let the all-Finland
 * landing derive the same transform the full postal set would, without fetching it.
 */
export type QualityCohortHistogram = [number, number][];

const STORAGE_KEY = 'naapurustot-quality-scale';

/** Winsorization bounds for the `winsorized` mode, matching national_ranges.json's p2/p98. */
const WINSOR_LO = 0.02;
const WINSOR_HI = 0.98;

let mode: QualityScaleMode = 'raw';

try {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored && (QUALITY_SCALE_MODES as string[]).includes(stored)) mode = stored as QualityScaleMode;
} catch { /* localStorage unavailable */ }

export function getQualityScaleMode(): QualityScaleMode {
  return mode;
}

export function setQualityScaleMode(next: QualityScaleMode): void {
  mode = next;
  try { localStorage.setItem(STORAGE_KEY, next); } catch { /* localStorage unavailable */ }
  // Re-derive from the retained cohort rather than waiting for the next pass over
  // features: the all-Finland view has no postal features to pass (it paints 69
  // aggregates), so without this a mode switch there would leave `scaleFn` on the
  // previous mode and the map would keep painting the old numbers.
  deriveScaleFn();
  refreshBands();
}

/**
 * True when the active mode produces a number that already spans 0–100, so the verdict
 * bands can be the plain fixed fifths. Only `raw` cannot: its number lives in 38–67, so
 * fixed cuts would collapse into one band and the bands must follow the cohort instead.
 */
export function scaleUsesFixedBands(): boolean {
  return mode !== 'raw';
}

interface HasQuality { properties?: Record<string, unknown> | null }

/**
 * The composites of the cohort the active transform was derived from, ascending.
 *
 * The cohort is retained rather than only the function it produces, because both of
 * the things that invalidate the transform can happen with no features to hand: a mode
 * switch (Settings), and the all-Finland view, whose 69 features are per-region
 * aggregates and carry no composite cohort of their own.
 */
let cohort: number[] | null = null;

/**
 * The transform derived from `cohort` under the active mode, kept so values computed
 * OUTSIDE an applyQualityScale pass can be put on the same scale.
 *
 * The all-Finland view is the case that needs it: its features are per-region
 * aggregates built in metroAreas.ts from a population-weighted mean of the postal
 * areas' composites, long after applyQualityScale ran over those areas. Those regions
 * must be read against the POSTAL cohort — deriving a fresh transform from the 69
 * regional means would put the two views on different scales, and a region would change
 * colour depending on how you navigated to it.
 */
let scaleFn: (v: number) => number = (v) => v;

/**
 * Round to one decimal — the resolution the composite itself carries.
 *
 * `quality_display` is what the choropleth paints AND what the verdict bands are cut
 * on, so rounding it to an integer here would throw away the composite's decimal again
 * and put the ramp straight back on ~46 attainable values. The number shown to a reader
 * is rounded at the render site instead (panel, profile, social card, shortlist all call
 * Math.round), which keeps "51" on screen while the colour and the band still separate
 * a 50.6 from a 51.4.
 */
function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/** Put a composite on the active display scale, using the current cohort.
 *  Returns null for a missing value. */
export function scaleComposite(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? round1(scaleFn(v)) : null;
}

function quantile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))];
}

/**
 * Rebuild `scaleFn` from `cohort` under the active mode.
 *
 * Degenerate cohorts are left alone rather than stretched: if every area holds the same
 * composite there is no range to map onto 0–100, and inventing one would turn a tie into
 * a spread the data does not support.
 */
function deriveScaleFn(): void {
  const sorted = cohort;
  if (mode === 'raw' || !sorted || sorted.length === 0) {
    scaleFn = (v) => v;
    return;
  }

  if (mode === 'percentile') {
    // Midrank: ties centred, so a tied block sits where it actually is in the field
    // rather than being credited with the whole block (which skews the top band).
    const n = sorted.length;
    const bound = (value: number, strict: boolean) => {
      let lo = 0; let hi = n;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (strict ? sorted[mid] < value : sorted[mid] <= value) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    scaleFn = (v) => {
      const below = bound(v, true);
      const atOrBelow = bound(v, false);
      return ((below + (atOrBelow - below) / 2) / n) * 100;
    };
    return;
  }

  const lo = mode === 'winsorized' ? quantile(sorted, WINSOR_LO) : sorted[0];
  const hi = mode === 'winsorized' ? quantile(sorted, WINSOR_HI) : sorted[sorted.length - 1];
  if (hi <= lo) { scaleFn = (v) => v; return; } // no range to stretch — see docstring
  scaleFn = (v) => Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
}

/**
 * Put the cohort-relative bands on the SAME axis the choropleth paints.
 *
 * qualityBands cuts the colour ramp and the five verdict labels at the cohort's own
 * quantiles, and rescaleLayerToData feeds those cuts straight to the quality_index
 * layer — which paints `quality_display`. Handing it composite-space cuts (23–74
 * nationally) while the layer carries stretched 0–100 values would clamp almost every
 * area to an end of the ramp. Because every mode is monotone, quantiles of the display
 * values colour each area exactly as the raw quantiles did; only the numbers move.
 *
 * A missing cohort leaves the existing bands alone — clearing them here would drop the
 * caller into the fixed 0/20/40/60/80 fallback on a mode switch alone.
 */
function refreshBands(): void {
  if (!cohort || cohort.length === 0) return;
  setQualityCohort(cohort.map((v) => round1(scaleFn(v))));
}

/**
 * Adopt a cohort supplied as a `[composite, count]` histogram, without a pass over any
 * features.
 *
 * This is how the all-Finland landing gets a transform at all. It paints 69 per-region
 * aggregates from `region_aggregates.json` and never downloads the 3,018 postal areas,
 * so applyQualityScale never runs — and every non-raw mode silently degraded to the raw
 * composite, which is the bug this exists to close. The histogram ships alongside those
 * aggregates and is the same postal cohort applyQualityScale would have derived, so a
 * region keeps its number whether you reach it from the landing or from the full set.
 */
export function setQualityScaleCohort(histogram: QualityCohortHistogram, pooled = false): void {
  setNationalQualityCohort(histogram, pooled);
  const pinned = pooled ? pooledCohort : nationalCohort;
  if (!pinned) return;
  pooledActive = pooled;
  cohort = pinned;
  deriveScaleFn();
  refreshBands();
}

/**
 * The national postal cohort under the DEFAULT weights, pinned once
 * `region_aggregates.json` has been read.
 *
 * Without it the cohort was simply whichever set of areas was scored last. A cold
 * load of `?city=helsinki_metro` scored only that region's ~180 areas, so the verdict
 * bands were cut at Helsinki's own quantiles — Kallio's 52 read "Huono (47.9–52.1)" —
 * while reaching the same area from the all-Finland landing kept the national cohort
 * and read "Hyvä (51.7–56)". Same number, two verdicts, decided by navigation history.
 * National scope must mean national bands however the page was reached; the loaded
 * region is the cohort only under the explicit within-region scope (or a custom lens,
 * whose national distribution nothing ships).
 */
let nationalCohort: number[] | null = null;
/** The same for the scale all countries share: their residents, a fifth of whom each verdict holds. */
let pooledCohort: number[] | null = null;
/** And under the reader's own weights, from the reference sample (computeQualityIndices). */
let customPooledCohort: number[] | null = null;
/** Whether the active cohort is the residents of all countries. */
let pooledActive = false;

/** True when scores are compared across countries: the verdicts then say where an area
 *  stands rather than whether it is good (getQualityCategories). */
export function isPooledScale(): boolean {
  return pooledActive;
}

export function setNationalQualityCohort(histogram: QualityCohortHistogram, pooled = false): void {
  const expanded = expand(histogram);
  if (!expanded) return;
  if (pooled) pooledCohort = expanded; else nationalCohort = expanded;
}

export function setCustomPooledCohort(histogram: QualityCohortHistogram): void {
  customPooledCohort = expand(histogram);
}

function expand(histogram: QualityCohortHistogram): number[] | null {
  const expanded: number[] = [];
  for (const pair of histogram) {
    const [value, count] = pair;
    if (!Number.isFinite(value) || !Number.isFinite(count) || count <= 0) continue;
    for (let i = 0; i < count; i++) expanded.push(value);
  }
  return expanded.length === 0 ? null : expanded.sort((a, b) => a - b);
}

/** Test hook: forget the pinned national cohort. */
export function clearNationalQualityCohort(): void {
  nationalCohort = pooledCohort = customPooledCohort = null;
  pooledActive = false;
}

/**
 * Derive `quality_display` on every feature from its `quality_index`, under the active
 * mode. Separate from computeQualityIndices so switching modes does not re-run the
 * ~50-factor weighting — the composite has not changed, only how it is presented.
 *
 * The features passed here become the cohort: whatever is on screen is what the scale
 * and the bands describe. Pass POSTAL areas only — the 69 regional means are aggregates
 * of this cohort, not a cohort of their own (see `scaleFn`).
 */
export function applyQualityScale(features: HasQuality[], opts?: { national?: boolean; pooled?: boolean }): void {
  pooledActive = !!opts?.pooled;
  const pinned = opts?.national ? (pooledActive ? pooledCohort : nationalCohort) : pooledActive ? customPooledCohort : null;
  if (pinned) {
    // The cohort is the whole country's (or all countries' residents), whatever
    // subset happens to be loaded (see `nationalCohort`).
    cohort = pinned;
    deriveScaleFn();
    for (const f of features) {
      if (!f.properties) continue;
      const v = f.properties.quality_index;
      f.properties.quality_display = typeof v === 'number' && Number.isFinite(v) ? round1(scaleFn(v)) : null;
    }
    refreshBands();
    return;
  }

  const composites: number[] = [];
  for (const f of features) {
    const v = f.properties?.quality_index;
    if (typeof v === 'number' && Number.isFinite(v)) composites.push(v);
  }

  cohort = composites.sort((a, b) => a - b);
  deriveScaleFn();

  const display: number[] = [];
  for (const f of features) {
    if (!f.properties) continue;
    const v = f.properties.quality_index;
    const d = typeof v === 'number' && Number.isFinite(v) ? round1(scaleFn(v)) : null;
    f.properties.quality_display = d;
    if (d != null) display.push(d);
  }

  // Unlike refreshBands, this clears the bands when the pass found no composites —
  // an empty cohort genuinely has no quantiles, and that is the pre-existing contract
  // computeQualityIndices had when it called setQualityCohort itself.
  setQualityCohort(display);
}
