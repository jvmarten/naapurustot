/**
 * Homes for sale and for rent in Kallio (00530), read from Oikotie's search pages and sent to our API.
 *
 *   node scripts/import_oikotie.mjs            # read, locate, send
 *   node scripts/import_oikotie.mjs --dry-run  # read only, print a summary
 *
 * Oikotie has allowed reading its pages directly (it offers no API). It keeps to that: a
 * browser opens the public search pages, one at a time with a pause, under a user agent
 * that says it is a bot, and reads the cards they show. If a page is refused or challenged
 * the run stops; it never retries, disguises itself or calls Oikotie's internal API. Only
 * facts, the link and the first photo's address are kept: no copy of the photo, no ad text
 * and no agent names.
 *
 * A partial read is never sent, because the API replaces the whole list with what it gets.
 *
 * Env: VITE_DIGITRANSIT_API_KEY (addresses → points), LISTINGS_IMPORT_TOKEN (as in the
 * API's .env), and optionally LISTINGS_USER_AGENT, API_URL and CHROMIUM_PATH.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { feature } from 'topojson-client';
import { decodeColumnar } from './lib/columnar.mjs';

const REGIONS = resolve(dirname(fileURLToPath(import.meta.url)), '../src/data/regions');
const PNO = '00530';
const SEARCHES = ['myytavat-asunnot', 'vuokrattavat-asunnot'].map((k) => `https://asunnot.oikotie.fi/${k}/helsinki/kallio`);
const PAUSE_MS = 5000;
const MAX_PAGES = 25;
/** Homes come and go while the pages are read, so a few may be missed; more means a broken read. */
const MIN_READ = 0.95;
/** Below this share of addresses located, something is wrong with the geocoder, not the addresses. */
const MIN_LOCATED = 0.8;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** "Myytävät asunnot: Kallio, Helsinki 285 kpl - Oikotie…" → 285. */
export function totalFrom(title) {
  const m = /([\d\s]+)\s*kpl/.exec(title);
  return m ? Number(m[1].replace(/\s/g, '')) : null;
}

const fiNumber = (s) => Number(s.replace(/\s/g, '').replace(',', '.'));

/** A result card's link, text and photo → its facts, or null when it states no single price and size. */
export function parseCard({ href, text, photo }) {
  const u = new URL(href);
  // The page's other cards are ads ("Viikon asunto"), often from another district.
  if (u.searchParams.get('src') !== 'search' || !/^\/(myytavat|vuokra)-asunnot\//.test(u.pathname)) return null;
  const s = text.replace(/\s+/g, ' ').trim();
  // "82,5/109,5 m²" is living area / total area: the living area is the size.
  // "Plus" is a paid ad's badge; a rent reads "678 € / kk".
  const m = /^(?:Plus )?(.+?, Helsinki) (\d[\d ]*(?:,\d+)?) € (?:\/ kk )?(\d+(?:,\d+)?)(?:\/\d+(?:,\d+)?)? m²/.exec(s);
  if (!m) return null;
  const rooms = /Huoneita (\d+)/.exec(s);
  return {
    url: u.origin + u.pathname,
    address: m[1].split(',')[0].trim(),
    price: Math.round(fiNumber(m[2])),
    size: fiNumber(m[3]),
    rooms: rooms ? Number(rooms[1]) : null,
    photo: photo?.startsWith('https://cdn.asunnot.oikotie.fi/') ? photo : null,
  };
}

const ORDINALS = { 1: 'Ensimmäinen', 2: 'Toinen', 3: 'Kolmas', 4: 'Neljäs', 5: 'Viides' };

/** "3. linja 12 A" → "Kolmas linja 12": the street and house number to look up, or null. */
export function streetAndNumber(address) {
  const a = address.replace(/^([1-5])\. ?(?=linja\b)/i, (_, n) => `${ORDINALS[n]} `);
  const m = /^(\D+?) (\d+)/.exec(a);
  return m ? `${m[1]} ${m[2]}` : null;
}

function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export const inArea = ([x, y], g) =>
  (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).some((p) => inRing(x, y, p[0]) && !p.slice(1).some((h) => inRing(x, y, h)));

/** An area's polygon from its region file, whose shapes hold only a row index into the property table. */
export function areaShape(pno, region = 'helsinki_metro') {
  const topo = JSON.parse(readFileSync(resolve(REGIONS, `${region}.topojson`), 'utf8'));
  const rows = decodeColumnar(topo.propertiesColumnar);
  const shape = feature(topo, Object.values(topo.objects)[0]).features.find((f) => rows[f.properties.i]?.pno === pno)?.geometry;
  if (!shape) throw new Error(`No boundary for ${pno}`);
  return shape;
}

/**
 * The geocoder's point for exactly this street and number, or null. It answers a number it
 * does not know with the street or a neighbouring house, and a pin there would be a guess.
 */
export function pickPoint(want, features) {
  const w = want.toLowerCase();
  const hit = features.find((f) => {
    const l = String(f?.properties?.label ?? '').toLowerCase();
    return l.startsWith(w) && !/\d/.test(l[w.length] ?? '');
  });
  return hit?.geometry?.coordinates ?? null;
}

/** A street name without the parts ads get wrong: accents, case, spaces and punctuation. */
const fold = (s) => s.normalize('NFD').replace(/[^\p{L}\d]/gu, '').toLowerCase();

/** Whether a and b differ by one letter added, dropped, changed or swapped with the next. */
function oneSlip(a, b) {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i)
    || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

/**
 * Helsinki's address register as a lookup from an ad's spelling ("Castreninkatu 5") to the
 * official address and its point, or null. A name is corrected only when a single official
 * street fits it, and the house number must exist there: a pin is never a guess.
 */
export function registerLookup(rows) {
  const streets = new Map(); // name → { name, points: number → point }
  const folded = new Map(); // folded name → its streets: Sadetie and Sädetie share one
  const firstWords = new Set();
  for (const { street, number, p } of rows) {
    if (!streets.has(street)) {
      streets.set(street, { name: street, points: new Map() });
      folded.set(fold(street), [...(folded.get(fold(street)) ?? []), streets.get(street)]);
    }
    const { points } = streets.get(street);
    if (!points.has(number)) points.set(number, p);
    if (street.includes(' ')) firstWords.add(fold(street.split(' ')[0]));
  }
  const find = (name) => {
    if (streets.has(name)) return streets.get(name);
    const k = fold(name);
    const only = (found) => (found.length === 1 ? found[0] : null);
    if (folded.has(k)) return only(folded.get(k));
    // Short names are too alike for a slip to be told from another street.
    const near = k.length < 8 ? [] : [...folded].filter(([s]) => Math.abs(s.length - k.length) < 2 && oneSlip(k, s)).flatMap(([, found]) => found);
    if (near.length) return only(near);
    // "Loisto Wallininkatu": a building's name in front. "Itäinen" and the like tell streets apart, so they stay.
    const [first, ...rest] = name.split(' ');
    return rest.length && !firstWords.has(fold(first)) ? find(rest.join(' ')) : null;
  };
  return (want) => {
    const m = /^(.+) (\d+)$/.exec(want);
    const s = m && find(m[1]);
    const p = s?.points.get(Number(m[2]));
    return p ? { address: `${s.name} ${m[2]}`, p } : null;
  };
}

/** Every numbered address in Helsinki, from the city's open register (CC BY 4.0). */
async function readRegister() {
  const q = new URLSearchParams({
    service: 'WFS', version: '2.0.0', request: 'GetFeature', typeNames: 'avoindata:Helsinki_osoiteluettelo',
    propertyName: 'katunimi,osoitenumero,geom', cql_filter: 'osoitenumero IS NOT NULL', outputFormat: 'application/json', srsName: 'EPSG:4326',
  });
  const res = await fetch(`https://kartta.hel.fi/ws/geoserver/avoindata/wfs?${q}`, { signal: AbortSignal.timeout(90_000) });
  if (!res.ok) throw new Error(`it answered ${res.status}`);
  const { features, numberMatched } = await res.json();
  // Half a register could make a wrong street look like the only one that fits.
  if (!features?.length || features.length !== numberMatched) throw new Error('it answered only in part');
  return features.map((f) => ({ street: f.properties.katunimi, number: f.properties.osoitenumero, p: f.geometry.coordinates }));
}

async function readAll() {
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    const page = await browser.newPage({ userAgent: process.env.LISTINGS_USER_AGENT || 'listing-import-bot/1.0' });
    // Photos, fonts and other companies' trackers are not needed, so they are not loaded.
    await page.route('**/*', (r) => {
      const q = r.request();
      return ['image', 'media', 'font'].includes(q.resourceType()) || !/(^|\.)oikotie(cdn)?\.fi$/.test(new URL(q.url()).hostname) ? r.abort() : r.continue();
    });
    const cards = [];
    for (const search of SEARCHES) {
      if (cards.length) await sleep(PAUSE_MS);
      cards.push(...await readSearch(page, search));
    }
    return cards;
  } finally {
    await browser.close();
  }
}

/** Every card of one search, page by page. Throws rather than return a partial list. */
async function readSearch(page, search) {
  const cards = new Map();
  let total = null;
  let pages = 1;
  for (let n = 1; n <= pages; n++) {
    if (n > 1) await sleep(PAUSE_MS);
    const res = await page.goto(n === 1 ? search : `${search}?pagination=${n}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    if (res?.status() !== 200) throw new Error(`Page ${n} of ${search} answered ${res?.status()}; stopping`);
    await page.waitForSelector('a[href*="src=search"]', { timeout: 30_000 });
    await sleep(1500); // the rest of the page's cards
    // A card's other images are the agency's logo and the seller's portrait.
    const found = await page.$$eval('a[href*="src=search"]', (as) => as.map((a) => ({
      href: a.href, text: a.innerText, photo: a.querySelector('img[alt="Kohdekuva"]')?.getAttribute('src') ?? null,
    })));
    for (const c of found) cards.set(new URL(c.href).pathname, c);
    if (n === 1) {
      total = totalFrom(await page.title());
      if (!total) throw new Error('The page no longer states how many homes there are');
      pages = Math.ceil(total / found.length);
      if (pages > MAX_PAGES) throw new Error(`${pages} pages is more than expected`);
    }
  }
  if (cards.size < total * MIN_READ) throw new Error(`Read only ${cards.size} of ${total} homes; nothing sent`);
  console.log(`${search}: read ${cards.size} of ${total}`);
  return [...cards.values()];
}

async function geocode(want, key) {
  const q = new URLSearchParams({ text: `${want}, Helsinki`, size: '5', lang: 'fi' });
  const res = await fetch(`https://api.digitransit.fi/geocoding/v1/search?${q}`, { headers: { 'digitransit-subscription-key': key } });
  if (!res.ok) throw new Error(`Geocoder answered ${res.status}`);
  return pickPoint(want, (await res.json()).features ?? []);
}

async function main() {
  const dry = process.argv.includes('--dry-run');
  const { VITE_DIGITRANSIT_API_KEY: key, LISTINGS_IMPORT_TOKEN: token, API_URL = 'https://api.naapurustot.fi' } = process.env;
  if (!dry && (!key || !token)) throw new Error('VITE_DIGITRANSIT_API_KEY and LISTINGS_IMPORT_TOKEN are required');

  const area = areaShape(PNO); // before Oikotie is read, so a fault here costs it no requests
  const cards = await readAll();
  const parsed = cards.map(parseCard);
  const homes = parsed.filter(Boolean);
  console.log(`Read ${cards.length}: ${homes.length} with an address, price and size, ${homes.filter((h) => h.photo).length} of them with a photo`);
  if (homes.length < cards.length * MIN_LOCATED) throw new Error('Too many cards could not be read; the page may have changed');
  if (dry) {
    cards.filter((_, i) => !parsed[i]).slice(0, 8).forEach((c) => console.log('Unread:', c.text.replace(/\s+/g, ' ').split(' Kohdetta myy')[0]));
    console.log('Streets that cannot be looked up:', homes.filter((h) => !streetAndNumber(h.address)).length);
    return;
  }

  const points = new Map();
  for (const want of new Set(homes.map((h) => streetAndNumber(h.address)).filter(Boolean))) {
    points.set(want, await geocode(want, key));
    await sleep(120);
  }
  if ([...points.values()].includes(null)) {
    // Misspelt in the ad, perhaps. Without the register those homes are left out, as unknown ones are.
    try {
      const lookup = registerLookup(await readRegister());
      for (const [want, p] of points) {
        const hit = p ? null : lookup(want);
        if (!hit) continue;
        points.set(want, hit.p);
        console.log(`Spelling: "${want}" is ${hit.address}`);
      }
    } catch (e) {
      console.log(`::warning::Spellings were not corrected; the address register failed: ${e.message}`);
    }
  }
  const located = homes.map((h) => ({ ...h, p: points.get(streetAndNumber(h.address)) })).filter((h) => h.p);
  const missing = [...points].filter(([, p]) => !p).map(([want]) => want);
  if (missing.length) console.log(`Not located (${missing.length} addresses): ${missing.slice(0, 15).join('; ')}`);
  if (located.length < homes.length * MIN_LOCATED) throw new Error(`Located only ${located.length} of ${homes.length} homes; nothing sent`);
  const listings = located.filter((h) => inArea(h.p, area)).map(({ p, ...h }) => ({ ...h, lon: p[0], lat: p[1] }));
  console.log(`Located ${located.length}; ${listings.length} are in ${PNO}`);

  const res = await fetch(`${API_URL}/listings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ pno: PNO, listings }),
  });
  if (!res.ok) throw new Error(`The API answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  console.log('Saved', (await res.json()).saved);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
