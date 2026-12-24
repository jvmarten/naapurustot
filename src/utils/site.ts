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

/** kindofplace.com, the site for every language but Finnish. */
export function isGlobalSite(hostname: string): boolean {
  return /(^|\.)kindofplace\.com$/.test(hostname);
}

/** The API under the visited site's own domain: browsers that block other sites' cookies
 *  (Safari) would otherwise drop the login. */
export function apiOrigin(hostname: string): string {
  return isGlobalSite(hostname) ? 'https://api.kindofplace.com' : 'https://api.naapurustot.fi';
}
