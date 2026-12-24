# Two domains: naapurustot.fi and kindofplace.com

Decided 2026-12-24. The split is by **language, not country**: naapurustot.fi is the Finnish
site, kindofplace.com is English, Swedish and every later language. One build, one release
folder and one API serve both. English is kindofplace.com's own language, so its addresses
carry no language: no `?lang=en` (`BRAND.lang`) and no `/en/` (`/area/00530-kallio/`).
Other languages keep their prefix (`/sv/…`). `kindof.place` is a short link that redirects to kindofplace.com.
Both were bought at Porkbun.

| Step | State |
|---|---|
| 1. Domains bought, pointed at the droplet | done 2026-12-24 |
| 2. Groundwork, nothing visible | done 2026-12-24 |
| 3. kindofplace.com live but `noindex`, with its own name, cards and front page | done 2026-12-24 |
| 4. The switch: canonicals move, 301s from the old addresses | built 2026-12-24 |

## Step 2: what is in place

- `src/utils/site.ts` → `SITE_ORIGINS`: the public address per language, read by the app,
  the prerender scripts and the sitemap. Never write the
  domain into a URL anywhere else. `apiOrigin()` picks the API under the visited domain.
- `server/api/src/sites.ts`: the origins that may call the API, and `siteFor(origin)`, which
  sends password-reset and payment return links back to the site the request came from.
- `API_HOSTS` in the droplet's `server/.env` (default: both API names) names the API's
  addresses in the Caddyfile.

## Step 3: to do

Operator (web consoles):
1. *(done)* Porkbun: remove the URL forwarding; add A records for `kindofplace.com`, `www`, `api` and for
   `kindof.place`, `www`, all to the droplet. Leave the MX records: `info@kindofplace.com`
   forwards through them.
2. *(not needed)* Turnstile hostnames: the bot check is our own now (`server/api/src/altcha.ts`).
3. *(records added 2026-12-24)* Resend: verify kindofplace.com. Until the mailer uses it, emails go
   out from noreply@naapurustot.fi.
4. Digitransit and any other key with an allowed-origin list: add the domain.

Code:
1. *(done)* Caddy: a site block for kindofplace.com on the same release folder with `X-Robots-Tag: noindex`,
   redirects for www and `kindof.place`, and the API under both names.
2. *(done)* The name per site, decided by the visited address, not the language: `BRAND` in
   `src/utils/site.ts` (the wordmark is `kindof.place`, in sentences "Kind of Place"). Write new
   English and Swedish strings with "naapurustot.fi" as before: `rebrand()` swaps the name when
   a dictionary loads. Pre-rendered pages get it in the build (step 4).
3. *(done)* The map's language at `/` on kindofplace.com: English, or Swedish for a Swedish
   browser. Its front page is `dist/index.global.html` (`scripts/build_global_home.mjs`), with
   its own head, icon, manifest and card (`og-image-global.png`).
4. Umami: count the new domain as its own website.

## Step 4: how the two sites come out of one build

- **App.** `PATHS` in `src/utils/site.ts` holds every address per language; English loses its
  `/en` when the page is read on kindofplace.com (and only there: a development server keeps
  it). `langOfPath` reads the language back. `setLang` goes to the same page on the other site
  when the chosen language lives there (`onOtherSite`, `otherSiteUrl`); never on localhost and
  never in an `?embed=1` map, which stays on the page that holds it.
- **naapurustot.fi no longer guesses the language** from the browser: search engines read it
  with an English one. A stored or explicit (`?lang=`) English or Swedish does move the visitor.
- **The front page's view** is `DEFAULT_VIEW` (`site.ts`): every country on kindofplace.com,
  Finland on naapurustot.fi.
- **What the device had stored follows** a visitor who moves from naapurustot.fi: favourites,
  notes and settings travel in the address's fragment (never sent to a server), and
  a script in the page's head (`TAKE_OVER_SCRIPT`) stores what the new site lacks. A visitor who opens kindofplace.com
  directly starts empty, unless signed in.
- **Pages.** The generators still write naapurustot.fi's name, and English under `/en/`.
  `scripts/split_sites.mjs`, the last step of `build:pages`, gives each page its own site's
  addresses and name (`scripts/lib/two-sites.mjs`) and fills `dist/_global/`: kindofplace.com's
  own `robots.txt`, `llms.txt` and sitemaps. A new top-level folder of pages makes it fail until
  the folder is named there and, if Finnish, in the Caddyfile's `@finnish`.
- **Caddy.** kindofplace.com looks in `_global/`, then `en/`, then where the address says.
  The 301s between the sites are on only for a release that has `_global/robots.txt`, so
  rolling back to an older release undoes them too.

Left for the owner:
1. Search Console: add kindofplace.com and submit `https://kindofplace.com/sitemap.xml`. (Its
   "change of address" tool moves whole domains, so it does not apply here.)
2. Umami: count the new domain as its own website.
3. Digitransit: allow kindofplace.com for the key, if it has an allowed-origin list.
