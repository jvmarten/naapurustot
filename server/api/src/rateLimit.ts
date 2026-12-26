import type { Request, RequestHandler } from 'express';
import expressRateLimit, { ipKeyGenerator } from 'express-rate-limit';

/**
 * Derive the rate-limit identity from a request. Returns the identity string, or
 * `null` to skip limiting for this request (e.g. a by-userId limiter on an
 * unauthenticated request — there is no user to key on).
 */
export type RateKeyFn = (req: Request) => string | null;

export function getClientIp(req: Request): string {
  // index.ts sets `app.set('trust proxy', 1)` in production, so Express already
  // derives req.ip as the genuine client IP by trusting exactly one hop (the Caddy
  // reverse proxy). Caddy APPENDS the connecting peer to X-Forwarded-For rather than
  // overwriting it, so the leftmost header entry is attacker-controlled — parsing it
  // by hand (split(',')[0]) let anyone forge a fresh rate-limit bucket per request
  // and bypass the signup/login limits. Always defer to the trust-proxy-aware req.ip.
  // ipKeyGenerator groups IPv6 addresses by /56: one subscriber holds a whole prefix, so
  // keying on the full address would hand them a fresh bucket per address.
  const ip = req.ip || req.socket?.remoteAddress;
  return ip ? ipKeyGenerator(ip) : 'unknown';
}

/**
 * Rate limiter factory: fixed-window counter (express-rate-limit), kept in process
 * memory (resets on restart, not shared across instances). Requests over the limit get
 * 429 with a Retry-After header. Every call makes a limiter with buckets of its own.
 *
 * IN-5: the identity is configurable via `keyFn`. The default keys on client IP
 * (the per-IP limiter). Passing a userId-deriving keyFn yields a SECOND, per-user
 * bucket — closing the CGNAT false-throttle (many users behind one NAT IP would
 * otherwise share a single bucket) and the IP-rotation-per-account abuse gap. A
 * keyFn returning null skips the request (e.g. an unauthenticated call on a
 * by-userId limiter), leaving it to the other limiters.
 * @param maxRequests - Maximum requests allowed in the window
 * @param windowMs - Window duration in milliseconds
 * @param keyFn - Identity extractor (defaults to client IP)
 */
export function rateLimit(maxRequests: number, windowMs: number, keyFn: RateKeyFn = getClientIp): RequestHandler {
  return expressRateLimit({
    limit: maxRequests,
    windowMs,
    standardHeaders: false,
    legacyHeaders: false,
    skip: (req) => keyFn(req) === null,
    keyGenerator: (req) => keyFn(req) ?? '',
    handler: (req, res) => {
      const resetAt = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime?.getTime();
      const waitMs = resetAt === undefined ? windowMs : resetAt - Date.now();
      res.set('Retry-After', String(Math.max(1, Math.ceil(waitMs / 1000))));
      res.status(429).json({ error: 'Too many requests. Please try again later.' });
    },
  });
}
