import { describe, it, expect } from 'vitest';
import { expression } from '@maplibre/maplibre-gl-style-spec';
import {
  LAYERS, getLayerById, layerForCountry, layerInCountry, buildFillColorExpression, getColorForValue, ONLY_LAYERS,
} from '../utils/colorScales';

// Shared metrics are either comparable across the border (one scale, Finland's stops,
// maybe a legend note) or not (own `byCountry` stops: each country on its own scale, also when both
// are on the map). This pins which is which, so a layer cannot drift between them.
const NOT_COMPARABLE = [
  'unemployment', 'education', 'ownership', 'rental', 'detached_houses', 'families_with_children',
  'single_parent_hh', 'violent_crime', 'property_crime', 'crime_rate', 'traffic_accidents', 'party_diversity',
].sort();
// Norway's: the same, and where its ages, basis or offence classes differ from both.
const NOT_COMPARABLE_NO = [...NOT_COMPARABLE, 'elderly_ratio', 'employment_rate'].sort();

// The Netherlands': the same, and work at ages 15–74 and CBS's low-income line; the elderly are 65+ as in Finland.
const NOT_COMPARABLE_NL = [...NOT_COMPARABLE, 'employment_rate', 'low_income'].sort();

// Ireland's: the same, and work among everyone over 15.
const NOT_COMPARABLE_IE = [...NOT_COMPARABLE, 'employment_rate'].sort();
// The United Kingdom's: the same, from 16.
const NOT_COMPARABLE_UK = NOT_COMPARABLE_IE;
// Spain's: work from 16 and rents from tax returns; no house type, family or accident figures.
const NOT_COMPARABLE_ES = [
  'unemployment', 'education', 'ownership', 'rental', 'rental_price', 'violent_crime', 'property_crime', 'crime_rate',
  'party_diversity', 'employment_rate',
].sort();
// France's: work at ages 15–64, sale prices of houses and flats together, advertised rents.
const NOT_COMPARABLE_FR = [...NOT_COMPARABLE, 'employment_rate', 'property_price', 'rental_price'].sort();

const seStops = (l: { byCountry?: { se?: { stops?: number[] } } }) => l.byCountry?.se?.stops;

const fill = (layerId: string, props: Record<string, unknown>) => {
  const e = expression.createExpression(buildFillColorExpression(getLayerById(layerId as never)), {
    type: 'color', 'property-type': 'data-driven', expression: { interpolated: true, parameters: ['zoom', 'feature'] },
  } as never);
  if (e.result !== 'success') throw new Error(JSON.stringify(e.value));
  const c = e.value.evaluate({ zoom: 8 }, { type: 'Polygon', properties: props } as never) as { toString(): string };
  return c.toString();
};

describe('cross-country scales', () => {
  it('flags exactly the not-comparable shared layers with Sweden\'s own stops', () => {
    const shared = LAYERS.filter((l) => layerInCountry(l.id, 'se') && !ONLY_LAYERS.se!.has(l.id));
    expect(shared.filter((l) => seStops(l)).map((l) => l.id).sort()).toEqual(NOT_COMPARABLE);
  });

  it('colours a Swedish area of a not-comparable layer on Sweden\'s scale, in one valid expression', () => {
    const l = getLayerById('unemployment');
    // The same value lands in different places on the two scales.
    const v = 7;
    expect(fill('unemployment', { city: 'helsinki_metro', unemployment_rate: v }))
      .not.toBe(fill('unemployment', { city: 'se_stockholm_solna', unemployment_rate: v }));
    expect(fill('unemployment', { city: 'se_stockholm_solna', unemployment_rate: seStops(l)![0] }))
      .toBe(fill('unemployment', { city: 'helsinki_metro', unemployment_rate: l.stops[0] }));
  });

  it('keeps one scale for a comparable layer', () => {
    expect(fill('elderly_ratio', { city: 'helsinki_metro', elderly_ratio_pct: 20 }))
      .toBe(fill('elderly_ratio', { city: 'se_stockholm_solna', elderly_ratio_pct: 20 }));
  });

  it('a Sweden-only map takes Sweden\'s stops as the stops and drops the second scale', () => {
    const l = getLayerById('unemployment');
    const se = layerForCountry(l, 'se');
    expect(se.stops).toEqual(seStops(l));
    expect(se.byCountry).toBeUndefined();
  });

  it('ranking swatches follow the area\'s country', () => {
    const l = getLayerById('crime_rate');
    expect(getColorForValue(l, seStops(l)![0], 'se')).toBe(l.colors[0]);
    expect(getColorForValue(l, seStops(l)![0], 'fi')).not.toBe(l.colors[0]);
  });

  it('flags exactly the not-comparable shared layers with Norway\'s own stops', () => {
    const shared = LAYERS.filter((l) => layerInCountry(l.id, 'no') && !ONLY_LAYERS.no!.has(l.id));
    expect(shared.filter((l) => l.byCountry?.no?.stops).map((l) => l.id).sort()).toEqual(NOT_COMPARABLE_NO);
  });

  it('flags exactly the not-comparable shared layers with the Netherlands\' own stops', () => {
    const shared = LAYERS.filter((l) => layerInCountry(l.id, 'nl') && !ONLY_LAYERS.nl!.has(l.id));
    expect(shared.filter((l) => l.byCountry?.nl?.stops).map((l) => l.id).sort()).toEqual(NOT_COMPARABLE_NL);
  });

  it('flags exactly the not-comparable shared layers with Ireland\'s own stops', () => {
    const shared = LAYERS.filter((l) => layerInCountry(l.id, 'ie') && !ONLY_LAYERS.ie!.has(l.id));
    expect(shared.filter((l) => l.byCountry?.ie?.stops).map((l) => l.id).sort()).toEqual(NOT_COMPARABLE_IE);
  });

  it('flags exactly the not-comparable shared layers with the United Kingdom\'s own stops', () => {
    const shared = LAYERS.filter((l) => layerInCountry(l.id, 'uk') && !ONLY_LAYERS.uk!.has(l.id));
    expect(shared.filter((l) => l.byCountry?.uk?.stops).map((l) => l.id).sort()).toEqual(NOT_COMPARABLE_UK);
  });

  it('flags exactly the not-comparable shared layers with Spain\'s and France\'s own stops', () => {
    for (const [c, expected] of [['es', NOT_COMPARABLE_ES], ['fr', NOT_COMPARABLE_FR]] as const) {
      const shared = LAYERS.filter((l) => layerInCountry(l.id, c) && !ONLY_LAYERS[c]!.has(l.id));
      expect(shared.filter((l) => l.byCountry?.[c]?.stops).map((l) => l.id).sort()).toEqual(expected);
    }
  });

  it('gives every country\'s own stops one per colour', () => {
    for (const l of LAYERS) for (const [c, own] of Object.entries(l.byCountry ?? {})) {
      if (own.stops) expect(own.stops, `${l.id} ${c}`).toHaveLength(l.colors.length);
    }
  });

  it('colours three countries in one expression, each on its own scale', () => {
    const l = getLayerById('unemployment');
    const at = (city: string, v: number) => fill('unemployment', { city, unemployment_rate: v });
    expect(at('no_oslo', l.byCountry!.no!.stops![0])).toBe(at('helsinki_metro', l.stops[0]));
    expect(at('no_oslo', 3)).not.toBe(at('se_stockholm_solna', 3));
  });
});
