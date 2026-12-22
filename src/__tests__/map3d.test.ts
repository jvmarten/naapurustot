import { describe, it, expect, vi } from 'vitest';
import { View3dControl, aboveRoadsId, buildingLayer } from '../utils/map3d';

function fakeMap() {
  const layers = new Set<string>();
  const handlers: Record<string, () => void> = {};
  return {
    layers,
    handlers,
    on: (ev: string, fn: () => void) => { handlers[ev] = fn; },
    off: vi.fn(),
    getLayer: (id: string) => (layers.has(id) ? { id } : undefined),
    getSource: (id: string) => (id === 'openmaptiles' ? {} : undefined),
    addLayer: vi.fn((l: { id: string }) => { layers.add(l.id); }),
    removeLayer: vi.fn((id: string) => { layers.delete(id); }),
    getStyle: () => ({ layers: [] }),
    easeTo: vi.fn(),
  };
}

describe('View3dControl', () => {
  it('extrudes the basemap buildings and tilts in 3D, levels and removes them in 2D', () => {
    const m = fakeMap();
    const ctrl = new View3dControl(() => false);
    const el = ctrl.onAdd(m as never);
    const [b2, b3] = Array.from(el.querySelectorAll('button'));
    expect(b2.getAttribute('aria-pressed')).toBe('true');

    b3.click();
    expect(m.layers.has('bld-3d')).toBe(true);
    expect(m.easeTo).toHaveBeenLastCalledWith({ pitch: 55 });
    expect(b3.getAttribute('aria-pressed')).toBe('true');

    // A theme swap drops base-source layers; the next styledata puts it back.
    m.layers.clear();
    m.handlers.styledata();
    expect(m.layers.has('bld-3d')).toBe(true);

    b2.click();
    expect(m.layers.has('bld-3d')).toBe(false);
    expect(m.easeTo).toHaveBeenLastCalledWith({ pitch: 0, bearing: 0 });
  });

  it('keeps the buildings standing in 2D when asked, under every label', () => {
    const m = fakeMap();
    const road = { type: 'line', 'source-layer': 'transportation' };
    m.getStyle = () => ({ layers: [
      { id: 'water_name', type: 'symbol' }, { id: 'road', ...road }, { id: 'rail', ...road }, { id: 'border', type: 'line', 'source-layer': 'boundary' },
      { id: 'street-name', type: 'symbol' }, { id: 'place', type: 'symbol', 'source-layer': 'place' },
    ] }) as never;
    const el = new View3dControl(() => false, true).onAdd(m as never);
    expect(m.addLayer).toHaveBeenCalledWith(expect.objectContaining({ id: 'bld-3d' }), 'street-name');
    const [b2, b3] = Array.from(el.querySelectorAll('button'));
    b3.click();
    b2.click();
    expect(m.layers.has('bld-3d')).toBe(true);
    expect(aboveRoadsId({ getStyle: () => ({ layers: [] }) } as never)).toBeUndefined();
  });

  it('reads heights from the OpenMapTiles building layer', () => {
    const l = buildingLayer(true);
    expect(l.source).toBe('openmaptiles');
    expect(l['source-layer']).toBe('building');
    expect(l.paint['fill-extrusion-height']).toEqual(['coalesce', ['get', 'render_height'], 0]);
  });
});
