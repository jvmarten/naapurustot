/** The Helsinki cards (HelsinkiCards.tsx), downloaded only when an area in Helsinki shows one. */
import React, { Suspense, lazy } from 'react';
import type { TabProps } from './shared';
import type { Period } from './env';

type Cards = typeof import('./HelsinkiCards');
/** Renders nothing while loading, and nothing if the chunk can't be had: the tab's own cards stay. */
function card<P extends object>(pick: (m: Cards) => React.ComponentType<P & TabProps>) {
  const C = lazy(() => import('./HelsinkiCards').then((m) => ({ default: pick(m) }), () => ({ default: (() => null) as React.FC<P & TabProps> })));
  const Card: React.FC<P & TabProps> = (p) => (p.feature.properties?.kunta === '091' ? <Suspense fallback={null}>{React.createElement(C as unknown as React.FC<P & TabProps>, p)}</Suspense> : null);
  return Card;
}

export const BuildingCard = card((m) => m.BuildingCard);
export const SubareaCard = card<{ box?: string }>((m) => m.SubareaCard);
export const ParkingCard = card((m) => m.ParkingCard);
export const WorksCard = card<{ radius: number; reach: number }>((m) => m.WorksCard);
export const CityNoiseCard = card<{ show: 'off' | Period; setShow: (v: 'off' | Period) => void }>((m) => m.CityNoiseCard);
export const CyclingCard = card((m) => m.CyclingCard);
