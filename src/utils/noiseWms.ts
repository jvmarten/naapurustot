/**
 * Väylävirasto's (Finnish Transport Infrastructure Agency) EU noise mapping 2022 as a
 * WMS: day (Lden-based "päivä") and night layers for roads and streets plus railways,
 * rendered with the publisher's own style. CC BY 4.0, CORS `*`, no key.
 * Used by the profile page's area explorer (src/components/profile/AreaExplorer.tsx).
 */
const VAYLA = 'https://avoinapi.vaylapilvi.fi/vaylatiedot/ows?service=WMS&version=1.3.0';

/** MapLibre raster tile template for the day or night noise layers. */
export function noiseTileUrl(mode: 'day' | 'night'): string {
  const p = mode === 'day' ? 'paiva' : 'yo';
  return `${VAYLA}&request=GetMap&layers=tiestotiedot:melu_${p}_maankad_22,ratatiedot:melu_${p}_rautatiet_22`
    + '&styles=&crs=EPSG:3857&bbox={bbox-epsg-3857}&width=256&height=256&format=image/png&transparent=true';
}

/** The publisher's legend (40–45 … over 75 dB); identical bands for day and night. */
export const NOISE_LEGEND = `${VAYLA}&request=GetLegendGraphic&format=image/png&layer=tiestotiedot:melu_paiva_maankad_22`;
