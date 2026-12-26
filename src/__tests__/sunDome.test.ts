import { describe, expect, it } from 'vitest';
import { SunDome, type SunClock } from '../components/profile/explorer/sunDome';
import { toMercator, type LngLat } from '../components/profile/explorer/geo';

const point: LngLat = [24.95, 60.18];
const SIZE = 1000, ZOOM = 16;

/** A camera without perspective over the point, tilted `pitch` degrees; column-major. */
function camera(pitch: number): number[] {
  const k = (2 * 512 * 2 ** ZOOM) / SIZE, a = (pitch * Math.PI) / 180, E = 40075016.686;
  const x = toMercator(point)[0] / E + 0.5, y = 0.5 - toMercator(point)[1] / E;
  return [k, 0, 0, 0, 0, -k * Math.cos(a), 0, 0, 0, k * Math.sin(a), 0, 0, -k * x, k * y * Math.cos(a), 0, 1];
}

function draw(sun: [number, number], pitch: number) {
  const box = document.createElement('div'), canvas = document.createElement('canvas');
  Object.defineProperties(canvas, { clientWidth: { value: SIZE }, clientHeight: { value: SIZE } });
  box.append(canvas);
  const clock: SunClock = { point, path: [[0, -10], [90, 10], [180, 50], [270, 10], [0, -10]], rise: 90, set: 270, sun };
  const dome = new SunDome(clock);
  dome.onAdd({ getCanvas: () => canvas, getZoom: () => ZOOM } as never);
  dome.render(null, { defaultProjectionData: { mainMatrix: camera(pitch) } } as never);
  const el = box.querySelector('[data-k=sun]')!;
  return { dome, box, x: Number(el.getAttribute('cx')) - SIZE / 2, y: Number(el.getAttribute('cy')) - SIZE / 2 };
}

describe('SunDome', () => {
  it('puts the sun cos(altitude) from the centre when seen from above', () => {
    const { x, y } = draw([180, 60], 0);
    expect(x).toBeCloseTo(0, 1);
    expect(y).toBeCloseTo(60, 1); // south, half of the 120 px radius
    expect(draw([90, 0], 0).x).toBeCloseTo(120, 1);
  });

  it('lifts it by sin(altitude) when the map is tilted', () => {
    expect(draw([180, 60], 90).y).toBeCloseTo(-120 * Math.sin(Math.PI / 3), 1);
    expect(draw([180, 10], 90).y).toBeCloseTo(-120 * Math.sin(Math.PI / 18), 1);
  });

  it('takes a set sun on under the ground, dark, and leaves nothing behind', () => {
    const { x, y, box, dome } = draw([0, -60], 0);
    expect([Math.round(x), Math.round(y)]).toEqual([0, -60]); // from above: inside the rim, as by day
    expect(draw([0, -60], 90).y).toBeCloseTo(120 * Math.sin(Math.PI / 3), 1); // tilted: below the ground
    const d = (k: string) => box.querySelector(`[data-k=${k}]`)!.getAttribute('d')!;
    expect(d('path').match(/M/g)).toHaveLength(1);
    expect(d('night').match(/M/g)).toHaveLength(1);
    expect(box.querySelector('[data-k=sun]')).toHaveAttribute('fill', '#334155');
    dome.onRemove();
    expect(box.querySelector('svg')).toBeNull();
  });
});
