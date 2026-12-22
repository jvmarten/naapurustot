/** How far from the point Palvelut and Tulossa look. */
import { useEffect, useRef, useState } from 'react';
import type maplibregl from 'maplibre-gl';
import { getLang } from '../../../utils/i18n';
import { bboxAround, type LngLat } from './geo';

const RADIUS_KEY = 'naapurustot-explorer-radius';
/** Metres. 1.5 km is Huudit's radius too, and stays the default. */
export const DEFAULT_RADIUS = 1500;
export const MIN_RADIUS = 500, MAX_RADIUS = 5000;
export const kmText = (m: number) => `${(m / 1000).toLocaleString(getLang(), { maximumFractionDigits: 1 })} km`;

/**
 * The radius Palvelut and Tulossa measure within: shared by the two and remembered on this
 * device. `reach` is what to fetch for: it only grows, and only once a drag pauses, so
 * dragging the slider recounts what is already here instead of asking for it again. When a
 * change settles, the camera frames the new circle.
 */
export function useRadius(map: maplibregl.Map | null, point: LngLat) {
  const [radius, setRadius] = useState(() => {
    const v = Number((() => { try { return localStorage.getItem(RADIUS_KEY); } catch { return null; } })());
    return v >= MIN_RADIUS && v <= MAX_RADIUS ? v : DEFAULT_RADIUS;
  });
  const [reach, setReach] = useState(radius);
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    const id = setTimeout(() => {
      moved.current = false;
      setReach((r) => Math.max(r, radius));
      const [w, s, e, n] = bboxAround(point, radius);
      map?.fitBounds([[w, s], [e, n]], { padding: 40, duration: 600 });
    }, 250);
    return () => clearTimeout(id);
  }, [map, point, radius]);
  const set = (m: number) => {
    moved.current = true;
    setRadius(m);
    try { localStorage.setItem(RADIUS_KEY, String(m)); } catch { /* unavailable */ }
  };
  return { radius, reach, set };
}
