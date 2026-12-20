/**
 * Journey planning through Digitransit's routing API (OpenTripPlanner 2, `planConnection`,
 * the national `finland` router), with the same build-time subscription key the address
 * search uses (VITE_DIGITRANSIT_API_KEY). Without a key the tab says route search is not
 * available rather than firing requests that 401.
 */
import type { LngLat } from './geo';

const URL = 'https://api.digitransit.fi/routing/v2/finland/gtfs/v1';
const KEY = (import.meta.env.VITE_DIGITRANSIT_API_KEY as string | undefined)?.trim();
export const ROUTING_ENABLED = !!KEY;

export type TravelMode = 'transit' | 'walk' | 'bike' | 'car';
export type When = { kind: 'now' } | { kind: 'depart' | 'arrive'; at: Date };

export interface Leg {
  mode: string;
  start: number;
  end: number;
  distance: number;
  route: string | null;
  from: string;
  to: string;
  line: LngLat[];
}
export interface Itinerary { start: number; end: number; duration: number; walk: number; legs: Leg[] }

/** Google encoded polyline → [lon, lat] pairs (OTP's legGeometry.points). */
export function decodePolyline(s: string): LngLat[] {
  const out: LngLat[] = [];
  let i = 0, lat = 0, lon = 0;
  while (i < s.length) {
    for (const k of [0, 1]) {
      let b, shift = 0, v = 0;
      do { b = s.charCodeAt(i++) - 63; v |= (b & 31) << shift; shift += 5; } while (b >= 32);
      const d = v & 1 ? ~(v >> 1) : v >> 1;
      if (k === 0) lat += d; else lon += d;
    }
    out.push([lon / 1e5, lat / 1e5]);
  }
  return out;
}

/** The next weekday (Mon–Fri) at 08:00 local time, strictly after `now`. */
export function nextWeekdayMorning(now: Date): Date {
  const d = new Date(now);
  d.setHours(8, 0, 0, 0);
  if (d <= now) d.setDate(d.getDate() + 1);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return d;
}

/** ISO 8601 with the local offset, which planConnection's dateTime wants. */
export function isoLocal(d: Date): string {
  const off = -d.getTimezoneOffset();
  const p = (n: number) => String(Math.trunc(Math.abs(n))).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:00${off >= 0 ? '+' : '-'}${p(off / 60)}:${p(off % 60)}`;
}

export function buildQuery(from: LngLat, to: LngLat, mode: TravelMode, when: When): string {
  const loc = ([lon, lat]: LngLat) => `{location:{coordinate:{latitude:${lat},longitude:${lon}}}}`;
  const modes = mode === 'transit' ? '' : `modes:{directOnly:true,direct:[${mode === 'walk' ? 'WALK' : mode === 'bike' ? 'BICYCLE' : 'CAR'}]}`;
  const dt = when.kind === 'now' ? '' : `dateTime:{${when.kind === 'arrive' ? 'latestArrival' : 'earliestDeparture'}:"${isoLocal(when.at)}"}`;
  return `{planConnection(origin:${loc(from)},destination:${loc(to)},first:3,${modes},${dt}){edges{node{start end duration walkDistance legs{mode start{scheduledTime} end{scheduledTime} distance route{shortName} from{name} to{name} legGeometry{points}}}}}}`;
}

export async function plan(from: LngLat, to: LngLat, mode: TravelMode, when: When, signal?: AbortSignal): Promise<Itinerary[]> {
  const r = await fetch(URL, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'digitransit-subscription-key': KEY as string },
    body: JSON.stringify({ query: buildQuery(from, to, mode, when) }),
  });
  if (!r.ok) throw new Error(String(r.status));
  const j = await r.json();
  if (j.errors?.length) throw new Error(j.errors[0].message);
  type RawLeg = { mode: string; start: { scheduledTime: string }; end: { scheduledTime: string }; distance: number; route?: { shortName?: string }; from: { name: string }; to: { name: string }; legGeometry?: { points?: string } };
  return (j.data?.planConnection?.edges ?? []).map(({ node: n }: { node: { start: string; end: string; duration: number; walkDistance: number; legs: RawLeg[] } }) => ({
    start: Date.parse(n.start), end: Date.parse(n.end), duration: n.duration, walk: n.walkDistance,
    legs: n.legs.map((l) => ({
      mode: l.mode, start: Date.parse(l.start.scheduledTime), end: Date.parse(l.end.scheduledTime), distance: l.distance,
      route: l.route?.shortName ?? null, from: l.from.name, to: l.to.name, line: l.legGeometry?.points ? decodePolyline(l.legGeometry.points) : [],
    })),
  }));
}

export const MODE_COLOR: Record<string, string> = {
  WALK: '#64748b', BICYCLE: '#16a34a', CAR: '#0f172a', BUS: '#2563eb', TRAM: '#059669', RAIL: '#7c3aed', SUBWAY: '#f97316', FERRY: '#0891b2',
};
