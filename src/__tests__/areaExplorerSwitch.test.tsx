/** The profile map's click logic: which clicks open another area, and the footer hiding. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { Feature, Polygon } from 'geojson';

vi.mock('../utils/i18n', () => ({ t: (key: string) => key, useI18nVersion: () => 0, getLang: () => 'fi' }));
vi.mock('../data/services_manifest.json?url', () => ({ default: '/m.json' }));
vi.mock('../hooks/useTheme', () => ({ useTheme: () => ({ theme: 'light' as const }) }));
vi.mock('../utils/contextLossGuard', () => ({ guardRepeatedContextLoss: () => {} }));
const far = vi.hoisted(() => ({ areaAt: vi.fn() }));
vi.mock('../components/profile/explorer/areaAt', async (orig) => ({ ...(await orig<object>()), areaAt: far.areaAt }));

vi.mock('../utils/adjacency', () => ({ resolveNeighborPnos: async () => ['00200'] }));
const env = vi.hoisted(() => ({ made: 0, on: {} as Record<string, (e?: unknown) => void>, fit: vi.fn() }));
vi.mock('maplibre-gl', () => {
  function Map() {
    env.made++;
    const src: Record<string, unknown> = {}, layers: Record<string, unknown> = {};
    return {
      on(ev: string, a: unknown, b?: unknown) { if (typeof a === 'function' && !b) env.on[ev] ??= a as () => void; },
      off() {}, addControl() {}, remove() {}, resize() {}, setFilter() {}, setLight() {}, easeTo() {}, fitBounds: env.fit,
      addSource(id: string) { src[id] = { setData() {} }; }, getSource: (id: string) => src[id], removeSource(id: string) { delete src[id]; },
      addLayer(l: { id: string }) { layers[l.id] = l; }, getLayer: (id: string) => layers[id], removeLayer(id: string) { delete layers[id]; },
      getCanvas: () => document.createElement('canvas'), getStyle: () => ({ layers: [] }), queryRenderedFeatures: () => [],
      getZoom: () => 16, getPitch: () => 0,
    };
  }
  function Ctrl() { return { _container: document.createElement('div'), remove() {} }; }
  return { default: { Map, AttributionControl: Ctrl, NavigationControl: Ctrl, Popup: Ctrl } };
});

import { AreaExplorer } from '../components/profile/AreaExplorer';

const sq = (pno: string, nimi: string, x: number): Feature<Polygon> => ({
  type: 'Feature', properties: { pno, nimi },
  geometry: { type: 'Polygon', coordinates: [[[x, 60], [x + 1, 60], [x + 1, 61], [x, 61], [x, 60]]] },
});
const home = sq('00100', 'Koti', 24), next = sq('00200', 'Naapuri', 25), other = sq('33100', 'Kaukana', 26);
const Where = () => { const l = useLocation(); return <output>{l.pathname + l.search + ((l.state as { tab?: string } | null)?.tab ?? '')}</output>; };
const ui = (f: Feature<Polygon>) => (
  <MemoryRouter initialEntries={['/start']}><Where /><AreaExplorer feature={f} regionFeatures={[home, next]} finnish={false} props={{}} /></MemoryRouter>
);
const where = () => screen.getByRole('status').textContent;
const click = (lng: number, lat = 60.5) => act(async () => env.on.click({ point: {}, lngLat: { lng, lat } }));
const start = () => { const r = render(ui(home)); act(() => env.on.load()); return r; };

describe('AreaExplorer map clicks', () => {
  beforeEach(() => { env.made = 0; env.on = {}; env.fit.mockClear(); far.areaAt.mockReset().mockResolvedValue(undefined); });

  it('moves the point, not the page, inside the area', async () => {
    start();
    await click(24.5);
    expect(where()).toBe('/start');
    expect(screen.getByText('explorer.point_reset')).toBeInTheDocument();
  });

  it('opens a neighbour with the point on the clicked spot', async () => {
    start();
    await click(25.5);
    expect(where()).toBe('/alue/00200-naapuri/?p=25.50000,60.50000area');
    expect(far.areaAt).not.toHaveBeenCalled();
  });

  it('opens an area of another region, keeping the tab, and stays put at sea', async () => {
    start();
    await click(26.5);
    expect(where()).toBe('/start');
    far.areaAt.mockResolvedValue(other);
    fireEvent.click(screen.getByRole('tab', { name: 'explorer.tab_coming' }));
    await click(26.5);
    await waitFor(() => expect(where()).toBe('/alue/33100-kaukana/?p=26.50000,60.50000coming'));
  });

  it('drops a slow lookup once a later click has landed', async () => {
    start();
    let done!: (f: Feature) => void;
    far.areaAt.mockReturnValue(new Promise((r) => { done = r; }));
    await click(26.5);
    await click(24.5);
    await act(async () => done(other));
    expect(where()).toBe('/start');
  });

  it('only measures on Ympäristö and Aurinko', async () => {
    start();
    for (const tab of ['env', 'sun']) {
      fireEvent.click(screen.getByRole('tab', { name: `explorer.tab_${tab}` }));
      await click(25.5);
      expect(where()).toBe('/start');
    }
  });

  it('swaps a new area into the same map and frames it', () => {
    const r = start();
    expect(env.fit).not.toHaveBeenCalled();
    r.rerender(ui(next));
    expect(env.made).toBe(1);
    expect(env.fit).toHaveBeenCalledTimes(1);
  });
});

describe('AreaExplorer sidebar', () => {
  it('scrolls the page (and its footer) back as soon as the sidebar scrolls up', () => {
    const by = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    const { container } = render(ui(home));
    const side = container.querySelector('section > div') as HTMLElement;
    Object.defineProperties(side, { scrollHeight: { value: 2000 }, clientHeight: { value: 500 } });
    Object.defineProperty(window, 'scrollY', { value: 150, configurable: true });
    const to = (y: number) => { side.scrollTop = y; fireEvent.scroll(side); };
    to(1500);
    to(1520); to(1500); // rubber band past the end
    expect(by).not.toHaveBeenCalled();
    to(1440);
    expect(by).toHaveBeenCalledWith(0, -60);
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    to(1000);
    expect(by).toHaveBeenCalledTimes(1);
    by.mockRestore();
  });
});

describe('Compare', () => {
  it('offers only the areas that share the border', async () => {
    const f = { ...home, properties: { ...home.properties, hr_mtu: 30000 } };
    render(<MemoryRouter><AreaExplorer feature={f} regionFeatures={[f, next, other]} finnish props={f.properties} national={{ hr_mtu: 26000 }} /></MemoryRouter>);
    expect(await screen.findByRole('button', { name: /Naapuri/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Kaukana/ })).toBeNull();
  });
});
