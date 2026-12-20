import { describe, it, expect } from 'vitest';
import type { Polygon, MultiPolygon } from 'geojson';
import { cellsForBbox, decodeShard, inArea, type ServiceManifest } from '../utils/servicePoints';

const m: ServiceManifest = { snapshot: '2026-12-20', cell: [0.2, 0.4], shardPattern: 'x/{cell}.json', cells: { '300_62': 5, '300_61': 2, '301_62': 1 } };

describe('cellsForBbox', () => {
  it('lists only the cells the padded bbox touches that the manifest holds', () => {
    // lat 60.1–60.15 → row 300; lon 24.85–24.95 → col 62
    expect(cellsForBbox(m, [24.85, 60.1, 24.95, 60.15])).toEqual(['300_62']);
  });
  it('pads across a cell edge, so an area near a border sees its neighbours', () => {
    // lon 24.81 sits 0.01° from the 24.8 edge; the 0.02° pad reaches col 61.
    expect(cellsForBbox(m, [24.81, 60.1, 24.9, 60.15]).sort()).toEqual(['300_61', '300_62']);
    expect(cellsForBbox(m, [24.81, 60.1, 24.9, 60.15], 0)).toEqual(['300_62']);
  });
});

describe('decodeShard', () => {
  it('turns compact rows into points', () => {
    expect(decodeShard({ c: ['stop', 'shop'], p: [[1, 2487386, 6016145, 'K-Market']] }))
      .toEqual([{ c: 'shop', lon: 24.87386, lat: 60.16145, name: 'K-Market' }]);
  });
});

describe('inArea', () => {
  const sq: Polygon = { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]] };
  it('respects holes', () => {
    expect(inArea(1, 1, sq)).toBe(true);
    expect(inArea(5, 5, sq)).toBe(false);
    expect(inArea(11, 1, sq)).toBe(false);
  });
  it('handles multipolygons', () => {
    const mp: MultiPolygon = { type: 'MultiPolygon', coordinates: [sq.coordinates, [[[20, 0], [22, 0], [22, 2], [20, 2], [20, 0]]]] };
    expect(inArea(21, 1, mp)).toBe(true);
    expect(inArea(30, 30, mp)).toBe(false);
});
  });
