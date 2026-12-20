/**
 * Building permits near a point, from Syke's Ryhti register (Rakennetun ympäristön
 * tietojärjestelmä): OGC API Features `ryhti_permit/open_permit_building`, keyless,
 * CORS `*`, updated daily. Codes are the national code lists (koodistot.suomi.fi, rytj):
 *   status  rakkohteen-toimenpiteen-tila  1 Suunniteltu, 2 Aloitettu, 3 Keskeytetty, 4 Rauennut, 5 Valmistunut
 *   action  Rakentamistoimenpide          01 new, 02 extension, 03 comparable rebuild, 05 demolition, 06 partial demolition
 *   purpose avoin_rakennusluokitus        01 holiday home, 02 office/production/other, 03 outbuilding, 04 sauna,
 *                                         05 small house, 06 block of flats, 07 public building
 * "Other alteration work" (04: facades, balconies) is left out, as are permits that lapsed,
 * were suspended or are finished — this is what is COMING.
 */
import { bboxAround, distanceM, type LngLat } from './geo';

const URL = 'https://paikkatiedot.ymparisto.fi/geoserver/ryhti_permit/ogc/features/v1/collections/open_permit_building/items';
const ACTION = 'http://uri.suomi.fi/codelist/rytj/Rakentamistoimenpide/code/';
export const PERMIT_YEARS = 6;

export type PermitKind = 'building' | 'planned' | 'demolition';
export interface Permit {
  kind: PermitKind;
  lon: number;
  lat: number;
  decided: string;
  purpose: string;
  action: string;
  storeys: number | null;
  flats: number | null;
}

const code = (uri: unknown) => (typeof uri === 'string' ? uri.slice(uri.lastIndexOf('/') + 1) : '');

/** Status + action → what the permit means for the neighbourhood; null = not coming. */
export function permitKind(status: string, action: string): PermitKind | null {
  if (status !== '1' && status !== '2') return null;
  if (action === '05' || action === '06') return 'demolition';
  return status === '2' ? 'building' : 'planned';
}

export async function permitsNear(p: LngLat, radius: number, today: Date, signal?: AbortSignal): Promise<Permit[]> {
  const since = new Date(today);
  since.setFullYear(since.getFullYear() - PERMIT_YEARS);
  const filter = `decision_date >= '${since.toISOString().slice(0, 10)}' AND construction_action_type IN (${['01', '02', '03', '05', '06'].map((c) => `'${ACTION}${c}'`).join(',')})`;
  const out: Permit[] = [];
  for (let start = 0; ; start += 3000) {
    const r = await fetch(`${URL}?f=application/geo%2Bjson&limit=3000&startIndex=${start}&bbox=${bboxAround(p, radius).join(',')}`
      + `&filter-lang=cql2-text&filter=${encodeURIComponent(filter)}`, { signal });
    if (!r.ok) throw new Error(String(r.status));
    const d = await r.json();
    for (const f of d.features ?? []) {
      const pr = f.properties ?? {};
      const kind = permitKind(code(pr.status_of_construction_action), code(pr.construction_action_type));
      const [lon, lat] = f.geometry?.coordinates ?? [];
      if (!kind || !Number.isFinite(lon) || distanceM(p, [lon, lat]) > radius) continue;
      out.push({
        kind, lon, lat, decided: String(pr.decision_date ?? '').slice(0, 10), purpose: code(pr.main_purpose),
        action: code(pr.construction_action_type), storeys: pr.number_of_storeys ?? null, flats: pr.apartment_count || null,
      });
    }
    if ((d.features?.length ?? 0) < 3000) break;
  }
  return out.sort((a, b) => b.decided.localeCompare(a.decided));
}

export const PERMIT_COLOR: Record<PermitKind, string> = { building: '#f97316', planned: '#3b82f6', demolition: '#94a3b8' };
