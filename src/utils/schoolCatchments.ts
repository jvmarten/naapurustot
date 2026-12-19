/**
 * School catchment areas (oppilaaksiottoalueet) for Helsinki, Espoo, Turku and
 * Tampere — the four cities that publish them as open geodata.
 *
 * The asset is built by scripts/build_school_catchments.mjs (which documents its
 * compact fields) and fetched lazily as a `?url` asset, never bundled. It answers:
 *  - for an ADDRESS (a searched point): which district holds the point — the
 *    published answer, short of a boundary within metres of the address;
 *  - for a POSTAL AREA as a whole: which districts overlap it, largest first —
 *    an area can span several catchments, and the card says so.
 *
 * Each city publishes something different (`k`): a school per district (Helsinki,
 * Espoo's Swedish schools), a larger area the city assigns within (Espoo's
 * oppilasalueet, Turku), or a koulupolku (Tampere). The card names which.
 */
import catchmentsUrl from '../data/school_catchments.json?url';

export interface CatchmentDistrict {
  c: string;
  /** Row group, an index into the card's labels: fi lower/upper/both, sv lower/upper/both. */
  g: number;
  k: 'school' | 'area' | 'path';
  n: string;
  lo?: string;
  up?: string;
  s?: string[];
  /** First calendar year of the school year (Aug–Jul); null = undated, always current. */
  y: number | null;
  geom: [number, number][][][];
}

export interface CatchmentData {
  fetched: string;
  sources: Record<string, string>;
  schools: Record<string, [number, number]>;
  districts: CatchmentDistrict[];
  /** pno → [[districtIndex, sharePct], …], largest share first. */
  areas: Record<string, [number, number][]>;
}

/** Municipality codes the asset covers. */
export const CATCHMENT_KUNTA: Record<string, string> = {
  '091': 'helsinki', '049': 'espoo', '853': 'turku', '837': 'tampere',
};

let cache: Promise<CatchmentData> | null = null;

export function loadCatchments(): Promise<CatchmentData> {
  cache ??= fetch(catchmentsUrl)
    .then((r) => {
      if (!r.ok) throw new Error(`school catchments: ${r.status}`);
      return r.json() as Promise<CatchmentData>;
    })
    .catch((e) => {
      cache = null;
      throw e;
    });
  return cache;
}

const inRing = ([x, y]: [number, number], ring: [number, number][]) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

export const inDistrict = (p: [number, number], d: CatchmentDistrict) =>
  d.geom.some((poly) => inRing(p, poly[0]) && !poly.slice(1).some((h) => inRing(p, h)));

/** One row of the card: a group's districts now, and next year's when they differ. */
export interface CatchmentRow { g: number; cur: number[]; next: number[] | null }

/**
 * The rows for an area (`pno`) or an address (`point`) in `city`, for the current
 * school year — the one `today` falls in (Aug–Jul), else the nearest published —
 * plus the following year where its assignment differs: enrolment for autumn opens
 * in January, so next year's answer matters months before it starts.
 */
export function resolveCatchments(data: CatchmentData, city: string, pno: string, point: [number, number] | null, today: Date) {
  const idx = data.districts.flatMap((d, i) => (d.c === city ? [i] : []));
  const years = [...new Set(idx.map((i) => data.districts[i].y).filter((y): y is number => y != null))].sort();
  const now = today.getFullYear() - (today.getMonth() < 7 ? 1 : 0);
  const year = years.includes(now) ? now : years.find((y) => y > now) ?? years[years.length - 1] ?? null;
  const nextYear = year != null && years.includes(year + 1) ? year + 1 : null;
  const inCity = new Set(idx);
  const hits = point
    ? idx.filter((i) => inDistrict(point, data.districts[i]))
    : (data.areas[pno] ?? []).map(([i]) => i).filter((i) => inCity.has(i));
  const rows: CatchmentRow[] = [];
  for (let g = 0; g < 6; g++) {
    const of = (y: number | null) => hits.filter((i) => data.districts[i].g === g && [null, y].includes(data.districts[i].y));
    const cur = of(year);
    if (!cur.length) continue;
    // Next year is worth a line only when the main district changes — for an area,
    // a boundary sliver moving between years would otherwise print one every time.
    const next = nextYear ? of(nextYear) : [];
    rows.push({ g, cur, next: next.length && data.districts[next[0]].n !== data.districts[cur[0]].n ? next.slice(0, 1) : null });
  }
  return { rows, year, nextYear };
}

/** Great-circle distance in metres. */
export function distanceM(a: [number, number], b: [number, number]): number {
  const r = Math.PI / 180;
  const h = Math.sin(((b[1] - a[1]) * r) / 2) ** 2
    + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(((b[0] - a[0]) * r) / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(h));
}
