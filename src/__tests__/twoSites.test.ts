import { describe, it, expect } from 'vitest';
import caddy from '../../server/caddy/Caddyfile?raw';
// @ts-expect-error — plain .mjs build script with no type declarations
import { FINNISH_DIRS, forItsSite } from '../../scripts/lib/two-sites.mjs';

const page = `<link rel="canonical" href="https://kindofplace.com/en/area/00530-kallio/" />
<link rel="alternate" hreflang="fi" href="https://naapurustot.fi/alue/00530-kallio/" />
<link rel="alternate" hreflang="en" href="https://kindofplace.com/en/area/00530-kallio/" />
<link rel="alternate" hreflang="x-default" href="https://naapurustot.fi/alue/00530-kallio/" />
<title>Kallio | naapurustot.fi</title>
<a href="/">Map</a><a href="/en/city/helsinki_metro/">Region</a><a href="/sv/">Svenska</a><a href="/kaupungit/">Finnish</a>
<script src="/assets/en-x.js"></script>`;

describe('one build, two sites', () => {
  it('gives an English page its own site: no /en, its name, Finnish links to the other site', () => {
    const s = forItsSite(page, 'en');
    expect(s).toContain('rel="canonical" href="https://kindofplace.com/area/00530-kallio/"');
    expect(s).toContain('hreflang="x-default" href="https://kindofplace.com/area/00530-kallio/"');
    expect(s).toContain('hreflang="fi" href="https://naapurustot.fi/alue/00530-kallio/"');
    expect(s).toContain('<title>Kallio | Kind of Place</title>');
    expect(s).toContain('<a href="/city/helsinki_metro/">');
    expect(s).toContain('<a href="/sv/">');
    expect(s).toContain('<a href="https://naapurustot.fi/kaupungit/">');
    expect(s).toContain('src="/assets/en-x.js"');
    expect(forItsSite(s, 'en')).toBe(s);
  });

  it('keeps a Finnish page as it is, but for links to the other languages', () => {
    const s = forItsSite(page, 'fi');
    expect(s).toContain('<title>Kallio | naapurustot.fi</title>');
    expect(s).toContain('<a href="https://kindofplace.com/city/helsinki_metro/">');
    expect(s).toContain('<a href="https://kindofplace.com/sv/">');
    expect(s).toContain('<a href="/kaupungit/">');
  });

  it('lets a page of the app take over what the other site had stored, once', () => {
    const app = '<meta charset="UTF-8" />\n<script type="module" src="/assets/index.js"></script>';
    const s = forItsSite(app, 'sv');
    expect(s.split("'#keep='").length).toBe(2);
    expect(forItsSite(app, 'fi')).toBe(app);
  });

  it('the Caddyfile sends every Finnish folder back to naapurustot.fi', () => {
    const listed = caddy.match(/path_regexp fi \^\/\(([^)]*)\)/)![1].split('|');
    expect(listed.sort()).toEqual(FINNISH_DIRS.filter((d: string) => d !== 'live').sort());
  });
});
