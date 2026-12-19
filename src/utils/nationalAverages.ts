/**
 * Finland's population-weighted averages (the same aggregation the region
 * averages use, Finnish areas only), written by build_region_aggregates.mjs as a
 * ~2 KB `?url` asset and fetched once, on the first area panel that asks.
 */
import { useEffect, useState } from 'react';
import nationalAveragesUrl from '../data/national_averages.json?url';

let cache: Promise<Record<string, number>> | null = null;

export function loadNationalAverages(): Promise<Record<string, number>> {
  cache ??= fetch(nationalAveragesUrl)
    .then((r) => {
      if (!r.ok) throw new Error(`national averages: ${r.status}`);
      return r.json() as Promise<Record<string, number>>;
    })
    .catch((e) => {
      cache = null;
      throw e;
    });
  return cache;
}

/** Finland's averages, or null until loaded (and if the fetch fails). */
export function useNationalAverages(enabled = true): Record<string, number> | null {
  const [avg, setAvg] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    loadNationalAverages().then((a) => { if (alive) setAvg(a); }).catch(() => {});
    return () => { alive = false; };
  }, [enabled]);
  return avg;
}
