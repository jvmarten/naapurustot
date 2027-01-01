import { describe, it, expect } from 'vitest';
// @ts-expect-error — plain .mjs build script with no type declarations
import { OVERVIEW_METRICS, OVERVIEW_TEXT, buildRegionOverview, mapPaths, rankOf, scoreFifths, spreadOf } from '../../scripts/region-overview.mjs';
// @ts-expect-error — plain .mjs build script with no type declarations
import { PAGE_TEXT, regionPageBody } from '../../scripts/region-page.mjs';
// @ts-expect-error — plain .mjs build script with no type declarations
import { escapeHtml } from '../../scripts/prerender-lib.mjs';
import registry from '../data/data_sources.json';

/** Finland's region overview pages (scripts/region-overview.mjs). */
const square = (x: number) => ({ type: 'Polygon', coordinates: [[[x, 60], [x + 1, 60], [x + 1, 61], [x, 61], [x, 60]]] });
const area = (pno: string, x: number, p: Record<string, unknown>) =>
  ({ type: 'Feature', geometry: square(x), properties: { pno, nimi: `A${pno}`, he_vakiy: 1000, ...p } });

describe('region overview', () => {
  it('ranks the highest value first, shares a rank on ties and skips regions without the figure', () => {
    const agg = { a: { v: 3 }, b: { v: 5 }, c: { v: 3 }, d: {}, e: { v: 1 } };
    expect(rankOf(agg, 'b', 'v')).toEqual({ rank: 1, of: 4 });
    expect(rankOf(agg, 'a', 'v')).toEqual({ rank: 2, of: 4 });
    expect(rankOf(agg, 'c', 'v')).toEqual({ rank: 2, of: 4 });
    expect(rankOf(agg, 'e', 'v')).toEqual({ rank: 4, of: 4 });
    expect(rankOf(agg, 'd', 'v')).toBeNull();
  });

  it('never reads a missing value as zero in the spread', () => {
    const f = [area('1', 0, { v: 4 }), area('2', 1, { v: null }), area('3', 2, { v: 8 }), area('4', 3, { v: 5 })];
    const s = spreadOf(f, 'v');
    expect([s.low.properties.v, s.median, s.high.properties.v, s.n]).toEqual([4, 5, 8, 3]);
    expect(spreadOf(f.slice(0, 3), 'v')).toBeNull();
    expect(spreadOf(f.map((x) => area('9', 0, { ...x.properties, v: 2 })), 'v')).toBeNull();
  });

  it('compares areas only on figures measured per area', () => {
    const metrics = registry.metrics as Record<string, { is_proxy: boolean }>;
    for (const m of OVERVIEW_METRICS) {
      expect(metrics[m.property], m.property).toBeDefined();
      if (m.spread) expect(metrics[m.property].is_proxy, m.property).toBe(false);
    }
  });

  it('says everything in each language', () => {
    const keys = Object.keys(OVERVIEW_TEXT.fi).sort();
    for (const lang of ['en', 'sv']) expect(Object.keys(OVERVIEW_TEXT[lang]).sort()).toEqual(keys);
    for (const m of OVERVIEW_METRICS) expect(Object.keys(m.label).sort()).toEqual(['en', 'fi', 'sv']);
  });

  it('keeps a shared border shared on the map grid', () => {
    // 2° × 1° at 60.5° N: the height fills the 100, the width is 2 · cos 60.5°.
    const { paths, width, height } = mapPaths([area('1', 24, {}), area('2', 25, {})], 100);
    expect([width, height]).toEqual([99, 100]);
    expect(paths).toEqual(['M0 100l49 0 0 -100 -49 0z', 'M49 100l49 0 0 -100 -49 0z']);
  });

  it('builds its parts without a <title>, and no spread for a single area', () => {
    const features = [40, 50, 60].map((q, i) => area(`0010${i}`, 24 + i, { quality_index: q }));
    const h = {
      escapeHtml, fmtNum: String, fmtFineDensity: String, fmtDec: (v: number, _l: string, d: number) => v.toFixed(d),
      regionName: () => 'R', areaName: (f: { properties: { nimi: string } }) => f.properties.nimi,
      areaHref: (f: { properties: { pno: string } }) => `/alue/${f.properties.pno}/`,
    };
    const ctx = { aggregates: { r: { quality_index: 50, population_projection_pct: -3 } }, national: { quality_index: 52 }, registry: registry.metrics, cuts: scoreFifths(features), minPopulation: 200 };
    const parts = buildRegionOverview({ id: 'r', features }, 'fi', h, ctx);
    expect(JSON.stringify(parts)).not.toContain('<title');
    expect(parts.map.match(/data-pno=/g)).toHaveLength(3);
    const [figures, spread] = parts.overview;
    expect(figures).toContain('1 / 1');
    // A change that can be negative is a number without a bar.
    expect(figures.match(/class="bar"/g)).toHaveLength(2);
    expect(spread).toContain(OVERVIEW_TEXT.fi.spreadHeading);
    expect(spread).toContain('left:50.0%');
    expect(buildRegionOverview({ id: 'r', features: features.slice(0, 1) }, 'fi', h, ctx).overview).toHaveLength(1);
  });

  it('frames the page so that it is whole without its script', () => {
    const h = { escapeHtml, text: { en: { cityAreasHeading: 'Postal code areas' } } };
    const page = (municipalities: string) => regionPageBody({
      lang: 'en', regionName: 'R', lead: '', mapCta: '', mapHref: '/?city=r', h, areaTable: '<table></table>', footer: '',
      parts: { map: '<svg></svg>', legend: '', overview: ['<h2>Figures</h2>'], municipalities },
      lists: ['<h2>Best</h2><p><a href="/a/">A</a> · <a href="/b/">B</a></p>', ''], cite: '', map: { lib: '/assets/x.js' },
      alternates: { fi: '/fi', en: '/en', sv: '/sv' }, crumbs: { href: '/en/cities/', label: 'All' },
    });
    const html = page('<h2>Municipalities</h2>');
    // Every tab has its section, and only the filter and the fold button, which need the script, start hidden.
    const tabs = [...html.matchAll(/id="tab-(\w+)" href="#(\w+)"/g)].map((m) => m[2]);
    expect(tabs).toEqual(['yleiskuva', 'alueet', 'kunnat', 'listat']);
    for (const id of tabs) expect(html).toContain(`<div class="panel" id="${id}">`);
    expect(html.match(/<(input|button|div|section)[^>]* hidden/g)).toHaveLength(2);
    expect(html).not.toMatch(/<title|<\/head>/);
    expect(page('')).not.toContain('id="tab-kunnat"');
    for (const lang of ['en', 'sv']) expect(Object.keys(PAGE_TEXT[lang])).toEqual(Object.keys(PAGE_TEXT.fi));
  });
});
