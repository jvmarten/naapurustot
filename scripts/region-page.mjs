/**
 * The frame of Finland's region pages (/kaupunki/<id>/): the area profile's look on a static
 * page. A slim header, a sidebar of cards under tabs, and a map that fills the rest of the view.
 * Colours, type and card shapes are NeighborhoodProfilePage's and AreaExplorer's (Tailwind's
 * brand / surface palette); change them together. What the cards say is region-overview.mjs.
 *
 * Without JavaScript the page is whole: every section one after another beside a drawn map.
 * region-page.client.js, inlined, turns the sections into tabs and the map into a real one.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLIENT = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'region-page.client.js'), 'utf-8')
  .replace(/^\/\*[\s\S]*?\*\/\n\/\*\*[\s\S]*?\*\/\n/, '');
if (CLIENT.includes('</script')) throw new Error('region-page.client.js must not close its own <script>');

export const PAGE_TEXT = {
  fi: {
    region: 'Seutukunta', tabs: { overview: 'Yleiskuva', areas: 'Alueet', munis: 'Kunnat', lists: 'Listat' },
    filter: 'Hae alueen nimellä tai postinumerolla', language: 'Kieli', hide: 'Piilota paneeli', show: 'Näytä paneeli', sections: 'Sivun osiot',
  },
  en: {
    region: 'Sub-region', tabs: { overview: 'Overview', areas: 'Areas', munis: 'Municipalities', lists: 'Lists' },
    filter: 'Search by area name or postal code', language: 'Language', hide: 'Hide panel', show: 'Show panel', sections: 'Sections',
  },
  sv: {
    region: 'Region', tabs: { overview: 'Översikt', areas: 'Områden', munis: 'Kommuner', lists: 'Listor' },
    filter: 'Sök på områdets namn eller postnummer', language: 'Språk', hide: 'Dölj panelen', show: 'Visa panelen', sections: 'Sidans delar',
  },
};
const LANGUAGES = { fi: 'Suomi', en: 'English', sv: 'Svenska' };
/** The sections' ids, the same in every language: region-page.client.js knows them. */
const IDS = { overview: 'yleiskuva', areas: 'alueet', munis: 'kunnat', lists: 'listat' };

export const PAGE_HEAD = `    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap" rel="stylesheet" media="print" onload="this.media='all'" />
    <script>
      try { var m = localStorage.getItem('naapurustot-theme'); } catch { /* storage blocked */ }
      if (m === 'dark' || (m !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)) document.documentElement.classList.add('dark');
    </script>
`;

export const PAGE_STYLE = `:root{color-scheme:light;--bg:#fff;--side:#f5f8fb;--card:#fff;--inset:#f1f5f9;--line:#e2e8f0;--text:#0f172a;--soft:#475569;--brand:#015da0;--link:#015da0;--bar:#0074c5;--bar2:#94a3b8;--track:#e2e8f0;--tabs:#e2e8f0;--tab:#fff;--edge:#fff;--on:#0f172a}
:root.dark{color-scheme:dark;--bg:#020617;--side:#0b1222;--card:#020617;--inset:#0f172a;--line:#1e293b;--text:#fff;--soft:#94a3b8;--brand:#7cc8fb;--link:#7cc8fb;--bar:#36adf6;--bar2:#64748b;--track:#1e293b;--tabs:#1e293b;--tab:#020617;--edge:#020617;--on:#fff}
*{box-sizing:border-box}
[hidden]{display:none!important}
html{-webkit-text-size-adjust:100%}
body{margin:0;font-family:Inter,system-ui,-apple-system,sans-serif;font-size:.875rem;line-height:1.5;color:var(--text);background:var(--bg)}
a{color:var(--link);text-decoration:none}
a:hover{text-decoration:underline}
:focus-visible{outline:2px solid var(--bar);outline-offset:2px}
h1,h2,.brand,.big{font-family:"Space Grotesk",system-ui,sans-serif;font-weight:700}
h1{font-size:2.25rem;line-height:1.1;margin:0;overflow-wrap:break-word;hyphens:auto}
h2{font-size:1.25rem;line-height:1.3;margin:0}
p{margin:0}
.top{display:flex;align-items:center;justify-content:space-between;gap:.75rem;padding:.5rem 1rem;border-bottom:1px solid var(--line)}
.brand{display:flex;align-items:center;gap:.5rem;font-size:1.25rem;color:var(--brand)}
.brand:hover{text-decoration:none}
.brand img{border-radius:.5rem}
.langs{position:relative;font-size:.75rem;font-weight:600}
.langs summary{display:flex;align-items:center;gap:.5rem;padding:.5rem .75rem;border:1px solid var(--line);border-radius:.5rem;color:var(--soft);cursor:pointer;list-style:none}
.langs summary::-webkit-details-marker{display:none}
.langs svg{width:1rem;height:1rem}
.langs ul{position:absolute;right:0;z-index:50;width:10rem;margin:.25rem 0 0;padding:.25rem 0;list-style:none;border:1px solid var(--line);border-radius:.5rem;background:var(--card);box-shadow:0 20px 40px -12px rgb(0 0 0/.3)}
.langs li a{display:flex;align-items:center;gap:.75rem;padding:.6rem .75rem;font-size:.875rem;font-weight:500;color:var(--text)}
.langs li a:hover{background:var(--inset);text-decoration:none}
.langs [aria-current]{font-weight:700;color:var(--brand)}
.langs img{width:1.25rem;height:.75rem;object-fit:cover;border-radius:2px}
.shell{display:flex;flex-direction:column;border-bottom:1px solid var(--line)}
.side{position:relative;min-width:0;padding:1rem;background:var(--side)}
.side,.panel{display:flex;flex-direction:column;gap:.75rem}
.tabs{display:flex;gap:.25rem;padding:.375rem;border-radius:1rem;background:var(--tabs)}
.tabs a{flex:1 1 auto;padding:.6rem .35rem;border-radius:.75rem;border-bottom:2px solid transparent;text-align:center;font-weight:700;color:var(--soft)}
.tabs a:hover{color:var(--text);text-decoration:none}
.tabs [aria-selected=true]{background:var(--tab);color:var(--text);border-color:var(--bar);box-shadow:0 1px 2px rgb(0 0 0/.08)}
.card{display:flex;flex-direction:column;gap:.75rem;padding:1.25rem;border:1px solid var(--line);border-radius:1rem;background:var(--card);box-shadow:0 1px 2px rgb(0 0 0/.05)}
.kicker{font-size:.75rem;font-weight:700;letter-spacing:.16em;text-transform:uppercase}
.soft,.note{color:var(--soft)}
.note{font-size:.72rem;line-height:1.45}
.cta{align-self:flex-start;padding:.55rem 1rem;border-radius:99px;background:#015da0;color:#fff;font-weight:600}
.cta:hover{background:#064f84;text-decoration:none}
.big{font-size:2.5rem;line-height:1}
.fig{display:flex;flex-direction:column;gap:.2rem}
.figs{display:flex;flex-direction:column;gap:1rem}
.fig>p{display:flex;justify-content:space-between;gap:.75rem;font-size:.8rem;font-weight:600}
.fig>p span{font-weight:400;font-size:.72rem;color:var(--soft);white-space:nowrap}
.row{display:grid;grid-template-columns:7rem 1fr 5.5rem;align-items:center;gap:.5rem;font-size:.75rem}
.row>:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--soft)}
.row>:last-child{grid-column:3;text-align:right;font-variant-numeric:tabular-nums}
.row.own>:last-child{font-weight:600}
.bar{height:.5rem;border-radius:99px;background:var(--track)}
.bar i{display:block;height:100%;border-radius:99px;background:var(--bar2)}
.own .bar i{background:var(--bar)}
.range{position:relative;height:.375rem;margin:.35rem .3rem;border-radius:99px;background:var(--track)}
.range i{position:absolute;top:50%;width:.75rem;height:.75rem;margin:-.375rem;border:2px solid var(--card);border-radius:50%;background:var(--bar)}
.ends{display:grid;grid-template-columns:1fr auto 1fr;gap:.5rem;font-size:.75rem}
.ends>*{min-width:0;overflow-wrap:break-word}
.ends>:nth-child(2){text-align:center}
.ends>:last-child{text-align:right}
.ends small,td small{display:block;font-size:.7rem;color:var(--soft)}
.ends b{font-weight:600;font-variant-numeric:tabular-nums}
.ends a{display:block}
.munis{display:flex;flex-direction:column;gap:.625rem;margin:0;padding:0;list-style:none}
.munis li{padding:.75rem .875rem;border-radius:.75rem;background:var(--inset)}
.munis p{display:flex;justify-content:space-between;align-items:baseline;gap:.5rem}
.munis p a{font-size:.95rem;font-weight:600}
.munis p span{font-size:.72rem;color:var(--soft)}
.munis dl{display:grid;grid-template-columns:repeat(4,auto);justify-content:space-between;gap:.5rem;margin:.5rem 0 0}
.munis dt{font-size:.68rem;color:var(--soft)}
.munis dd{margin:0;font-size:.8rem;font-weight:600;font-variant-numeric:tabular-nums}
.filter{width:100%;padding:.6rem .875rem;border:1px solid var(--line);border-radius:.75rem;background:var(--inset);color:var(--text);font:inherit;font-size:1rem}
table{width:100%;border-collapse:collapse;font-size:.78rem}
th,td{padding:.5rem .25rem;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th:first-child,td:first-child{padding-left:0;overflow-wrap:break-word;hyphens:auto}
th:last-child,td:last-child{padding-right:0}
thead th{font-size:.68rem;font-weight:600;color:var(--soft);vertical-align:bottom}
.num{text-align:right;font-variant-numeric:tabular-nums}
td.num{white-space:nowrap}
tbody tr:hover{background:var(--inset)}
td a{font-weight:600}
.links{display:flex;flex-wrap:wrap;gap:.5rem}
.links a{padding:.35rem .75rem;border:1px solid var(--line);border-radius:99px;font-size:.78rem;font-weight:500;color:var(--text)}
.links a:hover{background:var(--inset);text-decoration:none}
.cite p{overflow-wrap:anywhere}
.stage{position:relative;order:-1;min-width:0;background:var(--inset)}
.view{position:relative;height:55vh}
#map{position:absolute;inset:0;visibility:hidden}
.live #map{visibility:visible}
.area-map{position:absolute;inset:1.5rem;display:block;width:calc(100% - 3rem);height:calc(100% - 3rem)}
.live .area-map{display:none}
.area-map path{stroke:var(--edge);stroke-width:1;stroke-linejoin:round}
.area-map a:hover path,.area-map .on path{stroke:var(--on);stroke-width:3}
.q{fill:#8a94a3}.q0{fill:#dc2626}.q1{fill:#f59e0b}.q2{fill:#fde047}.q3{fill:#84cc16}.q4{fill:#15803d}
.key{padding:.75rem 1rem;background:var(--card)}
.key h2{font-size:.9rem}
.legend{display:flex;flex-wrap:wrap;gap:.2rem .75rem;margin:.4rem 0;font-size:.75rem;font-variant-numeric:tabular-nums}
.legend svg{width:.75rem;height:.75rem;margin-right:.3rem;border-radius:3px;vertical-align:-.1rem}
.fold{display:none}
.tip{pointer-events:none}
.tip .maplibregl-popup-content{padding:.4rem .7rem;border-radius:.5rem;background:#0f172a;color:#fff;font:600 .78rem Inter,system-ui,sans-serif}
.tip .maplibregl-popup-tip{display:none}
.foot{padding:1.5rem 1rem;text-align:center;font-size:.75rem;color:var(--soft)}
.foot>*+*{margin-top:.6rem}
@media (max-width:479px){
.card{padding:1rem}
table{table-layout:fixed;font-size:.7rem}
th,td{padding:.5rem .1rem}
thead th{font-size:.62rem;hyphens:auto}
th:first-child{width:27%}
td small{font-size:.66rem}
}
@media (min-width:768px){
.top{height:4rem;padding:0 1.5rem}
.shell{display:grid;grid-template-columns:minmax(22rem,30rem) 1fr;height:calc(100dvh - 4rem);min-height:32rem}
.shell.folded{grid-template-columns:0 1fr}
.folded .side{visibility:hidden;padding:0}
.side{overflow-y:auto;padding:1.25rem;border-right:1px solid var(--line)}
.side>*{flex-shrink:0}
.stage{order:0}
.view{height:100%}
.area-map{inset:3rem;width:calc(100% - 6rem);height:calc(100% - 6rem)}
.key{position:absolute;left:1rem;bottom:1rem;z-index:2;max-width:21rem;border-radius:1rem;box-shadow:0 4px 16px rgb(0 0 0/.15)}
.fold{display:flex;position:absolute;left:0;top:1.5rem;z-index:3;width:2rem;height:4rem;align-items:center;justify-content:center;border:0;border-radius:0 .5rem .5rem 0;background:var(--card);color:var(--soft);font-size:1.1rem;box-shadow:0 1px 4px rgb(0 0 0/.2);cursor:pointer}
}`;

/** The built files the interactive map needs; throws rather than ship a page that silently lacks them. */
export function mapAssets(dist, regionId) {
  const files = readdirSync(join(dist, 'assets'));
  const one = (re) => {
    const hit = files.filter((f) => re.test(f));
    if (hit.length !== 1) throw new Error(`[region page] expected one asset matching ${re}, found ${hit.length}`);
    return `/assets/${hit[0]}`;
  };
  return { lib: one(/^maplibre-.*\.js$/), css: one(/^maplibre-.*\.css$/), topo: one(new RegExp(`^${regionId}-.{8}\\.topojson$`)) };
}

const card = (html, cls = '') => (html ? `<section class="card${cls && ` ${cls}`}">\n${html}\n</section>` : '');
/** An "<h2> + links parted by dots" block as a card of pills. */
const pills = (html) => card(html.replaceAll('</a> · <a', '</a> <a').replaceAll('<p>', '<p class="links">'));

/** The page's <body> contents. `parts` is buildRegionOverview's answer plus the page's own blocks. */
export function regionPageBody({ lang, regionName, lead, mapCta, mapHref, parts, areaTable, lists, cite, alternates, crumbs, footer, map, h }) {
  const T = PAGE_TEXT[lang];
  const e = h.escapeHtml;
  const sections = {
    overview: parts.overview.map((s) => card(s)).join('\n'),
    areas: card(`<h2>${e(h.text[lang].cityAreasHeading)}</h2>\n<input class="filter" type="search" hidden placeholder="${e(T.filter)}" aria-label="${e(T.filter)}" />\n${areaTable}`),
    munis: card(parts.municipalities),
    lists: `${lists.filter(Boolean).map(pills).join('\n')}\n${card(cite, 'cite')}`,
  };
  const keys = Object.keys(sections).filter((k) => sections[k]);
  const data = Object.entries(map).map(([k, v]) => ` data-${k}="${e(v)}"`).join('');
  return `    <header class="top">
      <a class="brand" href="/"><img src="/favicon.svg" alt="" width="32" height="32" /><span>naapurustot.fi</span></a>
      <details class="langs">
        <summary aria-label="${e(T.language)}: ${lang.toUpperCase()}"><svg fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M12 21a9 9 0 100-18 9 9 0 000 18zm0 0c2.5 0 4.5-4 4.5-9S14.5 3 12 3m0 18c-2.5 0-4.5-4-4.5-9S9.5 3 12 3M3.5 9h17M3.5 15h17"/></svg>${lang.toUpperCase()}</summary>
        <ul>${Object.entries(LANGUAGES).map(([l, name]) => `<li><a href="${alternates[l]}" hreflang="${l}" lang="${l}"${l === lang ? ' aria-current="true"' : ''}><img src="/flags/${l}.svg" alt="" />${name}</a></li>`).join('')}</ul>
      </details>
    </header>
    <main class="shell">
      <div class="side">
        <section class="card">
          <div>
            <p class="kicker"><a href="${e(crumbs.href)}">${e(T.region)}</a></p>
            <h1>${e(regionName)}</h1>
          </div>
          <p class="soft">${e(lead)}</p>
          <a class="cta" href="${e(mapHref)}">${e(mapCta)} →</a>
        </section>
        <nav class="tabs" aria-label="${e(T.sections)}">${keys.map((k) => `<a id="tab-${IDS[k]}" href="#${IDS[k]}">${e(T.tabs[k])}</a>`).join('')}</nav>
${keys.map((k) => `        <div class="panel" id="${IDS[k]}">\n${sections[k]}\n</div>`).join('\n')}
      </div>
      <div class="stage">
        <button type="button" class="fold" hidden aria-expanded="true" aria-label="${e(T.hide)}" data-hide="${e(T.hide)}" data-show="${e(T.show)}">«</button>
        <div class="view">
${parts.map}
          <div id="map" role="region" aria-label="${e(regionName)}"${data}></div>
        </div>
        <div class="key">
${parts.legend}
        </div>
      </div>
    </main>
    <footer class="foot">
      <p><a href="/">naapurustot.fi</a> / <a href="${e(crumbs.href)}">${e(crumbs.label)}</a> / ${e(regionName)}</p>
${footer}
    </footer>
    <script>
${CLIENT}    </script>`;
}
