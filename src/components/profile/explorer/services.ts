/** Service points around a point: the grid shards a radius touches, cached per cell. */
import { cellsForBbox, decodeShard, type ServiceCategory, type ServiceManifest, type ServicePoint } from '../../../utils/servicePoints';
import servicesManifestUrl from '../../../data/services_manifest.json?url';
import { bboxAround, distanceM, type LngLat } from './geo';

/** Huudit's and ours: services within 1.5 km of the point. */
export const RADIUS = 1500;
const BASE = import.meta.env.BASE_URL ?? '/';

let manifest: Promise<ServiceManifest> | null = null;
const cells = new Map<string, Promise<ServicePoint[]>>();
const getJson = async (u: string) => { const r = await fetch(u); if (!r.ok) throw new Error(String(r.status)); return r.json(); };

/** Every service point in the cells a circle of RADIUS around each centre touches. */
export async function pointsAround(centres: LngLat[]): Promise<ServicePoint[]> {
  if (!manifest) manifest = getJson(servicesManifestUrl).catch((e) => { manifest = null; throw e; });
  const m = await manifest;
  const ids = new Set(centres.flatMap((c) => cellsForBbox(m, bboxAround(c, RADIUS), 0)));
  const parts = await Promise.all([...ids].map((id) => {
    if (!cells.has(id)) {
      const p = getJson(BASE + m.shardPattern.replace('{cell}', id)).then(decodeShard);
      p.catch(() => cells.delete(id));
      cells.set(id, p);
    }
    return cells.get(id)!;
  }));
  return parts.flat();
}

export function countWithin(points: ServicePoint[], c: LngLat, r = RADIUS): Partial<Record<ServiceCategory, number>> {
  const out: Partial<Record<ServiceCategory, number>> = {};
  for (const p of points) if (distanceM(c, [p.lon, p.lat]) <= r) out[p.c] = (out[p.c] ?? 0) + 1;
  return out;
}

