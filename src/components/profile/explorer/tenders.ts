/**
 * Public construction projects put out to tender, from src/data/tenders.json: a static list
 * that scripts/fetch_tenders.mjs writes from TED's notices, only those with an exact address.
 */
import tendersUrl from '../../../data/tenders.json?url';

export interface Tender {
  /** TED publication number of the project's newest notice, "12205-2026". */
  id: string;
  title: string;
  buyer: string;
  address: string;
  pno: string;
  lon: number;
  lat: number;
  published: string;
  /** Last day for bids or requests to take part; null when the notice gives none. */
  deadline: string | null;
  awarded: boolean;
}
export interface Tenders { snapshot: string; since: string; items: Tender[] }

let all: Promise<Tenders> | null = null;
/** The whole list (~11 kB gzipped), fetched once. */
export function loadTenders(): Promise<Tenders> {
  all ??= fetch(tendersUrl).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
    .catch((e) => { all = null; throw e; });
  return all;
}

/** A day in Finland, where the deadlines are: "2026-12-26". */
const finnishDay = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Helsinki' });

export function tenderState(i: Pick<Tender, 'deadline' | 'awarded'>, now: Date): 'open' | 'past' | 'awarded' {
  if (i.awarded) return 'awarded';
  return i.deadline && i.deadline >= finnishDay(now) ? 'open' : 'past';
}
