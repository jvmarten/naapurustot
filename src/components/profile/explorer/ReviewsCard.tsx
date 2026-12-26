/**
 * What supporters (PRO) and admins say about the area: read by everyone, written by them
 * (server/api/src/reviews.ts). Opinions, so they feed no statistic and no index. The card
 * is absent while the server cannot be reached: the page works without a backend.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { getLang } from '../../../utils/i18n';
import { request } from '../../../utils/api';
import { hasSession } from './listings';
import { t, fillTemplate } from './i18nBits';
import { Note, Panel } from './shared';
import { BRAND } from '../../../utils/site';

interface Review { id: string; name: string; rating: number; comment: string | null; updatedAt: string }
interface Summary { count: number; average: number | null; reviews: Review[] }
interface Me { name: string; admin: boolean; canReview: boolean; mine: { id: string; rating: number; comment: string | null } | null }

const MAX_COMMENT = 1000;
const LINK = 'font-semibold text-brand-700 hover:underline dark:text-brand-400';

/** The half stars, 0.5 to 5. */
const RATINGS = Array.from({ length: 10 }, (_, i) => (i + 1) / 2);
const outOf5 = (n: number) => `${n.toLocaleString(getLang())}/5`;

/** Five stars, amber up to `n`. */
const Stars: React.FC<{ n: number }> = ({ n }) => (
  <span role="img" aria-label={outOf5(n)} className="relative inline-block whitespace-nowrap text-surface-300 dark:text-surface-700">
    ★★★★★<span className="absolute inset-y-0 left-0 overflow-hidden text-amber-500" style={{ width: `${n * 20}%` }}>★★★★★</span>
  </span>
);

export const ReviewsCard: React.FC<{ pno: string; box?: string }> = ({ pno, box }) => {
  const [all, setAll] = useState<Summary | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [editing, setEditing] = useState(false);
  // Null until chosen: 0 is a rating too.
  const [rating, setRating] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    const [list, own] = await Promise.all([
      request<Summary>(`/reviews?pno=${pno}`),
      hasSession() ? request<Me>(`/auth/reviews?pno=${pno}`) : null,
    ]);
    return { list: list.data ?? null, own: own?.data ?? null };
  }, [pno]);
  useEffect(() => {
    let alive = true;
    void load().then((r) => { if (alive) { setAll(r.list); setMe(r.own); } });
    return () => { alive = false; };
  }, [load]);

  if (!all || !Array.isArray(all.reviews)) return null;

  const send = async (path: string, options: RequestInit) => {
    setBusy(true); setError(false);
    const res = await request(path, options);
    if (res.error) setError(true);
    else {
      const r = await load();
      if (r.list) setAll(r.list);
      setMe(r.own);
      setEditing(false);
    }
    setBusy(false);
  };
  const open = () => { setRating(me?.mine?.rating ?? null); setComment(me?.mine?.comment ?? ''); setError(false); setEditing(true); };
  const shown = hover ?? rating;
  const radio = (n: number, cls: string) => (
    <label key={n} onMouseEnter={() => setHover(n)} style={{ left: n && `${n * 20 - 10}%` }}
      className={`cursor-pointer rounded has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-500 ${cls}`}>
      <input type="radio" name="review-rating" value={n} checked={rating === n} onChange={() => { setRating(n); setHover(null); }} aria-label={outOf5(n)} className="sr-only" />{n ? '' : 0}
    </label>
  );
  const date = (iso: string) => new Date(iso).toLocaleDateString(getLang());

  return (
    <Panel title={t('reviews.title')} box={box}
      sub={all.count ? fillTemplate(t('reviews.summary'), { average: (all.average ?? 0).toLocaleString(getLang(), { minimumFractionDigits: 1 }), n: String(all.count) }) : t('reviews.none')}>
      {all.reviews.length > 0 && (
        <ul className="space-y-3">
          {all.reviews.map((r) => (
            <li key={r.id} className="border-t border-surface-200 pt-3 first:border-0 first:pt-0 dark:border-surface-800">
              <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-surface-600 dark:text-surface-400">
                <Stars n={r.rating} />
                <span className="font-semibold text-surface-800 dark:text-surface-200">{r.name}</span>
                <span>{date(r.updatedAt)}</span>
                {me?.admin && r.id !== me.mine?.id && (
                  <button type="button" disabled={busy} className={LINK}
                    onClick={() => { if (window.confirm(t('reviews.confirm'))) void send(`/auth/admin/reviews/${r.id}`, { method: 'DELETE' }); }}>{t('reviews.delete')}</button>
                )}
              </div>
              {r.comment && <p className="mt-1 whitespace-pre-line break-words">{r.comment}</p>}
            </li>
          ))}
        </ul>
      )}

      {editing && me ? (
        <form className="space-y-3 border-t border-surface-200 pt-3 dark:border-surface-800"
          onSubmit={(e) => { e.preventDefault(); if (rating !== null) void send('/auth/reviews', { method: 'PUT', body: JSON.stringify({ pno, rating, comment }) }); }}>
          <fieldset>
            <legend className="text-xs text-surface-600 dark:text-surface-400">{t('reviews.rating')}</legend>
            {/* The stars fill to the pointer; each half is a radio, and the 0 before them is one. */}
            <div className="flex items-center gap-2" onMouseLeave={() => setHover(null)}>
              {radio(0, `relative px-1 ${shown === 0 ? 'font-bold' : ''}`)}
              <span className="relative text-4xl leading-none">
                {RATINGS.map((n) => radio(n, 'absolute inset-y-0 z-10 w-[10%]'))}
                <Stars n={shown ?? 0} />
              </span>
              <span aria-hidden="true" className="font-semibold tabular-nums">{shown === null ? '' : outOf5(shown)}</span>
            </div>
          </fieldset>
          <label className="block text-xs text-surface-600 dark:text-surface-400">
            {t('reviews.comment')}
            <textarea value={comment} maxLength={MAX_COMMENT} rows={4} onChange={(e) => setComment(e.target.value)}
              className="mt-1 w-full rounded-lg border border-surface-300 bg-white px-3 py-2 text-sm text-surface-900 focus:outline-none focus:ring-2 focus:ring-brand-500 dark:border-surface-700 dark:bg-surface-900 dark:text-white" />
          </label>
          <Note>{fillTemplate(t('reviews.public'), { name: me.name })}</Note>
          <div className="flex items-center gap-4 text-xs">
            <button type="submit" disabled={busy || rating === null} className="rounded-full bg-brand-700 px-4 py-2 font-semibold text-white hover:bg-brand-800 disabled:opacity-50">{t('reviews.publish')}</button>
            <button type="button" onClick={() => setEditing(false)} className={LINK}>{t('reviews.cancel')}</button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {me?.canReview && <button type="button" onClick={open} className={LINK}>{t(me.mine ? 'reviews.edit' : 'reviews.write')}</button>}
          {me?.mine && <button type="button" disabled={busy} className={LINK} onClick={() => { if (window.confirm(t('reviews.confirm'))) void send(`/auth/reviews?pno=${pno}`, { method: 'DELETE' }); }}>{t('reviews.delete_mine')}</button>}
          {!me?.canReview && <span className="text-surface-600 dark:text-surface-400">{t('reviews.pro')} <a href="/?supporter=open" className={LINK}>{t('reviews.pro_link')}</a></span>}
        </div>
      )}
      {error && <p role="alert" className="text-xs text-red-700 dark:text-red-400">{t('reviews.error')}</p>}
      {all.count > 0 && <Note>{t('reviews.note')} <a className="underline" href={`mailto:${BRAND.email}?subject=${encodeURIComponent(`${t('reviews.title')} ${pno}`)}`}>{t('reviews.report')}</a></Note>}
    </Panel>
  );
};
