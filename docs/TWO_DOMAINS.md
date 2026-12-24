# Two domains: naapurustot.fi and kindofplace.com

Decided 2026-12-24. The split is by **language, not country**: naapurustot.fi is the Finnish
site, kindofplace.com is English, Swedish and every later language. One build, one release
folder and one API serve both. Paths do not change (`/en/area/…` stays `/en/area/…`), only the
domain in front of them. `kindof.place` is a short link that redirects to kindofplace.com.
Both were bought at Porkbun.

| Step | State |
|---|---|
| 1. Domains bought, pointed at the droplet | done 2026-12-24 |
| 2. Groundwork, nothing visible | done 2026-12-24 |
| 3. kindofplace.com live but `noindex`, with its own name, cards and front page | serving since 2026-12-24, still under the old name |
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
2. The name per site: page titles, `og:site_name`, JSON-LD names, social cards, header wordmark,
   the locale strings with "naapurustot.fi" in them, manifest, favicon, `index.html`'s boot mark.
3. *(done)* The map's language at `/` on kindofplace.com: English, or Swedish for a Swedish
   browser. Its HTML head is still the Finnish one: `/` there needs its own `index.html`.
4. Umami: count the new domain as its own website.

## Step 4: to do

1. `SITE_ORIGINS.en` and `.sv` → `https://kindofplace.com`; drop the `noindex`. The alternates'
   `x-default` should become the English page. Each domain needs a sitemap of its own pages.
   A trial build with the two flipped (2026-12-24) put every canonical, alternate and sitemap
   link on the right domain. What it left on naapurustot.fi all comes from `index.html`: its own
   hreflang links, `og-image.png` on pages without a card (all Swedish areas), and the JSON-LD
   `WebSite` block with its search address.
2. Caddy on naapurustot.fi: 301 `/en/*` and `/sv/*` to the same path on kindofplace.com, and
   Finnish paths on kindofplace.com back. Keep `/?embed=1` working where it is: embeds sit on
   other people's pages.
3. Search Console: add kindofplace.com, submit its sitemap. (Its "change of address" tool moves
   whole domains, so it does not apply here.)
4. `health-check.yml`: watch both domains.

Browser storage is per domain: favourites and notes of visitors without an account do not follow.
