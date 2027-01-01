/**
 * What makes one build two sites (docs/TWO_DOMAINS.md): naapurustot.fi is Finland,
 * kindofplace.com every country, both in every language. The generators write every page as
 * naapurustot.fi's (Finnish at the root, `/en/…`, `/sv/…`). A page is one of three kinds:
 *
 *   - 'home':   Finland's. It has one public address, on naapurustot.fi.
 *   - 'abroad': another country's. It moves to kindofplace.com.
 *   - 'shared': about the site itself (data sources, privacy, /live/ …). Each site has its own.
 *
 * On kindofplace.com English has no prefix and Finnish has `/fi`.
 */
import { GLOBAL_ORIGIN, HOME_ORIGIN, brandFor, rebrand } from '../../src/utils/site.ts';
import { HOME_COUNTRY, areaCountry, regionCountry } from '../../src/utils/countries.ts';

const BRAND = brandFor(new URL(GLOBAL_ORIGIN).hostname);

/** Each site's visits are counted apart: its website id in Umami. index.html holds the home one. */
export const HOME_ANALYTICS_ID = '4ff13f8a-d93f-45bb-9121-ae9a899a6da6';
export const GLOBAL_ANALYTICS_ID = 'ecf38048-31d9-4a6a-bc42-a46d68427a0e';

/** Top-level folders of Finnish pages. */
export const FINNISH_DIRS = ['alue', 'kaupungit', 'kaupunki', 'kunta', 'kaavoitus', 'laatuindeksi', 'parhaat',
  'parhaat-asuinalueet', 'peli', 'tietolahteet', 'tietosuoja', 'vertaa', 'visa', 'avoin-data', 'live', 'uusi-salasana'];

/** What the region directory says of itself where it lists every country. */
const EVERY_COUNTRY = [
  ['Kaikki alueet — Suomen seutukunnat', 'Kaikki alueet — Suomen, Ruotsin, Norjan, Alankomaiden, Irlannin, Yhdistyneen kuningaskunnan, Espanjan ja Ranskan seudut'], ['Kaikki Suomen alueet', 'Kaikki alueet'],
  ["All areas — Finland's sub-regions", 'All areas — the regions of Finland, Sweden, Norway, the Netherlands, Ireland, the United Kingdom, Spain and France'], ['All areas in Finland', 'All areas'],
  ['Alla områden — Finlands regioner', 'Alla områden — Finlands, Sveriges, Norges, Nederländernas, Irlands, Storbritanniens, Spaniens och Frankrikes regioner'], ['Alla områden i Finland', 'Alla områden'],
].flatMap(([a, b]) => [[a, b], [a.replaceAll("'", '&#39;'), b]]);

const SHARED = /^\/(kaupungit|live|tietolahteet|tietosuoja|laatuindeksi|uusi-salasana|en\/(cities|live|data-sources|privacy|quality-index)|sv\/(stader|live|datakallor|integritet|kvalitetsindex))(\/|$)/;
const FINNISH = new RegExp(`^/(${FINNISH_DIRS.join('|')})(/|$)`);
const AREA = /^\/(?:alue|en\/area|sv\/omrade)\/([^/-]+)/;
const REGION = /^\/(?:kaupunki|en\/city|sv\/stad)\/([^/]+)/;

/**
 * A reader sent over from naapurustot.fi (src/utils/openGlobal.ts) brings what that site had
 * stored, favourites, notes and settings, and a one-time code for the login. First in the head,
 * so the fragment is gone before analytics reads the address. Only from that site, and never
 * over anything stored here.
 */
export const TAKE_OVER_SCRIPT = `<script>
      if (location.hash.indexOf('#keep=') === 0) {
        try {
          if (new URL(document.referrer).origin === '${HOME_ORIGIN}') {
            var parts = location.hash.slice(6).split('&login=');
            if (parts[1]) window.__login = parts[1];
            var kept = JSON.parse(decodeURIComponent(parts[0]));
            for (var k in kept) if (/^naapurustot-/.test(k) && /^(\\[\\]|\\{\\})?$/.test(localStorage.getItem(k) || '')) localStorage.setItem(k, kept[k]);
          }
        } catch (e) { /* nothing to take over */ }
        history.replaceState(null, '', location.pathname + location.search);
      }
    </script>`;

/** Where a page the generators put at `path` lies on kindofplace.com. */
export function globalPath(path) {
  if (path.startsWith('/en/')) return path.slice(3);
  return FINNISH.test(path) && !path.startsWith('/uusi-salasana') ? `/fi${path}` : path;
}

/** @param abroad pages of other countries whose address does not say so (dist/pages-abroad.json) */
export function twoSites(abroad = []) {
  const listed = new Set(abroad);

  /** 'home', 'abroad' or 'shared' for a page; null for a file. */
  function kindOf(path) {
    if (/^\/(en\/?|sv\/?)?$/.test(path) || SHARED.test(path)) return 'shared';
    const area = AREA.exec(path)?.[1];
    const region = REGION.exec(path)?.[1];
    const country = area ? areaCountry(area.toUpperCase()) : region ? regionCountry(region) : null;
    if ((country && country !== HOME_COUNTRY) || listed.has(path.endsWith('/') ? path : `${path}/`)) return 'abroad';
    return /^\/(en|sv)\//.test(path) || FINNISH.test(path) ? 'home' : null;
  }

  /** The map on kindofplace.com, in the language of the page that links it. */
  function globalMap(path, query, lang) {
    const q = new URLSearchParams(query.replaceAll('&amp;', '&'));
    const l = q.get('lang') ?? (path === '/' ? lang : path.slice(1, 3));
    q.delete('lang');
    if (l !== 'en') q.set('lang', l);
    return q.size ? `/?${q.toString().replaceAll('&', '&amp;')}` : '/';
  }

  /** `[origin, address]` of a link found on a page of `site`; null to leave it alone. */
  function target(link, site, lang) {
    const [, path, rest] = /^([^?#]*)(.*)$/.exec(link);
    const kind = kindOf(path);
    if (!kind) return null;
    if (kind === 'home' || (kind === 'shared' && site === HOME_ORIGIN)) return [HOME_ORIGIN, link];
    if (/^\/(en\/?|sv\/?)?$/.test(path)) return [GLOBAL_ORIGIN, globalMap(path, rest, lang)];
    return [GLOBAL_ORIGIN, globalPath(path) + rest];
  }

  /** A page, or other text, in `lang` as `site` publishes it. */
  function forSite(text, lang, site) {
    const global = site === GLOBAL_ORIGIN;
    let s = text
      .replace(/<!--abroad-->([\s\S]*?)<!--\/abroad-->\n?/g, global ? '$1\n' : '')
      // Absolute addresses, wherever they stand. A bare origin is the site itself.
      .replace(new RegExp(`${HOME_ORIGIN.replaceAll('.', '\\.')}(/[^\\s"'<>)\\\\\`]*)?(?![\\w.-])`, 'g'), (m, link) => {
        if (!link || link === '/') return site + (link ?? '');
        const t = target(link, site, lang);
        return t ? t.join('') : site + link;
      })
      // Addresses within the site, in quotes.
      .replace(/(["'(`])(\/(?!\/)[^\s"'<>)\\`]*)(?=["')`])/g, (m, quote, link) => {
        const t = target(link, site, lang);
        return t ? quote + (t[0] === site ? t[1] : t.join('')) : m;
      });
    if (!global) return s;
    s = s.replaceAll('naapurustot<span>.fi</span>', `${BRAND.logo[0]}<span>${BRAND.logo[1]}</span>`)
      .replaceAll(HOME_ANALYTICS_ID, GLOBAL_ANALYTICS_ID)
      .replaceAll('/og-image.png', '/og-image-global.png')
      .replaceAll('/favicon.svg', BRAND.icon)
      .replaceAll('/manifest.webmanifest', '/manifest-global.webmanifest');
    for (const [finland, all] of EVERY_COUNTRY) s = s.replaceAll(finland, all);
    s = rebrand(s, BRAND, lang === 'fi');
    if (s.includes('<script type="module"') && !s.includes('#keep=')) {
      s = s.replace('<meta charset="UTF-8" />', () => `<meta charset="UTF-8" />\n    ${TAKE_OVER_SCRIPT}`);
    }
    // A reader in none of the three languages is best served in the site's own.
    const en = s.match(/hreflang="en" href="([^"]*)"/)?.[1];
    return en ? s.replace(/(hreflang="x-default" href=")[^"]*/, `$1${en}`) : s;
  }

  return { kindOf, forSite };
}
