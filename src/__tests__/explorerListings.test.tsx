/**
 * The homes-for-sale pilot: who gets the tab, and what it lists. The home here is test
 * input, not a real one.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Feature, Polygon } from 'geojson';

vi.mock('../utils/i18n', () => ({ t: (key: string) => key, useI18nVersion: () => 0, getLang: () => 'fi' }));
vi.mock('../data/services_manifest.json?url', () => ({ default: '/m.json' }));
vi.mock('../hooks/useTheme', () => ({ useTheme: () => ({ theme: 'light' as const }) }));
vi.mock('maplibre-gl', () => ({ default: { Map: function () { throw new Error('no WebGL'); } } }));

import { AreaExplorer } from '../components/profile/AreaExplorer';

const area = (pno: string): Feature<Polygon> => ({
  type: 'Feature', properties: { nimi: 'Kallio', pno },
  geometry: { type: 'Polygon', coordinates: [[[24.94, 60.18], [24.96, 60.18], [24.96, 60.19], [24.94, 60.19], [24.94, 60.18]]] },
});
const ui = (pno: string) => <MemoryRouter><AreaExplorer feature={area(pno)} regionFeatures={[]} finnish props={{ pno }} /></MemoryRouter>;
const row = { url: 'https://asunnot.oikotie.fi/myytavat-asunnot/helsinki/1', address: 'Testikatu 1', price: 250000, size: 38.5, rooms: 1, lon: 24.95, lat: 60.185, importedAt: '2026-12-22T00:00:00Z' };

let calls: string[];
let status: number;
let rows: unknown[];

beforeEach(() => {
  calls = []; status = 200; rows = [row];
  localStorage.setItem('has_session', '1');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (!String(url).includes('/auth/admin/listings')) return new Response('{}', { status: 404 });
    calls.push(url);
    return new Response(JSON.stringify(status === 200 ? { listings: rows } : { error: 'no' }), { status });
  }));
});
afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

describe('who sees the tab', () => {
  it('asks nothing of the server when signed out, or outside the pilot area', async () => {
    localStorage.clear();
    const { unmount } = render(ui('00530'));
    unmount();
    localStorage.setItem('has_session', '1');
    render(ui('00100'));
    await new Promise((r) => setTimeout(r, 50));
    expect(calls).toHaveLength(0);
    expect(screen.queryByRole('tab', { name: 'explorer.tab_sale' })).toBeNull();
  });

  it('stays hidden when the server says the account is not admin', async () => {
    status = 403;
    render(ui('00530'));
    await waitFor(() => expect(calls).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('tab', { name: 'explorer.tab_sale' })).toBeNull();
  });

  it('goes back to Alue when an admin moves on to another area', async () => {
    const { rerender } = render(ui('00530'));
    fireEvent.click(await screen.findByRole('tab', { name: 'explorer.tab_sale' }));
    rerender(ui('00100'));
    expect(screen.queryByRole('tab', { name: 'explorer.tab_sale' })).toBeNull();
    expect(screen.getByRole('tab', { name: 'explorer.tab_area' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('the list', () => {
  const open = async () => {
    render(ui('00530'));
    fireEvent.click(await screen.findByRole('tab', { name: 'explorer.tab_sale' }));
  };
  it('shows each home with a link to its ad', async () => {
    await open();
    expect(await screen.findByText('Testikatu 1')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'explorer.sale_open' })).toHaveAttribute('href', row.url);
  });
  it('says so when nothing has been imported', async () => {
    rows = [];
    await open();
    expect(await screen.findByText('explorer.sale_none')).toBeInTheDocument();
  });
});
