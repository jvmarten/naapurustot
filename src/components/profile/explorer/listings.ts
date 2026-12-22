/** Homes for sale: the admin-only list (server/api/src/listings.ts). */
import { request } from '../../../utils/api';

export interface Listing {
  url: string;
  address: string;
  price: number;
  size: number;
  rooms: number | null;
  lon: number;
  lat: number;
  importedAt: string;
}

/** A pilot in Kallio alone; the server's list is PILOT_AREAS (server/api/src/listings.ts). */
export const LISTING_PILOT = '00530';

/** useAuth's "has signed in here" flag: without it nothing is asked of the server. */
export function hasSession(): boolean {
  try { return localStorage.getItem('has_session') === '1'; } catch { return false; }
}

export const getListings = (pno: string) => request<{ listings: Listing[] }>(`/auth/admin/listings?pno=${pno}`);
