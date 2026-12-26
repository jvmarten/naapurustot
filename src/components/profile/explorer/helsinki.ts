/**
 * What the City of Helsinki publishes about a point, asked of its open WFS (kartta.hel.fi,
 * CC BY 4.0, keyless, CORS `*`). Helsinki only: helsinkiLazy.tsx gates on the area's municipality.
 *
 * Coded building fields follow the city's own list
 * (kartta.hel.fi/avoindata/dokumentit/2017-01-10_Rakennusaineisto_avoindata_koodistot.pdf):
 * RA_KANTRAKAINE, RA_JULKISIVUMAT, RA_LAMMONLAHDE. The locale keys end in those codes; a code
 * outside the list is left out, never guessed.
 */
import type { Geometry } from 'geojson';
import { bboxAround, circle, touchesArea, type LngLat } from './geo';

const GEO = 'https://kartta.hel.fi/ws/geoserver/avoindata/';

type Row = Record<string, unknown>;
interface Feat { properties: Row; geometry: Geometry | null }

async function ask(layer: string, cql: string, props?: string, signal?: AbortSignal): Promise<Feat[]> {
  const q = new URLSearchParams({
    service: 'WFS', version: '2.0.0', request: 'GetFeature', outputFormat: 'application/json',
    srsName: 'EPSG:4326', typeNames: `avoindata:${layer}`, cql_filter: cql, ...(props && { propertyName: props }),
  });
  const r = await fetch(`${GEO}wfs?${q}`, { signal });
  if (!r.ok) throw new Error(String(r.status));
  // An exception report comes back as XML with a 200; json() throws on it, as it should.
  return (await r.json()).features;
}

const at = ([x, y]: LngLat, geom = 'geom') => `INTERSECTS(${geom},SRID=4326;POINT(${x} ${y}))`;
const near = (p: LngLat, r: number, geom: string) => `BBOX(${geom},${bboxAround(p, r).join(',')},'EPSG:4326')`;
const n = (v: unknown) => (typeof v === 'number' && v > 0 ? v : null);
const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
/** Today in Helsinki, YYYY-MM-DD: what the permits' and bans' dates are written in. */
export const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Helsinki' });

/** A WMS layer as MapLibre raster tiles, in the publisher's own style. */
export const wmsTiles = (layers: string) => `${GEO}wms?service=WMS&version=1.3.0&request=GetMap&styles=&crs=EPSG:3857`
  + `&bbox={bbox-epsg-3857}&width=512&height=512&format=image/png&transparent=true&layers=${layers}`;

// ── Noise ────────────────────────────────────────────────────────────────────────────────
export type CityNoise = Record<'tram' | 'metro' | 'all', { day: number | null; night: number | null }>;
/** Meluselvitys 2022: L_Aeq 7–22 and 22–7, the same measures as Väylävirasto's day and night. */
export const NOISE_LAYER = {
  tram: { day: 'Meluselvitys_2022_Helsinki_raitiovaunu_LAeq_7-22_NPM', night: 'Meluselvitys_2022_Helsinki_raitiovaunu_LAeq_22-7_NPM' },
  metro: { day: 'Meluselvitys_2022_Helsinki_metro_LAeq_7-22_NPM', night: 'Meluselvitys_2022_Helsinki_metro_LAeq_22-7_NPM' },
  all: { day: 'Meluselvitys_2022_Helsinki_yhteismelu_LAeg_7-22_NPM', night: 'Meluselvitys_2022_Helsinki_yhteismelu_LAeg_22-7_NPM' },
};

export async function cityNoiseAt(p: LngLat, signal?: AbortSignal): Promise<CityNoise> {
  const one = async (layer: string) => {
    const v = (await ask(layer, at(p), 'db_lo', signal)).map((f) => f.properties.db_lo as number);
    return v.length ? Math.max(...v) : null;
  };
  const pair = async (k: keyof CityNoise) => {
    const [day, night] = await Promise.all([one(NOISE_LAYER[k].day), one(NOISE_LAYER[k].night)]);
    return { day, night };
  };
  const [tram, metro, all] = await Promise.all([pair('tram'), pair('metro'), pair('all')]);
  return { tram, metro, all };
}

// ── The building at the point ────────────────────────────────────────────────────────────
export interface Building {
  geometry: Geometry | null;
  fi: string; sv: string; type: string;
  year: string | null; storeys: number | null; flats: number | null; floorArea: number | null;
  frame: string; facade: string; heat: string;
  /** The register marks a lift with "x" and says nothing otherwise, so false is "not recorded". */
  lift: boolean;
}
export interface PointFacts {
  building: Building | null;
  /** Protection in the detailed plan: its marking and the plan's own wording (Finnish). */
  protection: { mark: string; text: string } | null;
  /** Building ban in force: its last day. */
  banUntil: string | null;
}

export function parseBuilding(f: Feat): Building {
  const p = f.properties;
  const nr = s(p.osoitenumero);
  const addr = (street: unknown) => (s(street) ? `${s(street)} ${nr}`.trim() : '');
  return {
    geometry: f.geometry, fi: addr(p.katunimi_suomi), sv: addr(p.katunimi_ruotsi) || addr(p.katunimi_suomi), type: s(p.tyyppi),
    // Local midnight with its offset, so the first four characters are the local year.
    year: s(p.c_valmpvm).slice(0, 4) || null,
    storeys: n(p.i_kerrlkm), flats: n(p.i_asuinhuoneistojen_lkm), floorArea: n(p.i_kerrosala),
    frame: s(p.c_rakeaine), facade: s(p.c_julkisivu), heat: s(p.c_poltaine), lift: s(p.c_hissi) === 'x',
  };
}

export async function factsAt(p: LngLat, signal?: AbortSignal): Promise<PointFacts> {
  const day = today();
  const [b, prot, bans] = await Promise.all([
    ask('Rakennukset_alue_rekisteritiedot', at(p), undefined, signal),
    ask('Asemakaavoissa_suojellut_rakennukset_alue', at(p), undefined, signal),
    Promise.all(['asemakaavan', 'yleiskaavan'].map((k) => ask(`Rakennuskieltoalue_${k}_laatimiseksi`,
      `${at(p)} AND voimaantulopvm<='${day}' AND paattymispvm>='${day}'`, 'paattymispvm', signal))),
  ]);
  // A shape with no register entry behind it (a canopy, a kiosk) gives way to one that has.
  const best = b.find((f) => s(f.properties.katunimi_suomi)) ?? b[0];
  const pr = prot[0]?.properties;
  return {
    building: best ? parseBuilding(best) : null,
    // The plan's text is cut into six columns mid-word, so it is joined as is, untrimmed.
    protection: pr ? { mark: s(pr.s_merk), text: ['', 2, 3, 4, 5, 6].map((i) => pr[`kaavaselitys${i}`] ?? '').join('').trim() } : null,
    banUntil: bans.flat().map((f) => s(f.properties.paattymispvm).slice(0, 10)).sort().pop() ?? null,
  };
}

// ── The city's statistical sub-area ──────────────────────────────────────────────────────
const YEAR = 2025;
const COUNTS = 'vr_vakiy,vr_kiel_vier,ko_25_,ko_al_kork,ko_yl_kork,ra_as,ra_as_om,ra_as_vu,tp_tyol,tp_tyot';
export interface SubareaFigures { residents: number | null; degree: number | null; foreign: number | null; owned: number | null; rented: number | null; unemployed: number | null }
/** `income`: median disposable income per consumption unit, 2023 — the city's table
 *  alu_astul_006f, matched figure for figure when this was written. */
export interface Subarea { fi: string; sv: string; income: number | null; own: SubareaFigures; city: SubareaFigures }

/** Shares over a set of areas: only rows holding every part of a share count towards it. */
export function figures(rows: Row[]): SubareaFigures {
  const share = (parts: string[], whole: string, wholeToo: string[] = []) => {
    let a = 0, b = 0;
    for (const r of rows) {
      const need = [...parts, whole, ...wholeToo].map((k) => r[k]);
      if (!need.every((v) => typeof v === 'number' && v >= 0)) continue;
      for (const k of parts) a += r[k] as number;
      for (const k of [whole, ...wholeToo]) b += r[k] as number;
    }
    return b ? (100 * a) / b : null;
  };
  return {
    residents: rows.reduce((t, r) => t + (n(r.vr_vakiy) ?? 0), 0) || null,
    degree: share(['ko_al_kork', 'ko_yl_kork'], 'ko_25_'),
    foreign: share(['vr_kiel_vier'], 'vr_vakiy'),
    owned: share(['ra_as_om'], 'ra_as'),
    rented: share(['ra_as_vu'], 'ra_as'),
    // Unemployed over the labour force (employed + unemployed), which is the layer's own rate.
    unemployed: share(['tp_tyot'], 'tp_tyol', ['tp_tyot']),
  };
}

let cityRows: Promise<Row[]> | null = null;
/** Every sub-area's counts, once per visit. The layer holds each area twice: one row per code. */
function allSubareas(): Promise<Row[]> {
  cityRows ??= ask(`Aluesarjat_avainluvut_${YEAR}`, 'id>0', `kokotun,${COUNTS}`)
    .then((fs) => [...new Map(fs.map((f) => [f.properties.kokotun, f.properties])).values()]);
  cityRows.catch(() => { cityRows = null; });
  return cityRows;
}

export async function subareaAt(p: LngLat, signal?: AbortSignal): Promise<Subarea | null> {
  const [here, all] = await Promise.all([
    ask(`Aluesarjat_avainluvut_${YEAR}`, at(p), `nimi,namn,tu_med,${COUNTS}`, signal), allSubareas(),
  ]);
  const r = here[0]?.properties;
  if (!r) return null;
  return { fi: s(r.nimi), sv: s(r.namn) || s(r.nimi), income: n(r.tu_med), own: figures([r]), city: figures(all) };
}

// ── Street works ─────────────────────────────────────────────────────────────────────────
export interface Works { id: string; from: string; to: string; place: string; what: string; geometries: Geometry[] }

/** The purpose, without the log of amendments the city appends to it. */
export const purposeOf = (text: string) => text.split(/\n\s*(?=(?:LISÄYS|MUUTOS|KORJAUS|LISÄTIETO)\b)/)[0].replace(/\s+/g, ' ').trim();

/** Excavation permits not yet over; a permit's several areas are one entry. */
export async function worksNear(p: LngLat, radius: number, signal?: AbortSignal): Promise<Works[]> {
  const fs = await ask('Kaivuilmoitus_alue', `${near(p, radius, 'singlegeom')} AND tyo_paattyy>='${today()}'`,
    'hakemustunnus,tyo_alkaa,tyo_paattyy,tyon_tarkoitus,osoite,singlegeom', signal);
  const by = new Map<string, Works>();
  for (const { properties: r, geometry } of fs) {
    if (!geometry) continue;
    const id = s(r.hakemustunnus);
    const w = by.get(id);
    if (w) w.geometries.push(geometry);
    else by.set(id, { id, from: s(r.tyo_alkaa).slice(0, 10), to: s(r.tyo_paattyy).slice(0, 10), place: s(r.osoite), what: purposeOf(s(r.tyon_tarkoitus)), geometries: [geometry] });
  }
  return [...by.values()].sort((a, b) => a.to.localeCompare(b.to));
}
export const worksWithin = (all: Works[], p: LngLat, radius: number) => {
  const c = circle(p, radius);
  return all.filter((w) => w.geometries.some((g) => touchesArea(g, c)));
};

// ── Parking ──────────────────────────────────────────────────────────────────────────────
export type ParkKind = 'paid' | 'short' | 'long' | 'disabled' | 'ev';
export const PARK_COLOR: Record<ParkKind, string> = { paid: '#e11d48', short: '#f59e0b', long: '#16a34a', disabled: '#2563eb', ev: '#7c3aed' };
export const PARK_RADIUS = 300;
export interface ParkingSpot { kind: ParkKind; permit: string; spaces: number; hours: string; limit: string; geometry: Geometry }
export interface Parking { permit: { code: string; name: string } | null; fee: { zone: string; perHour: string | null } | null; spots: ParkingSpot[] }

/** `luokka`: 1 and 8 free for a limited time, 2 free long-term, 3–7 and 10 paid. The rest are
 *  bans, taxi ranks, loading bays and the like, of which only two kinds serve a resident. */
export function parkKind(cls: unknown, type: string): ParkKind | null {
  if (cls === 1 || cls === 8) return 'short';
  if (cls === 2) return 'long';
  if (typeof cls === 'number' && ((cls >= 3 && cls <= 7) || cls === 10)) return 'paid';
  return type === 'Inva' ? 'disabled' : type === 'Sähköauto' ? 'ev' : null;
}

export async function parkingAt(p: LngLat, signal?: AbortSignal): Promise<Parking> {
  const [permit, fee, spots] = await Promise.all([
    ask('Asukas_ja_yrityspysakointivyohykkeet_alue', at(p), 'asukaspysakointitunnus,alueen_nimi', signal),
    ask('Pysakoinnin_maksuvyohykkeet_alue', at(p), 'vyohykkeen_nro,lisatiedot', signal),
    ask('Pysakointipaikat_alue', near(p, PARK_RADIUS, 'geom'), 'luokka,tyyppi,asukaspysakointitunnus,paikat_ala,kesto,voimassaolo,geom', signal),
  ]);
  const z = permit[0]?.properties, m = fee[0]?.properties;
  const ring = circle(p, PARK_RADIUS);
  return {
    permit: z ? { code: s(z.asukaspysakointitunnus), name: s(z.alueen_nimi) } : null,
    fee: m ? { zone: s(m.vyohykkeen_nro), perHour: /(\d+(?:,\d+)?) euroa? tunnilta/.exec(s(m.lisatiedot))?.[1] ?? null } : null,
    spots: spots.flatMap(({ properties: r, geometry }) => {
      const kind = parkKind(r.luokka, s(r.tyyppi));
      return kind && geometry && touchesArea(geometry, ring) ? [{
        // Only classes 6–8 exempt a resident permit.
        kind, permit: [6, 7, 8].includes(r.luokka as number) ? s(r.asukaspysakointitunnus) : '', spaces: n(r.paikat_ala) ?? 0, hours: s(r.voimassaolo), limit: s(r.kesto), geometry,
      }] : [];
    }),
  };
}
