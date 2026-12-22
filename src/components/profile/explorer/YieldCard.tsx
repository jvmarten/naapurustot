/**
 * Rental-yield calculator: starts from the area's own price and rent per m² (Finland; a
 * neighbour estimate is named as one) times a home size, and every figure can be typed over
 * with a real ad's. The charge, empty months and tax are starting assumptions, said so.
 */
import React, { useState } from 'react';
import { getLang } from '../../../utils/i18n';
import { t } from './i18nBits';
import { Note, Panel } from './shared';
import { grossYield, netIncome, netYield } from './yield';

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const DEFAULTS = { size: 40, charge: 4.5, vacancy: 5, tax: 1.5 };
type Field = 'size' | 'price' | 'rent' | 'charge' | 'vacancy' | 'tax';
const FIELDS: Array<[Field, unit: string, step: number]> = [
  ['size', 'm²', 1], ['price', '€', 1000], ['rent', '€/kk', 10], ['charge', '€/kk', 5], ['vacancy', '%', 1], ['tax', '%', 0.5],
];

export const YieldCard: React.FC<{ props: Record<string, unknown>; box?: string }> = ({ props: d, box }) => {
  const [typed, setTyped] = useState<Partial<Record<Field, string>>>({});
  const priceM2 = num(d.property_price_sqm) ?? num(d.property_price_sqm_est);
  const rentM2 = num(d.rental_price_sqm) ?? num(d.rental_price_sqm_est);
  if (priceM2 == null && rentM2 == null) return null;
  const estimated = num(d.property_price_sqm) == null || num(d.rental_price_sqm) == null;

  const read = (f: Field) => { const n = Number(typed[f]?.replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : 0; };
  const size = typed.size === undefined ? DEFAULTS.size : read('size');
  // Until typed over, the sums follow the home's size.
  const start: Record<Field, number> = {
    size: DEFAULTS.size, price: Math.round((priceM2 ?? 0) * size / 100) * 100, rent: Math.round((rentM2 ?? 0) * size),
    charge: Math.round(DEFAULTS.charge * size), vacancy: DEFAULTS.vacancy, tax: DEFAULTS.tax,
  };
  const val = (f: Field) => (typed[f] === undefined ? start[f] : read(f));
  const input = { price: val('price'), rent: val('rent'), charge: val('charge'), vacancy: Math.min(100, val('vacancy')), tax: val('tax') };
  const gross = grossYield(input), net = netYield(input);
  const lang = getLang();
  const fmt = (v: number, digits = 0) => v.toLocaleString(lang, { maximumFractionDigits: digits, minimumFractionDigits: digits });
  const pct = (v: number | null) => (v == null ? '–' : `${fmt(v, 1)} %`);

  return (
    <Panel title={t('yield.title')} sub={t(estimated ? 'yield.sub_estimate' : 'yield.sub')} box={box}>
      <div className="grid grid-cols-2 gap-x-3 gap-y-2">
        {FIELDS.map(([f, unit, step]) => (
          <label key={f} className="block text-xs text-surface-600 dark:text-surface-400">
            {t(`yield.${f}`)}
            <span className="mt-0.5 flex items-center gap-1.5 rounded-lg border border-surface-300 bg-white px-2.5 focus-within:ring-2 focus-within:ring-brand-500 dark:border-surface-700 dark:bg-surface-900">
              <input type="number" inputMode="decimal" min={0} step={step} value={typed[f] ?? (start[f] || '')}
                onChange={(e) => setTyped((p) => ({ ...p, [f]: e.target.value }))}
                className="min-w-0 flex-1 bg-transparent py-1.5 text-sm font-medium tabular-nums text-surface-900 outline-none dark:text-white" />
              <span className="shrink-0">{unit === '€/kk' ? t('yield.month') : unit}</span>
            </span>
          </label>
        ))}
      </div>
      <dl className="grid grid-cols-3 gap-2 border-t border-surface-200 pt-3 dark:border-surface-800" aria-live="polite">
        {([['yield.gross', pct(gross)], ['yield.net', pct(net)], ['yield.income', net == null ? '–' : `${fmt(netIncome(input))} €`]] as const).map(([k, v]) => (
          <div key={k}><dt className="text-[11px] text-surface-600 dark:text-surface-400">{t(k)}</dt><dd className="text-lg font-bold tabular-nums">{v}</dd></div>
        ))}
      </dl>
      {Object.keys(typed).length > 0 && (
        <button type="button" onClick={() => setTyped({})} className="text-xs font-semibold text-brand-700 hover:underline dark:text-brand-400">{t('yield.reset')}</button>
      )}
      <Note>{t('yield.note')}</Note>
    </Panel>
  );
};
