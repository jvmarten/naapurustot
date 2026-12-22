/** Homes for sale and for rent: the admin-only list (server/api/src/listings.ts). */
import { request } from '../../../utils/api';

export interface Listing {
  url: string;
  address: string;
  /** Euros; a month's rent for a rental. */
  price: number;
  size: number;
  rooms: number | null;
  lon: number;
  lat: number;
  /** The first photo's address at Oikotie, or null. */
  photo: string | null;
  importedAt: string;
}

/** The ad's own address says which it is. */
export const isRental = (l: Listing) => l.url.includes('/vuokra-asunnot/');

/** A pilot in Kallio alone; the server's list is PILOT_AREAS (server/api/src/listings.ts). */
export const LISTING_PILOT = '00530';

/** useAuth's "has signed in here" flag: without it nothing is asked of the server. */
export function hasSession(): boolean {
  try { return localStorage.getItem('has_session') === '1'; } catch { return false; }
}

const ADMIN_KEY = 'naapurustot-homes-tab';
/** The server has let this device's reader see the homes before, so the tab need not wait for it. */
export function sawListings(): boolean {
  try { return localStorage.getItem(ADMIN_KEY) === '1'; } catch { return false; }
}
export function rememberListings(allowed: boolean): void {
  try { if (allowed) localStorage.setItem(ADMIN_KEY, '1'); else localStorage.removeItem(ADMIN_KEY); } catch { /* unavailable */ }
}

const HIDDEN_KEY = 'naapurustot-hidden-homes';
/** The ads (urls) the reader has crossed out, on this device. */
export function loadHidden(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((u) => typeof u === 'string') : [];
  } catch { return []; }
}
export function saveHidden(urls: string[]): void {
  try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(urls)); } catch { /* unavailable */ }
}

export const getListings = (pno: string) => request<{ listings: Listing[] }>(`/auth/admin/listings?pno=${pno}`);
