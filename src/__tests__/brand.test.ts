import { describe, expect, it } from 'vitest';
import { BRAND, brandFor, rebrand } from '../utils/site';
import en from '../locales/en.json';
import sv from '../locales/sv.json';
import fi from '../locales/fi.json';
import fiExtra from '../locales/fi-extra.json';
import quizEn from '../quiz/locales/en.json';
import quizSv from '../quiz/locales/sv.json';

const global = brandFor('kindofplace.com');

describe('the site name', () => {
  it('follows the address', () => {
    expect(BRAND.name).toBe('naapurustot.fi');
    expect(brandFor('www.naapurustot.fi').name).toBe('naapurustot.fi');
    expect(brandFor('kindofplace.com').name).toBe('Kind of Place');
    expect(brandFor('naapurustot.fi').lang).toBe('fi');
    expect(brandFor('kindofplace.com').lang).toBe('en');
    expect(brandFor('notkindofplace.com').name).toBe('naapurustot.fi');
  });

  it('leaves text alone on naapurustot.fi', () => {
    expect(rebrand('Welcome to naapurustot.fi')).toBe('Welcome to naapurustot.fi');
  });

  it('replaces the name and the mail address, not addresses or storage keys', () => {
    expect(rebrand('Support naapurustot.fi. naapurustot PRO', global)).toBe('Support Kind of Place. Kind of Place PRO');
    expect(rebrand('naapurustot.fi:s data', global)).toBe('Kind of Places data');
    expect(rebrand('mail info@naapurustot.fi', global)).toBe('mail info@kindofplace.com');
    for (const kept of ['https://naapurustot.fi/en/', 'api.naapurustot.fi', 'naapurustot.fi/live', 'naapurustot-theme'])
      expect(rebrand(kept, global)).toBe(kept);
  });

  it('leaves no naapurustot in the English and Swedish texts', () => {
    for (const dict of [en, sv, quizEn, quizSv]) {
      const out = JSON.parse(rebrand(JSON.stringify(dict), global)) as Record<string, string>;
      expect(Object.keys(out)).toEqual(Object.keys(dict));
      expect(Object.entries(out).filter(([, v]) => /naapurustot/i.test(v))).toEqual([]);
    }
  });

  it('is replaced in Finnish too, where naapurustot is also a word', () => {
    expect(rebrand('Helsingin naapurustot', global, true)).toBe('Helsingin naapurustot');
    for (const dict of [fi, fiExtra]) {
      const out = JSON.parse(rebrand(JSON.stringify(dict), global, true)) as Record<string, string>;
      expect(Object.keys(out)).toEqual(Object.keys(dict));
      // What names both sites, and mail addresses aside, no text names naapurustot.fi.
      expect(Object.entries(out).filter(([, v]) => /naapurustot(\.fi|-tili| PRO)/i.test(v))).toEqual([]);
    }
  });
});
