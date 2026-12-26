/**
 * The explorer's tabs against a fake map and stubbed publisher responses: each tab must
 * put its layers on the map, read the publisher's answer into the panel, say so when the
 * answer is missing or fails, and take its layers away again when it closes.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Feature, Polygon } from 'geojson';
import type { TabProps } from '../components/profile/explorer/shared';

vi.mock('../utils/i18n', () => ({ t: (key: string) => key, useI18nVersion: () => 0, getLang: () => 'fi' }));
vi.mock('../data/services_manifest.json?url', () => ({ default: '/manifest.json' }));
vi.mock('../data/tenders.json?url', () => ({ default: '/tenders.json' }));
vi.mock('maplibre-gl', () => {
  function Popup() {
    const p = { setLngLat: () => p, setHTML: () => p, addTo: () => p };
    return p;
  }
  return { default: { Popup } };
});
vi.mock('../utils/adjacency', () => ({ resolveNeighborPnos: async () => ['00210'] }));
vi.mock('../utils/geocode', () => ({
  geocodeAddressDetailed: vi.fn(async () => ({ status: 'ok', results: [{ label: 'Kamppi, Helsinki', coordinates: [24.93, 60.169] }] })),
}));
/** The GPU layer, stood in for: what the tab tells it, and the state it reports back. */
const shade = vi.hoisted(() => ({ made: [] as Array<{ report: (s: unknown) => void; sun: number[][] }> }));
vi.mock('../components/profile/explorer/shade/shadeLayer', () => ({
  ShadeLayer: class {
    id = 'sun-shade';
    sun: number[][] = [];
    report: (s: unknown) => void;
    constructor(_finnish: boolean, _dark: boolean, report: (s: unknown) => void) { this.report = report; shade.made.push(this); }
    setSun(...a: number[]) { this.sun.push(a); }
  },
}));
vi.mock('../hooks/usePlanningData', () => ({
  regionHasPlanningGeometry: () => true,
  usePlanningOverlay: () => ({ features: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { kind: 'plan', status: 'vireilla', name: 'Kaava X' }, geometry: { type: 'Polygon', coordinates: [[[24.87, 60.16], [24.88, 60.16], [24.88, 60.17], [24.87, 60.16]]] } }] }, loading: false, error: false }),
  usePlanningArea: () => ({ entries: [{ name: 'Lauttasaaren kaava', kind: 'plan', ptype: 'zoning', subtype: '', status: 'ehdotus', date: '2026-01-01', url: 'https://example.fi/kaava', source: 'Helsinki' }], loading: false, error: false }),
}));

import { ServicesTab } from '../components/profile/explorer/ServicesTab';
import { EnvTab } from '../components/profile/explorer/EnvTab';
import { ComingTab } from '../components/profile/explorer/ComingTab';
import { RouteTab } from '../components/profile/explorer/RouteTab';
import { SunTab } from '../components/profile/explorer/SunTab';
import { drop, setGeo, esc } from '../components/profile/explorer/mapUtil';
import { Compare } from '../components/profile/explorer/Compare';

/** Enough of maplibregl.Map for the tabs: sources, layers, handlers, camera. */
function fakeMap() {
  const sources = new Map<string, { setData: ReturnType<typeof vi.fn>; setCoordinates: ReturnType<typeof vi.fn>; play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn> }>();
  const layers = new Map<string, unknown>();
  const handlers: Record<string, Array<(...a: unknown[]) => void>> = {};
  const m = {
    sources, layers, handlers,
    addSource: vi.fn((id: string) => { sources.set(id, { setData: vi.fn(), setCoordinates: vi.fn(), play: vi.fn(), pause: vi.fn() }); }),
    getSource: (id: string) => sources.get(id),
    removeSource: vi.fn((id: string) => { sources.delete(id); }),
    addLayer: vi.fn((l: { id: string }) => { layers.set(l.id, l); }),
    getLayer: (id: string) => layers.get(id),
    removeLayer: vi.fn((id: string) => { layers.delete(id); }),
    setFilter: vi.fn(),
    on: vi.fn((ev: string, a: unknown, b?: unknown) => { (handlers[ev] ??= []).push((typeof a === 'function' ? a : b) as (...x: unknown[]) => void); }),
    off: vi.fn(),
    getCanvas: () => ({ style: {} as Record<string, string> }),
    getZoom: () => 16,
    getPitch: () => 0,
    getStyle: () => ({ layers: [] }),
    easeTo: vi.fn(),
    fitBounds: vi.fn(),
    setLight: vi.fn(),
    getBounds: () => ({ getSouth: () => 60.155, getNorth: () => 60.165, getWest: () => 24.86, getEast: () => 24.88 }),
  };
  return m;
}

const area: Feature<Polygon> = {
  type: 'Feature', properties: { pno: '00200', nimi: 'Pohjois-Lauttasaari' },
  geometry: { type: 'Polygon', coordinates: [[[24.86, 60.155], [24.89, 60.155], [24.89, 60.17], [24.86, 60.17], [24.86, 60.155]]] },
};
const neighbour: Feature<Polygon> = {
  type: 'Feature', properties: { pno: '00210', nimi: 'Vattuniemi' },
  geometry: { type: 'Polygon', coordinates: [[[24.85, 60.145], [24.87, 60.145], [24.87, 60.155], [24.85, 60.155], [24.85, 60.145]]] },
};

function props(map: ReturnType<typeof fakeMap>, over: Partial<TabProps> = {}): TabProps {
  return {
    map: map as never, point: [24.87386, 60.16145], pointLabel: 'centre', geom: area.geometry, feature: area,
    regionFeatures: [area, neighbour], region: 'helsinki_metro', finnish: true, dark: false, clickRef: { current: null }, ...over,
  };
}

/** Route stubbed responses by URL. */
function stubFetch(routes: Array<[RegExp, unknown | (() => Response)]>) {
  const f = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    for (const [re, body] of routes) {
      if (re.test(url)) return typeof body === 'function' ? (body as () => Response)() : new Response(JSON.stringify(body), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  });
  vi.stubGlobal('fetch', f);
  return f;
}

beforeEach(() => { shade.made.length = 0; localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('ServicesTab', () => {
  // First: the manifest promise is module-level, and a failure must not be cached.
  it('says the services failed to load rather than showing zeros', async () => {
    stubFetch([[/manifest\.json/, () => new Response('', { status: 500 })]]);
    render(<ServicesTab {...props(fakeMap(), { point: [25.5, 61.5] })} />);
    expect(await screen.findByText('explorer.services_failed')).toBeInTheDocument();
  });
  it('counts each category within 1.5 km, draws the radius and the chosen points, compares with a neighbour', async () => {
    stubFetch([
      [/manifest\.json/, { snapshot: 's', cell: [0.1, 0.2], shardPattern: 'data/services_shards/{cell}.json', cells: { '601_124': 4 } }],
      [/601_124\.json/, { c: ['stop', 'shop'], p: [[1, 2487400, 6016150, 'K-Market'], [0, 2487500, 6016200, 'Pysäkki'], [1, 2499000, 6020000, 'Kaukana'], [1, 2486600, 6015200, 'Vattuniemen kauppa']] }],
    ]);
    const map = fakeMap();
    const { unmount } = render(<ServicesTab {...props(map)} />);
    const shop = await screen.findByRole('button', { name: /explorer.svc_shop\s*2/ });
    expect(map.layers.has('svc-r')).toBe(true);
    fireEvent.click(shop);
    expect(shop).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(map.sources.get('svc')!.setData).toHaveBeenCalled());
    const last = map.sources.get('svc')!.setData.mock.calls.at(-1)![0] as GeoJSON.FeatureCollection;
    expect(last.features.map((f) => f.properties!.name).sort()).toEqual(['K-Market', 'Vattuniemen kauppa']);

    // A shorter radius recounts what is here, redraws the circle and is remembered.
    const fetched = vi.mocked(fetch).mock.calls.length;
    fireEvent.change(screen.getByRole('slider'), { target: { value: '500' } });
    expect(await screen.findByRole('button', { name: /explorer.svc_shop\s*1/ })).toBeInTheDocument();
    expect(localStorage.getItem('naapurustot-explorer-radius')).toBe('500');
    await waitFor(() => expect(map.fitBounds).toHaveBeenCalled());
    expect(vi.mocked(fetch).mock.calls).toHaveLength(fetched);
    fireEvent.change(screen.getByRole('slider'), { target: { value: '1500' } });

    fireEvent.change(screen.getByRole('combobox'), { target: { value: '00210' } });
    expect(await screen.findByText('explorer.compare_note')).toBeInTheDocument();

    // A click on a point opens its popup without throwing.
    map.handlers.click.forEach((h) => h({ features: [{ properties: { name: 'K-Market', c: 'shop' } }], lngLat: { lng: 0, lat: 0 } }));
    unmount();
    expect(map.layers.has('svc')).toBe(false);
  });

});

describe('EnvTab', () => {
  it('shows the noise band per source and period, flags the guideline, and reads the flood class', async () => {
    stubFetch([
      [/melu_paiva_maankad/, { features: [{ properties: { melu_db: '55-60 dB' } }] }],
      [/melu_yo_maankad/, { features: [{ properties: { melu_db: '45-50 dB' } }] }],
      [/rautatiet/, { features: [] }],
      [/meritulva/, { features: [{ properties: { GRAY_INDEX: 6 } }] }],
      [/vesistotulva/, { features: [{ properties: { GRAY_INDEX: 127 } }] }],
    ]);
    const map = fakeMap();
    const { unmount } = render(<EnvTab {...props(map)} />);
    expect(await screen.findByText('55–60 dB')).toBeInTheDocument();
    expect(screen.getByText('45–50 dB')).toBeInTheDocument();
    expect(screen.getAllByText('explorer.noise_none')).toHaveLength(2);
    expect(screen.getByText('explorer.noise_over')).toBeInTheDocument();
    expect(await screen.findByText('explorer.flood_yes')).toBeInTheDocument();
    // Noise is on by default; flood and night switch on and off.
    expect(map.layers.has('env-noise')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'explorer.flood_show' }));
    expect(map.layers.has('env-flood')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'explorer.noise_night' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'explorer.off' })[0]);
    expect(map.layers.has('env-noise')).toBe(false);
    unmount();
    expect(map.layers.has('env-flood')).toBe(false);
  });

  it('says a failed lookup failed', async () => {
    stubFetch([[/./, () => new Response('', { status: 503 })]]);
    render(<EnvTab {...props(fakeMap())} />);
    expect(await screen.findAllByText('explorer.env_failed')).toHaveLength(2);
  });
});

describe('ComingTab tenders', () => {
  it('lists and draws the tendered projects within the radius, and says so when the list fails', async () => {
    // The list is kept once fetched: the failure comes first, and this block before ComingTab's.
    stubFetch([[/open_permit_building/, { features: [] }], [/tenders/, () => new Response('', { status: 500 })]]);
    const failed = render(<ComingTab {...props(fakeMap())} />);
    expect(await screen.findByText('explorer.env_failed')).toBeInTheDocument();
    failed.unmount();

    const item = (id: string, title: string, lon: number, o = {}) => ({ id, title, buyer: 'Helsingin kaupunki', address: 'Tie 1', pno: '00200', lon, lat: 60.1615, published: '2026-03-01', deadline: '2026-04-01', awarded: true, ...o });
    stubFetch([[/open_permit_building/, { features: [] }], [/tenders/, { snapshot: '2026-12-26', since: '2025-06-26', items: [item('1-2026', 'Koulu', 24.874), item('2-2026', 'Kaukana', 25.5), item('3-2026', 'Uimahalli', 24.875, { awarded: false, deadline: '2999-01-01' })] }]]);
    const map = fakeMap();
    const { unmount } = render(<ComingTab {...props(map)} />);
    expect(await screen.findByRole('link', { name: 'Koulu' })).toHaveAttribute('href', 'https://ted.europa.eu/fi/notice/-/detail/1-2026');
    expect(screen.getByText(/explorer.tender_awarded/)).toBeInTheDocument();
    expect(screen.getByText(/explorer.tender_open/)).toBeInTheDocument();
    expect(screen.queryByText('Kaukana')).toBeNull();
    expect(map.layers.has('tnd')).toBe(true);
    unmount();
    expect(map.layers.has('tnd')).toBe(false);
  });
});

describe('ComingTab', () => {
  it('sorts permits into under construction, planned and demolition, hides saunas unless asked', async () => {
    const act = (c: string) => `http://uri.suomi.fi/codelist/rytj/Rakentamistoimenpide/code/${c}`;
    const st = (c: string) => `http://uri.suomi.fi/codelist/rytj/rakkohteen-toimenpiteen-tila/code/${c}`;
    const pu = (c: string) => `http://uri.suomi.fi/codelist/rytj/avoin_rakennusluokitus/code/${c}`;
    const f = (s: string, a: string, p: string, extra = {}) => ({ geometry: { coordinates: [24.874, 60.1615] }, properties: { status_of_construction_action: st(s), construction_action_type: act(a), main_purpose: pu(p), decision_date: '2025-05-01Z', ...extra } });
    stubFetch([[/open_permit_building/, { features: [
      f('2', '01', '06', { number_of_storeys: 6, apartment_count: 40 }), f('1', '01', '05'), f('1', '05', '05'),
      f('2', '01', '04'), f('5', '01', '06'),
    ] }]]);
    const map = fakeMap();
    render(<ComingTab {...props(map)} />);
    expect(await screen.findByRole('button', { name: /explorer.permit_building\s*1/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /explorer.permit_planned\s*1/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /explorer.permit_demolition\s*1/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(await screen.findByRole('button', { name: /explorer.permit_building\s*2/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /explorer.permit_demolition/ }));
    expect(map.layers.has('pmt')).toBe(true);
    expect(map.layers.has('plan-fill')).toBe(true);
    expect(screen.getByText('Lauttasaaren kaava')).toBeInTheDocument();
    map.handlers.click.forEach((h) => h({ features: [{ properties: { k: 'building', pu: '06', a: '01', d: '2025-05-01', f: 40, status: 'vireilla', name: 'X', n: 'Koulu', b: 'Kaupunki', s: '' } }], lngLat: { lng: 0, lat: 0 } }));
  });

  it('says so when the permit register cannot be reached', async () => {
    stubFetch([[/open_permit_building/, () => new Response('', { status: 500 })]]);
    render(<ComingTab {...props(fakeMap())} />);
    expect(await screen.findByText('explorer.env_failed')).toBeInTheDocument();
  });
});

describe('RouteTab', () => {
  it('takes over map clicks for the destination, plans a route and draws it', async () => {
    const fetchMock = stubFetch([[/digitransit/, { data: { planConnection: { edges: [{ node: {
      start: '2026-12-21T08:00:00+02:00', end: '2026-12-21T08:24:00+02:00', duration: 1440, walkDistance: 320,
      legs: [
        { mode: 'WALK', start: { scheduledTime: '2026-12-21T08:00:00+02:00' }, end: { scheduledTime: '2026-12-21T08:05:00+02:00' }, distance: 300, route: null, from: { name: 'A' }, to: { name: 'B' }, legGeometry: { points: '_p~iF~ps|U_ulLnnqC' } },
        { mode: 'SUBWAY', start: { scheduledTime: '2026-12-21T08:05:00+02:00' }, end: { scheduledTime: '2026-12-21T08:24:00+02:00' }, distance: 5000, route: { shortName: 'M1' }, from: { name: 'B' }, to: { name: 'C' }, legGeometry: { points: '_p~iF~ps|U_ulLnnqC' } },
      ] } }] } } }]]);
    const map = fakeMap();
    const p = props(map);
    const { unmount } = render(<RouteTab {...p} />);
    expect(p.clickRef.current).toBeTypeOf('function');
    act(() => p.clickRef.current!([24.94, 60.17]));
    expect(await screen.findByText('M1')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('digitransit'), expect.objectContaining({ method: 'POST' }));
    expect(map.layers.has('rt-line')).toBe(true);
    expect(map.fitBounds).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'explorer.route_bike' }));
    fireEvent.click(screen.getByRole('button', { name: 'explorer.route_transit' }));
    fireEvent.click(screen.getByRole('button', { name: 'explorer.route_arrive' }));
    expect(screen.getByLabelText('explorer.route_time')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'explorer.route_morning' }));
    // Address search.
    fireEvent.change(screen.getByLabelText('explorer.route_where'), { target: { value: 'Kamppi' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Kamppi, Helsinki' }, { timeout: 2000 }));
    unmount();
    expect(p.clickRef.current).toBeNull();
    expect(map.layers.has('rt-line')).toBe(false);
  });

  it('reports a failed plan', async () => {
    stubFetch([[/digitransit/, () => new Response('', { status: 500 })]]);
    const p = props(fakeMap());
    render(<RouteTab {...p} />);
    act(() => p.clickRef.current!([24.94, 60.17]));
    expect(await screen.findByText('explorer.route_failed')).toBeInTheDocument();
  });
});

describe('SunTab', () => {
  const counts = (o = {}) => ({ measured: 0, tagged: 0, register: 0, assumed: 0, ...o });
  it('draws the sun clock, hands the shadow layer the sun, and plays the day', async () => {
    const map = fakeMap();
    const { unmount } = render(<MemoryRouter><SunTab {...props(map)} /></MemoryRouter>);
    // Shadows are off until switched on, and nothing is fetched before.
    expect(shade.made).toHaveLength(0);
    fireEvent.click(screen.getByRole('switch', { name: 'explorer.shadow_toggle' }));
    expect(map.layers.has('sun-shade')).toBe(true);
    const layer = shade.made[0];
    fireEvent.click(screen.getByRole('button', { name: 'explorer.sun_summer' }));
    for (const l of ['sun-ring', 'sun-path', 'sun-rise', 'sun-set', 'sun-ray', 'sun-dot']) expect(map.layers.has(l)).toBe(true);
    expect([...map.layers.keys()].some((l) => /label|tick/.test(l))).toBe(false); // no hour numbers on the map
    expect(map.setLight).toHaveBeenCalled();
    const sunUp = () => {
      const calls = map.sources.get('sun-now')!.setData.mock.calls;
      const fc = calls[calls.length - 1][0] as { features: Array<{ properties: { k: string; up?: number } }> };
      return fc.features.find((f) => f.properties.k === 'sun')!.properties.up;
    };
    fireEvent.change(screen.getAllByRole('slider')[1], { target: { value: '720' } });
    expect(screen.getByText('explorer.sun_now')).toBeInTheDocument();
    expect(sunUp()).toBe(1);
    expect(layer.sun.at(-1)![1]).toBeGreaterThan(45); // midsummer noon in Helsinki
    fireEvent.change(screen.getAllByRole('slider')[1], { target: { value: '0' } });
    expect(sunUp()).toBe(0); // set: the sun stays on the clock, drawn dark
    expect(layer.sun.at(-1)![1]).toBeLessThan(0);
    expect(shade.made).toHaveLength(1); // the clock moves the sun, never rebuilds the layer
    fireEvent.click(screen.getByRole('button', { name: 'explorer.sun_play' }));
    const before = layer.sun.length;
    await waitFor(() => expect(layer.sun.length).toBeGreaterThan(before));
    fireEvent.click(screen.getByRole('button', { name: 'explorer.sun_pause' }));
    fireEvent.click(screen.getByRole('button', { name: 'explorer.sun_winter' }));
    fireEvent.click(screen.getByRole('button', { name: 'explorer.sun_today' }));
    fireEvent.click(screen.getByRole('switch', { name: 'explorer.shadow_toggle' }));
    expect(map.layers.has('sun-shade')).toBe(false);
    unmount();
    expect([...map.layers.keys()].some((l) => l.startsWith('sun-'))).toBe(false);
  });

  it('says what the shadows rest on, what is missing, and when there are none', () => {
    render(<MemoryRouter><SunTab {...props(fakeMap())} /></MemoryRouter>);
    fireEvent.click(screen.getByRole('switch', { name: 'explorer.shadow_toggle' }));
    const { report } = shade.made[0];
    expect(screen.getByText('…')).toBeInTheDocument();
    act(() => report({ counts: counts({ register: 3, assumed: 1 }), loading: false, failed: [] }));
    expect(screen.getByText('explorer.shadow_coverage')).toBeInTheDocument();
    act(() => report({ counts: counts({ tagged: 3 }), loading: false, failed: ['c'] }));
    expect(screen.getByText(/explorer.shadow_partial/)).toBeInTheDocument();
    act(() => report({ counts: counts(), loading: false, failed: ['b'] }));
    expect(screen.getByText('explorer.shadow_failed')).toBeInTheDocument();
    act(() => report({ counts: counts(), loading: false, failed: [], unsupported: true }));
    expect(screen.getByText('explorer.shadow_unsupported')).toBeInTheDocument();
  });
});

describe('Compare', () => {
  it('puts a picked nearby area beside this one, on the map and in every row', async () => {
    const map = fakeMap();
    const own = { ...area, properties: { ...area.properties, hr_mtu: 30000, he_vakiy: 100 } };
    const nb = { ...neighbour, properties: { ...neighbour.properties, hr_mtu: 25000, he_vakiy: 100 } };
    const { unmount } = render(<MemoryRouter><Compare props={own.properties} regionFeatures={[own, nb]} region="helsinki_metro" national={{ hr_mtu: 28000 }} map={map as never} geom={area.geometry} /></MemoryRouter>);
    expect(screen.queryByText(/25.?000 €/)).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: /Vattuniemi/ }));
    expect(screen.getByRole('button', { name: /Vattuniemi/ })).toHaveAttribute('aria-pressed', 'true');
    expect(map.layers.has('cmp-fill')).toBe(true);
    expect(map.fitBounds).toHaveBeenCalled();
    expect(screen.getByText(/25.?000 €/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'explorer.cmp_clear' }));
    expect(map.layers.has('cmp-fill')).toBe(false);
    expect(screen.queryByText(/25.?000 €/)).toBeNull();
    unmount();
  });
});

describe('mapUtil', () => {
  it('sets data on an existing source, creates a missing one, and drops quietly', () => {
    const map = fakeMap();
    setGeo(map as never, 'a', { type: 'FeatureCollection', features: [] });
    expect(map.addSource).toHaveBeenCalledTimes(1);
    setGeo(map as never, 'a', { type: 'FeatureCollection', features: [] });
    expect(map.sources.get('a')!.setData).toHaveBeenCalledTimes(1);
    map.addLayer({ id: 'l' });
    drop(map as never, ['l', 'missing'], ['a']);
    expect(map.layers.size + map.sources.size).toBe(0);
    expect(() => drop({ getLayer: () => { throw new Error('gone'); } } as never, ['x'])).not.toThrow();
    expect(esc('<b>"x"&</b>')).toBe('&#60;b&#62;&#34;x&#34;&#38;&#60;/b&#62;');
  });
});
