import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Feature, Polygon } from 'geojson';
import { noiseTileUrl, NOISE_LEGEND } from '../utils/noiseWms';

vi.mock('../utils/i18n', () => ({ t: (key: string) => key, useI18nVersion: () => 0, getLang: () => 'fi' }));
vi.mock('../hooks/useTheme', () => ({ useTheme: () => ({ theme: 'light' as const }) }));

// mode 'throw' = no WebGL (the constructor throws); 'layers' = the async load handler throws
// while adding sources (iOS WebKit's stack limit), which must not escape as a global error.
const env = vi.hoisted(() => ({ mode: 'throw' as 'throw' | 'layers', load: [] as Array<() => void> }));
vi.mock('maplibre-gl', () => {
  function Map() {
    if (env.mode === 'throw') throw new Error('Failed to initialize WebGL');
    return {
      on(ev: string, a: unknown, b?: unknown) { if (ev === 'load' && typeof a === 'function' && !b) env.load.push(a as () => void); },
      addControl() {}, addSource() { throw new RangeError('Maximum call stack size exceeded'); }, addLayer() {},
      getCanvas: () => document.createElement('canvas'), getStyle: () => ({ layers: [] }), remove() {},
    };
  }
  function Ctrl() { return { _container: document.createElement('div') }; }
  return { default: { Map, AttributionControl: Ctrl, FullscreenControl: Ctrl, NavigationControl: Ctrl, Popup: Ctrl } };
});
vi.mock('../utils/contextLossGuard', () => ({ guardRepeatedContextLoss: () => {} }));

import { AreaExplorer } from '../components/profile/AreaExplorer';

const square: Feature<Polygon> = {
  type: 'Feature',
  properties: { nimi: 'Test Area', pno: '00160' },
  geometry: { type: 'Polygon', coordinates: [[[24.9, 60.16], [24.96, 60.16], [24.96, 60.18], [24.9, 60.18], [24.9, 60.16]]] },
};
const renderIt = (f: Feature<Polygon> = square, finnish = true) =>
  render(<MemoryRouter><AreaExplorer feature={f} regionFeatures={[f]} finnish={finnish} /></MemoryRouter>);

describe('AreaExplorer', () => {
  beforeEach(() => { env.load.length = 0; env.mode = 'throw'; });

  it('shows a static fallback when WebGL is unavailable', () => {
    expect(() => renderIt()).not.toThrow();
    expect(screen.getByText('error.webgl_unavailable')).toBeInTheDocument();
  });

  it('degrades to the fallback when MapLibre throws while adding layers', async () => {
    env.mode = 'layers';
    renderIt();
    expect(env.load).toHaveLength(1);
    expect(() => env.load[0]()).not.toThrow();
    await waitFor(() => expect(screen.getByText('error.webgl_unavailable')).toBeInTheDocument());
  });

  it('renders nothing for a feature with no geometry', () => {
    const { container } = renderIt({ ...square, geometry: null } as unknown as Feature<Polygon>);
    expect(container.firstChild).toBeNull();
  });

  it('offers noise in Finland with the publisher legend, and not in Sweden', () => {
    renderIt();
    const sw = screen.getByRole('switch', { name: 'explorer.noise' });
    fireEvent.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByAltText('explorer.noise_legend')).toHaveAttribute('src', NOISE_LEGEND);
  });

  it('has no noise switch for a Swedish area', () => {
    renderIt(square, false);
    expect(screen.queryByRole('switch', { name: 'explorer.noise' })).toBeNull();
  });
});

describe('noiseTileUrl', () => {
  it('asks Väylävirasto for both road and rail layers of the chosen period, by Web Mercator bbox', () => {
    const day = noiseTileUrl('day');
    expect(day).toContain('layers=tiestotiedot:melu_paiva_maankad_22,ratatiedot:melu_paiva_rautatiet_22');
    expect(day).toContain('bbox={bbox-epsg-3857}');
    expect(day).toContain('crs=EPSG:3857');
    expect(noiseTileUrl('night')).toContain('melu_yo_maankad_22,ratatiedot:melu_yo_rautatiet_22');
  });
});
