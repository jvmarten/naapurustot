/** What every explorer tab gets, and the few map helpers they share. */
import React from 'react';
import type maplibregl from 'maplibre-gl';
import type { Feature, Polygon, MultiPolygon } from 'geojson';
import type { LngLat } from './geo';

export interface TabProps {
  /** The map once its base layers are in; null before (and after a failure). */
  map: maplibregl.Map | null;
  /** The point the tab measures from: the area's centre until the reader clicks the map. */
  point: LngLat;
  /** "Pohjois-Lauttasaari (alueen keskusta)" or "valittu kohta". */
  pointLabel: string;
  geom: Polygon | MultiPolygon;
  feature: Feature<Polygon | MultiPolygon>;
  regionFeatures: Feature[];
  region?: string;
  finnish: boolean;
  dark: boolean;
  /** A tab may take over map clicks (Reitti picks a destination); null = clicks move the point. */
  clickRef: React.MutableRefObject<((p: LngLat) => void) | null>;
}

/** Section card in the side panel. */
export const Panel: React.FC<{ title: string; sub?: string; children: React.ReactNode }> = ({ title, sub, children }) => (
  <div className="rounded-xl bg-surface-50 dark:bg-surface-900/60 border border-surface-200 dark:border-surface-800 p-4 text-sm space-y-3">
    <div>
      <h3 className="text-base font-semibold">{title}</h3>
      {sub && <p className="text-xs text-surface-600 dark:text-surface-400 mt-0.5">{sub}</p>}
    </div>
    {children}
  </div>
);

export const Note: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="text-[11px] leading-snug text-surface-600 dark:text-surface-400">{children}</p>
);

/** A row of mutually exclusive pill buttons. */
export function Pills<T extends string>({ value, options, onChange, label }: {
  value: T; options: Array<[T, string]>; onChange: (v: T) => void; label?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {label && <span className="w-12 shrink-0 text-xs text-surface-600 dark:text-surface-400">{label}</span>}
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}
          className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors ${value === v
            ? 'bg-brand-700 border-brand-700 text-white'
            : 'border-surface-300 dark:border-surface-700 text-surface-700 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800'}`}>
          {text}
        </button>
      ))}
    </div>
  );
}
