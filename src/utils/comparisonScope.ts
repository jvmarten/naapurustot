import type { CountryId } from './areaId';
import { t } from './i18n';
import { HOME_ONLY } from './site';

/** What a score is a standing in: everything on one scale ('all'), each country on its own
 *  ('country', offered only where that differs), or the regions on the map ('region'). */
export type ComparisonScope = 'all' | 'country' | 'region';

/** A scope's name. `country`: the one on the map, null when there are several. */
export function scopeLabel(scope: ComparisonScope, country: CountryId | null, multi = false): string {
  if (scope === 'region') return t(multi ? 'scope.region_multi' : 'scope.region');
  if (scope === 'country') return t(country ? `scope.all_${country}` : 'scope.all_mixed');
  return t(HOME_ONLY ? 'scope.all' : 'scope.all_countries');
}
