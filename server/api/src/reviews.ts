/**
 * Area reviews: a rating (0–5 in half stars) and an optional comment on one area, written by supporters
 * (PRO) and admins, shown to everyone on the area's page.
 *
 *  - GET /reviews?pno=: public. The count, the average and the newest reviews.
 *  - GET/PUT/DELETE /auth/reviews: the reader's own review of an area. Writing needs PRO or
 *    admin at that moment; deleting never does, so a lapsed supporter can still take a
 *    review back.
 *  - DELETE /auth/admin/reviews/:id: an admin removes any review (behind requireAdmin).
 *
 * One review per account and area: writing again replaces it. Reviews are opinions and stay
 * out of every statistic: neither the quality index nor any export of area data reads them.
 * The name shown is the account's display name, or its username without one; the form says
 * which before anything is sent. A new comment is emailed to the site's inbox, so a person
 * sees it. Deleting the account deletes its reviews (ON DELETE CASCADE).
 */
import { Router, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { getPool } from './db.js';
import { getSupporterStatus } from './billing.js';
import { isAdminUsername } from './admin.js';
import { sendFeedbackEmail } from './mailer.js';
import { rateLimit } from './rateLimit.js';

interface AuthedRequest extends Request { userId?: string | null }

export const MAX_COMMENT = 1000;
const MAX_LISTED = 50;

/** A Finnish postal code, a Swedish DeSO, a Norwegian delområde, a Dutch wijk code, an Irish Electoral Division or a British MSOA, Intermediate Zone or Super Data Zone, a Spanish municipality or part of one, or a French postal code or district (the client's src/utils/areaId.ts). */
const AREA_ID = /^(\d{5}|\d{4}(?:[A-C]\d|R)\d{3}|\d{6}00|WK\d{4}[0-9A-Z]{2}|ED\d{6,7}[AB]?|(?:[EWS]02|N21)\d{6}|ES\d{5}(?:\d{5})?|FR\d[\dAB]\d{3}(?:\d{2}){0,2})$/;
export const isAreaId = (v: unknown): v is string => typeof v === 'string' && AREA_ID.test(v);

export interface ReviewInput { pno: string; rating: number; comment: string | null }

/** One validated review, or null. Control characters are dropped, line breaks kept. */
export function parseReview(body: unknown): ReviewInput | null {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (!isAreaId(b.pno)) return null;
  if (typeof b.rating !== 'number' || !Number.isInteger(b.rating * 2) || b.rating < 0 || b.rating > 5) return null;
  const raw = b.comment ?? '';
  if (typeof raw !== 'string') return null;
  const comment = raw
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex -- the point is to strip them
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (comment.length > MAX_COMMENT) return null;
  return { pno: b.pno, rating: b.rating, comment: comment || null };
}

/** Public list, mounted at /reviews. */
export const reviewsRouter = Router();

reviewsRouter.get('/', rateLimit(120, 60_000), async (req: Request, res: Response): Promise<void> => {
  const pno = req.query.pno;
  if (!isAreaId(pno)) { res.status(400).json({ error: 'Invalid area' }); return; }
  const pool = getPool();
  const [totals, list] = await Promise.all([
    pool.query('SELECT COUNT(*) AS n, AVG(rating) AS average FROM area_reviews WHERE pno = $1', [pno]),
    pool.query(
      `SELECT r.id, r.rating, r.comment, r.updated_at, u.username, u.display_name
         FROM area_reviews r JOIN users u ON u.id = r.user_id
        WHERE r.pno = $1 ORDER BY r.updated_at DESC LIMIT ${MAX_LISTED}`,
      [pno],
    ),
  ]);
  const count = Number(totals.rows[0].n);
  res.json({
    count,
    average: count ? Math.round(Number(totals.rows[0].average) * 10) / 10 : null,
    reviews: list.rows.map((r) => ({
      id: r.id, name: r.display_name || r.username, rating: r.rating, comment: r.comment, updatedAt: r.updated_at,
    })),
  });
});

/** The signed-in reader's own review, mounted at /auth/reviews (behind resolveUser). */
export const myReviewsRouter = Router();

/** The reader's username, shown name and rights, or null when the account is gone. */
async function reader(userId: string) {
  const { rows } = await getPool().query('SELECT username, display_name FROM users WHERE id = $1', [userId]);
  if (!rows.length) return null;
  const admin = isAdminUsername(rows[0].username);
  return { name: (rows[0].display_name || rows[0].username) as string, admin, canReview: admin || (await getSupporterStatus(userId)).supporter };
}

myReviewsRouter.use((req: Request, res: Response, next) => {
  if ((req as AuthedRequest).userId) { next(); return; }
  res.status(401).json({ error: 'Not authenticated' });
});

myReviewsRouter.get('/', async (req: Request, res: Response): Promise<void> => {
  const userId = (req as AuthedRequest).userId as string;
  const pno = req.query.pno;
  if (!isAreaId(pno)) { res.status(400).json({ error: 'Invalid area' }); return; }
  const me = await reader(userId);
  if (!me) { res.status(401).json({ error: 'User not found' }); return; }
  const { rows } = await getPool().query('SELECT id, rating, comment FROM area_reviews WHERE user_id = $1 AND pno = $2', [userId, pno]);
  res.json({ ...me, mine: rows[0] ?? null });
});

const writeLimit = rateLimit(20, 60 * 60 * 1000, (req) => (req as AuthedRequest).userId ?? null);

myReviewsRouter.put('/', writeLimit, async (req: Request, res: Response): Promise<void> => {
  const userId = (req as AuthedRequest).userId as string;
  const review = parseReview(req.body);
  if (!review) { res.status(400).json({ error: 'Invalid review' }); return; }
  const me = await reader(userId);
  if (!me) { res.status(401).json({ error: 'User not found' }); return; }
  if (!me.canReview) { res.status(403).json({ error: 'Reviewing needs PRO' }); return; }

  const pool = getPool();
  const before = await pool.query('SELECT comment FROM area_reviews WHERE user_id = $1 AND pno = $2', [userId, review.pno]);
  const { rows } = await pool.query(
    `INSERT INTO area_reviews (id, user_id, pno, rating, comment) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id, pno) DO UPDATE SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, updated_at = NOW()
     RETURNING id, rating, comment`,
    [randomUUID(), userId, review.pno, review.rating, review.comment],
  );
  if (review.comment && review.comment !== before.rows[0]?.comment) {
    // Not awaited: the review is saved whether or not the notice goes out.
    void sendFeedbackEmail({
      message: `Uusi arvio ${review.pno} (${review.rating}/5)\n\n${review.comment}`,
      email: null, page: `https://naapurustot.fi/?pno=${review.pno}`, lang: 'fi',
    }).then((r) => { if (!r.ok && !r.disabled) console.error('review notice not sent:', r.error); });
  }
  res.json({ mine: rows[0] });
});

myReviewsRouter.delete('/', async (req: Request, res: Response): Promise<void> => {
  const pno = req.query.pno;
  if (!isAreaId(pno)) { res.status(400).json({ error: 'Invalid area' }); return; }
  await getPool().query('DELETE FROM area_reviews WHERE user_id = $1 AND pno = $2', [(req as AuthedRequest).userId, pno]);
  res.json({ ok: true });
});

/** Moderation, mounted at /auth/admin/reviews behind requireAdmin. */
export const moderationRouter = Router();

moderationRouter.delete('/:id', rateLimit(120, 60_000), async (req: Request, res: Response): Promise<void> => {
  const id = String(req.params.id);
  if (!/^[0-9a-f-]{36}$/i.test(id)) { res.status(400).json({ error: 'Invalid review' }); return; }
  const { rowCount } = await getPool().query('DELETE FROM area_reviews WHERE id = $1', [id]);
  if (!rowCount) { res.status(404).json({ error: 'Not found' }); return; }
  res.json({ ok: true });
});
