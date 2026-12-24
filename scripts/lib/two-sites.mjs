/**
 * What makes one build two sites (docs/TWO_DOMAINS.md). The generators write every page with
 * naapurustot.fi's name and with English under `/en/`; these turn that text into the page its
 * own site serves. English has no prefix on kindofplace.com: Caddy finds `/area/…` in dist/en.
 */
import { GLOBAL_ORIGIN, HOME_ORIGIN, brandFor, rebrand } from '../../src/utils/site.ts';

const BRAND = brandFor(new URL(GLOBAL_ORIGIN).hostname);

/** Folders of Finnish pages, served by naapurustot.fi alone (server/caddy/Caddyfile, @finnish).
 *  `live` is missing there because kindofplace.com has a `/live/` of its own. */
export const FINNISH_DIRS = ['alue', 'kaupungit', 'kaupunki', 'kunta', 'kaavoitus', 'laatuindeksi', 'parhaat',
  'parhaat-asuinalueet', 'peli', 'tietolahteet', 'tietosuoja', 'vertaa', 'visa', 'avoin-data', 'live'];

/**
 * A reader sent over from naapurustot.fi brings what that site had stored (otherSiteUrl in
 * src/utils/site.ts): favourites, notes, settings. First in the head, so the fragment is gone
 * before analytics reads the address. Only from that site, and never over anything stored here.
 */
export const TAKE_OVER_SCRIPT = `<script>
      if (location.hash.indexOf('#keep=') === 0) {
        try {
          if (new URL(document.referrer).origin === '${HOME_ORIGIN}') {
            var kept = JSON.parse(decodeURIComponent(location.hash.slice(6)));
            for (var k in kept) if (/^naapurustot-/.test(k) && /^(\\[\\]|\\{\\})?$/.test(localStorage.getItem(k) || '')) localStorage.setItem(k, kept[k]);
          }
        } catch (e) { /* nothing to take over */ }
        history.replaceState(null, '', location.pathname + location.search);
      }
    </script>`;

const HOSTS = `https://(?:${[HOME_ORIGIN, GLOBAL_ORIGIN].map((o) => new URL(o).hostname.replace('.', '\\.')).join('|')})`;
const EN_URL = new RegExp(`${HOSTS}/en(?:/|(?![\\w-]))`, 'g');
const SV_URL = new RegExp(`${HOSTS}/sv(?=/)`, 'g');
const FINNISH_PATH = new RegExp(`(["'(\`])/(${FINNISH_DIRS.join('|')})(?=[/"'\`)])`, 'g');

/** Absolute addresses of English and Swedish pages, wherever they stand. */
export const publicUrls = (text) => text.replace(EN_URL, `${GLOBAL_ORIGIN}/`).replace(SV_URL, `${GLOBAL_ORIGIN}/sv`);

/** A page, or other text, in `lang` as its own site publishes it. */
export function forItsSite(text, lang) {
  let s = publicUrls(text);
  if (lang === 'fi') {
    s = s.replace(/(["'(`])\/en\//g, `$1${GLOBAL_ORIGIN}/`).replace(/(["'(`])\/sv\//g, `$1${GLOBAL_ORIGIN}/sv/`);
  } else {
    s = s.replace(FINNISH_PATH, `$1${HOME_ORIGIN}/$2`)
      .replace(/(["'(`])\/en\//g, '$1/')
      .replace(/(["'(`])\/\?lang=en(["'])/g, '$1/$2')
      .replaceAll('naapurustot<span>.fi</span>', `${BRAND.logo[0]}<span>${BRAND.logo[1]}</span>`)
      .replaceAll(`${HOME_ORIGIN}/og`, `${GLOBAL_ORIGIN}/og`)
      .replaceAll('/og-image.png', '/og-image-global.png')
      .replaceAll('/favicon.svg', BRAND.icon)
      .replaceAll('/manifest.webmanifest', '/manifest-global.webmanifest');
    s = rebrand(s, BRAND);
    if (s.includes('<script type="module"') && !s.includes('#keep=')) {
      s = s.replace('<meta charset="UTF-8" />', () => `<meta charset="UTF-8" />\n    ${TAKE_OVER_SCRIPT}`);
    }
  }
  // A reader in none of the three languages is best served in English.
  const en = s.match(/hreflang="en" href="([^"]*)"/)?.[1];
  return en ? s.replace(/(hreflang="x-default" href=")[^"]*/, `$1${en}`) : s;
}
