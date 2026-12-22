import React, { useEffect, useRef, useState } from 'react';
import type { QualityWeights } from '../utils/qualityIndex';
import { DEFAULT_LEVEL, QUALITY_AXES, axisLevel, axisShare, withAxisLevel } from '../utils/qualityAxes';
import { t } from '../utils/i18n';

const R = 88;
const N = QUALITY_AXES.length;
/** Dragging this close to the default (or to the centre) lands on it. Keys move exactly. */
const SNAP = 4;

const angle = (i: number) => (2 * Math.PI * i) / N - Math.PI / 2;
const at = (i: number, level: number): [number, number] => [Math.cos(angle(i)) * R * level / 100, Math.sin(angle(i)) * R * level / 100];
const ring = (levels: number[]) => levels.map((l, i) => at(i, l).join()).join(' ');
const snap = (l: number) => (Math.abs(l - DEFAULT_LEVEL) <= SNAP ? DEFAULT_LEVEL : l <= SNAP ? 0 : l);

/**
 * The simple weight editor: the area panel's radar, but each corner can be pulled outward
 * (matters more to me) or pushed in (matters less). The dashed hexagon is the default.
 */
export const QualityRadar: React.FC<{ weights: QualityWeights; onChange: (w: QualityWeights) => void }> = ({ weights, onChange }) => {
  const [local, setLocal] = useState(weights);
  const [active, setActive] = useState(-1);
  const svg = useRef<SVGSVGElement>(null);
  const own = useRef<QualityWeights | null>(null);
  const mix = useRef(weights);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Weights set elsewhere (a profile, the reset, the advanced sliders) give the axes a new mix.
  useEffect(() => {
    if (weights === own.current) return;
    clearTimeout(timer.current);
    mix.current = weights;
    setLocal(weights);
  }, [weights]);
  // Closing the panel within the debounce must not lose the last move.
  const flush = useRef<(() => void) | null>(null);
  useEffect(() => () => { clearTimeout(timer.current); flush.current?.(); }, []);

  const move = (i: number, level: number) => {
    const next = withAxisLevel(local, QUALITY_AXES[i], Math.max(0, Math.min(100, level)), mix.current);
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
  const along = (i: number, [x, y]: number[]) => snap(Math.round(((x * Math.cos(angle(i)) + y * Math.sin(angle(i))) / R) * 100));

  const down = (e: React.PointerEvent) => {
    const p = point(e);
    // Anywhere near a corner's direction grabs it: a fingertip need not hit the dot.
    const i = Math.round((Math.atan2(p[1], p[0]) + Math.PI / 2) / (2 * Math.PI / N) + N) % N;
    svg.current!.setPointerCapture?.(e.pointerId);
    setActive(i);
    move(i, along(i, p));
  };
  const up = () => setActive(-1);

  const levels = QUALITY_AXES.map((a) => axisLevel(local, a));
  return (
    <svg ref={svg} viewBox="-150 -125 300 250" className="w-full max-w-xs mx-auto block overflow-visible select-none touch-none cursor-pointer"
      onPointerDown={down} onPointerMove={(e) => { if (active >= 0) move(active, along(active, point(e))); }}
      onPointerUp={up} onPointerCancel={up}>
      {[25, 75, 100].map((l) => <polygon key={l} points={ring(Array(N).fill(l))} fill="none" strokeWidth={0.7} className="stroke-surface-200 dark:stroke-surface-700" />)}
      {QUALITY_AXES.map((a, i) => { const [x, y] = at(i, 100); return <line key={a.id} x2={x} y2={y} strokeWidth={0.7} className="stroke-surface-200 dark:stroke-surface-700" />; })}
      <polygon points={ring(Array(N).fill(DEFAULT_LEVEL))} fill="none" strokeDasharray="3 3" className="stroke-surface-400 dark:stroke-surface-500" />
      <polygon points={ring(levels)} strokeWidth={2} strokeLinejoin="round" className="fill-brand-500/25 stroke-brand-600 dark:stroke-brand-400" />
      {QUALITY_AXES.map((a, i) => {
        const [x, y] = at(i, levels[i]);
        const [lx, ly] = at(i, 118);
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
              aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={levels[i]} aria-valuetext={share}
              onKeyDown={(e) => {
                const d = { ArrowUp: 5, ArrowRight: 5, ArrowDown: -5, ArrowLeft: -5, Home: -100, End: 100 }[e.key];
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
