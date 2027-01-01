import { describe, it, expect, vi, afterEach } from 'vitest';

async function at(url: string) {
  vi.resetModules();
  vi.stubGlobal('location', Object.assign(new URL(url), { assign: vi.fn() }));
  return import('../utils/site');
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); });

describe('the two sites', () => {
  it('each has its own language without a prefix', async () => {
    const k = await at('https://kindofplace.com/area/0180c1090-x/');
    expect(k.PATHS.area).toEqual({ fi: '/fi/alue', en: '/area', sv: '/sv/omrade' });
    expect(['/area/x/', '/fi/alue/x/', '/sv/omrade/x/'].map(k.langOfPath)).toEqual(['en', 'fi', 'sv']);
    expect(k.DEFAULT_VIEW).toBe('all');
    expect(k.HOME_ONLY).toBe(false);
    const n = await at('https://naapurustot.fi/');
    expect(n.PATHS.area).toEqual({ fi: '/alue', en: '/en/area', sv: '/sv/omrade' });
    expect(['/alue/x/', '/en/area/x/', '/sv/omrade/x/'].map(n.langOfPath)).toEqual(['fi', 'en', 'sv']);
    expect(n.DEFAULT_VIEW).toBe('fi');
    expect(n.HOME_ONLY).toBe(true);
  });

  it('a page has one public address, whichever site shows it', async () => {
    for (const site of ['https://naapurustot.fi/', 'https://kindofplace.com/']) {
      const s = await at(site);
      expect(s.pageUrl('area', 'en', '00530-kallio')).toBe('https://naapurustot.fi/en/area/00530-kallio/');
      expect(s.pageUrl('area', 'fi', '0180c1090-gamla-stan')).toBe('https://kindofplace.com/fi/alue/0180c1090-gamla-stan/');
      expect(s.pageUrl('city', 'en', 'helsinki_metro')).toBe('https://naapurustot.fi/en/city/helsinki_metro/');
      expect(s.pageUrl('city', 'en', 'se_stockholm')).toBe('https://kindofplace.com/city/se_stockholm/');
    }
  });

  it('only naapurustot.fi itself is limited to Finland', async () => {
    expect((await at('https://naapurustot.fi/?embed=1&city=se')).HOME_ONLY).toBe(false);
    expect((await at('http://localhost:5173/')).HOME_ONLY).toBe(false);
  });

  it('knows a map address that asks for another country', async () => {
    const { beyondHome } = await at('https://naapurustot.fi/');
    for (const q of ['?city=all', '?city=se', '?city=se_stockholm', '?city=helsinki_metro,se_stockholm', '?pno=0180C1090', '?compare=00530,0180C1090']) expect(beyondHome(q), q).toBe(true);
    for (const q of ['', '?city=fi', '?city=seinajoki', '?city=lahti', '?pno=00530', '?compare=00530,00100', '?pno=junk']) expect(beyondHome(q), q).toBe(false);
  });

  it('naapurustot.fi offers World as the way to kindofplace.com, and no other country', async () => {
    await at('https://naapurustot.fi/');
    const { render, screen } = await import('@testing-library/react');
    const { createElement } = await import('react');
    const { CitySelector } = await import('../components/CitySelector');
    render(createElement(CitySelector, { value: 'all', countries: ['fi'], onChange: vi.fn(), onScope: vi.fn() }));
    const options = screen.getAllByRole('option', { hidden: true }).map((o) => (o as HTMLOptionElement).value);
    expect(options.slice(0, 2)).toEqual(['all', 'scope:fi']);
    expect(options.filter((v) => /scope:se|^se_/.test(v))).toEqual([]);
    expect(screen.getByRole('option', { name: (n) => n.endsWith(' · kindofplace.com ↗'), hidden: true })).toBeTruthy();
  });

  it('goes there with the language, what the device stored and a one-time login', async () => {
    await at('https://naapurustot.fi/');
    localStorage.setItem('lang', 'sv');
    localStorage.setItem('naapurustot-favorites', '["00530"]');
    localStorage.setItem('has_session', '1');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'abc' }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    const { openGlobal } = await import('../utils/openGlobal');
    await openGlobal('city=all');
    const to = new URL((location.assign as ReturnType<typeof vi.fn>).mock.calls[0][0] as string);
    expect(to.origin + to.pathname + to.search).toBe('https://kindofplace.com/?lang=sv');
    expect(to.hash).toMatch(/^#keep=.*&login=abc$/);
    expect(JSON.parse(decodeURIComponent(to.hash.slice(6).split('&login=')[0]))['naapurustot-favorites']).toBe('["00530"]');
  });
});
