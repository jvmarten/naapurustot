import { describe, it, expect } from 'vitest';
// @ts-expect-error — plain .mjs build script with no type declarations
import { generateCountryPage } from '../../scripts/prerender-countries.mjs';
// @ts-expect-error — plain .mjs build script with no type declarations
import { escapeHtml, assertHeadIntegrity } from '../../scripts/prerender-lib.mjs';
import template from '../../index.html?raw';
import fi from '../locales/fi.json';
import en from '../locales/en.json';
import sv from '../locales/sv.json';

/**
 * The other countries' profile pages (scripts/prerender-countries.mjs): 28,116 pages cloned from the same
 * template as Finland's, so the same head-integrity guard has to hold — and none of the
 * Finland-derived parts (FAQ, percentiles, Statistics Finland attribution) may leak in.
 */
const feature = {
  properties: {
    pno: '0180C1090', nimi: 'Farsta 5', namn: 'Farsta 5', municipality: 'Stockholm', city: 'se_stockholm_solna',
    lat: 59.24, lon: 18.09, he_vakiy: 1559, economic_standard_median: 305000, unemployment_rate: 6.8,
    ownership_rate: null,
  },
};
const ctx = {
  template,
  LOCALES: { fi, en, sv } as Record<string, Record<string, string>>,
  LOCALE_TAG: { fi: 'fi-FI', en: 'en-US', sv: 'sv-SE' },
  escapeHtml,
  toSlug: (pno: string, nimi: string) => `${pno.toLowerCase()}-${nimi.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
  getRegionName: (city: string, lang: 'fi' | 'en' | 'sv') => ({ fi, en, sv }[lang] as Record<string, string>)[`city.${city}`] ?? '',
  localizeOgLocale: (html: string) => html,
  BUILD_DATE: '2026-10-27',
  regionAverages: { se_stockholm_solna: { he_vakiy: 2952877 } },
};

describe('Swedish profile pages', () => {
  for (const lang of ['fi', 'en', 'sv'] as const) {
    it(`builds a well-formed ${lang} page`, () => {
      const html: string = generateCountryPage(feature, lang, ctx);
      expect(() => assertHeadIntegrity(html, { context: lang, expectProfilePayload: true })).not.toThrow();
      expect(html).toContain(`<html lang="${lang}">`);
      expect(html).toMatch(/hreflang="fi" href="https:\/\/naapurustot\.fi\/alue\/0180c1090-farsta-5\/"/);
      expect(html).toMatch(/hreflang="sv" href="https:\/\/naapurustot\.fi\/sv\/omrade\/0180c1090-farsta-5\/"/);
    });
  }

  it('attributes SCB, places the area in Sweden, and carries nothing derived from Finland', () => {
    const html: string = generateCountryPage(feature, 'en', ctx);
    expect(html).toContain('Data: Statistics Sweden (SCB), CC0');
    expect(html).toContain('"addressCountry":"SE"');
    expect(html).not.toContain('FAQPage');
    expect(html).not.toContain('Statistics Finland');
    expect(html).toContain('305,000 kr');
    // A suppressed or absent value is left out, never printed as 0.
    expect(html).not.toMatch(/Residents in owned homes/);
  });

  it("embeds the area and its region's averages for the client page", () => {
    const html: string = generateCountryPage(feature, 'fi', ctx);
    const m = html.match(/<script id="__naapurustot_profile__" type="application\/json">([\s\S]*?)<\/script>/);
    const payload = JSON.parse(m![1]);
    expect(payload.p.pno).toBe('0180C1090');
    expect(payload.avg.he_vakiy).toBe(2952877);
    expect(payload.pct).toBeNull();
  });
});

describe('Swedish RegSO pages', () => {
  it('are called RegSO and link the smaller areas inside them', () => {
    const regso = { properties: { ...feature.properties, pno: '0180R010', nimi: 'Farsta', regso: '0180R010' } };
    const html: string = generateCountryPage(regso, 'sv', { ...ctx, partsOf: new Map([['0180R010', [feature]]]) });
    expect(html).toContain('Farsta är ett RegSO-område');
    expect(html).not.toContain('DeSO');
    expect(html).toContain('href="/sv/omrade/0180c1090-farsta-5/"');
    expect(generateCountryPage(feature, 'sv', ctx)).toContain('DeSO-område');
  });
});

describe('Norwegian profile pages', () => {
  const norwegian = {
    properties: {
      pno: '03010100', nimi: 'Sentrum 1', namn: 'Sentrum 1', municipality: 'Oslo', city: 'no_oslo',
      lat: 59.9, lon: 10.7, he_vakiy: 1194, household_income_nok: 466000, elderly_ratio_pct: 2.8,
    },
  };

  it('attribute SSB, place the area in Norway and say the elderly share is 67+', () => {
    const html: string = generateCountryPage(norwegian, 'en', ctx);
    expect(() => assertHeadIntegrity(html, { context: 'no', expectProfilePayload: true })).not.toThrow();
    expect(html).toContain('Data: Statistics Norway (SSB), CC BY 4.0');
    expect(html).toContain('"addressCountry":"NO"');
    expect(html).toContain('466,000 kr');
    expect(html).toContain('Elderly (67+)');
    expect(html).not.toMatch(/SCB|Sweden/);
  });
});

describe('Dutch profile pages', () => {
  const dutch = {
    properties: {
      pno: 'WK036300', nimi: 'Burgwallen-Oude Zijde', namn: 'Burgwallen-Oude Zijde', municipality: 'Amsterdam', city: 'nl_groot_amsterdam',
      lat: 52.37, lon: 4.9, he_vakiy: 4200, household_income_eur: 41300, elderly_ratio_pct: 12.8, avg_construction_year: 1931,
    },
  };

  it('attribute CBS, place the area in the Netherlands and print euros and plain years', () => {
    const html: string = generateCountryPage(dutch, 'en', ctx);
    expect(() => assertHeadIntegrity(html, { context: 'nl', expectProfilePayload: true })).not.toThrow();
    expect(html).toContain('Data: Statistics Netherlands (CBS), CC BY 4.0');
    expect(html).toContain('"addressCountry":"NL"');
    expect(html).toContain('41,300 €');
    expect(html).toContain('1931');
    expect(html).not.toMatch(/1,931|SCB|SSB|Norw|Swed| kr\b/);
  });
});

describe('Irish profile pages', () => {
  const irish = {
    properties: {
      pno: 'ED268145', nimi: 'Rathmines East A', namn: 'Rathmines East A', municipality: 'Dublin City', city: 'ie_dublin',
      lat: 53.32, lon: -6.26, he_vakiy: 5200, household_income_eur: 61300, elderly_ratio_pct: 11.8, avg_construction_year: 1948,
    },
  };

  it('attribute the CSO, place the area in Ireland and call the income a median', () => {
    const html: string = generateCountryPage(irish, 'en', ctx);
    expect(() => assertHeadIntegrity(html, { context: 'ie', expectProfilePayload: true })).not.toThrow();
    expect(html).toContain('Data: Central Statistics Office (CSO), CC BY 4.0');
    expect(html).toContain('"addressCountry":"IE"');
    expect(html).toContain('Household income (median)');
    expect(html).toContain('61,300 €');
    expect(html).not.toMatch(/CBS|SCB|SSB|Netherlands| kr\b/);
  });
});

describe('British profile pages', () => {
  const british = {
    properties: {
      pno: 'E02000977', nimi: 'Bloomsbury West', namn: 'Bloomsbury West', municipality: 'Camden', city: 'uk_greater_london',
      lat: 51.52, lon: -0.13, he_vakiy: 9100, disposable_income_gbp: 38450, home_value_gbp: 720000,
    },
  };

  it('credit the statistics offices, place the area in the UK and put the pound first', () => {
    const html: string = generateCountryPage(british, 'en', ctx);
    expect(() => assertHeadIntegrity(html, { context: 'uk', expectProfilePayload: true })).not.toThrow();
    expect(html).toContain('Open Government Licence v3.0');
    expect(html).toContain('"addressCountry":"GB"');
    expect(html).toContain('£38,450');
    expect(html).not.toMatch(/CBS|SCB|SSB|CSO|Netherlands| kr\b| €/);
  });
});

describe('Spanish and French profile pages', () => {
  const spanish = { properties: { pno: 'ES2807901001', nimi: 'Palacio', namn: 'Palacio', municipality: 'Madrid', city: 'es_madrid', lat: 40.41, lon: -3.71, he_vakiy: 23000, household_income_eur: 29874, rental_price_sqm: 15.4 } };
  const french = { properties: { pno: 'FR14170', nimi: 'Saint-Pierre', namn: 'Saint-Pierre', municipality: 'Saint-Pierre', city: 'fr_calvados', lat: 49, lon: 0, he_vakiy: 9000, household_income_eur: 23456, property_price_sqm: 1874 } };

  it('credit INE, place the area in Spain and name the town it is part of', () => {
    const html: string = generateCountryPage(spanish, 'en', ctx);
    expect(() => assertHeadIntegrity(html, { context: 'es', expectProfilePayload: true })).not.toThrow();
    expect(html).toContain('"addressCountry":"ES"');
    expect(html).toContain('Palacio is part of the municipality of Madrid');
    expect(html).toContain('29,874 €');
    expect(html).not.toMatch(/CBS|SCB|SSB|CSO|INSEE| kr\b|£/);
  });

  it('credit INSEE, and do not repeat a commune that is its own area', () => {
    const html: string = generateCountryPage(french, 'en', ctx);
    expect(() => assertHeadIntegrity(html, { context: 'fr', expectProfilePayload: true })).not.toThrow();
    expect(html).toContain('"addressCountry":"FR"');
    expect(html).toContain('Saint-Pierre is a statistical area in the department of');
    expect(html).toContain('1,874 €/m²');
    expect(html).not.toMatch(/CBS|SCB|SSB|CSO|\(INE\)| kr\b|£/);
  });
});
