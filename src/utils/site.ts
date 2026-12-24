/**
 * The two sites (docs/TWO_DOMAINS.md): naapurustot.fi is Finnish, kindofplace.com every other
 * language. The one place that knows their addresses: the app, the prerender scripts and the
 * sitemap all read it. The API's copy of the list is server/api/src/sites.ts.
 */

export type SiteLang = 'fi' | 'en' | 'sv';

export const HOME_ORIGIN = 'https://naapurustot.fi';
export const GLOBAL_ORIGIN = 'https://kindofplace.com';

/** The public address of each language. */
export const SITE_ORIGINS: Record<SiteLang, string> = {
  fi: HOME_ORIGIN,
  en: GLOBAL_ORIGIN,
  sv: GLOBAL_ORIGIN,
};

/** kindofplace.com, the site for every language but Finnish. */
export function isGlobalSite(hostname: string): boolean {
  return /(^|\.)kindofplace\.com$/.test(hostname);
}

/** The API under the visited site's own domain: browsers that block other sites' cookies
 *  (Safari) would otherwise drop the login. */
export function apiOrigin(hostname: string): string {
  return isGlobalSite(hostname) ? 'https://api.kindofplace.com' : 'https://api.naapurustot.fi';
}

/** What the site calls itself. The same look on both; only the name differs. */
interface Brand {
  /** In sentences and titles. */
  name: string;
  /** The map's page title. */
  title: string;
  /** The wordmark: the second half is coloured. kindof.place redirects to the site. */
  logo: [string, string];
  email: string;
  /** The language an address without `?lang` means. */
  lang: 'fi' | 'en';
  icon: string;
}
const HOME_BRAND: Brand = { name: 'naapurustot.fi', title: 'naapurustot — naapurustot kartalla | naapurustot.fi', logo: ['naapurustot', '.fi'], email: 'info@naapurustot.fi', lang: 'fi', icon: '/favicon.svg' };
const GLOBAL_BRAND: Brand = { name: 'Kind of Place', title: 'Kind of Place — compare neighbourhoods on a map', logo: ['kindof', '.place'], email: 'info@kindofplace.com', lang: 'en', icon: '/favicon-global.svg' };

export function brandFor(hostname: string): Brand {
  return isGlobalSite(hostname) ? GLOBAL_BRAND : HOME_BRAND;
}

/** The visited site's name. By address, not language: one build serves both domains. */
export const BRAND = brandFor(typeof location === 'undefined' ? '' : location.hostname);

/**
 * English or Swedish text written with naapurustot's name, in the name of `brand`. The locale
 * files and page templates say "naapurustot.fi" throughout and go through here. Addresses
 * (after `/`, `.` or `@`) and storage keys are left alone. Not for Finnish text, where
 * "naapurustot" is also the word for neighbourhoods.
 */
export function rebrand(text: string, brand: Brand = BRAND): string {
  if (brand === HOME_BRAND) return text;
  return text
    .replaceAll(HOME_BRAND.email, brand.email)
    .replace(/(^|[^\w/@.-])naapurustot(?:\.fi(:s)?)?(?!\.?\w|\/|-theme)/g, (_, before, genitive) => before + brand.name + (genitive ? 's' : ''));
}

/**
 * The view an address without `city` opens: every country on kindofplace.com (`city=all`),
 * Finland on naapurustot.fi (`city=fi`). The clean-URL serializers leave this value out.
 */
export const DEFAULT_VIEW: 'fi' | 'all' = BRAND.lang === 'en' ? 'all' : 'fi';

/** English is kindofplace.com's own language: its addresses there carry no `/en`. */
const EN = BRAND.lang === 'en' ? '' : '/en';

/** The pages with an address per language. */
export const PATHS = {
  area: { fi: '/alue', en: `${EN}/area`, sv: '/sv/omrade' },
  city: { fi: '/kaupunki', en: `${EN}/city`, sv: '/sv/stad' },
  cities: { fi: '/kaupungit', en: `${EN}/cities`, sv: '/sv/stader' },
  sources: { fi: '/tietolahteet', en: `${EN}/data-sources`, sv: '/sv/datakallor' },
  privacy: { fi: '/tietosuoja', en: `${EN}/privacy`, sv: '/sv/integritet' },
  live: { fi: '/live', en: `${EN}/live`, sv: '/sv/live' },
  quiz: { fi: '/visa', en: `${EN}/quiz`, sv: '/sv/fragesport' },
};

/** The language an address without a language prefix is in. */
export const ROOT_LANG: SiteLang = BRAND.lang;

export function langOfPath(path: string): SiteLang {
  return path.startsWith('/sv/') ? 'sv' : path.startsWith('/en/') ? 'en' : ROOT_LANG;
}

/** True when `lang` is read on the other site. Never on a development address or in an embed,
 *  which stays on the page that holds it. */
export function onOtherSite(lang: SiteLang): boolean {
  return typeof location !== 'undefined' && SITE_ORIGINS[lang] !== location.origin
    && Object.values(SITE_ORIGINS).includes(location.origin) && !/[?&]embed=1/.test(location.search);
}

/** This page in `lang` on the other site. `kept` is what this device has stored: the browser
 *  keeps it per site, and the page takes it over from the fragment (scripts/lib/two-sites.mjs). */
export function otherSiteUrl(lang: SiteLang, from: { pathname: string; search: string }, kept = ''): string {
  let path = from.pathname;
  const query = new URLSearchParams(from.search);
  query.set('lang', lang);
  for (const p of Object.values(PATHS)) {
    const here = p[langOfPath(path)];
    // These pages say their language in the path; the map and the password page cannot.
    if (path.startsWith(here)) { path = p[lang] + path.slice(here.length); query.delete('lang'); break; }
  }
  return `${SITE_ORIGINS[lang]}${path}${query.size ? `?${query}` : ''}${kept && `#keep=${encodeURIComponent(kept)}`}`;
}
