/** Which postal-code area a clicked point is in: this region's first, then any other's. */
import type { Feature, FeatureCollection, Polygon, MultiPolygon } from 'geojson';
import { feature } from 'topojson-client';
import type { Topology } from 'topojson-specification';
import outlinesUrl from '../../../data/region_outlines.topojson?url';
import { loadRegionData } from '../../../utils/dataLoader';
import type { RegionId } from '../../../utils/regions';
import { inArea } from '../../../utils/servicePoints';
import type { LngLat } from './geo';

export const areaIn = (features: Feature[], [lon, lat]: LngLat): Feature | undefined =>
  features.find((f) => (f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon') && inArea(lon, lat, f.geometry as Polygon | MultiPolygon));

let outlines: Promise<Feature[]> | null = null;
const loadOutlines = () => (outlines ??= fetch(outlinesUrl).then(async (r) => {
  if (!r.ok) throw new Error(`region outlines ${r.status}`);
  const topo = await r.json() as Topology;
  return (feature(topo, Object.values(topo.objects)[0]) as unknown as FeatureCollection).features;
}).catch((e) => { outlines = null; throw e; }));

/** The area at a point outside the loaded region: the region outline it falls in, then that
 *  region's own areas. Undefined at sea or abroad. */
export async function areaAt(p: LngLat): Promise<Feature | undefined> {
  const region = areaIn(await loadOutlines(), p)?.properties?.region as RegionId | undefined;
  return region && areaIn((await loadRegionData(region)).data.features, p);
}
