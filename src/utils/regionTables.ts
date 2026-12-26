/**
 * The other countries' region tables, kept out of the map's JavaScript.
 *
 * regions.ts builds REGIONS when it is first evaluated, and much is derived from it at
 * module scope, so the tables must be in hand before that: main.tsx awaits
 * loadRegionTables() before it imports the map or a profile page. naapurustot.fi shows
 * Finland alone and never fetches them. Tests and build scripts, which have no server,
 * import regionTablesAll.ts instead.
 *
 * One file per country (public/data/region_tables/<id>.json, written by build:data from
 * regionsSe.ts and its siblings), so a file that fails to load costs only its own country.
 *
 * Their source rows come along (public/data/country_sources.json): vite.config.ts leaves the
 * countries' part of data_sources.json out of the bundle.
 */
import { PREFIXED_COUNTRIES } from './countries.ts';
import { HOME_ONLY } from './site.ts';

/** [region id, west, south, east, north, municipality count] */
export type RegionRow = readonly [string, number, number, number, number, number];

/** The part of data_sources.json that is about other countries, once loaded. */
export const countrySources: { publishers: Record<string, unknown>; countries: Record<string, unknown> } = { publishers: {}, countries: {} };

/** Every loaded row, in the registry's country order. */
export const regionRows: RegionRow[] = [];

let loading: Promise<void> | null = null;

export function loadRegionTables(): Promise<void> {
  if (HOME_ONLY) return Promise.resolve();
  const get = <T>(file: string, none: T): Promise<T> => fetch(`/data/${file}.json`)
    .then((r) => (r.ok ? r.json() as Promise<T> : none))
    .catch(() => none);
  return loading ??= Promise.all([
    get<Partial<typeof countrySources>>('country_sources', {}),
    ...PREFIXED_COUNTRIES.map(({ id }) => get<RegionRow[]>(`region_tables/${id}`, [])),
  ]).then(([sources, ...tables]) => {
    Object.assign(countrySources, sources);
    regionRows.push(...tables.flat());
  });
}
