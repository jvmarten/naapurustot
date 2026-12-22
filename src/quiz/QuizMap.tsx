/**
 * The quiz's little map: where the current question is.
 *
 * Its own lazy chunk (maplibre comes with it), so the question card paints before the
 * renderer has loaded. Zoomable with its +/− buttons, the wheel or a drag; on a touch
 * screen it takes two fingers (cooperative gestures), so a thumb scrolling past it to
 * the answer buttons scrolls the page and not the map. It re-frames itself on every
 * question. Areas are drawn
 * from quiz_shapes.json once the page has it; until then (or if it fails) a dot marks each.
 * Imports nothing at runtime from the rest of the quiz, so no shared chunk splits off.
 */
import React, { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Feature, FeatureCollection } from 'geojson';
import { basemapStyleUrl, addBasemapAttribution } from '../utils/basemap';
import type { ShapeTable } from './quizData';
import type { MapPoint } from './questions';

/** Decode one area's delta-encoded rings (scripts/build_quiz_data.mjs) into closed lon/lat rings. */
function decodeShape(rings: number[][]): [number, number][][] {
  return rings.map((enc) => {
    const ring: [number, number][] = [];
    let x = 0;
    let y = 0;
    for (let i = 0; i + 1 < enc.length; i += 2) {
      x += enc[i];
      y += enc[i + 1];
      ring.push([x / 1e4, y / 1e4]);
    }
    const [fx, fy] = ring[0];
    const [lx, ly] = ring[ring.length - 1];
    if (fx !== lx || fy !== ly) ring.push([fx, fy]);
    return ring;
  });
}

interface Props {
  points: MapPoint[];
  /** Area outlines, once quiz_shapes.json has landed; dots stand in until then. */
  shapes: ShapeTable | null;
  theme: 'dark' | 'light';
  /** Highlight the right answer's tag once the question is answered. */
  correctTag?: string;
  /** Frame a single area close up (an outline to recognise) rather than the region around it. */
  close?: boolean;
}

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };
const FINLAND: [number, number, number, number] = [19.5, 59.7, 31.6, 70.1];

function collections(points: MapPoint[], shapes: ShapeTable | null, correctTag?: string) {
  const polys: Feature[] = [];
  const dots: Feature[] = [];
  for (const p of points) {
    const props = { tag: p.tag ?? '', label: p.tag ? `${p.tag}` : '', right: correctTag !== undefined && p.tag === correctTag ? 1 : 0 };
    const rings = shapes?.[p.pno ?? p.region ?? ''];
    if (rings) {
      polys.push({
        type: 'Feature', properties: props,
        geometry: { type: 'MultiPolygon', coordinates: decodeShape(rings).map((r) => [r]) },
      });
    }
    dots.push({ type: 'Feature', properties: { ...props, shaped: rings ? 1 : 0 }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } });
  }
  return { polys: { type: 'FeatureCollection', features: polys } as FeatureCollection, dots: { type: 'FeatureCollection', features: dots } as FeatureCollection };
}

function boundsOf(points: MapPoint[], shapes: ShapeTable | null): [number, number, number, number] {
  const b: [number, number, number, number] = [180, 90, -180, -90];
  const add = (x: number, y: number) => {
    if (x < b[0]) b[0] = x;
    if (y < b[1]) b[1] = y;
    if (x > b[2]) b[2] = x;
    if (y > b[3]) b[3] = y;
  };
  for (const p of points) {
    add(p.lon, p.lat);
    const rings = shapes?.[p.pno ?? p.region ?? ''];
    if (rings) for (const r of decodeShape(rings)) for (const [x, y] of r) add(x, y);
  }
  return b;
}

const QuizMap: React.FC<Props> = ({ points, shapes, theme, correctTag, close }) => {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!box.current) return;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: box.current,
        style: basemapStyleUrl(theme),
        bounds: FINLAND,
        attributionControl: false,
        cooperativeGestures: window.matchMedia?.('(pointer: coarse)').matches ?? false,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        minZoom: 3,
        maxZoom: 15,
      });
      map.touchZoomRotate.disableRotation();
      map.keyboard.disable(); // 1–4 / A–D answer the question; the map must not take them
    } catch {
      setFailed(true);
      return;
    }
    addBasemapAttribution(map, maplibregl.AttributionControl, 'bottom-right');
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    const dark = theme === 'dark';
    map.on('load', () => {
      map.addSource('q-poly', { type: 'geojson', data: EMPTY });
      map.addSource('q-dot', { type: 'geojson', data: EMPTY });
      const accent = ['case', ['==', ['get', 'right'], 1], '#16a34a', '#0074c5'] as unknown as maplibregl.ExpressionSpecification;
      map.addLayer({ id: 'q-fill', type: 'fill', source: 'q-poly', paint: { 'fill-color': accent, 'fill-opacity': 0.22 } });
      map.addLayer({ id: 'q-line', type: 'line', source: 'q-poly', paint: { 'line-color': accent, 'line-width': 2.5 } });
      map.addLayer({
        id: 'q-dot', type: 'circle', source: 'q-dot',
        paint: {
          'circle-radius': ['case', ['==', ['get', 'tag'], ''], 7, 11],
          'circle-color': accent,
          'circle-stroke-color': dark ? '#0f172a' : '#ffffff',
          'circle-stroke-width': 2,
          'circle-opacity': ['case', ['all', ['==', ['get', 'shaped'], 1], ['==', ['get', 'tag'], '']], 0, 1],
          'circle-stroke-opacity': ['case', ['all', ['==', ['get', 'shaped'], 1], ['==', ['get', 'tag'], '']], 0, 1],
        },
      });
      map.addLayer({
        id: 'q-tag', type: 'symbol', source: 'q-dot', filter: ['!=', ['get', 'tag'], ''],
        layout: { 'text-field': ['get', 'label'], 'text-size': 13, 'text-font': ['Noto Sans Bold'], 'text-allow-overlap': true },
        paint: { 'text-color': '#ffffff' },
      });
      setReady(true);
    });
    map.on('error', () => { /* a missing tile is not a broken quiz */ });
    mapRef.current = map;
    return () => { setReady(false); mapRef.current = null; map.remove(); };
  }, [theme]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const { polys, dots } = collections(points, shapes, correctTag);
    (map.getSource('q-poly') as maplibregl.GeoJSONSource | undefined)?.setData(polys);
    (map.getSource('q-dot') as maplibregl.GeoJSONSource | undefined)?.setData(dots);
    if (!points.length) {
      map.fitBounds(FINLAND, { padding: 16, duration: 600 });
      return;
    }
    const b = boundsOf(points, shapes);
    // One area: frame the region around it, so the place reads as a place on the map of
    // Finland rather than as a shape floating in streets. Zooming in is the player's call.
    // A close frame stops short of the zoom where district names appear on the basemap.
    const single = points.length === 1;
    map.fitBounds(b, { padding: 48, maxZoom: single ? (close ? 10.5 : 9) : 12, duration: 900 });
  }, [points, shapes, correctTag, ready, close]);

  if (failed) return null;
  return <div ref={box} className="quiz-map h-full w-full" />;
};

export default QuizMap;
