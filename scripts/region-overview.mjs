/**
 * What a Finnish region page (/kaupunki/<id>/) says about the region itself: a map of its areas,
 * its figures beside Finland's and its rank, how much its areas differ, and its municipalities.
 * Pure: features and figures in, HTML out. prerender-hubs.mjs passes its own formatters in `h`;
 * region-page.mjs is the page around them.
 *
 * Measured values only, and nothing here is computed differently from the map: region figures
 * come from region_aggregates.json, municipality figures from computeMetroAverages, area scores
 * are quality_index as every other page prints it.
 */
import { computeMetroAverages } from '../src/utils/metrics.ts';

const pct = (v, lang, h) => `${h.fmtDec(v, lang, 1)} %`;
const signed = (v, lang, h) => `${v > 0 ? '+' : ''}${pct(v, lang, h)}`;
const euro = (v, lang, h) => `${h.fmtNum(Math.round(v), lang)} €`;
const perM2 = (v, lang, h) => `${euro(v, lang, h)}/m²`;

/** `spread`: also compared area by area. Never set it on an is_proxy metric (a municipality's
 *  figure copied to its areas): the difference between areas would be nobody's measurement. */
export const OVERVIEW_METRICS = [
  { property: 'quality_index', spread: true, fmt: (v, lang, h) => h.fmtDec(v, lang, 1),
    label: { fi: 'Laatuindeksi (0–100)', en: 'Quality index (0–100)', sv: 'Kvalitetsindex (0–100)' } },
  { property: 'hr_mtu', spread: true, fmt: euro,
    label: { fi: 'Mediaanitulo vuodessa', en: 'Median income per year', sv: 'Medianinkomst per år' } },
  { property: 'property_price_sqm', spread: true, fmt: perM2,
    label: { fi: 'Asuntojen neliöhinta', en: 'Home price per m²', sv: 'Bostadspris per m²' } },
  { property: 'rental_price_sqm', fmt: (v, lang, h) => `${h.fmtDec(v, lang, 2)} €/m²`,
    label: { fi: 'Vuokra kuukaudessa', en: 'Rent per month', sv: 'Hyra per månad' } },
  { property: 'unemployment_rate', spread: true, fmt: pct,
    label: { fi: 'Työttömyysaste', en: 'Unemployment rate', sv: 'Arbetslöshet' } },
  { property: 'higher_education_rate', spread: true, fmt: pct,
    label: { fi: 'Korkeakoulutetut', en: 'Higher education', sv: 'Högutbildade' } },
  { property: 'ownership_rate', spread: true, fmt: pct,
    label: { fi: 'Omistusasuminen', en: 'Home ownership', sv: 'Ägarboende' } },
  { property: 'elderly_ratio_pct', spread: true, fmt: pct,
    label: { fi: '65 vuotta täyttäneet', en: 'Aged 65 or over', sv: '65 år eller äldre' } },
  { property: 'crime_index', fmt: (v, lang, h) => h.fmtDec(v, lang, 1),
    label: { fi: 'Rikollisuusindeksi', en: 'Crime index', sv: 'Brottsindex' } },
  { property: 'transit_stop_density', spread: true, fmt: (v, lang, h) => h.fmtFineDensity(v, lang),
    label: { fi: 'Joukkoliikennepysäkkejä / km²', en: 'Public transport stops per km²', sv: 'Hållplatser per km²' } },
  { property: 'tree_canopy_pct', spread: true, fmt: pct,
    label: { fi: 'Puupeittävyys', en: 'Tree canopy', sv: 'Trädtäckning' } },
  // The years are fetch_population_projection.py's base and target year.
  { property: 'population_projection_pct', fmt: signed, signed: true,
    label: { fi: 'Väestöennuste 2024–2040', en: 'Population projection 2024–2040', sv: 'Befolkningsprognos 2024–2040' } },
];

export const OVERVIEW_TEXT = {
  fi: {
    mapHeading: 'Alueiden laatuindeksi kartalla',
    mapNote: 'Kussakin väriluokassa on viidesosa Suomen alueista. Valitse alue, niin sen profiili avautuu.',
    noScore: 'Ei pisteitä',
    keyHeading: 'Seutukunta lukuina',
    finland: 'Koko Suomi', rank: 'Sija',
    rankNote: (n) => `Sija 1 on suurin arvo, ei välttämättä paras. Vertailussa ovat ne Suomen ${n} seutukunnasta, joista luku on saatavilla.`,
    spreadHeading: 'Näin alueet eroavat toisistaan',
    colLowest: 'Pienin', colMedian: 'Keskimmäinen', colHighest: 'Suurin', measured: (n) => `${n} aluetta`,
    spreadNote: (n) => `Mukana ovat alueet, joilla on vähintään ${n} asukasta ja mitattu arvo.`,
    value: 'Vähintään seudun keskitasoa laatuindeksillä, edullisin neliöhinta',
    valueLink: 'Koko lista',
    muniHeading: 'Kunnat rinnakkain',
    colQuality: 'Laatuindeksi', colPrice: 'Neliöhinta',
    sources: 'Lähteet',
  },
  en: {
    mapHeading: 'Quality index by area',
    mapNote: "Each colour holds a fifth of Finland's areas. Select an area to open its profile.",
    noScore: 'No score',
    keyHeading: 'The sub-region in figures',
    finland: 'Finland', rank: 'Rank',
    rankNote: (n) => `Rank 1 is the highest value, not necessarily the best. The comparison covers those of Finland's ${n} sub-regions that have the figure.`,
    spreadHeading: 'How its areas differ',
    colLowest: 'Lowest', colMedian: 'Median', colHighest: 'Highest', measured: (n) => `${n} areas`,
    spreadNote: (n) => `Covers areas with at least ${n} residents and a measured value.`,
    value: 'Lowest price per m² among areas scoring at least the median here',
    valueLink: 'Full list',
    muniHeading: 'Municipalities side by side',
    colQuality: 'Quality index', colPrice: 'Price per m²',
    sources: 'Sources',
  },
  sv: {
    mapHeading: 'Kvalitetsindex per område',
    mapNote: 'Varje färg omfattar en femtedel av Finlands områden. Välj ett område för att öppna dess profil.',
    noScore: 'Inga poäng',
    keyHeading: 'Regionen i siffror',
    finland: 'Hela Finland', rank: 'Plats',
    rankNote: (n) => `Plats 1 är det högsta värdet, inte nödvändigtvis det bästa. Jämförelsen omfattar de av Finlands ${n} regioner som har siffran.`,
    spreadHeading: 'Så skiljer sig områdena åt',
    colLowest: 'Lägst', colMedian: 'Median', colHighest: 'Högst', measured: (n) => `${n} områden`,
    spreadNote: (n) => `Omfattar områden med minst ${n} invånare och ett uppmätt värde.`,
    value: 'Lägst pris per m² bland områden med minst regionens medianpoäng',
    valueLink: 'Hela listan',
    muniHeading: 'Kommunerna sida vid sida',
    colQuality: 'Kvalitetsindex', colPrice: 'Pris per m²',
    sources: 'Källor',
  },
};

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** The four cuts that split the country's area scores into fifths. */
export function scoreFifths(features) {
  const v = features.map((f) => f.properties.quality_index).filter(isNum).sort((a, b) => a - b);
  return [1, 2, 3, 4].map((i) => v[Math.floor((v.length * i) / 5)]);
}
const fifthOf = (v, cuts) => cuts.filter((c) => v >= c).length;
/** An area's colour class on the map and in the list. */
export const scoreClass = (v, cuts) => `q${isNum(v) ? ` q${fifthOf(v, cuts)}` : ''}`;

/** { rank, of } of `id` by a property, 1 = highest; equal values share a rank. */
export function rankOf(aggregates, id, property) {
  const own = aggregates[id]?.[property];
  if (!isNum(own)) return null;
  const all = Object.values(aggregates).map((r) => r[property]).filter(isNum);
  return { rank: 1 + all.filter((v) => v > own).length, of: all.length };
}

/** Lowest, median and highest area; null under `min` areas or when they are all alike. */
export function spreadOf(features, property, min = 3) {
  const s = features.filter((f) => isNum(f.properties[property]))
    .sort((a, b) => a.properties[property] - b.properties[property]);
  const n = s.length;
  if (n < min || s[0].properties[property] === s[n - 1].properties[property]) return null;
  const at = (i) => s[i].properties[property];
  return { low: s[0], high: s[n - 1], median: n % 2 ? at((n - 1) / 2) : (at(n / 2 - 1) + at(n / 2)) / 2, n };
}

/**
 * SVG path per feature on one whole-number grid `width` wide. Rounding to a shared grid (rather
 * than simplifying each outline) is what keeps neighbours' common border common.
 */
export function mapPaths(features, width = 900) {
  const polys = (f) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const f of features) for (const p of polys(f)) for (const [x, y] of p[0]) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const kx = Math.cos(((y0 + y1) / 2) * (Math.PI / 180));
  const scale = width / Math.max((x1 - x0) * kx, y1 - y0);
  const ring = (coords) => {
    const pts = [];
    for (const [x, y] of coords) {
      const p = [Math.round((x - x0) * kx * scale), Math.round((y1 - y) * scale)];
      const last = pts[pts.length - 1];
      if (!last || last[0] !== p[0] || last[1] !== p[1]) pts.push(p);
    }
    pts.pop(); // the closing point
    if (pts.length < 3) return '';
    let d = `M${pts[0].join(' ')}l`;
    for (let i = 1; i < pts.length; i++) d += `${i > 1 ? ' ' : ''}${pts[i][0] - pts[i - 1][0]} ${pts[i][1] - pts[i - 1][1]}`;
    return `${d}z`;
  };
  return {
    width: Math.ceil((x1 - x0) * kx * scale), height: Math.ceil((y1 - y0) * scale),
    paths: features.map((f) => polys(f).flatMap((p) => p.map(ring)).join('')),
  };
}

/** The region drawn as plain SVG, and the key to its colours. */
function areaMap(region, lang, h, cuts) {
  const T = OVERVIEW_TEXT[lang];
  const e = h.escapeHtml;
  const { width, height, paths } = mapPaths(region.features);
  const shapes = region.features.map((f, i) => {
    if (!paths[i]) return '';
    const q = f.properties.quality_index;
    // The tooltip as an attribute: an SVG <title> would trip assertHeadIntegrity's one-title rule.
    const title = `${h.areaName(f, lang)} (${f.properties.pno}): ${isNum(q) ? h.fmtDec(q, lang, 1) : T.noScore}`;
    return `<a href="${e(h.areaHref(f, lang))}" data-pno="${e(f.properties.pno)}" xlink:title="${e(title)}" tabindex="-1"><path class="${scoreClass(q, cuts)}" d="${paths[i]}"/></a>`;
  }).join('\n');
  const c = cuts.map((v) => h.fmtDec(v, lang, 1));
  const items = [`< ${c[0]}`, `${c[0]}–${c[1]}`, `${c[1]}–${c[2]}`, `${c[2]}–${c[3]}`, `≥ ${c[3]}`].map((l, i) => [`q q${i}`, l]);
  if (region.features.some((f) => !isNum(f.properties.quality_index))) items.push(['q', T.noScore]);
  // Hidden from assistive technology and the tab order: the list of areas has every link.
  return {
    map: `<svg class="area-map" viewBox="-2 -2 ${width + 4} ${height + 4}" aria-hidden="true">
${shapes}
</svg>`,
    legend: `<h2>${e(T.mapHeading)}</h2>
<div class="legend">${items.map(([cls, l]) => `<span><svg viewBox="0 0 9 9" aria-hidden="true"><path class="${cls}" d="M0 0h9v9H0z"/></svg>${e(l)}</span>`).join('')}</div>
<p class="note">${e(T.mapNote)}</p>`,
  };
}

/** The region's bar and Finland's under each figure, and the region's rank beside its name. */
function keyFigures(region, lang, h, { aggregates, national, registry }) {
  const T = OVERVIEW_TEXT[lang];
  const e = h.escapeHtml;
  const own = aggregates[region.id] ?? {};
  const shown = OVERVIEW_METRICS.filter((m) => isNum(own[m.property]));
  const figure = (m) => {
    const { rank, of } = rankOf(aggregates, region.id, m.property);
    const v = own[m.property], fi = national[m.property];
    const max = Math.max(v, isNum(fi) ? fi : 0);
    const row = (name, x, cls) => (isNum(x)
      ? `<div class="row${cls}"><span>${e(name)}</span>${m.signed || !(max > 0) ? '' : `<span class="bar"><i style="width:${((100 * x) / max).toFixed(1)}%"></i></span>`}<span>${e(m.fmt(x, lang, h))}</span></div>`
      : '');
    return `<div class="fig"><p>${e(m.label[lang])} <span>${e(T.rank)} ${rank} / ${of}</span></p>${row(h.regionName(region.id, lang), v, ' own')}${row(T.finland, fi, '')}</div>`;
  };
  const sources = [...new Set(shown.map((m) => registry[m.property]).filter(Boolean).map((r) => `${r.source} ${r.vintage}`))];
  return `<h2>${e(T.keyHeading)}</h2>
<div class="figs">
${shown.map(figure).join('\n')}
</div>
<p class="note">${e(T.rankNote(Object.keys(aggregates).length))} ${e(T.sources)}: ${e(sources.join('; '))}.</p>`;
}

function areaSpread(region, lang, h, { minPopulation, value }) {
  const T = OVERVIEW_TEXT[lang];
  const e = h.escapeHtml;
  const pool = region.features.filter((f) => isNum(f.properties.he_vakiy) && f.properties.he_vakiy >= minPopulation);
  const link = (f) => `<a href="${e(h.areaHref(f, lang))}" data-area="${e(f.properties.pno)}">${e(h.areaName(f, lang))}</a>`;
  const rows = OVERVIEW_METRICS.filter((m) => m.spread).flatMap((m) => {
    const s = spreadOf(pool, m.property);
    if (!s) return [];
    const lo = s.low.properties[m.property], hi = s.high.properties[m.property];
    const end = (name, v, f) => `<div><small>${e(name)}</small><b>${e(m.fmt(v, lang, h))}</b>${f ? link(f) : ''}</div>`;
    return [`<div class="fig"><p>${e(m.label[lang])} <span>${e(T.measured(s.n))}</span></p>
<div class="range"><i style="left:${((100 * (s.median - lo)) / (hi - lo)).toFixed(1)}%"></i></div>
<div class="ends">${end(T.colLowest, lo, s.low)}${end(T.colMedian, s.median)}${end(T.colHighest, hi, s.high)}</div></div>`];
  });
  if (!rows.length) return '';
  const cheap = value ? `
<p>${e(T.value)}: ${value.features.map((f) => `${link(f)} (${e(perM2(f.properties.property_price_sqm, lang, h))})`).join(', ')}. <a href="${e(value.href(lang))}">${e(T.valueLink)} →</a></p>` : '';
  return `<h2>${e(T.spreadHeading)}</h2>
<div class="figs">
${rows.join('\n')}
</div>
<p class="note">${e(T.spreadNote(h.fmtNum(minPopulation, lang)))}</p>${cheap}`;
}

/** Every municipality of the region with a page of its own; nothing for a region of one. */
export function municipalityList(munis, lang, h) {
  if (!munis?.length) return '';
  const T = OVERVIEW_TEXT[lang];
  const e = h.escapeHtml;
  const by = Object.fromEntries(OVERVIEW_METRICS.map((m) => [m.property, m]));
  const figures = [['quality_index', T.colQuality], ['hr_mtu', h.text[lang].colIncome], ['property_price_sqm', T.colPrice], ['unemployment_rate', by.unemployment_rate.label[lang]]];
  const rows = [...munis].sort((a, b) => b.totalPop - a.totalPop).map((m) => {
    const avg = computeMetroAverages(m.features);
    // computeMetroAverages answers 0 where no area has the figure.
    const value = (p) => (m.features.some((f) => isNum(f.properties[p])) && isNum(avg[p]) ? e(by[p].fmt(avg[p], lang, h)) : '—');
    return `<li><p><a href="${e(h.muniHref(m, lang))}">${e(h.muniName(m.name, lang))}</a><span>${e(h.text[lang].colPopulation)} ${h.fmtNum(m.totalPop, lang)}</span></p>
<dl>${figures.map(([p, label]) => `<div><dt>${e(label)}</dt><dd>${value(p)}</dd></div>`).join('')}</dl></li>`;
  });
  return `<h2>${e(T.muniHeading)}</h2>
<ul class="munis">
${rows.join('\n')}
</ul>`;
}

/** The overview's parts: the drawn map and its key, the cards, the municipalities. */
export function buildRegionOverview(region, lang, h, ctx) {
  return {
    ...areaMap(region, lang, h, ctx.cuts),
    overview: [keyFigures(region, lang, h, ctx), areaSpread(region, lang, h, ctx)].filter(Boolean),
    municipalities: municipalityList(ctx.municipalities, lang, h),
  };
}
