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
 */
import { PREFIXED_COUNTRIES } from './countries.ts';
import { HOME_ONLY } from './site.ts';

/** [region id, west, south, east, north, municipality count] */
export type RegionRow = readonly [string, number, number, number, number, number];

/** Every loaded row, in the registry's country order. */
export const regionRows: RegionRow[] = [];

let loading: Promise<void> | null = null;

export function loadRegionTables(): Promise<void> {
  if (HOME_ONLY) return Promise.resolve();
  return loading ??= Promise.all(PREFIXED_COUNTRIES.map(({ id }) =>
    fetch(`/data/region_tables/${id}.json`)
      .then((r) => (r.ok ? r.json() as Promise<RegionRow[]> : []))
      .catch(() => []),
  )).then((tables) => { regionRows.push(...tables.flat()); });
}
