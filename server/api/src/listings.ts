/**
 * Homes for sale and for rent: a pilot in one area (Kallio, 00530).
 *
 *  - PUT /listings: the weekly import (scripts/import_oikotie.mjs) sends the area's whole
 *    current list, which replaces the stored one, so homes sold or let go and prices follow.
 *    Authenticated by LISTINGS_IMPORT_TOKEN; off while that is unset.
 *  - GET /listings?pno=: public.
 *
 * Read from Oikotie's pages with its permission. Rows hold the bare facts and a link to the
 * ad, plus the address of its first photo, which the reader's browser loads from Oikotie:
 * no copy of the photo, no ad text and no agent names.
 */
import { Router, Request, Response } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { getPool } from './db.js';
import { rateLimit } from './rateLimit.js';

/** The pilot's areas. The client's own copy is LISTING_PILOT (explorer/listings.ts). */
export const PILOT_AREAS = new Set(['00530']);
const MAX_ROWS = 1000;

export interface Listing {
  url: string;
  address: string;
  /** Euros; a month's rent when the url is a rental's. */
  price: number;
  size: number;
  rooms: number | null;
  lon: number;
  lat: number;
  photo: string | null;
}

const within = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/** One validated listing, or null. The url is rendered as an href, so only Oikotie's own pass. */
export function parseListing(v: unknown): Listing | null {
  const b = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const kind = typeof b.url === 'string' && /^https:\/\/asunnot\.oikotie\.fi\/(myytavat|vuokra)-asunnot\/[\w-]+\/\d+$/.exec(b.url)?.[1];
  if (!kind) return null;
  const address = typeof b.address === 'string' ? b.address.trim() : '';
  if (!address || address.length > 120) return null;
  if (!within(b.price, kind === 'vuokra' ? 1 : 1_000, 50_000_000) || !Number.isInteger(b.price) || !within(b.size, 5, 2_000)) return null;
  const rooms = b.rooms ?? null;
  if (rooms !== null && (!within(rooms, 1, 50) || !Number.isInteger(rooms))) return null;
  const photo = b.photo ?? null;
  if (photo !== null && (typeof photo !== 'string' || photo.length > 500 || !/^https:\/\/cdn\.asunnot\.oikotie\.fi\/[\w=():,./-]+$/.test(photo))) return null;
  // Finland's bounds; the importer checks the point against the area's own polygon.
  if (!within(b.lon, 19, 32) || !within(b.lat, 59, 71)) return null;
  return { url: b.url as string, address, price: b.price, size: b.size, rooms, lon: b.lon, lat: b.lat, photo };
}

const sha = (s: string) => createHash('sha256').update(s).digest();

/** Constant-time check of the import token. An unset or short token admits nobody. */
export function importAllowed(header: string | undefined, token = process.env.LISTINGS_IMPORT_TOKEN): boolean {
  return !!token && token.length >= 32 && timingSafeEqual(sha(header ?? ''), sha(`Bearer ${token}`));
}

export async function importListings(req: Request, res: Response): Promise<void> {
  if (!importAllowed(req.get('authorization'))) {
    res.status(401).json({ error: 'Not allowed' });
    return;
  }
  const { pno, listings } = (req.body ?? {}) as { pno?: unknown; listings?: unknown };
  // An empty list is refused: it is far likelier a broken read than an area with no home on offer.
  if (typeof pno !== 'string' || !PILOT_AREAS.has(pno) || !Array.isArray(listings) || !listings.length || listings.length > MAX_ROWS) {
    res.status(400).json({ error: 'Invalid import' });
    return;
  }
  const rows = listings.map(parseListing);
  const bad = rows.indexOf(null);
  if (bad >= 0 || new Set(rows.map((r) => r!.url)).size !== rows.length) {
    res.status(400).json({ error: bad >= 0 ? `Invalid listing at ${bad}` : 'Duplicate listing' });
    return;
  }
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM listings WHERE pno = $1', [pno]);
    for (const r of rows as Listing[]) {
      await client.query(
        'INSERT INTO listings (url, pno, address, price, size, rooms, lon, lat, photo) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
        [r.url, pno, r.address, r.price, r.size, r.rooms, r.lon, r.lat, r.photo],
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  res.json({ saved: rows.length });
}

export const listingsRouter = Router();

listingsRouter.get('/', rateLimit(120, 60_000, 'listings'), async (req: Request, res: Response): Promise<void> => {
  const { pno } = req.query;
  if (typeof pno !== 'string' || !PILOT_AREAS.has(pno)) {
    res.status(400).json({ error: 'Invalid area' });
    return;
  }
  const { rows } = await getPool().query(
    'SELECT url, address, price, size, rooms, lon, lat, photo, imported_at AS "importedAt" FROM listings WHERE pno = $1 ORDER BY price', [pno]);
  // The list changes once a week.
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json({ listings: rows });
});
