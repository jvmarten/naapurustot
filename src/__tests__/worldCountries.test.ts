/**
 * The World view's whole countries: one shape and one record each, from the same areas and
 * the same index as their regions.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import type { Feature, MultiPolygon } from 'geojson';
import aggregates from '../data/region_aggregates.json';
import outlines from '../data/region_outlines.topojson?raw';
import regionProperties from '../data/region_properties.json';
import { decodeColumnar } from '../utils/columnar';
import { COUNTRY_IDS, regionCountry } from '../utils/countries';
import { buildFillColorExpression, getLayerById } from '../utils/colorScales';
import { buildMetroAreaFeatures, buildMetroAreaFeaturesFromAggregates, preloadUnion } from '../utils/metroAreas';
import { computeQualityIndices } from '../utils/qualityIndex';
import { getCountryRanges } from '../utils/nationalRanges';
import { readInitialUrlState } from '../hooks/useUrlState';
import { buildFullViewUrl } from '../utils/embed';

type Rec = Record<string, Record<string, number>>;
const regions = aggregates.regions as unknown as Rec;
const countries = aggregates.countries as unknown as Rec;

describe('whole countries in the World view', () => {
  beforeAll(async () => {
    const topo = JSON.parse(outlines);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => topo }));
    await preloadUnion();
  });

  it('has every country, scored as the resident-weighted average of its regions', () => {
    expect(Object.keys(countries).sort()).toEqual([...COUNTRY_IDS].sort());
    for (const c of COUNTRY_IDS) {
      const own = Object.entries(regions).filter(([id]) => regionCountry(id) === c).map(([, r]) => r);
      const pop = own.reduce((n, r) => n + r.he_vakiy, 0);
      expect(countries[c].he_vakiy).toBe(pop);
      expect(countries[c].quality_index).toBeCloseTo(own.reduce((n, r) => n + r.quality_index * r.he_vakiy, 0) / pop, 0);
    }
    expect(countries.fi.quality_index).toBe(aggregates.national.quality_index);
  });

  it('draws one named shape per country, the same from the artifact and from every area', () => {
    const fromArtifact = buildMetroAreaFeaturesFromAggregates(countries, undefined, false, true).features;
    const rows = decodeColumnar(regionProperties as unknown as Parameters<typeof decodeColumnar>[0]);
    const areas = rows.map((properties) => ({ type: 'Feature', properties, geometry: null })) as unknown as Feature[];
    computeQualityIndices(areas, undefined, getCountryRanges());
    const fromAreas = buildMetroAreaFeatures(areas, true).features;
    const pick = (fs: Feature[]) => fs.map((f) => [f.properties!.pno, f.properties!.nimi, f.properties!.quality_index, f.geometry.type]).sort();
    expect(pick(fromArtifact)).toEqual(pick(fromAreas));
    expect(fromArtifact.map((f) => f.properties!.nimi).sort()).toEqual(['Alankomaat', 'Norja', 'Ruotsi', 'Suomi']);
    // Back to regions from the same areas: the cached grouping must not stick.
    expect(buildMetroAreaFeatures(areas).features.length).toBe(Object.keys(regions).length);
  });

  it('has no hole wound like its outer ring, which the map would leave unfilled (slivers aside)', () => {
    const area = (q: number[][]) => q.reduce((s, p, i) => { const n = q[(i + 1) % q.length]; return s + p[0] * n[1] - n[0] * p[1]; }, 0);
    for (const f of buildMetroAreaFeaturesFromAggregates(countries, undefined, false, true).features) {
      const g = f.geometry as MultiPolygon;
      const wrong = g.coordinates.flatMap(([outer, ...holes]) => holes.filter((h) => area(h) * area(outer) > 0 && Math.abs(area(h)) > 1e-3));
      expect(wrong, String(f.properties!.pno)).toHaveLength(0);
    }
  });

  it('carries what the fill needs to pick a country’s own scale', () => {
    const e = JSON.stringify(buildFillColorExpression(getLayerById('unemployment')));
    for (const f of buildMetroAreaFeaturesFromAggregates(countries, undefined, false, true).features) {
      const { pno, city } = f.properties as { pno: string; city: string };
      expect(regionCountry(city)).toBe(pno);
      if (pno !== 'fi') expect(e).toContain(`"${city.slice(0, 3)}"`);
    }
  });

  it('a link says regions, and an embed always says which', () => {
    window.history.replaceState(null, '', '/?city=all&areas=regions&pno=nl');
    expect(readInitialUrlState()).toMatchObject({ worldAreas: 'regions', fine: false, pno: 'nl' });
    window.history.replaceState(null, '', '/?city=se&areas=small');
    expect(readInitialUrlState()).toMatchObject({ worldAreas: null, fine: true });
    window.history.replaceState(null, '', '/');
    expect(buildFullViewUrl({ pno: null, layer: null, city: 'all', areas: 'countries' }, 'https://x')).toContain('areas=countries');
  });
});
