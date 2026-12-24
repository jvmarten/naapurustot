import React, { useEffect, useRef, useState } from 'react';
import { t, useI18nVersion, type Lang } from '../utils/i18n';

/** Each language in its own words. A new one also needs its flag: `public/flags/<lang>.svg`. */
const NAMES: Record<Lang, string> = { fi: 'Suomi', en: 'English', sv: 'Svenska' };

interface LanguagePickerProps {
  lang: Lang;
  /** L3: returns a promise that settles when the lazy dictionary finishes loading,
   *  so the button can show an in-flight spinner. */
  onLangChange: (lang: Lang) => void | Promise<void>;
  /** A small "globe + EN" button whose list floats, for a page header. Otherwise a
   *  full-width labelled row whose list opens in the flow, so a scrolling menu never clips it. */
  compact?: boolean;
}

/**
 * T5: the shared language picker (settings menu, onboarding tour, profile page): a globe
 * that opens the languages by flag and name. The flag never stands alone — on a map where
 * Finland and Sweden are places to pick, a bare flag reads as the country.
 */
export const LanguagePicker: React.FC<LanguagePickerProps> = ({ lang, onLangChange, compact }) => {
  useI18nVersion();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const pick = (l: Lang) => {
    close();
    if (l === lang) return;
    const result = onLangChange(l);
    if (result) {
      setPending(true);
      void result.finally(() => setPending(false));
    }
  };

  return (
    <div
      ref={rootRef}
      className="relative"
      // The onboarding tour reads this: Escape closes an open list before it skips the tour.
      data-lang-open={open || undefined}
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') {
          e.stopPropagation();
          close();
        }
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={`${t('settings.language')}: ${compact ? lang.toUpperCase() : NAMES[lang]}`}
        className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold border border-surface-200 dark:border-surface-700/40
          text-surface-600 dark:text-surface-300 hover:bg-surface-50 dark:hover:bg-surface-800 transition-colors
          focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
      >
        <svg className={`w-4 h-4 shrink-0 ${pending ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 21a9 9 0 100-18 9 9 0 000 18zm0 0c2.5 0 4.5-4 4.5-9S14.5 3 12 3m0 18c-2.5 0-4.5-4-4.5-9S9.5 3 12 3M3.5 9h17M3.5 15h17" />
        </svg>
        {!compact && <span className="font-medium">{t('settings.language')}</span>}
        <span className="ml-auto">{compact ? lang.toUpperCase() : NAMES[lang]}</span>
        <svg className={`w-3 h-3 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      {open && (
        <ul
          className={`mt-1 py-1 rounded-lg border border-surface-200 dark:border-surface-700/40 bg-white dark:bg-surface-900 ${
            compact ? 'absolute right-0 top-full z-50 w-40 shadow-2xl' : ''}`}
        >
          {(Object.keys(NAMES) as Lang[]).map((l) => (
            <li key={l}>
              <button
                type="button"
                lang={l}
                onClick={() => pick(l)}
                aria-current={l === lang || undefined}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-left text-sm transition-colors
                  focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/60 ${l === lang
                  ? 'bg-brand-500/15 dark:bg-brand-600/20 font-semibold text-brand-700 dark:text-brand-300'
                  : 'text-surface-700 dark:text-surface-200 hover:bg-surface-50 dark:hover:bg-surface-800'}`}
              >
                <img src={`/flags/${l}.svg`} alt="" width={20} height={12} className="w-5 h-3 object-cover rounded-sm ring-1 ring-black/10 dark:ring-white/20" />
                {NAMES[l]}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
