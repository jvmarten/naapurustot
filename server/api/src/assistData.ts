/**
 * What the AI assistant (assist.ts) can look up: Finland's postal areas with the figures the
 * map shows, from data/assist_areas.json (written by scripts/build_assist_data.mjs in
 * build:data), and the three tools the model calls over them.
 *
 * Searches, rankings, medians and percentiles read measured values only. A neighbour estimate
 * of a price or rent is handed over beside an area that has no measured one, marked as an
 * estimate, and never decides who matches: the same rule as on the map.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

type Lang = 'fi' | 'en' | 'sv';
/** Which quality index: Finland against itself (naapurustot.fi) or every country on one scale. */
export type Scale = 'home' | 'global';

export interface Metric {
  id: string;
  label: Record<Lang, string>;
  unit: string;
  decimals: number;
  better: 'high' | 'low' | null;
  about: string;
  /** One value per municipality: it cannot tell two areas of one town apart. */
  municipal: boolean;
  year: number | string | null;
}

type Row = Record<string, string | number | null>;
export interface Area {
  pno: string;
  name: string;
  nameSv: string | null;
  municipality: string;
  region: string;
  lon: number | null;
  lat: number | null;
  row: Row;
}

interface DataFile {
  metrics: Metric[];
  regions: Record<string, Record<Lang, string>>;
  municipalities_sv: Record<string, string>;
  areas: { keys: string[]; cols: (string | number | null)[][] };
}

// src/ under tsx and dist/ in the container both sit beside data/.
const file = JSON.parse(readFileSync(path.join(__dirname, '..', 'data', 'assist_areas.json'), 'utf-8')) as DataFile;

export const METRICS: readonly Metric[] = file.metrics;
const METRIC_BY_ID = new Map(METRICS.map((m) => [m.id, m]));

const AREAS: Area[] = file.areas.cols[0].map((_, i) => {
  const row: Row = Object.fromEntries(file.areas.keys.map((k, c) => [k, file.areas.cols[c][i]]));
  return {
    pno: row.pno as string,
    name: row.name as string,
    nameSv: row.name_sv as string | null,
    municipality: row.municipality as string,
    region: row.region as string,
    lon: row.lon as number | null,
    lat: row.lat as number | null,
    row,
  };
});
const AREA_BY_PNO = new Map(AREAS.map((a) => [a.pno, a]));

export const areaByPno = (pno: string): Area | undefined => AREA_BY_PNO.get(pno);

/** An area's measured value, or null. */
export function valueOf(area: Area, metric: string, scale: Scale): number | null {
  const v = area.row[metric === 'quality' ? `quality_${scale}` : metric];
  return typeof v === 'number' ? v : null;
}

/** The neighbour estimate, only where nothing was measured. */
function estimateOf(area: Area, metric: string, scale: Scale): number | null {
  const v = area.row[`${metric}_est`];
  return typeof v === 'number' && valueOf(area, metric, scale) === null ? v : null;
}

const sortedCache = new Map<string, number[]>();
/** The share of Finland's areas with a lower value, 0–99: no area is higher than itself. */
function percentile(metric: string, scale: Scale, value: number): number {
  const key = `${metric}:${scale}`;
  let sorted = sortedCache.get(key);
  if (!sorted) {
    sorted = AREAS.map((a) => valueOf(a, metric, scale)).filter((v): v is number => v !== null).sort((a, b) => a - b);
    sortedCache.set(key, sorted);
  }
  return Math.min(99, Math.round(shareBelow(sorted, value)));
}

/** The share of a sorted list below a value, 0–100. */
function shareBelow(sorted: number[], value: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < value) lo = mid + 1; else hi = mid;
  }
  return sorted.length ? (lo / sorted.length) * 100 : 0;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : Number(((s[mid - 1] + s[mid]) / 2).toFixed(4));
}

// ── Places ──

/** Something the model should read and correct, handed back as a failed tool result. */
export class LookupError extends Error {}

const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

const names = (a: Area): string[] => [a.name, a.nameSv ?? ''].filter(Boolean).map(fold);
const inMunicipality = (a: Area, q: string): boolean => fold(a.municipality) === q || fold(file.municipalities_sv[a.municipality] ?? '') === q;
const listed = (areas: Area[]): string => areas.slice(0, 12).map((a) => `${a.name}, ${a.municipality} (${a.pno})`).join('; ');

/** The areas a name can mean: a postal code, a name, or part of one ("Töölö"), with an optional ", municipality". */
function areasNamed(query: string): Area[] {
  const [head, tail] = query.split(',').map(fold);
  const byCode = AREA_BY_PNO.get(head);
  if (byCode) return [byCode];
  if (!head) return [];
  const pool = tail ? AREAS.filter((a) => inMunicipality(a, tail)) : AREAS;
  const exact = pool.filter((a) => names(a).includes(head));
  if (exact.length) return exact;
  return head.length < 3 ? [] : pool.filter((a) => names(a).some((n) => n.includes(head)));
}

/** The areas inside a place: a municipality, a region, or the areas a name can mean. */
function areasIn(place: string): Area[] {
  const q = fold(place);
  const town = AREAS.filter((a) => inMunicipality(a, q));
  if (town.length) return town;
  const region = Object.entries(file.regions).find(([id, label]) => fold(id) === q || Object.values(label).some((l) => fold(l) === q));
  if (region) return AREAS.filter((a) => a.region === region[0]);
  const found = areasNamed(place);
  if (!found.length) throw new LookupError(`No municipality, region or area in Finland is called "${place}". Use the base form of the name.`);
  return found;
}

const KM_PER_DEG = 111.32;
function kmBetween(a: { lon: number; lat: number }, b: { lon: number; lat: number }): number {
  const dx = (a.lon - b.lon) * KM_PER_DEG * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  const dy = (a.lat - b.lat) * KM_PER_DEG;
  return Math.hypot(dx, dy);
}

/** The middle of a named place, for distances. Refuses a name that means places far apart. */
function centreOf(place: string): { lon: number; lat: number } {
  const all = areasIn(place).filter((a) => a.lon !== null && a.lat !== null) as (Area & { lon: number; lat: number })[];
  if (!all.length) throw new LookupError(`"${place}" has no known position.`);
  if (new Set(all.map((a) => a.municipality)).size > 1 && all.some((a) => kmBetween(a, all[0]) > 30)) {
    throw new LookupError(`"${place}" could mean several places: ${listed(all)}. Add the municipality, as in "Name, Municipality".`);
  }
  return { lon: all.reduce((s, a) => s + a.lon, 0) / all.length, lat: all.reduce((s, a) => s + a.lat, 0) / all.length };
}

/** One area by name or code. */
function oneArea(query: string): Area {
  const found = areasNamed(query);
  // A town's own name comes before areas that merely contain it ("Helsinki keskusta").
  const town = AREAS.filter((a) => inMunicipality(a, fold(query)));
  if (found.length === 1 && (town.length < 2 || names(found[0]).includes(fold(query)))) return found[0];
  if (town.length > 1) throw new LookupError(`"${query}" is a municipality of ${town.length} areas. Use search_areas with place "${query}".`);
  if (found.length) throw new LookupError(`"${query}" could mean: ${listed(found)}. Ask again with the postal code.`);
  throw new LookupError(`No area in Finland is called "${query}". Use the base form of the name or a postal code.`);
}

// ── Tools ──

const metricId = z.enum(METRICS.map((m) => m.id) as [string, ...string[]]);
const near = z.object({
  place: z.string().max(80).describe('Municipality, area name or postal code'),
  max_km: z.number().positive().max(200).describe('Straight-line distance'),
});
const limit = z.number().int().min(1).max(10);

const searchInput = z.object({
  place: z.string().max(80).optional().describe('Only areas inside this municipality, region or named area'),
  near: near.optional().describe('Only areas within a distance of a place, such as a workplace'),
  filters: z.array(z.object({ metric: metricId, min: z.number().optional(), max: z.number().optional() })).max(8).optional()
    .describe('Hard limits in the metric\'s own unit'),
  rank_by: z.array(z.object({ metric: metricId, want: z.enum(['high', 'low']), weight: z.number().min(1).max(3).optional() })).max(6).optional()
    .describe('What matters, best first. Without it areas are ranked by quality'),
  min_population: z.number().int().min(0).optional().describe('Default 500, so that nearly empty areas stay out'),
  limit: limit.optional().describe('Default 6'),
});
const getInput = z.object({
  areas: z.array(z.string().max(80)).min(1).max(5).describe('Names ("Kallio, Helsinki") or postal codes'),
  metrics: z.array(metricId).max(20).optional().describe('Only these metrics. Leave out for the main ones'),
});
const similarInput = z.object({
  area: z.string().max(80).describe('The area to match, by name or postal code'),
  place: z.string().max(80).optional().describe('Only areas inside this municipality or region'),
  near: near.optional(),
  limit: limit.optional().describe('Default 5'),
});

const MAIN_METRICS = [
  'quality', 'population', 'price_sqm', 'rent_sqm', 'income', 'unemployment_pct', 'higher_education_pct', 'crime', 'noise_db', 'tree_canopy_pct',
  'water_distance_m', 'transit_stops', 'walkability', 'groceries', 'schools', 'daycares', 'families_pct', 'owner_occupied_pct',
  'detached_houses_pct', 'building_year', 'population_density',
];
/** What "similar" means: housing, daily life and surroundings. Not who lives there by origin or language. */
const SIMILAR_METRICS = [
  'price_sqm', 'rent_sqm', 'income', 'population_density', 'detached_houses_pct', 'owner_occupied_pct', 'apartment_size_m2', 'building_year',
  'families_pct', 'transit_stops', 'walkability', 'restaurants', 'noise_db', 'tree_canopy_pct', 'water_distance_m',
];
const MIN_SHARED = 10;

/** One lookup for the model, plus what the page needs to show its own figures. */
interface ToolOutcome { result: unknown; areas: Area[]; metrics: string[] }

/** An area's figures as the model reads them: value, and the share of Finland's areas below it. */
function describe(area: Area, metrics: string[], scale: Scale): Record<string, unknown> {
  const figures: Record<string, unknown> = {};
  for (const id of metrics) {
    const v = valueOf(area, id, scale);
    const est = estimateOf(area, id, scale);
    if (v !== null) figures[id] = { value: v, higher_than_pct_of_finland: percentile(id, scale, v) };
    else if (est !== null) figures[id] = { estimate: est };
    else figures[id] = null;
  }
  return { postal_code: area.pno, name: area.name, municipality: area.municipality, figures };
}

const unique = (ids: string[]): string[] => [...new Set(ids)];
const hasPosition = (a: Area): a is Area & { lon: number; lat: number } => a.lon !== null && a.lat !== null;

/** The areas a search starts from, with the distance when one was asked for. */
function scope(place: string | undefined, around: z.infer<typeof near> | undefined): { areas: Area[]; km: Map<string, number> } {
  let areas = place ? areasIn(place) : AREAS;
  const km = new Map<string, number>();
  if (around) {
    const centre = centreOf(around.place);
    areas = areas.filter((a) => {
      if (!hasPosition(a)) return false;
      const d = kmBetween(a, centre);
      if (d > around.max_km) return false;
      km.set(a.pno, Number(d.toFixed(1)));
      return true;
    });
  }
  return { areas, km };
}

function searchAreas(input: z.infer<typeof searchInput>, scale: Scale): ToolOutcome {
  const { areas: start, km } = scope(input.place, input.near);
  const inhabited = start.filter((a) => (valueOf(a, 'population', scale) ?? 0) >= (input.min_population ?? 500));
  const filters = input.filters ?? [];
  const rank = input.rank_by?.length ? input.rank_by : [{ metric: 'quality', want: 'high' as const, weight: 1 }];
  const metrics = unique([...filters, ...rank].map((m) => m.metric));

  // An area without a figure can be neither matched nor ranked by it, and is counted instead.
  const missing = Object.fromEntries(metrics
    .map((id) => [id, inhabited.filter((a) => valueOf(a, id, scale) === null).length] as const)
    .filter(([, n]) => n > 0));
  const matches = inhabited.filter((a) => metrics.every((id) => valueOf(a, id, scale) !== null)
    && filters.every((f) => {
      const v = valueOf(a, f.metric, scale) as number;
      return v >= (f.min ?? -Infinity) && v <= (f.max ?? Infinity);
    }));

  // Each wish scored by standing among the matches, so a metric's unit or spread cannot outweigh another.
  const wishes = rank.map((r) => {
    const good = (a: Area): number => (valueOf(a, r.metric, scale) as number) * (r.want === 'high' ? 1 : -1);
    return { good, weight: r.weight ?? 1, sorted: matches.map(good).sort((x, y) => x - y) };
  });
  const score = (a: Area): number => wishes.reduce((s, w) => s + shareBelow(w.sorted, w.good(a)) * w.weight, 0);
  const best = matches.map((area) => ({ area, score: score(area) }))
    .sort((a, b) => b.score - a.score || (a.area.pno < b.area.pno ? -1 : 1))
    .slice(0, input.limit ?? 6);

  const shown = unique([...metrics, 'quality', 'population', 'price_sqm', 'rent_sqm']);
  return {
    areas: best.map((b) => b.area),
    metrics,
    result: {
      areas_considered: inhabited.length,
      matching: matches.length,
      ...(Object.keys(missing).length ? { left_out_for_no_measured_value: missing } : {}),
      median_of_considered: Object.fromEntries(metrics.map((id) => [id, median(inhabited.map((a) => valueOf(a, id, scale)).filter((v): v is number => v !== null))])),
      best: best.map(({ area }) => ({ ...describe(area, shown, scale), ...(km.has(area.pno) ? { km: km.get(area.pno) } : {}) })),
    },
  };
}

function getAreas(input: z.infer<typeof getInput>, scale: Scale): ToolOutcome {
  const areas: Area[] = [];
  const problems: string[] = [];
  for (const query of input.areas) {
    try {
      const area = oneArea(query);
      if (!areas.includes(area)) areas.push(area);
    } catch (err) {
      if (!(err instanceof LookupError)) throw err;
      problems.push(err.message);
    }
  }
  if (!areas.length) throw new LookupError(problems.join(' '));
  const metrics = input.metrics?.length ? unique(input.metrics) : MAIN_METRICS;
  return {
    areas,
    metrics: input.metrics?.length ? metrics : [],
    result: { areas: areas.map((a) => describe(a, metrics, scale)), ...(problems.length ? { problems } : {}) },
  };
}

function similarAreas(input: z.infer<typeof similarInput>, scale: Scale): ToolOutcome {
  const target = oneArea(input.area);
  const { areas, km } = scope(input.place, input.near);
  const standing = (a: Area, id: string): number | null => {
    const v = valueOf(a, id, scale);
    return v === null ? null : percentile(id, scale, v);
  };
  const wanted = SIMILAR_METRICS.map((id) => [id, standing(target, id)] as const).filter((m): m is readonly [string, number] => m[1] !== null);
  const best = areas
    .filter((a) => a !== target && (valueOf(a, 'population', scale) ?? 0) >= 500)
    .map((area) => {
      const gaps = wanted.map(([id, v]) => [v, standing(area, id)] as const).filter((g): g is readonly [number, number] => g[1] !== null).map(([x, y]) => Math.abs(x - y));
      return { area, shared: gaps.length, gap: gaps.reduce((s, g) => s + g, 0) / (gaps.length || 1) };
    })
    .filter((c) => c.shared >= Math.min(MIN_SHARED, wanted.length))
    .sort((a, b) => a.gap - b.gap || (a.area.pno < b.area.pno ? -1 : 1))
    .slice(0, input.limit ?? 5);
  const shown = ['price_sqm', 'rent_sqm', 'population_density', 'detached_houses_pct', 'building_year', 'transit_stops', 'tree_canopy_pct', 'quality'];
  return {
    areas: [target, ...best.map((b) => b.area)],
    metrics: [],
    result: {
      compared_on: wanted.map(([id]) => id),
      target: describe(target, shown, scale),
      most_similar_first: best.map(({ area }) => ({ ...describe(area, shown, scale), ...(km.has(area.pno) ? { km: km.get(area.pno) } : {}) })),
    },
  };
}

const schema = (s: z.ZodType): { type: 'object' } & Record<string, unknown> => {
  const { $schema: _unused, ...json } = z.toJSONSchema(s) as Record<string, unknown>;
  return json as { type: 'object' } & Record<string, unknown>;
};

/** In a fixed order: the tool list heads the cached prompt. */
export const TOOLS = [
  {
    name: 'search_areas',
    description: 'Find the best areas for a set of limits and wishes. Use it for "where should I live" and "which areas are the cheapest / greenest / quietest" questions, in all of Finland or inside a place. Only measured values can match, so prices leave out areas without enough sales.',
    input_schema: schema(searchInput),
  },
  {
    name: 'get_areas',
    description: 'Get the figures of one to five named areas, for questions about an area and for comparing areas. Each figure comes with its standing among Finland\'s areas.',
    input_schema: schema(getInput),
  },
  {
    name: 'similar_areas',
    description: 'Find areas most like a given one in housing, density, services and surroundings, in all of Finland or inside a place.',
    input_schema: schema(similarInput),
  },
];

/** Run one tool call. Throws LookupError, in words the model can act on, for anything it got wrong. */
export function runTool(name: string, input: unknown, scale: Scale): ToolOutcome {
  const parse = <T>(s: z.ZodType<T>): T => {
    const parsed = s.safeParse(input);
    if (!parsed.success) throw new LookupError(`Invalid input: ${z.prettifyError(parsed.error)}`);
    return parsed.data;
  };
  switch (name) {
    case 'search_areas': return searchAreas(parse(searchInput), scale);
    case 'get_areas': return getAreas(parse(getInput), scale);
    case 'similar_areas': return similarAreas(parse(similarInput), scale);
    default: throw new LookupError(`There is no tool called ${name}.`);
  }
}

// ── What the page shows beside the answer ──

export interface AreaCard {
  pno: string;
  name: string;
  municipality: string;
  center: [number, number] | null;
  /** The site's own figures, straight from the data and never from the model's text. */
  figures: { label: string; value: number; unit: string; decimals: number; estimated: boolean }[];
}

const CARD_DEFAULTS = ['price_sqm', 'rent_sqm', 'quality'];
const CARD_FIGURES = 5;

export function areaCard(area: Area, used: string[], lang: Lang, scale: Scale): AreaCard {
  const figures: AreaCard['figures'] = [];
  for (const id of unique([...used, ...CARD_DEFAULTS])) {
    if (figures.length === CARD_FIGURES) break;
    const metric = METRIC_BY_ID.get(id);
    const value = valueOf(area, id, scale);
    const estimate = estimateOf(area, id, scale);
    if (!metric || (value === null && estimate === null)) continue;
    figures.push({ label: metric.label[lang], value: value ?? estimate as number, unit: metric.unit, decimals: metric.decimals, estimated: value === null });
  }
  return { pno: area.pno, name: lang === 'sv' ? area.nameSv ?? area.name : area.name, municipality: area.municipality, center: hasPosition(area) ? [area.lon, area.lat] : null, figures };
}
