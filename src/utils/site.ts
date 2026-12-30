/**
 * The two sites (docs/TWO_DOMAINS.md): naapurustot.fi is Finland, kindofplace.com every country.
 * Both speak every language. The one place that knows their addresses: the app, the prerender
 * scripts and the sitemap all read it. The API's copy of the list is server/api/src/sites.ts.
 */
import { COUNTRY_IDS, HOME_COUNTRY, areaCountry, regionCountry } from './countries.ts';

export type SiteLang = 'fi' | 'en' | 'sv';

export const HOME_ORIGIN = 'https://naapurustot.fi';
export const GLOBAL_ORIGIN = 'https://kindofplace.com';

/** kindofplace.com, the site of every country. */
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
 * Text written with naapurustot's name, in the name of `brand`. The locale files and page
 * templates say "naapurustot.fi" throughout and go through here. Addresses (after `/`, `.` or
 * `@`) and storage keys are left alone. In Finnish "naapurustot" is also the word for
 * neighbourhoods, so there only `naapurustot.fi`, "naapurustot PRO" and "naapurustot-tili" are
 * the name; it is inflected in the genitive at most.
 */
export function rebrand(text: string, brand: Brand = BRAND, finnish = false): string {
  if (brand === HOME_BRAND) return text;
  if (finnish) {
    return text
      .replaceAll(HOME_BRAND.email, brand.email)
      .replace(/(^|[^\w/@.-])naapurustot(?:\.fi(:n)?(?!\.?\w|\/)|(?= PRO| live|-tili))(-(?=\w))?/g, (_, before, genitive, dash) => `${before}${brand.name}${genitive ? 'n' : ''}${dash ? ' -' : ''}`);
  }
  return text
    .replaceAll(HOME_BRAND.email, brand.email)
    .replace(/(^|[^\w/@.-])naapurustot(?:\.fi(:s)?)?(?!\.?\w|\/|-theme)/g, (_, before, genitive) => before + brand.name + (genitive ? 's' : ''));
}

/**
 * The view an address without `city` opens: every country on kindofplace.com (`city=all`),
 * Finland on naapurustot.fi (`city=fi`). The clean-URL serializers leave this value out.
 */
export const DEFAULT_VIEW: 'fi' | 'all' = BRAND.lang === 'en' ? 'all' : 'fi';

/** The pages with an address per language. English is kindofplace.com's own language and has no
 *  prefix there, as Finnish has none on naapurustot.fi. */
const pathsOn = (global: boolean) => {
  const fi = global ? '/fi' : '';
  const en = global ? '' : '/en';
  return {
    area: { fi: `${fi}/alue`, en: `${en}/area`, sv: '/sv/omrade' },
    city: { fi: `${fi}/kaupunki`, en: `${en}/city`, sv: '/sv/stad' },
    cities: { fi: `${fi}/kaupungit`, en: `${en}/cities`, sv: '/sv/stader' },
    sources: { fi: `${fi}/tietolahteet`, en: `${en}/data-sources`, sv: '/sv/datakallor' },
    privacy: { fi: `${fi}/tietosuoja`, en: `${en}/privacy`, sv: '/sv/integritet' },
    live: { fi: `${fi}/live`, en: `${en}/live`, sv: '/sv/live' },
    quiz: { fi: `${fi}/visa`, en: `${en}/quiz`, sv: '/sv/fragesport' },
  };
};
export const PATHS = pathsOn(BRAND === GLOBAL_BRAND);

/** The visited site's public address. */
export const SITE_ORIGIN = BRAND === GLOBAL_BRAND ? GLOBAL_ORIGIN : HOME_ORIGIN;

/** The language an address without a language prefix is in. */
export const ROOT_LANG: SiteLang = BRAND.lang;

export function langOfPath(path: string): SiteLang {
  return (/^\/(fi|en|sv)\//.exec(path)?.[1] as SiteLang | undefined) ?? ROOT_LANG;
}

/** The public address of an area's page (by slug) or a region's (by id): a country's pages
 *  belong to one site, whichever site shows them. */
export function pageUrl(page: 'area' | 'city', lang: SiteLang, id: string): string {
  const home = (areaCountry(id.split('-')[0].toUpperCase()) ?? regionCountry(id)) === HOME_COUNTRY;
  return `${home ? HOME_ORIGIN : GLOBAL_ORIGIN}${pathsOn(!home)[page][lang]}/${id}/`;
}

/** True on naapurustot.fi, which shows Finland alone. Not on a development address, nor in an
 *  embed: those sit on other people's pages and keep the view they were made with. */
export const HOME_ONLY = typeof location !== 'undefined' && location.origin === HOME_ORIGIN && !/[?&]embed=1/.test(location.search);

/** Finland's areas scored against Finland alone: naapurustot.fi and its embeds of Finnish views. */
export const HOME_SCALE = HOME_ONLY || (typeof location !== 'undefined' && location.origin === HOME_ORIGIN && !beyondHome(location.search));

/** Does this map address (`?city=`, `?pno=`, `?compare=`) ask for more than Finland? */
export function beyondHome(search: string): boolean {
  const q = new URLSearchParams(search);
  const list = (key: string) => (q.get(key) ?? '').split(',').filter(Boolean);
  return list('city').some((c) => c === 'all' || (c !== HOME_COUNTRY && (COUNTRY_IDS as readonly string[]).includes(c)) || regionCountry(c) !== HOME_COUNTRY)
    || [...list('pno'), ...list('compare')].some((id) => (areaCountry(id) ?? HOME_COUNTRY) !== HOME_COUNTRY);
}
