import { describe, it, expect } from 'vitest';
// @ts-expect-error — a plain Node script without types
import { parseStreet, cleanTitle, commonTitle, isOrganisation, parseNotice, toProjects, pointFor } from '../../scripts/fetch_tenders.mjs';
import { tenderState } from '../components/profile/explorer/tenders';
import data from '../data/tenders.json';

let serial = 0;
const notice = (title: string, street: string | null, over: Record<string, unknown> = {}) => ({
  'publication-number': `${++serial}-2026`, 'publication-date': '2026-03-01+02:00', 'procedure-identifier': `p${serial}`,
  'buyer-name': { fin: ['Helsingin kaupunki'] }, 'title-proc': { fin: title }, 'description-proc': { fin: 'Urakka.' },
  'contract-nature-main-proc': 'works', 'deadline-receipt-tender-date-lot': ['2026-04-01Z'],
  'BT-5101(a)-Lot': street ? [street] : undefined, 'BT-5121-Lot': ['00410'], 'organisation-street-buyer': ['PL 1'], ...over,
});
type Project = { title: string; awarded: boolean; deadline: string };
const titles = (p: Project[]) => p.map((x) => x.title);

describe('fetch_tenders', () => {
  it('reads a street and its first house number, and no post box', () => {
    expect(parseStreet('Pihlankatu 7 ja 9')).toEqual({ street: 'Pihlankatu', number: 7 });
    expect(parseStreet('Hirsikankaantie')).toBeNull();
    expect(parseStreet('PL 1100')).toBeNull();
  });

  it('strips what kind of notice it is from a title', () => {
    expect(cleanTitle('Korjattu ilmoitus: Osallistumispyyntö: Koulu X')).toBe('Koulu X');
    expect(cleanTitle('Tarjouspyyntö Kosken kirkko')).toBe('Kosken kirkko');
  });

  it('names a project by what its trades share, never cut mid-phrase', () => {
    expect(commonTitle(['Viertolan koulu, putkiurakka', 'Viertolan koulu, sähköurakka'])).toBe('Viertolan koulu');
    expect(commonTitle(['Pappilan peruskorjaus', 'Pappilan muutostyöt'])).toBe('Pappilan muutostyöt');
  });

  it('leaves out buyers that may be private people', () => {
    expect(isOrganisation('Matti Meikäläinen')).toBe(false);
    expect(isOrganisation('TVT Asunnot Oy')).toBe(true);
    expect(isOrganisation('Vörå kommun')).toBe(true);
    expect(parseNotice(notice('Navetta', 'Tie 1', { 'buyer-name': { fin: ['Matti Meikäläinen'] } })).skip).toBe('notOrganisation');
  });

  it("does not take the buyer's own office for the site unless the text says so", () => {
    const own = { 'organisation-street-buyer': ['Keskustie 23'] };
    expect(parseNotice(notice('Saarentien vesihuolto', 'Keskustie 23', own)).skip).toBe('buyersOwn');
    expect(parseNotice(notice('Kunnantalo', 'Keskustie 23', { ...own, 'description-proc': { fin: 'Kohde: Keskustie 23.' } })).skip).toBeUndefined();
  });

  it('skips framework deals and notices without an address', () => {
    expect(parseNotice(notice('Pienremontit', 'Tie 1', { 'framework-agreement-lot': ['fa-wo-rc'] })).skip).toBe('framework');
    expect(parseNotice(notice('Koulu', null)).skip).toBe('noAddress');
  });

  it('merges the trades of a project, and drops an address two projects claim', () => {
    expect(titles(toProjects([notice('Viertolan koulu, putkiurakka', 'Liljatie 2'), notice('Viertolan koulu, sähköurakka', 'Liljatie 2')], []))).toEqual(['Viertolan koulu']);
    const a = notice('Päiväkoti Päiväpirtti, uudisrakennus', 'Pihkatie 11');
    const b = notice('Malmin peruskoulu ja lasten päiväkoti, laajennus', 'Pihkatie 11');
    expect(toProjects([a, b], [])).toEqual([]);
    expect(titles(toProjects([{ ...a, 'description-proc': { fin: 'Osoite Pihkatie 11.' } }, b], []))).toEqual(['Päiväkoti Päiväpirtti, uudisrakennus']);
  });

  it('counts a procedure by its newest notice and by how it ended', () => {
    const first = notice('Uimahalli', 'Tie 1', { 'procedure-identifier': 'x' });
    const fixed = notice('Uimahalli', 'Tie 1', { 'procedure-identifier': 'x', 'deadline-receipt-tender-date-lot': ['2026-05-01Z'] });
    const end = (s: string) => [{ 'procedure-identifier': 'x', 'winner-selection-status': [s] }];
    expect(toProjects([first, fixed], [])).toMatchObject([{ deadline: '2026-05-01', awarded: false }]);
    expect(toProjects([first, fixed], end('selec-w'))).toMatchObject([{ awarded: true }]);
    expect(toProjects([first, fixed], end('clos-nw'))).toEqual([]);
  });

  it('takes a point only for the exact street, number and postal code', () => {
    const row = (o: object, c = [24.9, 60.2]) => ({ id: 'a', properties: { address_name_fin: 'Pihkatie', address_name_swe: 'Kådvägen', number_part_of_address_number: 11, postal_code: '00410', ...o }, geometry: { coordinates: c } });
    const at = { street: 'PIHKATIE', number: 11, pno: '00410' };
    expect(pointFor(at, [row({})])).toEqual([24.9, 60.2]);
    expect(pointFor({ ...at, street: 'Kådvägen' }, [row({})])).toEqual([24.9, 60.2]);
    expect(pointFor(at, [row({ postal_code: '00420' })])).toBeNull();
    expect(pointFor(at, [row({ number_part_of_address_number: 12 })])).toBeNull();
    expect(pointFor(at, [row({}), row({}, [25.2, 60.2])])).toBeNull();
  });
});

describe('tenders.json', () => {
  it('holds organisations at points in Finland, one row per notice', () => {
    expect(data.items.length).toBeGreaterThan(50);
    expect(new Set(data.items.map((i) => i.id)).size).toBe(data.items.length);
    for (const i of data.items) {
      expect(isOrganisation(i.buyer), i.id).toBe(true);
      expect(i.lon > 19 && i.lon < 32 && i.lat > 59 && i.lat < 71, i.id).toBe(true);
    }
  });
});

it('a tender is open through its last day, Finnish time', () => {
  const i = { deadline: '2026-12-26', awarded: false };
  expect(tenderState(i, new Date('2026-12-26T21:00:00Z'))).toBe('open');
  expect(tenderState(i, new Date('2026-12-26T22:30:00Z'))).toBe('past');
  expect(tenderState({ ...i, awarded: true }, new Date('2026-12-01'))).toBe('awarded');
  expect(tenderState({ deadline: null, awarded: false }, new Date())).toBe('past');
});
