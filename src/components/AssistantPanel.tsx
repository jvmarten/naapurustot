import React, { useState, useRef, useEffect, useCallback } from 'react';
import { t, useI18nVersion, type Lang } from '../utils/i18n';
import { api, type AssistAnswer, type AssistStatus } from '../utils/api';
import { formatDecimal } from '../utils/formatting';
import { trackEvent } from '../utils/analytics';

interface AssistantPanelProps {
  lang: Lang;
  /** The signed-in account, or null: whose questions are being counted. */
  userId: string | null;
  /** The area open on the map, so that a question can say "here". */
  openArea: string | null;
  /** Open an area on the map. */
  onSelect: (pno: string, center: [number, number]) => void;
  onNeedLogin: () => void;
  onUpgrade: () => void;
  onClose: () => void;
}

interface Exchange { question: string; answer: AssistAnswer }

const MAX_QUERY_LEN = 500;
const MAX_HISTORY = 3;
const EXAMPLE_KEYS = ['assist.example_1', 'assist.example_2', 'assist.example_3'] as const;
const AREA_LINK = /\[([^[\]\n]+)\]\((\d{5})\)/;
const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500';

/** The conversation outlives the panel, which a phone closes to show an area, but not the account or the page. */
let kept: { userId: string | null; exchanges: Exchange[] } = { userId: null, exchanges: [] };

/** A year takes no thousands separator and no unit; "/km²" follows its number without a space. */
const figure = ({ value, decimals, unit }: AssistAnswer['areas'][number]['figures'][number]): string => {
  if (unit === 'year') return String(value);
  return `${formatDecimal(value, decimals)}${unit && !unit.startsWith('/') ? ' ' : ''}${unit}`;
};

/** "- " lines as bullets and [name](postal code) as a button; everything else is plain text. */
const AnswerText: React.FC<{ answer: AssistAnswer; onOpen: (pno: string) => void }> = ({ answer, onOpen }) => (
  <>
    {answer.answer.split('\n').filter((line) => line.trim()).map((line, i) => {
      const bullet = /^\s*[-•]\s+/.test(line);
      // With two groups in the pattern, split() gives text, name, code, text, name, code, text.
      const parts = line.replace(/^\s*[-•]\s+/, '').split(AREA_LINK);
      return (
        <p key={i} className={bullet ? 'relative pl-3.5 before:absolute before:left-0 before:content-["•"] before:text-brand-500' : undefined}>
          {parts.map((part, j) => j % 3 === 0 ? part : j % 3 === 2 ? null : (
            <button key={j} type="button" onClick={() => onOpen(parts[j + 1])}
              className={`font-semibold text-brand-700 dark:text-brand-300 underline decoration-brand-500/40 underline-offset-2 hover:decoration-brand-500 rounded ${FOCUS}`}>
              {part}
            </button>
          ))}
        </p>
      );
    })}
  </>
);

/**
 * AS-1: the AI housing assistant. Questions in plain words, answered by the server from the
 * site's own data (server/api/src/assist.ts). The figures under an answer come from that data,
 * not from the model's text. A floating card without a backdrop, so the map stays usable.
 */
export const AssistantPanel: React.FC<AssistantPanelProps> = ({ lang, userId, openArea, onSelect, onNeedLogin, onUpgrade, onClose }) => {
  useI18nVersion();
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exchanges, setExchanges] = useState<Exchange[]>(() => (kept.userId === userId ? kept.exchanges : []));
  const [status, setStatus] = useState<AssistStatus | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const latestRef = useRef<HTMLDivElement>(null);

  const refreshStatus = useCallback(async () => {
    const { data } = await api.getAssistStatus();
    if (data) setStatus(data);
  }, []);

  useEffect(() => { textareaRef.current?.focus(); }, []);
  useEffect(() => { void refreshStatus(); }, [refreshStatus, userId]);
  useEffect(() => {
    if (kept.userId === userId) return;
    kept = { userId, exchanges: [] };
    setExchanges([]);
  }, [userId]);
  useEffect(() => { latestRef.current?.scrollIntoView?.({ block: 'start' }); }, [exchanges.length, pending]);

  const keep = (next: Exchange[]) => { kept = { userId, exchanges: next }; setExchanges(next); };

  const submit = async () => {
    const question = query.trim();
    if (!question || pending || outOfQuestions) return;
    setPending(question);
    setError(null);
    setQuery('');
    trackEvent('assistant-query');
    const { data, error: failed } = await api.assist({
      query: question,
      lang,
      pno: openArea,
      history: exchanges.slice(-MAX_HISTORY).map((e) => ({ question: e.question, answer: e.answer.answer })),
    });
    setPending(null);
    if (!data) {
      setError(failed ?? t('assist.error.unavailable'));
      setQuery(question);
      void refreshStatus();
      return;
    }
    keep([...exchanges, { question, answer: data }]);
    setStatus((s) => s && { ...s, remaining: data.remaining });
  };

  const openFrom = (answer: AssistAnswer) => (pno: string) => {
    onSelect(pno, answer.areas.find((a) => a.pno === pno)?.center ?? [0, 0]);
    // On a phone the card covers the map it was asked to show.
    if (window.innerWidth < 768) onClose();
  };

  const outOfQuestions = status?.remaining === 0;
  const tier = status?.tier ?? 'visitor';

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label={t('assist.title')}
      onKeyDownCapture={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
      // Beside an open area's panel the card moves aside, so that the area can be seen.
      className={`fixed top-20 left-1/2 -translate-x-1/2 z-40 w-[calc(100vw-1.5rem)] max-h-[calc(100dvh-7rem)] flex flex-col
                 ${openArea ? 'max-w-sm md:left-auto md:right-20 md:top-28 md:translate-x-0 md:max-h-[calc(100dvh-9rem)]' : 'max-w-lg'} rounded-2xl bg-white dark:bg-surface-900 border border-surface-200 dark:border-surface-700/50 shadow-2xl overflow-hidden`}
    >
      <div className="flex items-center gap-2 px-4 py-3 border-b border-surface-100 dark:border-surface-800">
        <svg className="w-5 h-5 text-brand-500 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z" />
        </svg>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-surface-900 dark:text-white leading-tight">{t('assist.title')}</h2>
          {!exchanges.length && !pending && <p className="text-[11px] text-surface-500 dark:text-surface-400 leading-tight">{t('assist.subtitle')}</p>}
        </div>
        {exchanges.length > 0 && !pending && (
          <button type="button" onClick={() => { keep([]); setError(null); textareaRef.current?.focus(); }}
            className={`ml-auto flex-shrink-0 rounded-lg px-2 py-1 text-xs font-medium text-brand-700 dark:text-brand-300 hover:bg-surface-100 dark:hover:bg-white/10 ${FOCUS}`}>
            {t('assist.new')}
          </button>
        )}
        <button type="button" onClick={onClose} aria-label={t('assist.close')}
          className={`${exchanges.length > 0 && !pending ? '' : 'ml-auto'} p-1.5 rounded-lg text-surface-400 hover:text-surface-700 dark:hover:text-white hover:bg-surface-100 dark:hover:bg-white/10 ${FOCUS}`}>
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {(exchanges.length > 0 || pending) && (
        <div className="min-h-0 overflow-y-auto px-4 py-3 space-y-5" aria-live="polite">
          {exchanges.map((e, i) => (
            <div key={i} ref={i === exchanges.length - 1 && !pending ? latestRef : undefined} className="space-y-2.5">
              <Question text={e.question} />
              <div className="space-y-2 text-sm leading-relaxed text-surface-800 dark:text-surface-100">
                <AnswerText answer={e.answer} onOpen={openFrom(e.answer)} />
              </div>
              {e.answer.areas.length > 0 && (
                <ul className="rounded-xl border border-surface-200 dark:border-surface-700/60 divide-y divide-surface-100 dark:divide-surface-800">
                  {e.answer.areas.map((a) => (
                    <li key={a.pno}>
                      <button type="button" onClick={() => openFrom(e.answer)(a.pno)}
                        className={`w-full px-3 py-2 text-left rounded-xl hover:bg-surface-50 dark:hover:bg-white/5 ${FOCUS}`}>
                        <span className="text-sm font-semibold text-surface-900 dark:text-white">{a.name}</span>{' '}
                        <span className="text-xs text-surface-500 dark:text-surface-400">{a.pno}, {a.municipality}</span>
                        <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-surface-600 dark:text-surface-300">
                          {a.figures.map((f) => (
                            <span key={f.label}>
                              {f.label}{' '}
                              <span className="font-semibold tabular-nums">{f.estimated && '~'}{figure(f)}</span>
                              {f.estimated && ` (${t('assist.estimate')})`}
                            </span>
                          ))}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
          {pending && (
            <div ref={latestRef} className="space-y-2.5">
              <Question text={pending} />
              <p className="text-sm text-surface-500 dark:text-surface-400 animate-pulse">{t('assist.loading')}</p>
            </div>
          )}
        </div>
      )}

      <div className="p-4 space-y-3 border-t border-surface-100 dark:border-surface-800 first:border-t-0">
        {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}

        {outOfQuestions && !pending ? (
          <div className="rounded-xl bg-surface-50 dark:bg-surface-800/60 p-3 space-y-2 text-sm text-surface-700 dark:text-surface-200">
            <p>{t(`assist.out.${tier}`)}</p>
            {tier !== 'pro' && (
              <button type="button" onClick={tier === 'visitor' ? onNeedLogin : onUpgrade}
                className={`rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 ${FOCUS}`}>
                {t(tier === 'visitor' ? 'assist.sign_in' : 'assist.upgrade')}
              </button>
            )}
          </div>
        ) : (
          <>
            <textarea
              ref={textareaRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); }
              }}
              rows={exchanges.length || pending ? 1 : 3}
              maxLength={MAX_QUERY_LEN}
              aria-label={t('assist.subtitle')}
              placeholder={t(exchanges.length ? 'assist.follow_up' : 'assist.placeholder')}
              className={`w-full resize-none rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800
                         px-3 py-2 text-base md:text-sm text-surface-900 dark:text-white placeholder:text-surface-500 dark:placeholder:text-surface-400 ${FOCUS}`}
            />
            {!exchanges.length && !pending && (
              <div className="flex flex-wrap gap-1.5">
                {EXAMPLE_KEYS.map((k) => (
                  <button key={k} type="button" onClick={() => { setQuery(t(k)); textareaRef.current?.focus(); }}
                    className={`text-left text-xs px-2.5 py-1 rounded-full border border-surface-200 dark:border-surface-700 text-surface-600 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-white/10 ${FOCUS}`}>
                    {t(k)}
                  </button>
                ))}
              </div>
            )}
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-surface-500 dark:text-surface-400">
                {status?.remaining !== undefined && t('assist.remaining').replace('{n}', String(status.remaining))}
              </span>
              <button type="button" onClick={() => void submit()} disabled={Boolean(pending) || !query.trim()}
                className={`rounded-xl bg-brand-600 px-5 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed ${FOCUS}`}>
                {t('assist.submit')}
              </button>
            </div>
          </>
        )}
        <p className="text-[11px] leading-snug text-surface-500 dark:text-surface-400">{t('assist.disclaimer')}</p>
      </div>
    </div>
  );
};

const Question: React.FC<{ text: string }> = ({ text }) => (
  <p className="ml-8 w-fit max-w-full justify-self-end whitespace-pre-wrap break-words rounded-2xl rounded-tr-md bg-brand-50 dark:bg-brand-500/15 px-3 py-2 text-sm text-surface-900 dark:text-white">{text}</p>
);
