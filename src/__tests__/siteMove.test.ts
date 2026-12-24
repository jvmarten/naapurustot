import { describe, it, expect, vi, afterEach } from 'vitest';

async function at(url: string) {
  vi.resetModules();
  vi.stubGlobal('location', new URL(url));
  return import('../utils/site');
}
afterEach(() => vi.unstubAllGlobals());

describe('between the two sites', () => {
  it('English has no prefix on kindofplace.com, and keeps it elsewhere', async () => {
    const k = await at('https://kindofplace.com/area/00530-kallio/');
    expect(k.PATHS.area.en).toBe('/area');
    expect(k.langOfPath('/area/00530-kallio/')).toBe('en');
    expect(k.langOfPath('/sv/omrade/x/')).toBe('sv');
    expect(k.DEFAULT_VIEW).toBe('all');
    const l = await at('http://localhost:4173/en/area/00530-kallio/');
    expect(l.DEFAULT_VIEW).toBe('fi');
    expect(l.PATHS.area.en).toBe('/en/area');
    expect(l.langOfPath('/alue/00530-kallio/')).toBe('fi');
  });

  it('a language moves the reader only when it lives on the other site', async () => {
    const n = await at('https://naapurustot.fi/?pno=00530');
    expect(['fi', 'en', 'sv'].map((l) => n.onOtherSite(l as 'fi'))).toEqual([false, true, true]);
    const k = await at('https://kindofplace.com/');
    expect(['fi', 'en', 'sv'].map((l) => k.onOtherSite(l as 'fi'))).toEqual([true, false, false]);
    expect((await at('https://naapurustot.fi/?embed=1&lang=en')).onOtherSite('en')).toBe(false);
    expect((await at('http://localhost:5173/')).onOtherSite('en')).toBe(false);
  });

  it('opens the same page there', async () => {
    const n = await at('https://naapurustot.fi/alue/00530-kallio/');
    expect(new URL(n.otherSiteUrl('sv', { pathname: '/alue/00530-kallio/', search: '' })).pathname).toBe('/sv/omrade/00530-kallio/');
    const k = await at('https://kindofplace.com/area/00530-kallio/');
    expect(k.otherSiteUrl('fi', { pathname: '/area/00530-kallio/', search: '?p=1' })).toBe('https://naapurustot.fi/alue/00530-kallio/?p=1');
    expect(n.otherSiteUrl('sv', { pathname: '/uusi-salasana', search: '?token=x&lang=sv' })).toBe('https://kindofplace.com/uusi-salasana?token=x&lang=sv');
    expect(n.otherSiteUrl('en', { pathname: '/', search: '?pno=00530' }, '{"a":"b"}')).toBe('https://kindofplace.com/?pno=00530&lang=en#keep=%7B%22a%22%3A%22b%22%7D');
  });
});
