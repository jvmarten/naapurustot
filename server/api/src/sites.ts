/**
 * The site's public addresses. One build and one API serve two names: naapurustot.fi
 * (Finnish) and kindofplace.com (every other language). A browser's Origin header says
 * which one a request came from, and emails and payment return links go back to it.
 */
interface Site {
  /** The canonical origin; www redirects to it. */
  origin: string;
  /** What the site calls itself. */
  brand: string;
}

const GLOBAL_SITE: Site = { origin: 'https://kindofplace.com', brand: 'Kind of Place' };

/** Origins whose pages may call this API with the visitor's cookie. */
export const SITE_ORIGINS = [
  'https://naapurustot.fi',
  'https://www.naapurustot.fi',
  'https://kindofplace.com',
  'https://www.kindofplace.com',
];

/** The Finnish site: APP_BASE_URL, so a staging server can point its links at itself. */
function homeSite(): Site {
  return { origin: (process.env.APP_BASE_URL || 'https://naapurustot.fi').replace(/\/+$/, ''), brand: 'naapurustot.fi' };
}

/** The site a request came from. Matched against a fixed list and never echoed back: the
 *  header is the caller's to write, and this ends up in password-reset links. */
export function siteFor(requestOrigin: string | undefined): Site {
  return requestOrigin === 'https://kindofplace.com' || requestOrigin === 'https://www.kindofplace.com'
    ? GLOBAL_SITE
    : homeSite();
}
