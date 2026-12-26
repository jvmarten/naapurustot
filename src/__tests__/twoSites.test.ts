import { describe, it, expect } from 'vitest';
import indexHtml from '../../index.html?raw';
// @ts-expect-error — plain .mjs build script with no type declarations
import { GLOBAL_ANALYTICS_ID, HOME_ANALYTICS_ID, TAKE_OVER_SCRIPT, globalPath, twoSites } from '../../scripts/lib/two-sites.mjs';

const HOME = 'https://naapurustot.fi';
const GLOBAL = 'https://kindofplace.com';
const { kindOf, forSite } = twoSites(['/kunta/solna/', '/en/municipality/solna/']);

const page = `<link rel="canonical" href="https://naapurustot.fi/en/area/0180c1090-gamla/" />
<link rel="alternate" hreflang="fi" href="https://naapurustot.fi/alue/0180c1090-gamla/" />
<link rel="alternate" hreflang="en" href="https://naapurustot.fi/en/area/0180c1090-gamla/" />
<link rel="alternate" hreflang="x-default" href="https://naapurustot.fi/alue/0180c1090-gamla/" />
<title>Gamla stan | naapurustot.fi</title>
<a href="/">Map</a><a href="/?city=se&amp;layer=x">Map</a><a href="/en/city/helsinki_metro/">Helsinki</a><a href="/en/city/se_stockholm/">Stockholm</a>
<a href="/en/municipality/solna/">Solna</a><a href="/en/data-sources/">Sources</a><a href="/en/">EN</a><a href="/sv/">SV</a>
<script src="/assets/en-x.js"></script><!--abroad--><p>Sweden</p><!--/abroad-->`;

describe('one build, two sites', () => {
  it('tells whose a page is', () => {
    for (const p of ['/alue/00530-kallio/', '/en/city/helsinki_metro/', '/kunta/espoo/', '/visa/', '/en/quiz/', '/avoin-data/']) expect(kindOf(p), p).toBe('home');
    for (const p of ['/alue/0180c1090-gamla/', '/sv/stad/se_stockholm/', '/kunta/solna/', '/en/municipality/solna']) expect(kindOf(p), p).toBe('abroad');
    for (const p of ['/', '/en/', '/live/uv/', '/en/data-sources/', '/sv/stader/', '/uusi-salasana/']) expect(kindOf(p), p).toBe('shared');
    for (const p of ['/assets/x.js', '/og/x.png', '/data/x.json']) expect(kindOf(p), p).toBeNull();
  });

  it('counts the visits of each site apart', () => {
    expect(indexHtml).toContain(`data-website-id="${HOME_ANALYTICS_ID}"`);
    expect(forSite(indexHtml, 'en', GLOBAL)).toContain(`data-website-id="${GLOBAL_ANALYTICS_ID}"`);
    expect(forSite(indexHtml, 'en', GLOBAL)).not.toContain(HOME_ANALYTICS_ID);
    expect(forSite(indexHtml, 'fi', HOME)).not.toContain(GLOBAL_ANALYTICS_ID);
  });

  it('English loses its prefix on kindofplace.com and Finnish gets one', () => {
    expect(['/en/area/x/', '/alue/x/', '/sv/omrade/x/', '/uusi-salasana/'].map(globalPath)).toEqual(['/area/x/', '/fi/alue/x/', '/sv/omrade/x/', '/uusi-salasana/']);
  });

  it("a page abroad gets kindofplace.com's addresses and name; Finland's stay on naapurustot.fi", () => {
    const s = forSite(page, 'en', GLOBAL);
    expect(s).toContain('rel="canonical" href="https://kindofplace.com/area/0180c1090-gamla/"');
    expect(s).toContain('hreflang="fi" href="https://kindofplace.com/fi/alue/0180c1090-gamla/"');
    expect(s).toContain('hreflang="x-default" href="https://kindofplace.com/area/0180c1090-gamla/"');
    expect(s).toContain('<title>Gamla stan | Kind of Place</title>');
    expect(s).toContain('<a href="/">Map</a><a href="/?city=se&amp;layer=x">Map</a>');
    expect(s).toContain('<a href="https://naapurustot.fi/en/city/helsinki_metro/">');
    expect(s).toContain('<a href="/city/se_stockholm/">');
    expect(s).toContain('<a href="/municipality/solna/">');
    expect(s).toContain('<a href="/data-sources/">');
    expect(s).toContain('<a href="/">EN</a><a href="/?lang=sv">SV</a>');
    expect(s).toContain('src="/assets/en-x.js"');
    expect(s).toContain('<p>Sweden</p>');
  });

  it("naapurustot.fi's pages keep every language, and link abroad to kindofplace.com", () => {
    const s = forSite(page, 'en', HOME);
    expect(s).toContain('| naapurustot.fi</title>');
    expect(s).toContain('<a href="/en/city/helsinki_metro/">');
    expect(s).toContain('<a href="https://kindofplace.com/city/se_stockholm/">');
    expect(s).toContain('<a href="/en/data-sources/">');
    expect(s).toContain('<a href="/en/">EN</a><a href="/sv/">SV</a>');
    expect(s).not.toContain('Sweden');
  });

  it('Finnish text changes its name but not the word for neighbourhoods', () => {
    const fi = 'Helsingin naapurustot naapurustot.fi-palvelussa. naapurustot.fi:n indeksi <a href="/">naapurustot.fi</a>';
    expect(forSite(fi, 'fi', GLOBAL)).toBe('Helsingin naapurustot Kind of Place -palvelussa. Kind of Placen indeksi <a href="/?lang=fi">Kind of Place</a>');
    expect(forSite(fi, 'fi', HOME)).toBe(fi);
  });

  it('a page of the app on kindofplace.com takes over what the other site sent, once', () => {
    const app = '<meta charset="UTF-8" />\n<script type="module" src="/assets/index.js"></script>';
    expect(forSite(app, 'sv', GLOBAL)).toContain(TAKE_OVER_SCRIPT);
    expect(forSite(forSite(app, 'sv', GLOBAL), 'sv', GLOBAL).split("'#keep='").length).toBe(2);
    expect(forSite(app, 'fi', HOME)).toBe(app);
  });
});
