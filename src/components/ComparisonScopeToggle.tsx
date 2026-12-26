import React from 'react';
import { t, useI18nVersion } from '../utils/i18n';
import type { CountryId } from '../utils/areaId';
import { HOME_ONLY } from '../utils/site';
import { scopeLabel, type ComparisonScope } from '../utils/comparisonScope';

interface ComparisonScopeToggleProps {
  scope: ComparisonScope;
  onChange: (scope: ComparisonScope) => void;
  disabled: boolean;
  /** Several regions on the map: 'region' then means all of them together, so say "these regions". */
  multi?: boolean;
  /** The country on the map, null when there are several. */
  country?: CountryId | null;
  /** The scopes to choose from, when 'country' is one of them: a list instead of a switch. */
  options?: readonly ComparisonScope[];
}

const SCOPE_ICON = (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4" aria-hidden="true">
    <path fillRule="evenodd" d="M4.25 2A2.25 2.25 0 002 4.25v2.5A2.25 2.25 0 004.25 9h2.5A2.25 2.25 0 009 6.75v-2.5A2.25 2.25 0 006.75 2h-2.5zm0 9A2.25 2.25 0 002 13.25v2.5A2.25 2.25 0 004.25 18h2.5A2.25 2.25 0 009 15.75v-2.5A2.25 2.25 0 006.75 11h-2.5zm9-9A2.25 2.25 0 0011 4.25v2.5A2.25 2.25 0 0013.25 9h2.5A2.25 2.25 0 0018 6.75v-2.5A2.25 2.25 0 0015.75 2h-2.5zm0 9A2.25 2.25 0 0011 13.25v2.5A2.25 2.25 0 0013.25 18h2.5A2.25 2.25 0 0018 15.75v-2.5A2.25 2.25 0 0015.75 11h-2.5z" clipRule="evenodd" />
  </svg>
);

export const ComparisonScopeToggle: React.FC<ComparisonScopeToggleProps> = React.memo(({ scope, onChange, disabled, multi = false, country = null, options }) => {
  useI18nVersion();
  const isRegion = scope === 'region';
  const label = scopeLabel(scope, country, multi);
  const hint = t(isRegion ? (multi ? 'scope.region_multi' : 'scope.active_hint')
    : !HOME_ONLY ? `scope.${scope}_hint` : multi ? 'scope.national_hint_multi' : 'scope.national_hint');
  const look = `text-sm font-medium rounded-lg md:rounded-xl px-2.5 py-1.5 md:px-3 md:py-0 md:h-11 transition-colors focus:outline-none focus:ring-2 focus-within:ring-2 focus:ring-brand-400 focus-within:ring-brand-400
        ${disabled
          ? 'bg-surface-300/60 text-surface-400 cursor-not-allowed dark:bg-surface-700/40 dark:text-surface-500'
          : scope !== 'all'
            ? 'bg-amber-500/90 hover:bg-amber-600/90 text-white'
            : 'md:bg-transparent md:hover:bg-surface-100/50 md:dark:hover:bg-surface-800/30 bg-surface-200/80 hover:bg-surface-300/80 text-surface-600 dark:bg-surface-700/60 dark:hover:bg-surface-600/60 dark:text-surface-300 md:dark:bg-transparent'
        }`;
  const face = (
    <span className="flex items-center gap-1.5">
      {SCOPE_ICON}
      <span className="hidden md:inline whitespace-nowrap">{label}</span>
    </span>
  );

  // The browser's own list, laid invisibly over the same button face.
  if (options) return (
    <div className={`relative flex items-center ${look}`} title={hint}>
      {face}
      <select value={scope} onChange={(e) => onChange(e.target.value as ComparisonScope)} aria-label={t('scope.label')}
        className="absolute inset-0 w-full opacity-0 cursor-pointer text-surface-900">
        {options.map((o) => <option key={o} value={o}>{scopeLabel(o, country, multi)}</option>)}
      </select>
    </div>
  );

  return (
    <button onClick={() => onChange(isRegion ? 'all' : 'region')} disabled={disabled} className={look}
      title={disabled ? label : hint} aria-label={t('scope.label')}>
      {face}
    </button>
  );
});
ComparisonScopeToggle.displayName = 'ComparisonScopeToggle';
