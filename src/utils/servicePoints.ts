/**
 * Nearby services for the profile page's area explorer: grid shards of named points built
 * by scripts/fetch_services.py (OpenStreetMap + LIPAS). Pure helpers, so the cell maths
 * and the in-area counts are unit-tested without a map or a network.
 */
import type { Polygon, MultiPolygon, Position } from 'geojson';

export const SERVICE_CATEGORIES = ['stop', 'shop', 'school', 'daycare', 'health', 'library', 'playground', 'sport', 'outdoor', 'route'] as const;
export type ServiceCategory = (typeof SERVICE_CATEGORIES)[number];

export const SERVICE_COLORS: Record<ServiceCategory, string> = {
  stop: '#2563eb', shop: '#f97316', school: '#7c3aed', daycare: '#ec4899', health: '#10b981',
  library: '#64748b', playground: '#eab308', sport: '#0ea5e9', outdoor: '#16a34a', route: '#14b8a6',
};

export interface ServiceManifest {
  snapshot: string;
  cell: [number, number];
  shardPattern: string;
  cells: Record<string, number>;
}

export interface ServicePoint { c: ServiceCategory; lon: number; lat: number; name: string }

/** Ids of the manifest's cells that a bbox (lon/lat, padded by `pad` degrees) touches. */
export function cellsForBbox(m: ServiceManifest, [w, s, e, n]: number[], pad = 0.02): string[] {
  const [dLat, dLon] = m.cell;
  const out: string[] = [];
  for (let r = Math.floor((s - pad) / dLat); r <= Math.floor((n + pad) / dLat); r++)
    for (let c = Math.floor((w - pad) / dLon); c <= Math.floor((e + pad) / dLon); c++)
      if (m.cells[`${r}_${c}`]) out.push(`${r}_${c}`);
  return out;
}

/** A shard's compact rows ([categoryIndex, lon×1e5, lat×1e5, name]) as points. */
export function decodeShard(shard: { c: string[]; p: [number, number, number, string][] }): ServicePoint[] {
  return shard.p.map(([ci, x, y, name]) => ({ c: shard.c[ci] as ServiceCategory, lon: x / 1e5, lat: y / 1e5, name }));
}

function inRing(x: number, y: number, ring: Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Point in a (Multi)Polygon, holes respected. */
export function inArea(lon: number, lat: number, g: Polygon | MultiPolygon): boolean {
  for (const poly of g.type === 'Polygon' ? [g.coordinates] : g.coordinates)
    if (inRing(lon, lat, poly[0]) && !poly.slice(1).some((h) => inRing(lon, lat, h))) return true;
  return false;
}
