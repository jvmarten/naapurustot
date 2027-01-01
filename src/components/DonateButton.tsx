import React, { useState, useRef, useEffect, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { t, getLang, loadFiExtra } from '../utils/i18n';
import { trackEvent } from '../utils/analytics';

// Lazy-load qrcode.react (~13KB gzipped) — only needed when user clicks "Show QR"
const QRCodeSVG = lazy(() => import('qrcode.react').then(m => ({ default: m.QRCodeSVG })));

const BOLT12_OFFER =
  'lno1zrxq8pjw7qjlm68mtp7e3yvxee4y5xrgjhhyf2fxhlphpckrvevh50u0qw9y07wzkqlq5yek7g53xhyrjfsqhyz7dygu0srtfagh8jyws0umjqszkt849v9ad3afkf8x6kllvg7ch9detyux8u8hg7f80wdurc8s4ycqqv622dhrd8t0xcehufgj7ckgfw80fhmlfqs8j2nvzdwf04g9x3s5syxkcfwkearq326z8xkcklcmztsyvw5sqd97wsh2sgl7vtng75japckt6dcmanjcssdp96c052j3cfxa8r68wqqs6q8rgxe6m4jgnusl2348zng7ky';

// Where "What is this?" sends a newcomer: bitcoin.org's own guide (it has no Finnish one).
const GUIDE_URL = { fi: 'https://bitcoin.org/en/getting-started', en: 'https://bitcoin.org/en/getting-started', sv: 'https://bitcoin.org/sv/kom-igang' };

const LINK = 'text-xs font-medium text-brand-600 dark:text-brand-400 dark:hover:text-brand-300 transition-colors';

export const DonateButton: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  // Track the "copied" feedback timer so it can be cleared on unmount or on
  // rapid successive clicks. Without this, unmounting within the 2s window
  // triggered setState-after-unmount warnings, and a second click before the
  // timer fired would let the stale timer reset `copied` to false mid-feedback.
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
  }, []);

  const handleCopy = async () => {
    let copied = false;
    try {
      await navigator.clipboard.writeText(BOLT12_OFFER);
      copied = true;
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = BOLT12_OFFER;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      try {
        textarea.select();
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      } finally {
        // Always remove the textarea, even if execCommand threw, to avoid a DOM leak.
        document.body.removeChild(textarea);
      }
    }
    // Only show the "copied" confirmation when a copy actually succeeded.
    if (!copied) return;
    setCopied(true);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => setCopied(false), 2000);
  };

  const openDialog = () => {
    trackEvent('open-donate');
    setShowQr(false);
    setShowHelp(false);
    setOpen(true);
  };

  // The explanation's Finnish strings are in fi-extra.json, so it opens once they are here.
  const toggleHelp = () => {
    if (showHelp) setShowHelp(false);
    else void loadFiExtra().then(() => setShowHelp(true));
  };

  return (
    <>
      <button
        onClick={openDialog}
        className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-surface-700 dark:text-surface-200
                   hover:bg-surface-50 dark:hover:bg-surface-800 transition-colors"
      >
        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
        </svg>
        <span>{t('donate.button')}</span>
      </button>
      {open && createPortal(
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/40 backdrop-blur-sm"
          onClick={() => setOpen(false)}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('donate.title')}
            className="w-80 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-xl bg-white
                       dark:bg-surface-900 border border-surface-200 dark:border-surface-700/40 shadow-2xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-surface-800 dark:text-white mb-3">
              {t('donate.title')}
            </h3>

            {/* Copyable offer string */}
            <div className="flex items-center gap-2 bg-surface-50 dark:bg-surface-800 rounded-lg p-2.5 mb-3">
              <svg className="w-4 h-4 text-amber-500 shrink-0" viewBox="0 0 24 24" fill="currentColor">
                <path d="M13 10V3L4 14h7v7l9-11h-7z" />
              </svg>
              <span className="text-[10px] font-mono text-surface-700 dark:text-surface-300 truncate flex-1">
                {BOLT12_OFFER}
              </span>
              <button onClick={handleCopy} className={`shrink-0 ${LINK}`}>
                {copied ? t('donate.copied') : t('donate.copy')}
              </button>
            </div>

            <div className="flex items-center justify-between gap-4">
              <button onClick={() => setShowQr((v) => !v)} aria-expanded={showQr} className={LINK}>
                {showQr ? t('donate.hideQr') : t('donate.showQr')}
              </button>
              <button onClick={toggleHelp} aria-expanded={showHelp} className={LINK}>
                {t('donate.what')}
              </button>
            </div>

            {showQr && (
              <div className="flex justify-center mt-3">
                <div className="bg-white p-2 rounded-lg">
                  <Suspense fallback={<div className="w-[180px] h-[180px] bg-surface-100 dark:bg-surface-800 animate-pulse rounded" />}>
                    <QRCodeSVG value={BOLT12_OFFER} size={180} level="L" />
                  </Suspense>
                </div>
              </div>
            )}

            {showHelp && (
              <div className="mt-3 pt-3 border-t border-surface-100 dark:border-surface-700/40 text-xs leading-relaxed text-surface-600 dark:text-surface-300">
                <p>{t('donate.help_what')}</p>
                <ol className="list-decimal pl-4 my-2 space-y-1">
                  <li>{t('donate.help_1')}</li>
                  <li>{t('donate.help_2')}</li>
                  <li>{t('donate.help_3')}</li>
                </ol>
                <a href={GUIDE_URL[getLang()]} target="_blank" rel="noopener noreferrer" className={LINK}>
                  {t('donate.help_guide')} ↗
                </a>
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
};
