import { t } from '../utils/i18n';
import { placeKey } from '../utils/countries';

const CLOSE_ICON = (
  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
  </svg>
);

// Focus falls through to the global :focus-visible outline (3:1 on white; a brand-400
// ring would not be).
const BTN = 'flex-1 px-3 min-h-[44px] md:min-h-[32px] rounded-lg text-sm font-semibold whitespace-nowrap transition-colors';

interface RegionSwitchPromptProps {
  /** Region id the user tapped (a seutukunta not currently on the map). */
  region: string;
  /** Display name, when `region` is not a region id (a country tapped in a country's view). */
  name?: string;
  /** How many regions are on the map now — 1 offers "show both", more "add to map". */
  shownCount: number;
  onSwitch: () => void;
  /** Left out for a country that is on the other site: the card then only offers to go there. */
  onAdd?: () => void;
  onClose: () => void;
}

/**
 * Card offered after a tap on a neighbouring seutukunta in a region view: switch the
 * map to it, or show its postal-code areas alongside the current ones. The same card
 * serves a tap on another country in a national view of some countries (switch to that
 * country, or show it too). The name gets a
 * row of its own so a long one ("Saarijärven–Viitasaaren seutu") is never truncated on
 * a phone. A labelled group, not a dialog — it never takes focus from the map
 * (arrow-key panning), and App announces it through the shared live region.
 */
export function RegionSwitchPrompt({ region, name, shownCount, onSwitch, onAdd, onClose }: RegionSwitchPromptProps) {
  return (
    <div
      role="group"
      aria-labelledby="region-switch-name"
      className="pointer-events-auto w-72 max-w-[92vw] p-2 pt-1 rounded-xl shadow-2xl
                 bg-white dark:bg-surface-900 text-surface-900 dark:text-white ring-1 ring-surface-200 dark:ring-surface-700"
    >
      <div className="flex items-center gap-2 pl-1">
        <span id="region-switch-name" className="flex-1 min-w-0 truncate text-sm font-semibold">{name ?? t('city.' + region)}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('aria.close')}
          className="shrink-0 -mr-1 flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-[32px] md:min-h-[32px] rounded-lg text-surface-500 hover:text-surface-800 dark:text-surface-400 dark:hover:text-white"
        >
          {CLOSE_ICON}
        </button>
      </div>
      {!onAdd && <p className="px-1 pb-2 text-xs text-surface-600 dark:text-surface-300">{t('region_switch.global_note')}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={onSwitch} className={`${BTN} bg-brand-600 hover:bg-brand-700 text-white`}>
          {t(onAdd ? 'region_switch.switch' : 'region_switch.open_global')}
        </button>
        {onAdd && <button
          type="button"
          onClick={onAdd}
          className={`${BTN} bg-surface-100 hover:bg-surface-200 text-surface-700 dark:bg-surface-800 dark:hover:bg-surface-700 dark:text-surface-200`}
        >
          {t(shownCount > 1 ? 'region_switch.add' : 'region_switch.show_both')}
        </button>}
      </div>
    </div>
  );
}

interface RegionChipsProps {
  /** Every region (or, in the national view, country) on the map, primary first. Any of them can go — removing the primary
   *  promotes the next one (regionReducer) — so the region you started from is not stuck. */
  regions: readonly string[];
  onRemove: (region: string) => void;
}

/** Removable chips for the regions on the map (shown once there are two or more), under the search bar. */
export function RegionChips({ regions, onRemove }: RegionChipsProps) {
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {regions.map((r) => {
        const name = t(placeKey(r));
        return (
          <span
            key={r}
            className="inline-flex items-center max-w-full pl-2.5 rounded-full text-xs font-medium shadow
                       bg-white dark:bg-surface-900 text-surface-800 dark:text-surface-100 ring-1 ring-surface-200 dark:ring-surface-700"
          >
            <span className="truncate">{name}</span>
            <button
              type="button"
              onClick={(e) => {
                // This button is about to unmount: hand focus to a surviving chip (or the
                // map) so a keyboard user isn't dropped onto <body>.
                const chip = e.currentTarget.parentElement;
                ((chip?.nextElementSibling ?? chip?.previousElementSibling)?.querySelector('button')
                  ?? document.querySelector<HTMLElement>('.maplibregl-canvas'))?.focus();
                onRemove(r);
              }}
              aria-label={t('region_switch.remove').replace('{city}', name)}
              className="shrink-0 flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-[32px] md:min-h-[32px] rounded-full text-surface-500 hover:text-surface-800 dark:text-surface-400 dark:hover:text-white"
            >
              {CLOSE_ICON}
            </button>
          </span>
        );
      })}
    </div>
  );
}

interface BackToScopeProps {
  /** Label of the national view to return to: "Suomi", "Suomi + Espanja" or "Maailma". */
  name: string;
  onBack: () => void;
}

/**
 * The way back out of a region view to the national view it was entered from — the
 * reverse of the panel's "explore areas" button, which otherwise has no counterpart
 * short of reopening the region selector. Under the search bar, beside the region chips.
 */
export function BackToScope({ name, onBack }: BackToScopeProps) {
  return (
    <button
      type="button"
      onClick={onBack}
      className="mt-1.5 inline-flex items-center gap-1 max-w-full pl-2 pr-3 min-h-[44px] md:min-h-[30px] rounded-full text-xs font-semibold shadow
                 bg-white dark:bg-surface-900 text-brand-700 dark:text-brand-300 ring-1 ring-surface-200 dark:ring-surface-700
                 hover:bg-surface-50 dark:hover:bg-surface-800 transition-colors"
    >
      <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
      </svg>
      <span className="truncate">{t('region_switch.back').replace('{name}', name)}</span>
    </button>
  );
}
