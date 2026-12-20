/**
 * Environment at a point, asked of the publishers directly (both CORS `*`, no key):
 *  - Noise: Väylävirasto's EU noise mapping 2022 as WFS — the dB band polygon containing
 *    the point, per source (roads and streets / railways) and period (day / night).
 *    Only the band string comes back (`propertyName=melu_db`), ~350 bytes.
 *  - Flood: SYKE's flood-covered-area rasters (coastal and river), read with a WMS
 *    GetFeatureInfo; the pixel value is the return period by the publisher's own style:
 *    4 = 1/20 a, 6 = 1/100 a, 8 = 1/1000 a, 9 = a water body, anything else = none.
 */
import { toMercator, type LngLat } from './geo';

const VAYLA = 'https://avoinapi.vaylapilvi.fi/vaylatiedot/ows';
const SYKE = 'https://paikkatiedot.ymparisto.fi/geoserver/ows';

export type NoiseSource = 'road' | 'rail';
export type Period = 'day' | 'night';
/** The band's lower bound in dB (40, 45, … 75 for "yli 75 dB"); null = no mapped noise here. */
export type NoiseAt = Record<NoiseSource, Record<Period, number | null>>;

const LAYER: Record<NoiseSource, Record<Period, string>> = {
  road: { day: 'tiestotiedot:melu_paiva_maankad_22', night: 'tiestotiedot:melu_yo_maankad_22' },
  rail: { day: 'ratatiedot:melu_paiva_rautatiet_22', night: 'ratatiedot:melu_yo_rautatiet_22' },
};

/** "45-50 dB" → 45, "yli 75 dB" → 75. */
export function bandLower(s: string | undefined): number | null {
  const m = s?.match(/(\d+)/);
  return m ? Number(m[1]) : null;
}

async function json(url: string, signal?: AbortSignal) {
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

export async function noiseAt(p: LngLat, signal?: AbortSignal): Promise<NoiseAt> {
  const [x, y] = toMercator(p);
  const ask = async (layer: string) => {
    const d = await json(`${VAYLA}?service=WFS&version=1.1.0&request=GetFeature&typeName=${layer}&propertyName=melu_db`
      + `&outputFormat=application/json&srsName=EPSG:3857&cql_filter=${encodeURIComponent(`INTERSECTS(geom,SRID=3857;POINT(${x} ${y}))`)}`, signal);
    // Bands do not overlap, but take the loudest should two ever be returned.
    const vals = (d.features ?? []).map((f: { properties?: { melu_db?: string } }) => bandLower(f.properties?.melu_db)).filter((v: number | null) => v != null);
    return vals.length ? Math.max(...vals) : null;
  };
  const [rd, rn, td, tn] = await Promise.all([LAYER.road.day, LAYER.road.night, LAYER.rail.day, LAYER.rail.night].map(ask));
  return { road: { day: rd, night: rn }, rail: { day: td, night: tn } };
}

export type FloodClass = 20 | 100 | 1000 | 'water' | null;

/** Pixel value → the publisher's class (their SLD: 4, 6, 8, 9). */
export function floodClass(v: number | undefined): FloodClass {
  return v === 4 ? 20 : v === 6 ? 100 : v === 8 ? 1000 : v === 9 ? 'water' : null;
}

/** The most frequent flood that reaches the point, across coastal and river maps. */
export async function floodAt(p: LngLat, signal?: AbortSignal): Promise<FloodClass> {
  const [x, y] = toMercator(p);
  const bbox = `${x - 20},${y - 20},${x + 20},${y + 20}`;
  const ask = async (layer: string) => {
    const d = await json(`${SYKE}?service=WMS&version=1.3.0&request=GetFeatureInfo&layers=${layer}&query_layers=${layer}`
      + `&styles=&crs=EPSG:3857&bbox=${bbox}&width=41&height=41&i=20&j=20&info_format=application/json`, signal);
    return floodClass(d.features?.[0]?.properties?.GRAY_INDEX);
  };
  const got = await Promise.all(['tulva_perus_peittama:tulvanpeittama_meritulva', 'tulva_perus_peittama:tulvanpeittama_vesistotulva'].map(ask));
  const order: FloodClass[] = [20, 100, 1000, 'water'];
  return order.find((c) => got.includes(c)) ?? null;
}

export const FLOOD_TILES = `${SYKE}?service=WMS&version=1.3.0&request=GetMap&layers=tulva_perus_peittama:tulvanpeittama_meritulva,tulva_perus_peittama:tulvanpeittama_vesistotulva`
  + '&styles=&crs=EPSG:3857&bbox={bbox-epsg-3857}&width=256&height=256&format=image/png&transparent=true';
export const FLOOD_LEGEND = `${SYKE}?service=WMS&version=1.3.0&request=GetLegendGraphic&format=image/png&layer=tulva_perus_peittama:tulvanpeittama_meritulva`;

/** Valtioneuvoston päätös 993/1992: outdoor guideline for residential areas. */
export const GUIDELINE: Record<Period, number> = { day: 55, night: 50 };

/** Väylävirasto's own band fills (their SLD, `GetStyles`), lowest band first. */
export const NOISE_BANDS: Array<[number, string]> = [
  [40, '#377b00'], [45, '#5aa800'], [50, '#92dc00'], [55, '#dff300'], [60, '#ffde00'], [65, '#ff9000'], [70, '#ff008e'], [75, '#c500ff'],
];
