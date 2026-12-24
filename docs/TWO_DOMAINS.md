# Two domains: naapurustot.fi and kindofplace.com

Decided 2026-12-24. The split is by **language, not country**: naapurustot.fi is the Finnish
site, kindofplace.com is English, Swedish and every later language. One build, one release
folder and one API serve both. English is kindofplace.com's own language, so its addresses
carry no language: no `?lang=en` (`BRAND.lang`), and from step 4 no `/en/` either
(`/area/00530-kallio/`). Other languages keep their prefix (`/sv/…`). `kindof.place` is a short link that redirects to kindofplace.com.
Both were bought at Porkbun.

| Step | State |
|---|---|
| 1. Domains bought, pointed at the droplet | done 2026-12-24 |
| 2. Groundwork, nothing visible | done 2026-12-24 |
| 3. kindofplace.com live but `noindex`, with its own name, cards and front page | done 2026-12-24, waiting for the owner's check |
| 4. The switch: canonicals move, 301s from the old addresses | after the owner has checked step 3 |

## Step 2: what is in place

- `src/utils/site.ts` → `SITE_ORIGINS`: the public address per language, read by the app,
  the prerender scripts and the sitemap. All three are still naapurustot.fi. Never write the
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
   a dictionary loads. Hub pages do the same with a small script (`GLOBAL_NAME_SCRIPT`), so
   their HTML still carries the old name until step 4.
3. *(done)* The map's language at `/` on kindofplace.com: English, or Swedish for a Swedish
   browser. Its front page is `dist/index.global.html` (`scripts/build_global_home.mjs`), with
   its own head, icon, manifest and card (`og-image-global.png`).
4. Umami: count the new domain as its own website.

## Step 4: to do

1. `SITE_ORIGINS.en` and `.sv` → `https://kindofplace.com`; drop the `noindex`. Run the
   prerendered en/sv pages (titles, `og:site_name`, JSON-LD, the hubs' wordmark) through
   `rebrand()` at build time and drop `GLOBAL_NAME_SCRIPT`. The alternates'
   `x-default` should become the English page. Each domain needs a sitemap of its own pages.
   A trial build with the two flipped (2026-12-24) put every canonical, alternate and sitemap
   link on the right domain. What it left on naapurustot.fi all comes from `index.html`: its own
   hreflang links, `og-image.png` on pages without a card (all Swedish areas), and the JSON-LD
   `WebSite` block with its search address.
2. English loses its `/en/`: routes, internal links, prerendered pages, sitemap. It waits for
   this step because until then the same English pages also serve naapurustot.fi, where the
   prefix is needed. `/live/` is Finnish today, so the two sites need separate page folders.
3. Caddy on naapurustot.fi: 301 `/en/*` to kindofplace.com without the prefix (in one hop) and
   `/sv/*` to the same path there; `/en/*` on kindofplace.com likewise, and Finnish paths back. Keep `/?embed=1` working where it is: embeds sit on
   other people's pages.
4. Search Console: add kindofplace.com, submit its sitemap. (Its "change of address" tool moves
   whole domains, so it does not apply here.)
5. `health-check.yml`: watch both domains.

Browser storage is per domain: favourites and notes of visitors without an account do not follow.
