import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * A desktop sidebar the reader can drag wider or narrower, remembered per browser.
 *
 * The panel sits at the left edge, so dragging its right-hand handle right widens it.
 * The width is clamped to [min, max(window)] both when read back from storage (a width
 * saved on a wide monitor must not swallow a laptop's map) and when the window shrinks.
 * The handle is a keyboard-operable `separator`: arrows step it, Home / End jump to the
 * bounds, a double-click (or Enter) puts the default back.
 */
export function useResizableWidth(
  key: string,
  defaultWidth: number,
  min: number,
  /** Largest width for a given window width. */
  maxFor: (windowWidth: number) => number,
) {
  const clamp = useCallback((w: number) => {
    const max = Math.max(min, maxFor(typeof window === 'undefined' ? 1920 : window.innerWidth));
    return Math.round(Math.min(Math.max(w, min), max));
  }, [min, maxFor]);

  const [width, setWidth] = useState(() => {
    let saved = NaN;
    try { saved = Number(localStorage.getItem(key)); } catch { /* storage blocked */ }
    return clamp(saved > 0 ? saved : defaultWidth);
  });
  const [dragging, setDragging] = useState(false);
  const widthRef = useRef(width);
  useLayoutEffect(() => { widthRef.current = width; }, [width]);

  const save = useCallback((w: number) => {
    try { localStorage.setItem(key, String(w)); } catch { /* storage blocked */ }
  }, [key]);

  useEffect(() => {
    const onResize = () => setWidth((w) => clamp(w));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [clamp]);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    const startX = e.clientX;
    const startW = widthRef.current;
    el.setPointerCapture?.(e.pointerId);
    setDragging(true);
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const move = (ev: PointerEvent) => setWidth(clamp(startW + ev.clientX - startX));
    const end = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      setDragging(false);
      save(widthRef.current);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }, [clamp, save]);

  const set = useCallback((w: number) => {
    const c = clamp(w);
    setWidth(c);
    save(c);
  }, [clamp, save]);

  const onKeyDown = useCallback((e: React.KeyboardEvent<HTMLElement>) => {
    const step = e.shiftKey ? 80 : 20;
    const w = widthRef.current;
    if (e.key === 'ArrowLeft') set(w - step);
    else if (e.key === 'ArrowRight') set(w + step);
    else if (e.key === 'Home') set(min);
    else if (e.key === 'End') set(Infinity);
    else if (e.key === 'Enter') set(defaultWidth);
    else return;
    e.preventDefault();
  }, [set, min, defaultWidth]);

  const handleProps = {
    role: 'separator' as const,
    'aria-orientation': 'vertical' as const,
    'aria-valuenow': width,
    'aria-valuemin': min,
    tabIndex: 0,
    onPointerDown,
    onKeyDown,
    onDoubleClick: () => set(defaultWidth),
  };

  return { width, dragging, handleProps };
}

/** The handle's look: a thin strip (placed by the caller on the panel's right edge) that lights up on hover. */
export const RESIZE_HANDLE_CLASS =
  'hidden md:block absolute top-0 z-30 h-full w-3 cursor-col-resize touch-none group outline-none ' +
  "after:content-[''] after:absolute after:inset-y-0 after:left-1/2 after:-translate-x-1/2 after:w-0.5 after:transition-colors " +
  'hover:after:bg-brand-500/60 focus-visible:after:bg-brand-500';
