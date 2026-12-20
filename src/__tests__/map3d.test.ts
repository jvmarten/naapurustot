import { describe, it, expect, vi } from 'vitest';
import { View3dControl, buildingLayer } from '../utils/map3d';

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

  it('reads heights from the OpenMapTiles building layer', () => {
    const l = buildingLayer(true);
    expect(l.source).toBe('openmaptiles');
    expect(l['source-layer']).toBe('building');
    expect(l.paint['fill-extrusion-height']).toEqual(['coalesce', ['get', 'render_height'], 0]);
  });
});
