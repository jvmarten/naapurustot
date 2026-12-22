#!/usr/bin/env node
/**
 * Convert building-footprint GeoJSON to TopoJSON and emit a discovery manifest.
 *
 * Input : public/data/buildings_<region>.geojson  (scripts/fetch_helsinki_buildings.py)
 *         public/data/canopy_<region>.geojson     (scripts/fetch_hsy_canopy.py)
 * Output: public/data/{buildings,canopy}_<region>.topojson
 *         public/data/building_heights_<region>.json  one point per building, inside it, with its
 *           height, as flat [lon·1e6, lat·1e6, height·10, …]: what the profile page's Aurinko tab
 *           joins to the basemap's own footprints (a tenth of the shard's size)
 *         src/data/buildings_manifest.json
 *
 * Canopy is recorded as a SUB-ENTRY of its region rather than as a shard of its
 * own, because the two are not independently useful: a viewport with buildings
 * but no trees reads as a treeless city rather than as an edge of coverage, so
 * the runtime wants them paired or not at all.
 *
 * These footprints carry a MEASURED height per building and feed the /live/ shadow
 * layer. The manifest records each shard's bbox so the runtime can decide, without
 * fetching anything, whether a given viewport is covered by authoritative heights or
 * has to fall back to the live OpenStreetMap query — and can then say which one it
 * used. That decision has to be cheap and honest, which is why the bbox lives in a
 * tiny statically-imported manifest rather than being derived from the shard itself.
 *
 * Mirrors scripts/build_grid_data.mjs: same geo2topo invocation, same manifest-driven
 * discovery, so adding a city is dropping in a new GeoJSON and re-running.
 *
 * If no buildings GeoJSON exists, an empty manifest is written and the script exits
 * cleanly — the shadow layer then runs entirely on the OSM fallback.
 */
import { execSync } from 'node:child_process';
import { readdirSync, existsSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { resolve, basename } from 'node:path';

const rootDir = resolve(import.meta.dirname, '..');
const publicData = resolve(rootDir, 'public', 'data');
const manifestPath = resolve(rootDir, 'src', 'data', 'buildings_manifest.json');

// Quantization for geo2topo. 1e5 over a city-sized extent is centimetre-level —
// well below the 0.5 m simplification the fetcher already applied, so it costs no
// visible outline detail while letting TopoJSON delta-encode the coordinates.
const QUANTIZE = '1e5';

function bboxAndCount(geojson) {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  let count = 0;
  for (const feature of geojson.features ?? []) {
    const rings = feature.geometry?.coordinates ?? [];
    for (const ring of rings) {
      for (const [lon, lat] of ring) {
        if (lon < minLon) minLon = lon;
        if (lat < minLat) minLat = lat;
        if (lon > maxLon) maxLon = lon;
        if (lat > maxLat) maxLat = lat;
      }
    }
    count++;
  }
  return { bbox: [minLon, minLat, maxLon, maxLat], count };
}

const allFiles = existsSync(publicData) ? readdirSync(publicData) : [];
const files = allFiles.filter((f) => /^buildings_.*\.geojson$/.test(f)).sort();

/** Convert one GeoJSON to TopoJSON and report its extent, count and size. */
function convert(file, objectName) {
  const stem = basename(file, '.geojson');
  const geojsonPath = resolve(publicData, file);
  const topoPath = resolve(publicData, `${stem}.topojson`);
  console.log(`Converting ${file} → ${stem}.topojson`);
  execSync(
    `npx -p topojson-server geo2topo -q ${QUANTIZE} ${objectName}="${geojsonPath}" > "${topoPath}"`,
    { stdio: 'inherit' },
  );
  const geojson = JSON.parse(readFileSync(geojsonPath, 'utf-8'));
  const { bbox, count } = bboxAndCount(geojson);
  return { path: `data/${stem}.topojson`, bbox, count, bytes: statSync(topoPath).size };
}

/** The middle of the widest run inside a ring, at the height of its middle: always inside it. */
function pointInside(ring) {
  const ys = ring.map((p) => p[1]);
  const y = (Math.min(...ys) + Math.max(...ys)) / 2;
  const xs = [];
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
    if ((ay > y) !== (by > y)) xs.push(ax + ((bx - ax) * (y - ay)) / (by - ay));
  }
  xs.sort((a, b) => a - b);
  let best = null;
  for (let i = 0; i + 1 < xs.length; i += 2) if (!best || xs[i + 1] - xs[i] > best[1] - best[0]) best = [xs[i], xs[i + 1]];
  return best && [(best[0] + best[1]) / 2, y];
}

function writeHeights(file, regionId) {
  const { features } = JSON.parse(readFileSync(resolve(publicData, file), 'utf-8'));
  const flat = [];
  for (const f of features) {
    const p = f.properties.h > 0 && pointInside(f.geometry.coordinates[0]);
    if (p) flat.push(Math.round(p[0] * 1e6), Math.round(p[1] * 1e6), Math.round(f.properties.h * 10));
  }
  const path = `data/building_heights_${regionId}.json`;
  writeFileSync(resolve(rootDir, 'public', path), JSON.stringify(flat) + '\n');
  return path;
}

const manifest = {};
for (const file of files) {
  const regionId = basename(file, '.geojson').replace(/^buildings_/, '');

  const built = convert(file, 'buildings');
  manifest[regionId] = built;
  built.heights = writeHeights(file, regionId);
  console.log(`  ${built.count} buildings, ${(built.bytes / 1048576).toFixed(2)} MB topojson`);

  // Pair the region's canopy, when it has been fetched.
  const canopyFile = `canopy_${regionId}.geojson`;
  if (allFiles.includes(canopyFile)) {
    const canopy = convert(canopyFile, 'canopy');
    // The bbox is dropped: canopy is only ever loaded for a region whose building
    // shard already matched, so a second extent would be a second source of truth
    // that could silently disagree with the one the runtime actually tests.
    manifest[regionId].canopy = {
      path: canopy.path,
      count: canopy.count,
      bytes: canopy.bytes,
    };
    console.log(`  ${canopy.count} canopy polygons, ${(canopy.bytes / 1048576).toFixed(2)} MB topojson`);
  }
}

const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(manifestPath, JSON.stringify(sorted, null, 2) + '\n');
console.log(`Wrote ${manifestPath} (${Object.keys(sorted).length} shard(s)).`);
