import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import originRaw from '../data/origin_countries.json?raw';

vi.mock('../utils/i18n', () => ({ t: (key: string) => key, getLang: () => 'en' }));
vi.mock('../data/origin_countries.json?url', () => ({ default: '/origin.json' }));
import { OriginCard } from '../components/profile/explorer/OriginCard';

const origins = JSON.parse(originRaw) as Record<string, { areas: Record<string, { pop: number; top: Array<[string, number]> }> }>;

describe('OriginCard', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('names a former state as itself, others by the browser, with the share of residents', async () => {
    const body = { fi: { year: 2025, areas: { '091': { pop: 1000, top: [['SU', 50], ['EE', 25]] } } }, no: { year: 2026, areas: { '1103': { pop: 100, top: [['PL', 10]] } } } };
    const fetched = vi.fn(async () => new Response(JSON.stringify(body)));
    vi.stubGlobal('fetch', fetched);

    // Sweden has no list, even where a Norwegian municipality shares the number.
    const { container, rerender } = render(<OriginCard pno="0180C1090" kunta="1103" place="X" />);
    expect(container.innerHTML).toBe('');
    expect(fetched).not.toHaveBeenCalled();

    rerender(<OriginCard pno="00100" kunta="091" place="Helsinki" />);
    await waitFor(() => expect(screen.getByText('explorer.land_SU')).toBeTruthy());
    expect(screen.getByText('Estonia')).toBeTruthy();
    expect(screen.queryByText('Russia')).toBeNull();
    expect(screen.getByText('50 · 5.0 %')).toBeTruthy();
    expect(screen.getByText('Helsinki · 2025')).toBeTruthy();

    rerender(<OriginCard pno="00100" kunta="999" place="?" />);
    expect(container.innerHTML).toBe('');
  });

  it('ships lists of nameable countries, largest first, none under ten people', () => {
    const names = new Intl.DisplayNames(['en'], { type: 'region' });
    expect(Object.keys(origins)).toEqual(['fi', 'no']);
    for (const c of Object.values(origins)) {
      for (const [id, { pop, top }] of Object.entries(c.areas)) {
        const n = top.map((x) => x[1]);
        expect(n, id).toEqual([...n].sort((a, b) => b - a));
        expect(new Set(top.map((x) => x[0])).size, id).toBe(top.length);
        expect(n.every((x) => x >= 10) && n.reduce((a, b) => a + b, 0) < pop, id).toBe(true);
        for (const [iso] of top) expect(['SU', 'YU', 'CS'].includes(iso) || names.of(iso) !== iso, `${id} ${iso}`).toBe(true);
      }
    }
  });
});
