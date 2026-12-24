/**
 * The homes pilot: where the tab is, and what it lists. The homes here are test
 * input, not real ones.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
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
const row = { url: 'https://asunnot.oikotie.fi/myytavat-asunnot/helsinki/1', address: 'Testikatu 1', price: 250000, size: 38.5, rooms: 1, lon: 24.95, lat: 60.185, photo: null, importedAt: '2026-12-22T00:00:00Z' };

let calls: string[];
let status: number;
let rows: unknown[];

beforeEach(() => {
  calls = []; status = 200; rows = [row];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (!String(url).includes('/listings?')) return new Response('{}', { status: 404 });
    calls.push(url);
    return new Response(JSON.stringify(status === 200 ? { listings: rows } : { error: 'no' }), { status });
  }));
});
afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

describe('the tab', () => {
  const tab = () => screen.queryByRole('tab', { name: 'explorer.tab_homes' });

  it('is there for everyone in the pilot area alone, and asks for nothing until opened', async () => {
    const { unmount } = render(ui('00530'));
    expect(tab()).toBeInTheDocument();
    unmount();
    render(ui('00100'));
    expect(tab()).toBeNull();
    await new Promise((r) => setTimeout(r, 50));
    expect(calls).toHaveLength(0);
  });

  it('shows a loading note until the list lands, and keeps the list', async () => {
    render(ui('00530'));
    fireEvent.click(tab()!);
    expect(screen.getByRole('status')).toHaveTextContent('loading');
    expect(await screen.findByText('Testikatu 1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'explorer.tab_area' }));
    fireEvent.click(tab()!);
    expect(await screen.findByText('Testikatu 1')).toBeInTheDocument();
    expect(calls).toHaveLength(1);
  });

  it('says why when the request fails, and asks again on the next opening', async () => {
    status = 500;
    render(ui('00530'));
    fireEvent.click(tab()!);
    expect(await screen.findByRole('alert')).toHaveTextContent('no');
    expect(calls).toHaveLength(1);
    status = 200;
    fireEvent.click(screen.getByRole('tab', { name: 'explorer.tab_area' }));
    fireEvent.click(tab()!);
    expect(await screen.findByText('Testikatu 1')).toBeInTheDocument();
  });

  it('goes back to Alue when the reader moves on to another area', async () => {
    const { rerender } = render(ui('00530'));
    fireEvent.click(tab()!);
    rerender(ui('00100'));
    expect(tab()).toBeNull();
    expect(screen.getByRole('tab', { name: 'explorer.tab_area' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('the list', () => {
  const open = async () => {
    render(ui('00530'));
    fireEvent.click(await screen.findByRole('tab', { name: 'explorer.tab_homes' }));
  };
  it('shows each home with a link to its ad', async () => {
    await open();
    expect(await screen.findByText('Testikatu 1')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'explorer.homes_open' })).toHaveAttribute('href', row.url);
    // The answer that opened the tab is the list: it is not asked for twice.
    expect(calls).toHaveLength(1);
  });
  it('shows one kind at a time, and filters it', async () => {
    const home = (id: number, address: string, d: object) => ({ ...row, url: `https://asunnot.oikotie.fi/myytavat-asunnot/helsinki/${id}`, address, ...d });
    rows = [
      home(1, 'Pieni 1', {}), home(2, 'Iso 2', { price: 600000, size: 95, rooms: 5 }), home(3, 'Outo 3', { rooms: null }),
      home(4, 'Vuokra 4', { url: 'https://asunnot.oikotie.fi/vuokra-asunnot/helsinki/4', price: 700 }),
    ];
    await open();
    const seen = () => rows.map((r) => (r as { address: string }).address).filter((a) => screen.queryByText(a));
    await screen.findByText('Pieni 1');
    expect(seen()).toEqual(['Pieni 1', 'Iso 2', 'Outo 3']);
    // "4+" takes five rooms too; a home that states no room count matches no room choice.
    const rooms = screen.getAllByRole('button', { name: 'explorer.homes_rooms' });
    fireEvent.click(rooms[3]);
    expect(seen()).toEqual(['Iso 2']);
    fireEvent.click(rooms[0]);
    expect(seen()).toEqual(['Pieni 1', 'Iso 2']);
    fireEvent.change(screen.getByLabelText('explorer.homes_max_price'), { target: { value: '300000' } });
    expect(seen()).toEqual(['Pieni 1']);
    fireEvent.change(screen.getByLabelText('explorer.homes_min_size'), { target: { value: '50' } });
    expect(seen()).toEqual([]);
    expect(screen.getByText('explorer.homes_no_match')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'explorer.homes_clear' }));
    expect(seen()).toHaveLength(3);
    // Changing the kind drops the price limit, which means nothing for the other.
    fireEvent.change(screen.getByLabelText('explorer.homes_max_price'), { target: { value: '150000' } });
    fireEvent.click(screen.getByRole('button', { name: 'explorer.homes_rent' }));
    expect(seen()).toEqual(['Vuokra 4']);
    expect(screen.getByLabelText('explorer.homes_max_rent')).toHaveValue('0');
  });
  it('hides a home, remembers it, and brings it back', async () => {
    rows = [row, { ...row, url: `${row.url}2`, address: 'Testikatu 2' }];
    const first = render(ui('00530'));
    fireEvent.click(await screen.findByRole('tab', { name: 'explorer.tab_homes' }));
    await screen.findByText('Testikatu 1');
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'explorer.homes_hide: Testikatu 1' }));
    expect(screen.queryByText('Testikatu 1')).toBeNull();
    expect(screen.getByText('Testikatu 2')).toBeInTheDocument();
    first.unmount();
    await open();
    await screen.findByText('Testikatu 2');
    expect(screen.queryByText('Testikatu 1')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'explorer.homes_restore: Testikatu 1' }));
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText('Testikatu 1')).toBeInTheDocument();
  });
  it('brings back every hidden home at once, of both kinds', async () => {
    rows = [row, { ...row, url: `${row.url}2`, address: 'Testikatu 2' }, { ...row, url: 'https://asunnot.oikotie.fi/vuokra-asunnot/helsinki/3', address: 'Vuokra 3', price: 700 }];
    localStorage.setItem('naapurustot-hidden-homes', JSON.stringify([row.url, (rows[2] as typeof row).url]));
    await open();
    await screen.findByText('Testikatu 2');
    expect(screen.queryByText('Testikatu 1')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'explorer.homes_restore_all' }));
    expect(screen.getByText('Testikatu 1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'explorer.homes_restore_all' })).toBeNull();
    expect(localStorage.getItem('naapurustot-hidden-homes')).toBe('[]');
    fireEvent.click(screen.getByRole('button', { name: 'explorer.homes_rent' }));
    expect(screen.getByText('Vuokra 3')).toBeInTheDocument();
  });
  it('says so when nothing has been imported', async () => {
    rows = [];
    await open();
    expect(await screen.findByText('explorer.homes_none')).toBeInTheDocument();
  });
});
