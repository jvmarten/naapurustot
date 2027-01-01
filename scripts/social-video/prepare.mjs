// Gathers what the scene needs into scripts/cache/social-video/<topic>/ (network: map tiles, three.js).
//   node prepare.mjs <topic>             write topic.js, areas.js, buildings.js and the libraries
//   node prepare.mjs --rank <property>   print the top 12 of a measured property (--asc for the lowest)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';

const KIT = import.meta.dirname, ROOT = path.join(KIT, '../..');
const features = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/metro_neighborhoods.geojson'), 'utf8')).features;

function ranking(property, order) {
  if (property.endsWith('_est')) throw new Error('estimates are never ranked');
  const sign = order === 'asc' ? 1 : -1;
  return features.filter((f) => typeof f.properties[property] === 'number')
    .sort((a, b) => sign * (a.properties[property] - b.properties[property]));
}

const args = process.argv.slice(2);
if (args[0] === '--rank') {
  const property = args[1];
  for (const [i, f] of ranking(property, args.includes('--asc') ? 'asc' : 'desc').slice(0, 12).entries()) {
    const p = f.properties;
    console.log(`${i + 1}. ${p.pno} ${p.nimi} ${p[property]} (residents ${p.he_vakiy})`);
  }
  process.exit(0);
}

const name = args[0];
if (!name) throw new Error('usage: node prepare.mjs <topic>');
const topic = JSON.parse(fs.readFileSync(path.join(KIT, 'topics', `${name}.json`), 'utf8'));
const OUT = path.join(ROOT, 'scripts/cache/social-video', name);
fs.mkdirSync(path.join(OUT, 'tiles'), { recursive: true });

// The topic names nine areas in order; the repo's data decides whether that order is true.
const top = ranking(topic.property, topic.order);
const areas = topic.areas.map(({ pno, name: shown }, i) => {
  if (top[i].properties.pno !== pno) throw new Error(`rank ${i + 1} is ${top[i].properties.pno} ${top[i].properties.nimi} in the data, not ${pno}`);
  return { type: 'Feature', geometry: top[i].geometry, properties: { rank: i + 1, name: shown, value: top[i].properties[topic.property], pno } };
});
if (areas.length !== 9) throw new Error('a topic needs nine areas');
fs.writeFileSync(path.join(OUT, 'topic.js'), `window.TOPIC=${JSON.stringify(topic)}`);
fs.writeFileSync(path.join(OUT, 'areas.js'), `window.AREAS=${JSON.stringify({ type: 'FeatureCollection', features: areas })}`);

for (const f of ['maplibre-gl.js', 'maplibre-gl.css']) fs.copyFileSync(path.join(ROOT, 'node_modules/maplibre-gl/dist', f), path.join(OUT, f));
if (!fs.existsSync(path.join(OUT, 'three.module.js'))) {
  execFileSync('npm', ['pack', 'three@0.170.0', '--silent'], { cwd: OUT });
  execFileSync('tar', ['xzf', 'three-0.170.0.tgz', '--strip-components=2', 'package/build/three.module.min.js'], { cwd: OUT });
  fs.renameSync(path.join(OUT, 'three.module.min.js'), path.join(OUT, 'three.module.js'));
  fs.rmSync(path.join(OUT, 'three-0.170.0.tgz'));
}

// Buildings: the basemap's own, from its zoom 14 tiles, grouped by the area they stand in (0 = none).
const Z = 14, n = 2 ** Z;
const tileX = (lon) => Math.floor(((lon + 180) / 360) * n);
const tileY = (lat) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n); };
const polygons = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
function inRing(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i], [d, e] = ring[j];
    if (b > p[1] !== e > p[1] && p[0] < ((d - a) * (p[1] - b)) / (e - b) + a) inside = !inside;
  }
  return inside;
}
const rankAt = (p) => areas.find((f) => polygons(f.geometry).some(([outer, ...holes]) => inRing(p, outer) && !holes.some((h) => inRing(p, h))))?.properties.rank ?? 0;

const [west, south, east, north] = topic.buildingsBox;
const tiles = [];
for (let x = tileX(west); x <= tileX(east); x++) for (let y = tileY(north); y <= tileY(south); y++) tiles.push([x, y]);
if (tiles.length > 400) throw new Error(`${tiles.length} tiles: make buildingsBox smaller`);
const template = (await (await fetch('https://tiles.openfreemap.org/planet')).json()).tiles[0];
const buffers = new Map();
const queue = tiles.slice();
await Promise.all(Array.from({ length: 8 }, async () => {
  for (let t = queue.pop(); t; t = queue.pop()) {
    const [x, y] = t, cached = path.join(OUT, 'tiles', `${x}_${y}`);
    if (!fs.existsSync(cached)) {
      const res = await fetch(template.replace('{z}', Z).replace('{x}', x).replace('{y}', y));
      if (!res.ok) throw new Error(`tile ${x}/${y}: HTTP ${res.status}`);
      fs.writeFileSync(cached, Buffer.from(await res.arrayBuffer()));
    }
    buffers.set(`${x}_${y}`, fs.readFileSync(cached));
  }
}));
const groups = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i, []]));
for (const [x, y] of tiles) {
  let b = buffers.get(`${x}_${y}`);
  if (!b.length) continue;
  if (b[0] === 0x1f) b = zlib.gunzipSync(b);
  const layer = new VectorTile(new Pbf(b)).layers.building;
  for (let i = 0; i < (layer?.length ?? 0); i++) {
    const f = layer.feature(i), p = f.properties;
    if (p.hide_3d) continue;
    for (const poly of polygons(f.toGeoJSON(x, y, Z).geometry)) {
      const ring = poly[0], centre = [0, 1].map((c) => ring.reduce((a, v) => a + v[c], 0) / ring.length);
      groups[rankAt(centre)].push({
        type: 'Feature',
        properties: { h: p.render_height || 5, b: p.render_min_height || 0 },
        geometry: { type: 'Polygon', coordinates: poly.map((r) => r.map((v) => v.map((c) => +c.toFixed(6)))) },
      });
    }
  }
}
fs.writeFileSync(path.join(OUT, 'buildings.js'), `window.BLD=${JSON.stringify(groups)}`);
console.log(tiles.length, 'tiles, buildings by rank:', Object.entries(groups).map(([k, v]) => `${k}:${v.length}`).join(' '));
