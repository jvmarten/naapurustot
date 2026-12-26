import type { MinMax, QualityCalibration } from './qualityIndex.ts';
import { HOME_COUNTRY, type CountryId } from './countries.ts';

/** national_ranges.json. */
export interface RangesFile {
  ranges: Record<string, MinMax>;
  countries?: Partial<Record<CountryId, {
    ranges: Record<string, MinMax>;
    /** Finland's range in this country's units, where the two count differently. */
    shared?: Record<string, number[]>;
  }>>;
  calibration?: QualityCalibration;
}

export type CountryRangeSet = Partial<Record<CountryId, Map<string, MinMax>>> & { calibration?: QualityCalibration };

/**
 * The two sets of ranges computeQualityIndices can score with. `shared` is Finland's scale in
 * every country, so a score means the same everywhere (the default). `own` scores each country
 * against itself, calibrated so that a median area reads the same in each: a standing within
 * the country, which says nothing across a border. For Finland the two are the same.
 *
 * Used by the app (nationalRanges.ts) and by the build scripts, which cannot import that file.
 */
export function countrySets(file: RangesFile): { shared: CountryRangeSet; own: CountryRangeSet } {
  const home = new Map(Object.entries(file.ranges));
  const shared: CountryRangeSet = { [HOME_COUNTRY]: home };
  const own: CountryRangeSet = { [HOME_COUNTRY]: home, calibration: file.calibration };
  for (const [id, entry] of Object.entries(file.countries ?? {})) {
    const c = id as CountryId;
    own[c] = new Map(Object.entries(entry.ranges));
    // What the country has data for; a property Finland has no range for keeps the country's own.
    shared[c] = new Map(Object.entries(entry.ranges).map(([key, r]) => {
      const s = entry.shared?.[key];
      return [key, s ? { min: s[0], max: s[1], avg: r.avg } : home.get(key) ?? r];
    }));
  }
  return { shared, own };
}
