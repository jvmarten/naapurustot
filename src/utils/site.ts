/**
 * The site's public address in each language, and the API's. The one place that knows
 * them: the app, the prerender scripts and the sitemap all read it.
 *
 * English and Swedish are moving to kindofplace.com; changing `SITE_ORIGINS` moves their
 * canonical, hreflang, sitemap and share links together. The API's copy of the list is
 * server/api/src/sites.ts.
 */
export const SITE_ORIGINS: Record<'fi' | 'en' | 'sv', string> = {
  fi: 'https://naapurustot.fi',
  en: 'https://naapurustot.fi',
  sv: 'https://naapurustot.fi',
};

export const GLOBAL_ORIGIN = 'https://kindofplace.com';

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
