/** The Aurinko tab's shadows: which height each building gets, and which tiles a view needs. */
import { describe, it, expect } from 'vitest';
import { buildWalls, heightOf, parseRegister, registerHeight, DEFAULT_M, SHED_M, WALL_FLOATS, type Footprint } from '../components/profile/explorer/shade/heights';
import { tileMatrix, tileRect, WINDOW } from '../components/profile/explorer/shade/shadeLayer';

const box = (x: number, y: number, s: number, o: Partial<Footprint> = {}): Footprint => ({
  rings: [Float32Array.of(x, y, x + s, y, x + s, y + s, x, y + s, x, y)], box: [x, y, x + s, y + s], area: 200, tile: null, ...o,
});

describe('building heights', () => {
  const at = (h: number) => [{ x: 0.15, y: 0.15, h }];
  it('prefers a measured height, then the map tag, then the register, and says when it assumes', () => {
    expect(heightOf(box(0.1, 0.1, 0.1, { tile: 12 }), at(21), at(17))).toEqual([21, 'measured']);
    expect(heightOf(box(0.1, 0.1, 0.1, { tile: 12 }), [], at(17))).toEqual([12, 'tagged']);
    expect(heightOf(box(0.1, 0.1, 0.1), [], at(17))).toEqual([17, 'register']);
    expect(heightOf(box(0.5, 0.5, 0.1), [], at(17))).toEqual([DEFAULT_M, 'assumed']); // the point is in another building
    expect(heightOf(box(0.1, 0.1, 0.1, { area: 20 }), [], [])).toEqual([SHED_M, 'assumed']);
  });

  it('works a register height out from storeys and the building’s own volume and floor area', () => {
    expect(registerHeight(6, 8903, 2732)).toBeCloseTo(6 * 3.26 + 2, 1);
    expect(registerHeight(1, 60000, 5000)).toBe(8); // a hall: storey height capped at 6 m
    expect(registerHeight(2, 0, 0)).toBeCloseTo(8.4);
    expect(registerHeight(0, 100, 100)).toBeNull();
    expect(registerHeight(NaN, 100, 100)).toBeNull();
  });

  it('reads the register’s CSV and leaves out demolished and storeyless buildings', () => {
    const csv = 'FID,demolition_date,volume,number_of_storeys,gross_floor_area,point_location_geometry_data\r\n'
      + 'a,,1000,3,300,POINT (24.95 60.18)\r\nb,2020-01-01Z,1000,3,300,POINT (24.95 60.18)\r\nc,,1000,,300,POINT (24.95 60.18)\r\n';
    const pts = parseRegister(csv, (lon, lat) => [lon, lat]);
    expect(pts).toEqual([{ x: 24.95, y: 60.18, h: 12 }]);
    expect(() => parseRegister('<ExceptionReport/>', () => [0, 0])).toThrow();
  });

  it('gives the GPU every wall, courtyards included, and counts a building in one tile only', () => {
    const yard = box(0.2, 0.2, 0.2, { tile: 10 });
    yard.rings.push(Float32Array.of(0.25, 0.25, 0.25, 0.3, 0.3, 0.3, 0.3, 0.25, 0.25, 0.25));
    const { walls, counts } = buildWalls([yard, box(-0.02, 0.5, 0.01)], [], []);
    expect(walls).toHaveLength(12 * WALL_FLOATS);
    expect([...walls.slice(0, 7)].map((v) => +v.toFixed(3))).toEqual([0.2, 0.2, 0.4, 0.2, 0.3, 0.3, 10]);
    expect(counts).toEqual({ measured: 0, tagged: 1, register: 0, assumed: 0 });
  });
});

describe('the tile window', () => {
  it('covers the view and a margin, and never more than the textures hold', () => {
    const [x0, y0, x1, y1] = tileRect(24.99, 60.18, 25.02, 60.19, 25.005, 60.185);
    const tx = ((25.005 + 180) / 360) * 2 ** 14;
    expect(x0).toBeLessThan(tx - 0.5);
    expect(x1).toBeGreaterThan(tx - 1);
    expect(y1).toBeGreaterThanOrEqual(y0 + 1);
    const wide = tileRect(20, 58, 30, 62, 25.005, 60.185);
    expect(wide[2] - wide[0] + 1).toBe(WINDOW);
    expect(wide[3] - wide[1] + 1).toBe(WINDOW);
    expect(wide[0]).toBeLessThan(tx);
    expect(wide[2]).toBeGreaterThan(tx);
  });

  it('moves the origin to a tile without losing precision', () => {
    const id = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, -1, -1, 0, 1];
    const m = tileMatrix(id, 9000, 4000), n = 2 ** 14;
    expect(m[0] * 3 + m[12]).toBeCloseTo((2 * 9003) / n - 1, 6);
    expect(m[5] * 2 + m[13]).toBeCloseTo((2 * 4002) / n - 1, 6);
  });
});
