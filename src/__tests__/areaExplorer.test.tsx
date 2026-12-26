import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Feature, Polygon } from 'geojson';
import { noiseTileUrl } from '../utils/noiseWms';

vi.mock('../utils/i18n', () => ({ t: (key: string) => key, useI18nVersion: () => 0, getLang: () => 'fi' }));
vi.mock('../data/services_manifest.json?url', () => ({ default: '/m.json' }));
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
  render(<MemoryRouter><AreaExplorer feature={f} regionFeatures={[f]} finnish={finnish} props={{ pno: '00160', nimi: 'Test Area', he_vakiy: 1234 }} /></MemoryRouter>);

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

  it('abroad shows only the tabs that do not ask Finnish sources', () => {
    renderIt(square, false);
    expect(screen.getAllByRole('tab').map((b) => b.textContent)).toEqual(['explorer.tab_area', 'explorer.tab_sun']);
  });

  it('shows the six tabs and opens on Alue with the area\'s figures', () => {
    renderIt();
    const tabs = screen.getAllByRole('tab').map((b) => b.textContent);
    expect(tabs).toEqual(['explorer.tab_area', 'explorer.tab_services', 'explorer.tab_coming', 'explorer.tab_env', 'explorer.tab_route', 'explorer.tab_sun']);
    expect(screen.getByRole('tab', { name: 'explorer.tab_area' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('explorer.fact_population')).toBeInTheDocument();
  });

  it('opens Reitti asking for a destination (the test env carries a Digitransit key)', () => {
    renderIt();
    fireEvent.click(screen.getByRole('tab', { name: 'explorer.tab_route' }));
    expect(screen.getByText('explorer.route_hint')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'explorer.route_transit' })).toHaveAttribute('aria-pressed', 'true');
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

describe('AreaExplorer — Alue tab with the page\'s content', () => {
  beforeEach(() => { env.load.length = 0; env.mode = 'throw'; });

  it('shows intro and the full profile, and places the comparison inside it, comparing the area with its region and Finland', () => {
    const area = { ...square, properties: { ...square.properties, he_vakiy: 1000, hr_mtu: 30000 } };
    const other = { ...square, properties: { pno: '00170', nimi: 'Other', he_vakiy: 3000, hr_mtu: 20000 } };
    render(
      <MemoryRouter>
        <AreaExplorer feature={area} regionFeatures={[area, other]} finnish region="helsinki_metro"
          props={{ pno: '00160', nimi: 'Test Area', he_vakiy: 1000, hr_mtu: 30000 }}
          intro={<h1>Intro here</h1>} details={(extra) => <div>Details here{extra}</div>}
          national={{ hr_mtu: 26000 }} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: 'Intro here' })).toBeInTheDocument();
    expect(screen.getByText(/Details here/)).toBeInTheDocument();
    // The page's stat cards carry the figures, so the intro card drops its own.
    expect(screen.queryByText('explorer.fact_population')).toBeNull();
    expect(screen.getByText('explorer.cmp_title')).toBeInTheDocument();
    expect(screen.getByText('layer.median_income')).toBeInTheDocument();
    // Rows without a value for the area are left out.
    expect(screen.queryByText('layer.unemployment')).toBeNull();
    expect(screen.getByText('explorer.cmp_finland')).toBeInTheDocument();
  });

  it('leaves the page content behind on other tabs', () => {
    render(<MemoryRouter><AreaExplorer feature={square} regionFeatures={[square]} finnish props={{ pno: '00160' }} details={() => <div>Details here</div>} /></MemoryRouter>);
    fireEvent.click(screen.getByRole('tab', { name: 'explorer.tab_sun' }));
    expect(screen.queryByText('Details here')).toBeNull();
  });
});
