/** The Oikotie importer's pure parts. Card texts follow the site's format; the homes are made up. */
import { describe, it, expect } from 'vitest';
// @ts-expect-error -- a plain Node script, no types
import { parseCard, totalFrom, streetAndNumber, pickPoint, registerLookup, inArea, areaShape } from '../../scripts/import_oikotie.mjs';

const card = (text: string, src = 'search') => ({ href: `https://asunnot.oikotie.fi/myytavat-asunnot/helsinki/123?src=${src}`, text });

describe('parseCard', () => {
  it('keeps the facts and a clean link, and never the agent', () => {
    const c = parseCard(card('Testikatu 27 B, Kallio, Helsinki\n1 235 000 €\n42,5 m²\nHuoneita 2 Kerros 3/7 Kerrostalo, 1929 Kohdetta myy Testi Henkilö'));
    expect(c).toEqual({ url: 'https://asunnot.oikotie.fi/myytavat-asunnot/helsinki/123', address: 'Testikatu 27 B', price: 1235000, size: 42.5, rooms: 2, photo: null });
  });
  it('reads a monthly rent, past the paid-ad badge, and the photo from Oikotie alone', () => {
    const rent = { href: 'https://asunnot.oikotie.fi/vuokra-asunnot/helsinki/9?src=search', text: 'Plus Testikatu 38 B, Harju, Helsinki 1 120 € / kk 25 m² Huoneita 1 Kerros 4/7' };
    const photo = 'https://cdn.asunnot.oikotie.fi/x=/full-fit-in/708x444/source/1';
    expect(parseCard({ ...rent, photo })).toEqual({ url: 'https://asunnot.oikotie.fi/vuokra-asunnot/helsinki/9', address: 'Testikatu 38 B', price: 1120, size: 25, rooms: 1, photo });
    expect(parseCard({ ...rent, photo: 'https://example.com/1.jpg' }).photo).toBeNull();
    expect(parseCard({ ...rent, href: 'https://asunnot.oikotie.fi/muut/helsinki/9?src=search' })).toBeNull();
  });
  it('takes the living area of "living/total", and copes with no room count', () => {
    expect(parseCard(card('Testikatu 1, Harju, Helsinki 408 000 € 49/60 m² Kerrostalo'))).toMatchObject({ size: 49, rooms: null });
  });
  it('drops homes with no price, and sponsored cards', () => {
    expect(parseCard(card('Testikatu 1, Kallio, Helsinki Kysy hintaa 26 m² Huoneita 1'))).toBeNull();
    expect(parseCard(card('Testikatu 1, Kallio, Helsinki 100 000 € 26 m²', 'listing_of_the_week_search'))).toBeNull();
  });
});

describe('lookup', () => {
  it('reads the total from the title', () => {
    expect(totalFrom('Myytävät asunnot: Kallio, Helsinki 1 285 kpl - Oikotie')).toBe(1285);
    expect(totalFrom('Oikotie')).toBeNull();
  });
  it('reduces an address to street and number', () => {
    expect(streetAndNumber('Aleksis Kiven katu 10b A')).toBe('Aleksis Kiven katu 10');
    expect(streetAndNumber('3. linja 12 A')).toBe('Kolmas linja 12');
    expect(streetAndNumber('Testikatu')).toBeNull();
  });
  it('takes only the exact street and number', () => {
    const f = (label: string) => [{ properties: { label }, geometry: { coordinates: [24.95, 60.18] } }];
    expect(pickPoint('Testikatu 2', f('Testikatu 2, Helsinki'))).toEqual([24.95, 60.18]);
    expect(pickPoint('Testikatu 2', f('Testikatu 21, Helsinki'))).toBeNull();
    expect(pickPoint('Testikatu 2', f('Testikatu, Helsinki'))).toBeNull();
  });
  it('corrects a spelling to the one official street that fits, and never guesses', () => {
    const p = [24.95, 60.18];
    const find = registerLookup(['Castréninkatu', 'Kolmas linja', 'Aleksis Kiven katu', 'Wallininkatu', 'Itäinen Brahenkatu', 'Brahenkatu', 'Koivukuja', 'Koivakuja', 'Hämeentie', 'Sadetie', 'Sädetie']
      .map((street) => ({ street, number: 5, p })));
    const official = (s: string) => find(s)?.address ?? null;
    expect(official('Castreninkatu 5')).toBe('Castréninkatu 5'); // accent
    expect(official('Kolmaslinja 5')).toBe('Kolmas linja 5'); // spaces
    expect(official('Aleksis Kivenkatu 5')).toBe('Aleksis Kiven katu 5');
    expect(official('Loisto Wallininkatu 5')).toBe('Wallininkatu 5'); // a building's name in front
    expect([official('Walininkatu 5'), official('Wallinikatu 5'), official('Wallinniktau 5'), official('Wallininkaut 5')])
      .toEqual(['Wallininkatu 5', 'Wallininkatu 5', null, 'Wallininkatu 5']); // one slip, not two
    expect(official('Castreninkatu 7')).toBeNull(); // no such house
    expect(official('Koivikuja 5')).toBeNull(); // two streets fit
    expect(official('Itäinen Wallininkatu 5')).toBeNull(); // the word names another street
    expect(official('Hametie 5')).toBeNull(); // too short to tell
    expect([official('Sädetie 5'), official('SADETIE 5')]).toEqual(['Sädetie 5', null]); // told apart by the accent alone
    expect(find('Kolmaslinja 5').p).toEqual(p);
  });
  it('finds the real 00530 polygon in the committed region file', () => {
    const g = areaShape('00530');
    // Karhupuisto is in 00530; the Central Railway Station is not.
    expect([inArea([24.9525, 60.1846], g), inArea([24.9414, 60.1719], g)]).toEqual([true, false]);
    expect(() => areaShape('99999')).toThrow('No boundary');
  });
  it('tests a point against the area, holes included', () => {
    const sq = (a: number, b: number) => [[a, a], [b, a], [b, b], [a, b], [a, a]];
    const g = { type: 'Polygon', coordinates: [sq(0, 10), sq(4, 6)] };
    expect([inArea([1, 1], g), inArea([5, 5], g), inArea([11, 1], g)]).toEqual([true, false, false]);
  });
});
