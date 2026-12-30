import type { CountryRanges, MinMax, QualityCalibration } from './qualityIndex.ts';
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
  /** scripts/score_reference.json. */
  centre?: { median: number; countries: string[] };
}

export type CountryRangeSet = Exclude<CountryRanges, Map<string, MinMax>>;

/**
 * The two sets of ranges computeQualityIndices can score with. `shared` is Finland's scale in
 * every country with the typical resident of them all at 50, so a score means the same everywhere. `own` scores each country
 * against itself, calibrated so that a median area reads the same in each: a standing within
 * the country, which says nothing across a border.
 *
 * Used by the app (nationalRanges.ts) and by the build scripts, which cannot import that file.
 */
export function countrySets(file: RangesFile): { shared: CountryRangeSet; own: CountryRangeSet } {
  const home = new Map(Object.entries(file.ranges));
  const shared: CountryRangeSet = { [HOME_COUNTRY]: home, centre: file.centre };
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
