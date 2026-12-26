/**
 * The Helsinki-only explorer cards against responses shaped like the city's WFS: what is read
 * out of them, what is left out, and that nothing is asked for an area elsewhere.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type { Feature, Polygon } from 'geojson';
import type { TabProps } from '../components/profile/explorer/shared';

vi.mock('maplibre-gl', () => ({ default: { Popup: vi.fn() } }));

import { BuildingCard, CityNoiseCard, ParkingCard, SubareaCard, WorksCard } from '../components/profile/explorer/helsinkiLazy';
import { figures, parkKind, purposeOf, worksNear, worksWithin } from '../components/profile/explorer/helsinki';
import { setLang } from '../utils/i18n';
import fi from '../locales/fi-extra.json';

const P: [number, number] = [24.95, 60.184];
const square = (x: number, y: number, d = 0.0005): Polygon => ({ type: 'Polygon', coordinates: [[[x - d, y - d], [x + d, y - d], [x + d, y + d], [x - d, y + d], [x - d, y - d]]] });
const f = (properties: Record<string, unknown>, geometry: Polygon | null = null) => ({ type: 'Feature', properties, geometry });

function props(kunta = '091'): TabProps {
  const feature: Feature<Polygon> = { type: 'Feature', properties: { pno: '00530', nimi: 'Kallio', kunta }, geometry: square(...P, 0.01) };
  return { map: null, point: P, pointLabel: 'centre', geom: feature.geometry, feature, regionFeatures: [feature], finnish: true, dark: false, clickRef: { current: null } };
}

/** Answers by layer name; anything else is an empty collection. */
function stub(layers: Record<string, unknown[]>, status = 200) {
  const m = vi.fn(async (u: RequestInfo | URL) => {
    const name = new URL(String(u)).searchParams.get('typeNames')!.replace('avoindata:', '');
    return new Response(JSON.stringify({ features: layers[name] ?? [] }), { status });
  });
  vi.stubGlobal('fetch', m);
  return m;
}
afterEach(() => { vi.unstubAllGlobals(); setLang('fi'); });

describe('Helsinki cards', () => {
  it('asks nothing outside Helsinki', async () => {
    const m = stub({});
    const { container } = render(<><BuildingCard {...props('049')} /><CityNoiseCard {...props('049')} show="off" setShow={() => {}} /></>);
    await new Promise((r) => setTimeout(r, 20));
    expect(container).toBeEmptyDOMElement();
    expect(m).not.toHaveBeenCalled();
  });

  it('reads the building, its protection and a ban, and leaves unknown codes out', async () => {
    setLang('en');
    stub({
      Rakennukset_alue_rekisteritiedot: [
        f({ tyyppi: 'Katos' }, square(...P)),
        f({ tyyppi: 'Asuinrakennus', katunimi_suomi: 'Castréninkatu', katunimi_ruotsi: 'Castrénsgatan', osoitenumero: '24-26', c_valmpvm: '1937-12-31T00:00:00+02:00', i_kerrlkm: 7, i_asuinhuoneistojen_lkm: 41, i_kerrosala: 9331, c_rakeaine: '1', c_julkisivu: '0', c_poltaine: '1', c_hissi: 'x' }, square(...P)),
      ],
      Asemakaavoissa_suojellut_rakennukset_alue: [f({ s_merk: 'sr-2', kaavaselitys: 'Suojeltava rakennus. Rakennuksess', kaavaselitys2: 'a ei saa', kaavaselitys3: null })],
      Rakennuskieltoalue_asemakaavan_laatimiseksi: [f({ paattymispvm: '2028-12-01' })],
    });
    render(<BuildingCard {...props()} />);
    expect(await screen.findByText('Castréninkatu 24-26')).toBeInTheDocument();
    for (const v of ['1937', '41', 'District heating', 'Concrete']) expect(screen.getByText(v)).toBeInTheDocument();
    expect(screen.queryByText('Facade')).toBeNull();
    expect(screen.queryByText(/hel_/)).toBeNull();
    expect(screen.getByText('Suojeltava rakennus. Rakennuksessa ei saa')).toBeInTheDocument();
    expect(screen.getByText(/Building ban.*2028/)).toBeInTheDocument();
  });

  it('shows the noise bands, a dash where there is no zone, and the guideline warning', async () => {
    setLang('en');
    stub({ 'Meluselvitys_2022_Helsinki_raitiovaunu_LAeq_7-22_NPM': [f({ db_lo: 60 })], 'Meluselvitys_2022_Helsinki_yhteismelu_LAeg_7-22_NPM': [f({ db_lo: 65 }), f({ db_lo: 75 })] });
    render(<CityNoiseCard {...props()} show="off" setShow={() => {}} />);
    expect(await screen.findByText('60–65 dB')).toBeInTheDocument();
    expect(screen.getByText('> 75 dB')).toBeInTheDocument();
    expect(screen.getAllByText('–')).toHaveLength(4);
    expect(screen.getByText(/guideline/i)).toBeInTheDocument();
  });

  it('says so when the city does not answer', async () => {
    setLang('en');
    stub({}, 500);
    render(<CityNoiseCard {...props()} show="off" setShow={() => {}} />);
    expect(await screen.findByText(/try again later/i)).toBeInTheDocument();
  });

  it('counts parking within the circle by kind and reads the zones', async () => {
    setLang('en');
    stub({
      Asukas_ja_yrityspysakointivyohykkeet_alue: [f({ asukaspysakointitunnus: 'I', alueen_nimi: 'Kallio/Sörnäinen' })],
      Pysakoinnin_maksuvyohykkeet_alue: [f({ vyohykkeen_nro: '2', lisatiedot: 'pysäköinti maksaa 2 euroa tunnilta.' })],
      Pysakointipaikat_alue: [f({ luokka: 6, paikat_ala: 6 }, square(...P)), f({ luokka: 7, paikat_ala: 5 }, square(...P)), f({ luokka: 6, paikat_ala: 90 }, square(24.96, 60.19)), f({ luokka: 0, tyyppi: 'Taxi', paikat_ala: 3 }, square(...P))],
    });
    render(<ParkingCard {...props()} />);
    expect(await screen.findByText('I · Kallio/Sörnäinen')).toBeInTheDocument();
    expect(screen.getByText('2 · 2 €/h')).toBeInTheDocument();
    expect(screen.getByText('11')).toBeInTheDocument();
  });

  it('compares the sub-area with the city, counting each doubled row once', async () => {
    setLang('en');
    const here = { nimi: 'Linjat', namn: 'Linjerna', kokotun: 1, vr_vakiy: 1000, tu_med: 28832, tp_tyol: 90, tp_tyot: 10 };
    const other = { kokotun: 2, vr_vakiy: 1000, tp_tyol: 100, tp_tyot: 0 };
    vi.stubGlobal('fetch', vi.fn(async (u: RequestInfo | URL) => new Response(JSON.stringify({
      features: (String(u).includes('INTERSECTS') ? [here, here] : [here, here, other, other]).map((x) => f(x)),
    }))));
    render(<SubareaCard {...props()} />);
    expect(await screen.findByText('Linjat')).toBeInTheDocument();
    expect(screen.getByText('28,832 €')).toBeInTheDocument();
    expect(screen.getByText('10 %')).toBeInTheDocument();
    expect(screen.getByText('5 %')).toBeInTheDocument();
  });

  it('lists a permit with several areas once', async () => {
    const w = { hakemustunnus: 'KP1', tyo_alkaa: '2020-01-01', tyo_paattyy: '2099-05-14', osoite: 'Porthaninkatu', tyon_tarkoitus: 'Vesijohto.\n\nLISÄYS 1.1.2026: lisäaikaa' };
    const m = stub({ Kaivuilmoitus_alue: [f(w, square(...P)), f(w, square(24.951, 60.184)), f({ ...w, hakemustunnus: 'KP2' }, square(24.99, 60.2))] });
    const all = await worksNear(P, 1500);
    expect(all).toHaveLength(2);
    expect(all[0].what).toBe('Vesijohto.');
    expect(worksWithin(all, P, 500).map((x) => x.id)).toEqual(['KP1']);
    expect(new URL(String(m.mock.calls[0][0])).searchParams.get('cql_filter')).toMatch(/^BBOX\(singlegeom,.*tyo_paattyy>='\d{4}-\d\d-\d\d'$/);
    render(<WorksCard {...props()} radius={500} reach={1500} />);
    await waitFor(() => expect(screen.getAllByText('Porthaninkatu')).toHaveLength(1));
  });
});

describe('helpers', () => {
  it('drops a row that lacks part of a share, and answers null for none', () => {
    expect(figures([{ vr_vakiy: 100, vr_kiel_vier: 20 }, { vr_vakiy: 100, vr_kiel_vier: null }]).foreign).toBe(20);
    expect(figures([{ vr_vakiy: null }])).toMatchObject({ residents: null, foreign: null, unemployed: null });
  });
  it('keeps the purpose and drops the log of amendments', () => {
    expect(purposeOf('Puiston rakentaminen\nLISÄYS 14.12.2020: Lisäaika')).toBe('Puiston rakentaminen');
    expect(purposeOf('Kaapelit\nja putket')).toBe('Kaapelit ja putket');
  });
  it('sorts parking classes, leaving bans and ranks out', () => {
    expect([1, 2, 3, 7, 8, 9, 10, 11].map((c) => parkKind(c, ''))).toEqual(['short', 'long', 'paid', 'paid', 'short', null, 'paid', null]);
    expect([parkKind(0, 'Inva'), parkKind(0, 'Taxi')]).toEqual(['disabled', null]);
  });
  it('has a label for every code on the city’s list', () => {
    for (const [g, n] of [['frame', 5], ['facade', 7], ['heat', 10]] as const)
      for (let i = 1; i <= n; i++) expect(fi).toHaveProperty([`explorer.hel_${g}_${i}`]);
  });
});
