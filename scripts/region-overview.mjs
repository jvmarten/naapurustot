/**
 * What a Finnish region page (/kaupunki/<id>/) says about the region itself: a map of its areas,
 * its figures beside Finland's and its rank, how much its areas differ, and its municipalities.
 * Pure: features and figures in, HTML out. prerender-hubs.mjs passes its own formatters in `h`.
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
  { property: 'population_projection_pct', fmt: signed,
    label: { fi: 'Väestöennuste 2024–2040', en: 'Population projection 2024–2040', sv: 'Befolkningsprognos 2024–2040' } },
];

export const OVERVIEW_TEXT = {
  fi: {
    mapHeading: 'Alueiden laatuindeksi kartalla',
    mapNote: 'Kussakin väriluokassa on viidesosa Suomen alueista. Valitse alue, niin sen profiili avautuu.',
    noScore: 'Ei pisteitä',
    keyHeading: 'Seutukunta lukuina',
    colFigure: 'Mittari', colFinland: 'Koko Suomi', colRank: 'Sija',
    rankNote: (n) => `Sija 1 on suurin arvo, ei välttämättä paras. Vertailussa ovat ne Suomen ${n} seutukunnasta, joista luku on saatavilla.`,
    spreadHeading: 'Näin alueet eroavat toisistaan',
    colLowest: 'Pienin', colMedian: 'Keskimmäinen', colHighest: 'Suurin', colMeasured: 'Alueita',
    spreadNote: (n) => `Mukana ovat alueet, joilla on vähintään ${n} asukasta ja mitattu arvo. Alueita-sarake kertoo niiden määrän.`,
    value: 'Vähintään seudun keskitasoa laatuindeksillä, edullisin neliöhinta',
    valueLink: 'Koko lista',
    muniHeading: 'Kunnat rinnakkain', colMuni: 'Kunta',
    colQuality: 'Laatuindeksi', colPrice: 'Neliöhinta',
    sources: 'Lähteet',
  },
  en: {
    mapHeading: 'Quality index by area',
    mapNote: "Each colour holds a fifth of Finland's areas. Select an area to open its profile.",
    noScore: 'No score',
    keyHeading: 'The sub-region in figures',
    colFigure: 'Figure', colFinland: 'Finland', colRank: 'Rank',
    rankNote: (n) => `Rank 1 is the highest value, not necessarily the best. The comparison covers those of Finland's ${n} sub-regions that have the figure.`,
    spreadHeading: 'How its areas differ',
    colLowest: 'Lowest', colMedian: 'Median', colHighest: 'Highest', colMeasured: 'Areas',
    spreadNote: (n) => `Covers areas with at least ${n} residents and a measured value. The Areas column gives their number.`,
    value: 'Lowest price per m² among areas scoring at least the median here',
    valueLink: 'Full list',
    muniHeading: 'Municipalities side by side', colMuni: 'Municipality',
    colQuality: 'Quality index', colPrice: 'Price per m²',
    sources: 'Sources',
  },
  sv: {
    mapHeading: 'Kvalitetsindex per område',
    mapNote: 'Varje färg omfattar en femtedel av Finlands områden. Välj ett område för att öppna dess profil.',
    noScore: 'Inga poäng',
    keyHeading: 'Regionen i siffror',
    colFigure: 'Mätare', colFinland: 'Hela Finland', colRank: 'Plats',
    rankNote: (n) => `Plats 1 är det högsta värdet, inte nödvändigtvis det bästa. Jämförelsen omfattar de av Finlands ${n} regioner som har siffran.`,
    spreadHeading: 'Så skiljer sig områdena åt',
    colLowest: 'Lägst', colMedian: 'Median', colHighest: 'Högst', colMeasured: 'Områden',
    spreadNote: (n) => `Omfattar områden med minst ${n} invånare och ett uppmätt värde. Kolumnen Områden anger antalet.`,
    value: 'Lägst pris per m² bland områden med minst regionens medianpoäng',
    valueLink: 'Hela listan',
    muniHeading: 'Kommunerna sida vid sida', colMuni: 'Kommun',
    colQuality: 'Kvalitetsindex', colPrice: 'Pris per m²',
    sources: 'Källor',
  },
};

export const OVERVIEW_STYLE = `
.scroll{overflow-x:auto}
.scroll td.num{white-space:nowrap}
.scroll td small{white-space:normal}
@media (max-width:600px){.scroll table{font-size:.8rem}.scroll th,.scroll td{padding:.45rem .3rem}.scroll thead th{font-size:.72rem;letter-spacing:0;text-transform:none}
.scroll tr>:first-child{position:sticky;left:0;background:#f5f6f8;max-width:7.5rem;hyphens:auto;overflow-wrap:break-word}}
.area-map{margin:0 0 1rem}
.area-map svg{display:block;width:100%;height:auto;max-height:640px}
.area-map path{stroke:#fff;stroke-width:1;stroke-linejoin:round}
.area-map a:hover path{stroke:#1a2230;stroke-width:3}
.area-map .q{fill:#8a94a3}
.area-map .q0{fill:#dc2626}.area-map .q1{fill:#f59e0b}.area-map .q2{fill:#fde047}.area-map .q3{fill:#84cc16}.area-map .q4{fill:#15803d}
.legend{display:flex;flex-wrap:wrap;gap:.25rem 1rem;margin:.6rem 0;font-size:.85rem}
.legend svg{display:inline-block;width:.9rem;height:.9rem;margin-right:.35rem;vertical-align:-.1rem}
td small{display:block;color:#5a6577}
@media (prefers-color-scheme:dark) and (max-width:600px){.scroll tr>:first-child{background:#0f1318}}
@media (prefers-color-scheme:dark){.area-map path{stroke:#0f1318}.area-map a:hover path{stroke:#fff}td small{color:#9aa4b2}}`;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** The four cuts that split the country's area scores into fifths. */
export function scoreFifths(features) {
  const v = features.map((f) => f.properties.quality_index).filter(isNum).sort((a, b) => a - b);
  return [1, 2, 3, 4].map((i) => v[Math.floor((v.length * i) / 5)]);
}
const fifthOf = (v, cuts) => cuts.filter((c) => v >= c).length;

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

function areaMap(region, lang, h, cuts) {
  const T = OVERVIEW_TEXT[lang];
  const { width, height, paths } = mapPaths(region.features);
  const shapes = region.features.map((f, i) => {
    if (!paths[i]) return '';
    const q = f.properties.quality_index;
    // The tooltip as an attribute: an SVG <title> would trip assertHeadIntegrity's one-title rule.
    const title = `${h.areaName(f, lang)} (${f.properties.pno}): ${isNum(q) ? h.fmtDec(q, lang, 1) : T.noScore}`;
    return `<a href="${h.escapeHtml(h.areaHref(f, lang))}" xlink:title="${h.escapeHtml(title)}" tabindex="-1"><path class="q${isNum(q) ? ` q${fifthOf(q, cuts)}` : ''}" d="${paths[i]}"/></a>`;
  }).join('\n');
  const c = cuts.map((v) => h.fmtDec(v, lang, 1));
  const items = [`< ${c[0]}`, `${c[0]}–${c[1]}`, `${c[1]}–${c[2]}`, `${c[2]}–${c[3]}`, `≥ ${c[3]}`].map((l, i) => [`q q${i}`, l]);
  if (region.features.some((f) => !isNum(f.properties.quality_index))) items.push(['q', T.noScore]);
  const legend = items.map(([cls, l]) => `<span><svg viewBox="0 0 9 9" aria-hidden="true"><path class="${cls}" d="M0 0h9v9H0z"/></svg>${h.escapeHtml(l)}</span>`).join('');
  // Hidden from assistive technology and the tab order: the table of areas below has every link.
  return `      <h2>${h.escapeHtml(T.mapHeading)}</h2>
      <figure class="area-map">
<svg viewBox="-2 -2 ${width + 4} ${height + 4}" aria-hidden="true">
${shapes}
</svg>
      <div class="legend">${legend}</div>
      <figcaption class="muted">${h.escapeHtml(T.mapNote)}</figcaption>
      </figure>`;
}

const table = (head, rows) => `      <div class="scroll"><table>
        <thead><tr>${head}</tr></thead>
        <tbody>
${rows.join('\n')}
        </tbody>
      </table></div>`;
const num = (html) => `<td class="num">${html}</td>`;

function keyFigures(region, lang, h, { aggregates, national, registry }) {
  const T = OVERVIEW_TEXT[lang];
  const e = h.escapeHtml;
  const shown = OVERVIEW_METRICS.filter((m) => isNum(aggregates[region.id]?.[m.property]));
  const rows = shown.map((m) => {
    const { rank, of } = rankOf(aggregates, region.id, m.property);
    const fi = national[m.property];
    return `        <tr><td>${e(m.label[lang])}</td>${num(e(m.fmt(aggregates[region.id][m.property], lang, h)))}${num(isNum(fi) ? e(m.fmt(fi, lang, h)) : '—')}${num(`${rank} / ${of}`)}</tr>`;
  });
  const sources = [...new Set(shown.map((m) => registry[m.property]).filter(Boolean).map((r) => `${r.source} ${r.vintage}`))];
  return `      <h2>${e(T.keyHeading)}</h2>
${table(`<th scope="col">${e(T.colFigure)}</th><th scope="col" class="num">${e(h.regionName(region.id, lang))}</th><th scope="col" class="num">${e(T.colFinland)}</th><th scope="col" class="num">${e(T.colRank)}</th>`, rows)}
      <p class="note">${e(T.rankNote(Object.keys(aggregates).length))} ${e(T.sources)}: ${e(sources.join('; '))}.</p>`;
}

function areaSpread(region, lang, h, { minPopulation, value }) {
  const T = OVERVIEW_TEXT[lang];
  const e = h.escapeHtml;
  const pool = region.features.filter((f) => isNum(f.properties.he_vakiy) && f.properties.he_vakiy >= minPopulation);
  const link = (f) => `<a href="${e(h.areaHref(f, lang))}">${e(h.areaName(f, lang))}</a>`;
  const rows = OVERVIEW_METRICS.filter((m) => m.spread).flatMap((m) => {
    const s = spreadOf(pool, m.property);
    if (!s) return [];
    const end = (f) => num(`${e(m.fmt(f.properties[m.property], lang, h))}<small>${link(f)}</small>`);
    return [`        <tr><td>${e(m.label[lang])}</td>${end(s.low)}${num(e(m.fmt(s.median, lang, h)))}${end(s.high)}${num(s.n)}</tr>`];
  });
  if (!rows.length) return '';
  const cheap = value ? `
      <p>${e(T.value)}: ${value.features.map((f) => `${link(f)} (${e(perM2(f.properties.property_price_sqm, lang, h))})`).join(', ')}. <a href="${e(value.href(lang))}">${e(T.valueLink)} →</a></p>` : '';
  return `      <h2>${e(T.spreadHeading)}</h2>
${table(`<th scope="col">${e(T.colFigure)}</th>${[T.colLowest, T.colMedian, T.colHighest, T.colMeasured].map((c) => `<th scope="col" class="num">${e(c)}</th>`).join('')}`, rows)}
      <p class="note">${e(T.spreadNote(h.fmtNum(minPopulation, lang)))}</p>${cheap}`;
}

/** Every municipality of the region with a page of its own; nothing for a region of one. */
export function municipalityTable(munis, lang, h) {
  if (!munis?.length) return '';
  const T = OVERVIEW_TEXT[lang];
  const e = h.escapeHtml;
  const by = Object.fromEntries(OVERVIEW_METRICS.map((m) => [m.property, m]));
  const cols = ['quality_index', 'hr_mtu', 'property_price_sqm', 'unemployment_rate'];
  const rows = [...munis].sort((a, b) => b.totalPop - a.totalPop).map((m) => {
    const avg = computeMetroAverages(m.features);
    // computeMetroAverages answers 0 where no area has the figure.
    const cell = (p) => num(m.features.some((f) => isNum(f.properties[p])) && isNum(avg[p]) ? e(by[p].fmt(avg[p], lang, h)) : '—');
    return `        <tr><td><a href="${e(h.muniHref(m, lang))}">${e(h.muniName(m.name, lang))}</a></td>${num(h.fmtNum(m.totalPop, lang))}${cols.map(cell).join('')}</tr>`;
  });
  const head = [h.text[lang].colPopulation, T.colQuality, h.text[lang].colIncome, T.colPrice, by.unemployment_rate.label[lang]];
  return `      <h2>${e(T.muniHeading)}</h2>
${table(`<th scope="col">${e(T.colMuni)}</th>${head.map((c) => `<th scope="col" class="num">${e(c)}</th>`).join('')}`, rows)}`;
}

/** The overview: map, key figures, spread, municipalities. */
export function buildRegionOverview(region, lang, h, ctx) {
  return [
    region.features.length > 1 && areaMap(region, lang, h, ctx.cuts),
    keyFigures(region, lang, h, ctx),
    areaSpread(region, lang, h, ctx),
    municipalityTable(ctx.municipalities, lang, h),
  ].filter(Boolean).join('\n');
}
