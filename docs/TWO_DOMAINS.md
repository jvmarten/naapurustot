# Two domains: naapurustot.fi and kindofplace.com

Decided 2026-12-24. The split is by **country**: naapurustot.fi is Finland, in Finnish, English
and Swedish; kindofplace.com ("Kind of Place") is every country in every language, and where new
countries and languages go. (For a few hours that day it was by language.) One build, one
release folder, one API, one database of accounts serve both. `kindof.place` is a short link
that redirects to kindofplace.com.

Each site's own language carries no prefix: naapurustot.fi has `/alue/…`, `/en/area/…`,
`/sv/omrade/…`; kindofplace.com has `/area/…`, `/fi/alue/…`, `/sv/omrade/…`.

## Whose page is it

| Page | Public address |
|---|---|
| Finland: areas, regions, municipalities, rankings, comparisons, planning, quiz, open data | naapurustot.fi |
| Another country's areas, regions, municipalities, rankings | kindofplace.com |
| About the site: front page, region directory, `/live/`, data sources, privacy, quality index | one on each, with its own canonical and language links |

Finland's area pages and the quiz also open on kindofplace.com, so its map never throws a visitor
out; their canonical names naapurustot.fi. Its other Finnish pages redirect there.

## In the app (`src/utils/site.ts`)

- `BRAND`, `PATHS`, `SITE_ORIGIN`, `ROOT_LANG`, `DEFAULT_VIEW` are the visited site's.
  `pageUrl('area' | 'city', lang, id)` is a page's one public address, whichever site shows it.
  Write strings with "naapurustot.fi", uninflected in Finnish apart from `:n`: `rebrand()` swaps the name.
- `HOME_ONLY` is true on `https://naapurustot.fi` alone: not on localhost, and not in an
  `?embed=1` map, which stays as its owner made it.
- There the region picker lists World, Finland and its regions. World goes to kindofplace.com
  (`src/utils/openGlobal.ts`), a click on a region abroad offers it, and an address that asks for
  another country (`?city=se`, `?city=all`, a Swedish `?pno=`: `beyondHome`) goes on there.
- **What goes along**, in the address's fragment, which is never sent to a server: favourites,
  notes and settings stored on the device, and for a signed-in visitor a login code
  (`POST /auth/handoff`), good once and for a minute. `TAKE_OVER_SCRIPT` in the page's head
  takes them only from naapurustot.fi, and never over anything already stored.

## Accounts

One account works on both sites, with its favourites, notes, settings and PRO: it is the same
API and database (`api.naapurustot.fi`, `api.kindofplace.com`; `apiOrigin()`). A browser keeps
a session per domain, so a visitor who opens kindofplace.com directly signs in there once, and
signing out of one site leaves the other signed in. `server/api/src/sites.ts` lists the origins
that may call the API and sends password-reset and payment links back to the right site.

## Pages in the build

The generators write one site: naapurustot.fi's name and addresses, every country.
`scripts/split_sites.mjs`, the last step of `build:pages`, makes two of it: other countries'
pages move to `dist/_global/`, and so does kindofplace.com's own copy of the shared ones, with
its name and links (`scripts/lib/two-sites.mjs`). A page abroad whose address does not say so
(a Swedish, Norwegian or Dutch municipality, an Irish or British local authority, a Spanish or French municipality) is listed by `prerender-hubs.mjs` in `dist/pages-abroad.json`. A new
top-level folder fails the step until it is named there. Each site has its own sitemaps,
`robots.txt` and `llms.txt`.

Caddy goes by which folder holds a page: naapurustot.fi redirects to kindofplace.com what only
`_global/` has; kindofplace.com looks in `_global/` first and redirects Finland's plain pages
back. A release from before the split keeps kindofplace.com `noindex`.

Files that both sites serve (`data-updates.atom`, `/oembed/`, `/api/`, `llms*.txt`) have no head,
so Caddy names their canonical in a `Link` header on kindofplace.com.

## Link-preview images

`public/og-image.png` is naapurustot.fi's and draws Finland alone; `public/og-image-global.png`
is kindofplace.com's and draws every country. `node scripts/build_og_image.mjs` makes both, by
hand: run it when a country is added, and put the country in the global card's text line.

## Left for the owner

1. *(done 2026-12-26)* Search Console: kindofplace.com added, its sitemap submitted.
2. *(done 2026-12-26)* Umami counts kindofplace.com as its own website (`GLOBAL_ANALYTICS_ID` in
   `scripts/lib/two-sites.mjs`).
3. Digitransit: allow kindofplace.com for the key, if it has an allowed-origin list.
4. Resend: verify kindofplace.com, if its emails should come from its own address.
