/** Map helpers the explorer tabs share. */
import type maplibregl from 'maplibre-gl';

/** Remove layers and sources if they are there; a removed map throws, which is fine to ignore. */
export function drop(map: maplibregl.Map, layers: string[], sources: string[] = []): void {
  try {
    for (const l of layers) if (map.getLayer(l)) map.removeLayer(l);
    for (const s of sources) if (map.getSource(s)) map.removeSource(s);
  } catch { /* map already gone */ }
}

/** Set a GeoJSON source's data, creating the source the first time. */
export function setGeo(map: maplibregl.Map, id: string, data: GeoJSON.GeoJSON): void {
  const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
  if (src) src.setData(data);
  else map.addSource(id, { type: 'geojson', data });
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

