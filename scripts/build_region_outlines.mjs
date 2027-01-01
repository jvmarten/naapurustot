#!/usr/bin/env node
/**
 * Combine every country's region outlines into src/data/region_outlines.topojson —
 * the one file the national view, the region tap test and the map's faint boundary
 * line read (metroAreas.ts, regionHit.ts, Map.tsx).
 *
 * Inputs, all already simplified by their own (network) build scripts:
 *   src/data/seutukunnat.topojson     Finland's 69 seutukunnat (build_seutukunta_boundaries.mjs)
 *   scripts/se/fa25_outlines.geojson  Sweden's 71 FA25 regions (scripts/se/build_se_geojson.py)
 *   scripts/no/region_outlines.geojson  Norway's 85 economic regions (scripts/no/build_no_geojson.py)
 *   scripts/nl/region_outlines.geojson  the Netherlands' 40 COROP regions (scripts/nl/build_nl_geojson.py)
 *   scripts/ie/region_outlines.geojson  Ireland's 26 counties (scripts/ie/build_ie_geojson.py)
 *   scripts/uk/region_outlines.geojson  the United Kingdom's 98 counties, council areas and districts (scripts/uk/build_uk_geojson.py)
 *   scripts/es/region_outlines.geojson  Spain's 50 provinces, Ceuta and Melilla (scripts/es/build_es_geojson.py)
 *   scripts/fr/region_outlines.geojson  metropolitan France's 96 departments (scripts/fr/build_fr_geojson.py)
 *
 * Every output feature carries `region`, the regions.ts id. Offline and deterministic,
 * so it runs inside build:data and the idempotency gate covers it.
 *
 * A second object, `countries`, holds each country as one shape (`region` is its id): its
 * regions merged along the arcs they share, so it adds no coordinates of its own.
 *
 * Usage: node scripts/build_region_outlines.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { feature, mergeArcs } from 'topojson-client';
import { topology } from 'topojson-server';
import { COUNTRY_IDS, regionCountry } from '../src/utils/countries.ts';

const rootDir = resolve(import.meta.dirname, '..');
const fiPath = resolve(rootDir, 'src', 'data', 'seutukunnat.topojson');
const outPath = resolve(rootDir, 'src', 'data', 'region_outlines.topojson');

const fiTopo = JSON.parse(readFileSync(fiPath, 'utf-8'));
const fiObject = Object.keys(fiTopo.objects)[0];
const fi = feature(fiTopo, fiTopo.objects[fiObject]).features.map((f) => ({
  type: 'Feature',
  properties: { region: f.properties.region },
  geometry: f.geometry,
}));
// A few of the simplified rings stop one point short of their start. Left open, their border
// does not match the neighbour's, and merging then leaves a line or an unfilled hole.
const closed = (ring) => (ring[0].join() === ring.at(-1).join() ? ring : [...ring, ring[0]]);
const read = (...path) => JSON.parse(readFileSync(resolve(rootDir, 'scripts', ...path), 'utf-8')).features.map((f) => ({
  ...f,
  geometry: {
    ...f.geometry,
    coordinates: f.geometry.type === 'Polygon' ? f.geometry.coordinates.map(closed) : f.geometry.coordinates.map((p) => p.map(closed)),
  },
}));
const se = read('se', 'fa25_outlines.geojson');
const no = read('no', 'region_outlines.geojson');
const nl = read('nl', 'region_outlines.geojson');
const ie = read('ie', 'region_outlines.geojson');
const uk = read('uk', 'region_outlines.geojson');
const es = read('es', 'region_outlines.geojson');
const fr = read('fr', 'region_outlines.geojson');

const regions = { type: 'FeatureCollection', features: [...fi, ...se, ...no, ...nl, ...ie, ...uk, ...es, ...fr] };
// 3e4 over the countries' extent is a ~70 m grid — finer than the outlines' own
// simplification and invisible at the zooms they draw at.
const topo = topology({ regions }, 3e4);
topo.objects.countries = {
  type: 'GeometryCollection',
  geometries: COUNTRY_IDS.map((id) => ({
    ...mergeArcs(topo, topo.objects.regions.geometries.filter((g) => regionCountry(g.properties.region) === id)),
    properties: { region: id },
  })),
};
writeFileSync(outPath, JSON.stringify(topo));
console.log(`region_outlines.topojson: ${fi.length} Finnish + ${se.length} Swedish + ${no.length} Norwegian + ${nl.length} Dutch + ${ie.length} Irish + ${uk.length} British + ${es.length} Spanish + ${fr.length} French regions, ${readFileSync(outPath).length} bytes`);
