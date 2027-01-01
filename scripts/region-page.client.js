/* global document, window, matchMedia, getComputedStyle */
/**
 * Inlined at the end of Finland's region pages (scripts/region-page.mjs). Everything here adds to
 * a page that is complete without it: the sections become tabs, the area list gets a filter, and
 * the drawn map is replaced by an interactive one once that has loaded. If it never does (no
 * WebGL, no network), the drawn map stays. Names, scores, colours and links are read off the
 * drawn map, so the two cannot disagree.
 */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const root = document.documentElement;
  const shell = $('.shell');
  const side = $('.side');

  // The sections as tabs; a link to one (#alueet) opens it.
  const tabs = $$('.tabs a');
  const panels = tabs.map((a) => $(a.getAttribute('href')));
  const open = (i) => {
    tabs.forEach((a, j) => { a.setAttribute('aria-selected', String(i === j)); a.tabIndex = i === j ? 0 : -1; });
    panels.forEach((p, j) => { p.hidden = i !== j; });
  };
  const openHash = () => open(Math.max(0, tabs.findIndex((a) => a.getAttribute('href') === window.location.hash)));
  $('.tabs').setAttribute('role', 'tablist');
  tabs.forEach((a, i) => {
    a.setAttribute('role', 'tab');
    a.setAttribute('aria-controls', panels[i].id);
    panels[i].setAttribute('role', 'tabpanel');
    panels[i].setAttribute('aria-labelledby', a.id);
    a.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault(); // no jump past the title
      open(i);
      window.history.replaceState(null, '', a.hash);
    });
    a.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step && e.key !== ' ') return;
      e.preventDefault();
      const to = tabs[(i + (step || 0) + tabs.length) % tabs.length];
      to.click();
      to.focus();
    });
  });
  window.addEventListener('hashchange', openHash);
  openHash();
  if (window.location.hash) { side.scrollTop = 0; window.scrollTo(0, 0); }

  // The area list's filter, by name or postal code.
  const filter = $('.filter');
  if (filter) {
    filter.hidden = false;
    const rows = $$('#alueet tbody tr').map((tr) => [tr, tr.cells[0].textContent.toLowerCase()]);
    filter.addEventListener('input', () => {
      const q = filter.value.trim().toLowerCase();
      for (const [tr, text] of rows) tr.hidden = !text.includes(q);
    });
  }

  // The language list closes on a click elsewhere or Escape.
  const langs = $('.langs');
  document.addEventListener('click', (e) => { if (!langs.contains(e.target)) langs.open = false; });
  langs.addEventListener('keydown', (e) => { if (e.key === 'Escape') { langs.open = false; $('summary', langs).focus(); } });

  let map;
  const fold = $('.fold');
  fold.hidden = false;
  fold.addEventListener('click', () => {
    const shut = shell.classList.toggle('folded');
    fold.setAttribute('aria-expanded', String(!shut));
    fold.setAttribute('aria-label', fold.dataset[shut ? 'show' : 'hide']);
    fold.textContent = shut ? '»' : '«';
    if (map) map.resize();
  });

  // What the drawn map says of each area.
  const box = $('#map');
  const areas = new Map($$('.area-map a').map((a) => [a.dataset.pno, {
    href: a.getAttribute('href'), title: a.getAttribute('xlink:title'), colour: getComputedStyle($('path', a)).fill, el: a,
  }]));

  // An area under the pointer in a list lights up on the map.
  let light = (pno) => { for (const [id, a] of areas) a.el.classList.toggle('on', id === pno); };
  side.addEventListener('mouseover', (e) => light(e.target.closest('[data-area]')?.dataset.area ?? ''));
  side.addEventListener('mouseleave', () => light(''));

  /** TopoJSON (quantized, delta-encoded) to GeoJSON, as much as the region files need. */
  function decode(topo) {
    const { scale: [kx, ky], translate: [dx, dy] } = topo.transform;
    const arcs = topo.arcs.map((arc) => {
      let x = 0, y = 0;
      return arc.map(([a, b]) => [(x += a) * kx + dx, (y += b) * ky + dy]);
    });
    const ring = (ids) => ids.flatMap((id, i) => {
      const line = id < 0 ? [...arcs[~id]].reverse() : arcs[id];
      return i ? line.slice(1) : line;
    });
    const { keys, cols } = topo.propertiesColumnar;
    const pnos = cols[keys.indexOf('pno')];
    const features = topo.objects.neighborhoods.geometries.map((g, i) => ({
      type: 'Feature',
      properties: { pno: pnos[i] },
      geometry: { type: g.type, coordinates: g.type === 'Polygon' ? g.arcs.map(ring) : g.arcs.map((p) => p.map(ring)) },
    }));
    return { type: 'FeatureCollection', features };
  }

  async function interactive() {
    const { lib, css, topo, light: lightStyle, dark: darkStyle, credit } = box.dataset;
    const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: css });
    const styled = new Promise((ok, no) => { link.onload = ok; link.onerror = no; });
    document.head.append(link);
    const [mod, data] = await Promise.all([
      import(lib),
      fetch(topo).then((r) => { if (!r.ok) throw new Error(`${r.status}`); return r.json(); }).then(decode),
      styled,
    ]);
    // The app's own chunk: one of its exports is the library, or a function that returns it.
    const gl = Object.values(mod).map((v) => (typeof v === 'function' ? v() : v)).find((v) => v?.Map);
    const dark = root.classList.contains('dark');
    const bounds = new gl.LngLatBounds();
    for (const f of data.features) for (const p of f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) for (const c of p[0]) bounds.extend(c);
    const m = new gl.Map({
      container: box,
      style: dark ? darkStyle : lightStyle,
      bounds,
      fitBoundsOptions: { padding: 40 },
      attributionControl: false,
      // On a phone one finger keeps scrolling the page past the map.
      cooperativeGestures: !matchMedia('(min-width: 768px)').matches,
      locale: {
        'CooperativeGesturesHandler.WindowsHelpText': box.dataset.coopWindows,
        'CooperativeGesturesHandler.MacHelpText': box.dataset.coopMac,
        'CooperativeGesturesHandler.MobileHelpText': box.dataset.coopMobile,
      },
    });
    const attribution = new gl.AttributionControl({ compact: true, customAttribution: credit });
    m.addControl(attribution, 'bottom-right');
    // Folds to its (i) after five seconds, as on the app's maps.
    setTimeout(() => $('.maplibregl-ctrl-attrib', box)?.classList.remove('maplibregl-compact-show'), 5000);
    m.addControl(new gl.NavigationControl(), 'bottom-right');
    m.on('load', () => {
      // Under the place names, over everything else.
      const layers = m.getStyle().layers;
      const before = (layers.find((l) => l.type === 'symbol' && l['source-layer'] === 'place') ?? layers.find((l) => l.type === 'symbol'))?.id;
      for (const f of data.features) f.properties.colour = areas.get(f.properties.pno)?.colour ?? '#8a94a3';
      m.addSource('areas', { type: 'geojson', data });
      m.addLayer({ id: 'fill', type: 'fill', source: 'areas', paint: { 'fill-color': ['get', 'colour'], 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 10, 0.6, 14, 0.25] } }, before);
      m.addLayer({ id: 'line', type: 'line', source: 'areas', paint: { 'line-color': dark ? '#020617' : '#fff', 'line-width': 1 } }, before);
      m.addLayer({ id: 'on', type: 'line', source: 'areas', filter: ['==', ['get', 'pno'], ''], paint: { 'line-color': dark ? '#fff' : '#0f172a', 'line-width': 3 } }, before);
      map = m;
      shell.classList.add('live');
      light = (pno) => m.setFilter('on', ['==', ['get', 'pno'], pno]);
      const tip = new gl.Popup({ closeButton: false, closeOnClick: false, offset: 14, className: 'tip' });
      let over = '';
      const hover = (pno) => {
        if (pno === over) return;
        over = pno;
        light(pno);
        m.getCanvas().style.cursor = pno ? 'pointer' : '';
        if (pno) tip.setText(areas.get(pno).title).addTo(m);
        else tip.remove();
      };
      const at = (e) => { const pno = e.features?.[0]?.properties.pno; return areas.has(pno) ? pno : ''; };
      m.on('mousemove', 'fill', (e) => { tip.setLngLat(e.lngLat); hover(at(e)); });
      m.on('mouseleave', 'fill', () => hover(''));
      m.on('click', 'fill', (e) => {
        const pno = at(e);
        if (!pno) return;
        if (e.originalEvent.metaKey || e.originalEvent.ctrlKey) window.open(areas.get(pno).href);
        else window.location.assign(areas.get(pno).href);
      });
    });
  }
  interactive().catch(() => { /* the drawn map stays */ });
})();
