import React, { useEffect, useRef, useState } from 'react';
import type { QualityWeights } from '../utils/qualityIndex';
import { QUALITY_AXES, axisScale, axisShare, axisWeight, defaultAxisWeight, withAxisWeight } from '../utils/qualityAxes';
import { t } from '../utils/i18n';

const R = 88;
const N = QUALITY_AXES.length;
const angle = (i: number) => (2 * Math.PI * i) / N - Math.PI / 2;
const at = (i: number, d: number): [number, number] => [Math.cos(angle(i)) * R * d, Math.sin(angle(i)) * R * d];
/** A shape from six distances, 0 at the centre and 1 at the rim. */
const ring = (ds: number[]) => ds.map((d, i) => at(i, d).join()).join(' ');
const DEFAULTS = QUALITY_AXES.map(defaultAxisWeight);
/** Dragging to within one step of the default (or of the centre) lands on it. Keys move exactly. */
const snap = (i: number, w: number) => (Math.abs(w - DEFAULTS[i]) <= 1 ? DEFAULTS[i] : w <= 1 ? 0 : w);

/**
 * The simple weight editor: the area panel's radar, but each corner can be pulled outward
 * (matters more to me) or pushed in (matters less). Distance is weight, on one scale for all
 * six, so only equal weights look equal. The dashed shape is the default.
 */
export const QualityRadar: React.FC<{ weights: QualityWeights; onChange: (w: QualityWeights) => void }> = ({ weights, onChange }) => {
  const [local, setLocal] = useState(weights);
  const [active, setActive] = useState(-1);
  const svg = useRef<SVGSVGElement>(null);
  const own = useRef<QualityWeights | null>(null);
  const mix = useRef(weights);
  // Set with the mix, so that the drawing does not rescale under a dragging finger.
  const [scale, setScale] = useState(() => axisScale(weights));
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Weights set elsewhere (a profile, the reset, the advanced sliders) give the axes a new mix.
  useEffect(() => {
    if (weights === own.current) return;
    clearTimeout(timer.current);
    mix.current = weights;
    setLocal(weights);
    setScale(axisScale(weights));
  }, [weights]);
  // Closing the panel within the debounce must not lose the last move.
  const flush = useRef<(() => void) | null>(null);
  useEffect(() => () => { clearTimeout(timer.current); flush.current?.(); }, []);

  const move = (i: number, weight: number) => {
    const next = withAxisWeight(local, QUALITY_AXES[i], Math.max(0, Math.min(scale, weight)), mix.current);
    setLocal(next);
    own.current = next;
    clearTimeout(timer.current);
    flush.current = () => { flush.current = null; onChange(next); };
    timer.current = setTimeout(() => flush.current?.(), 120);
  };

  // The pointer in the drawing's own units, whatever size it is shown at.
  const point = (e: React.PointerEvent) => {
    const b = svg.current!.getBoundingClientRect();
    const k = 300 / b.width;
    return [(e.clientX - b.left) * k - 150, (e.clientY - b.top) * k - 125];
  };
  const along = (i: number, [x, y]: number[]) => snap(i, Math.round(((x * Math.cos(angle(i)) + y * Math.sin(angle(i))) / R) * scale));

  const down = (e: React.PointerEvent) => {
    const p = point(e);
    // Anywhere near a corner's direction grabs it: a fingertip need not hit the dot.
    const i = Math.round((Math.atan2(p[1], p[0]) + Math.PI / 2) / (2 * Math.PI / N) + N) % N;
    svg.current!.setPointerCapture?.(e.pointerId);
    setActive(i);
    move(i, along(i, p));
  };
  const up = () => setActive(-1);

  const levels = QUALITY_AXES.map((a) => axisWeight(local, a));
  return (
    <svg ref={svg} viewBox="-150 -125 300 250" className="w-full max-w-xs mx-auto block overflow-visible select-none touch-none cursor-pointer"
      onPointerDown={down} onPointerMove={(e) => { if (active >= 0) move(active, along(active, point(e))); }}
      onPointerUp={up} onPointerCancel={up}>
      {[1 / 3, 2 / 3, 1].map((l) => <polygon key={l} points={ring(Array(N).fill(l))} fill="none" strokeWidth={0.7} className="stroke-surface-200 dark:stroke-surface-700" />)}
      {QUALITY_AXES.map((a, i) => { const [x, y] = at(i, 1); return <line key={a.id} x2={x} y2={y} strokeWidth={0.7} className="stroke-surface-200 dark:stroke-surface-700" />; })}
      <polygon points={ring(DEFAULTS.map((w) => w / scale))} fill="none" strokeDasharray="3 3" className="stroke-surface-400 dark:stroke-surface-500" />
      <polygon points={ring(levels.map((w) => w / scale))} strokeWidth={2} strokeLinejoin="round" className="fill-brand-500/25 stroke-brand-600 dark:stroke-brand-400" />
      {QUALITY_AXES.map((a, i) => {
        const [x, y] = at(i, levels[i] / scale);
        const [lx, ly] = at(i, 1.18);
        const name = t(`quality_axis.${a.id}`);
        const share = `${Math.round(axisShare(local, a))} %`;
        return (
          <g key={a.id}>
            <text x={lx} y={ly + (i === 0 ? -8 : i === 3 ? 4 : -2)} textAnchor={i % 3 === 0 ? 'middle' : i < 3 ? 'start' : 'end'}
              className="fill-surface-700 dark:fill-surface-200" fontSize={11}>
              {name}
              <tspan x={lx} dy={12} fontWeight={700} className="fill-brand-700 dark:fill-brand-300">{share}</tspan>
            </text>
            <circle cx={x} cy={y} r={active === i ? 10 : 8} strokeWidth={2.5} tabIndex={0} role="slider"
              aria-label={name} aria-valuemin={0} aria-valuemax={scale} aria-valuenow={levels[i]} aria-valuetext={share}
              onKeyDown={(e) => {
                const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, Home: -scale, End: scale }[e.key];
                if (!d) return;
                e.preventDefault();
                move(i, levels[i] + d);
              }}
              className="fill-brand-600 stroke-white dark:stroke-surface-900 outline-none focus-visible:stroke-amber-400" />
          </g>
        );
      })}
    </svg>
  );
};
