/**
 * The countries the map covers, and everything about them that code branches on.
 *
 * Adding a country starts here: give it an id, its ISO alpha-3 code, the shape of its
 * area ids and the prefix of its region ids. Code that needs to know "which country is
 * this" asks this file (directly or through areaId.ts / regions.ts); code that needs a
 * per-country value keys a `Partial<Record<CountryId, …>>` by the id. Nothing outside
 * this file should spell out `'se'`, `'no'` and the like to decide what a feature is.
 *
 * The HOME country is Finland: its area ids are the bare postal codes every existing
 * URL carries, its regions have no prefix, and its data is the default for anything a
 * per-country table leaves out (national ranges, stops, labels, quality-index inputs).
 */

export type CountryId = 'fi' | 'se' | 'no' | 'nl' | 'ie' | 'uk' | 'es' | 'fr';

export interface CountryDef {
  id: CountryId;
  /** ISO 3166-1 alpha-3, as the basemap tiles and Natural Earth borders name it. */
  iso3: string;
  /** The publisher's area-id format. Patterns must be disjoint across countries. */
  area: RegExp;
  /** Region-id prefix, three characters ending in `_` ('se_'); '' only for HOME. */
  regionPrefix: string;
  /** The country has a finer level a reader can switch to (public/data/fine/). */
  fine?: true;
}

export const HOME_COUNTRY: CountryId = 'fi';

export const COUNTRIES: readonly CountryDef[] = [
  // Paavo postal code, e.g. 00100.
  { id: 'fi', iso3: 'FIN', area: /^\d{5}$/, regionPrefix: '' },
  // SCB 2025: 4-digit municipality, then R and 3 digits for a RegSO (0180R030), or a
  // letter A–C and 4 digits for a DeSO, the finer level (0180C1090).
  { id: 'se', iso3: 'SWE', area: /^\d{4}([A-C]\d|R)\d{3}$/, regionPrefix: 'se_', fine: true },
  // SSB delområde: 4-digit municipality, 2-digit tract, then 00, e.g. 03010100.
  { id: 'no', iso3: 'NOR', area: /^\d{6}00$/, regionPrefix: 'no_' },
  // CBS wijk: WK, 4-digit gemeente, then two digits or letters, e.g. WK036301.
  { id: 'nl', iso3: 'NLD', area: /^WK\d{4}[0-9A-Z]{2}$/, regionPrefix: 'nl_' },
  // CSO Electoral Division: ED and the CSO's code, A or B for the halves of one cut by an
  // electoral area, e.g. ED017005.
  { id: 'ie', iso3: 'IRL', area: /^ED\d{6,7}[AB]?$/, regionPrefix: 'ie_' },
  // England's and Wales' MSOA (E02…, W02…), Scotland's Intermediate Zone (S02…) or Northern
  // Ireland's Super Data Zone (N21…).
  { id: 'uk', iso3: 'GBR', area: /^(?:[EWS]02|N21)\d{6}$/, regionPrefix: 'uk_' },
  // A municipality (ES28079) or a part of a large one, by its first census section (ES2807901001).
  { id: 'es', iso3: 'ESP', area: /^ES\d{5}(?:\d{5})?$/, regionPrefix: 'es_' },
  // A postal code (FR14170), an INSEE grand quartier (FR7510101) or part of one (FR290190101).
  { id: 'fr', iso3: 'FRA', area: /^FR\d[\dAB]\d{3}(?:\d{2}){0,2}$/, regionPrefix: 'fr_' },
];

export const COUNTRY_IDS: readonly CountryId[] = COUNTRIES.map((c) => c.id);

/** Countries other than HOME — the ones whose regions carry a prefix. */
export const PREFIXED_COUNTRIES: readonly CountryDef[] = COUNTRIES.filter((c) => c.regionPrefix);

export function countryDef(id: CountryId): CountryDef {
  return COUNTRIES.find((c) => c.id === id)!;
}

/** Whether `id` names a whole country, as the World view's country shapes do. */
export const isCountryId = (id: string): id is CountryId => (COUNTRY_IDS as readonly string[]).includes(id);

/** Country of a region id (the one whose prefix it carries, else HOME) or of a country id. */
export function regionCountry(id: string): CountryId {
  for (const c of PREFIXED_COUNTRIES) if (id === c.id || id.startsWith(c.regionPrefix)) return c.id;
  return HOME_COUNTRY;
}

/** Whether a region can be shown in smaller areas too. */
export const hasFineAreas = (regionId: string): boolean => !!countryDef(regionCountry(regionId)).fine;

/** Country whose area-id pattern `id` matches, or null. */
export function areaCountry(id: string): CountryId | null {
  for (const c of COUNTRIES) if (c.area.test(id)) return c.id;
  return null;
}

/** The locale key of a region's or a country's name. */
export const placeKey = (id: string): string => (isCountryId(id) ? `city.scope.${id}` : `city.${id}`);

/** HOME-first lookup in a per-country table: the country's own entry, else `fallback`. */
export function forCountry<T>(table: Partial<Record<CountryId, T>> | undefined, country: CountryId | null | undefined, fallback: T): T {
  return (country && table?.[country]) ?? fallback;
}
