/**
 * 2D / 3D view switch for the main map: a two-button control above the zoom buttons.
 *
 * 3D tilts the camera and extrudes the basemap's own OpenMapTiles `building` layer by
 * its `render_height` (OSM `height` / `building:levels`, the same tiles the base style
 * already fetches — no new data, no new request). 2D levels the camera and removes the
 * extrusions. The extrusion sits just below the first place label, i.e. above the
 * choropleth, so the buildings stand on the coloured ground rather than being painted over.
 *
 * The layer reads the base `openmaptiles` source, so `carryDataLayers` treats it as part
 * of the base style and drops it on a theme swap; `styledata` puts it back (a diffed
 * swap need not fire `style.load`).
 */
import type { IControl, Map as MaplibreMap } from 'maplibre-gl';
import { baseInsertBeforeId } from './basemap';

const ID = 'bld-3d';
const PITCH = 55;

export function buildingLayer(dark: boolean) {
  return {
    id: ID,
    type: 'fill-extrusion' as const,
    source: 'openmaptiles',
    'source-layer': 'building',
    minzoom: 14,
    filter: ['!', ['has', 'hide_3d']] as unknown as boolean,
    paint: {
      'fill-extrusion-color': dark ? '#3b4250' : '#e4e1dc',
      // Some OSM buildings carry no height at all; MapLibre then logs a type error per tile.
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0] as unknown as number,
      'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 0] as unknown as number,
      'fill-extrusion-opacity': 0.85,
    },
  };
}

export class View3dControl implements IControl {
  private map?: MaplibreMap;
  private el = document.createElement('div');
  private on = false;
  private isDark: () => boolean;
  constructor(isDark: () => boolean) { this.isDark = isDark; }

  onAdd(map: MaplibreMap): HTMLElement {
    this.map = map;
    this.el.className = 'maplibregl-ctrl maplibregl-ctrl-group view3d';
    for (const three of [false, true]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = three ? '3D' : '2D';
      b.onclick = () => this.set(three);
      this.el.appendChild(b);
    }
    map.on('styledata', this.sync);
    this.paint();
    return this.el;
  }

  onRemove(): void {
    this.map?.off('styledata', this.sync);
    this.el.remove();
  }

  private paint() {
    this.el.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String((i === 1) === this.on)));
  }

  /** Add or remove the extrusion layer to match the current mode. */
  private sync = () => {
    const m = this.map;
    if (!m) return;
    try {
      const has = !!m.getLayer(ID);
      if (this.on && !has && m.getSource('openmaptiles')) m.addLayer(buildingLayer(this.isDark()), baseInsertBeforeId(m));
      else if (!this.on && has) m.removeLayer(ID);
    } catch { /* style mid-swap: the next styledata retries */ }
  };

  set(three: boolean): void {
    const m = this.map;
    if (!m || three === this.on) return;
    this.on = three;
    this.paint();
    this.sync();
    m.easeTo(three ? { pitch: PITCH } : { pitch: 0, bearing: 0 });
  }
}
