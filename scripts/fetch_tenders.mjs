/**
 * Public construction projects put out to tender in Finland → src/data/tenders.json, which the
 * profile page's Tulossa tab draws.
 *
 *   node scripts/fetch_tenders.mjs            # network, ~1 min; NOT part of build:data
 *   node scripts/fetch_tenders.mjs --dry-run  # print the counts, write nothing
 *
 * Notices: TED, the EU's tender journal (keyless; reuse allowed with the source named), so only
 * contracts above the EU threshold plus smaller ones a buyer chose to publish there. Hilma has the
 * smaller national ones, but its API wants a key.
 * Points: the national address table in Syke's Ryhti register (keyless, CC BY 4.0).
 *
 * A pin is never a guess. About half the notices give no work-site address, and some that do give
 * the wrong one: the buyer's own office, or the address of the buyer's previous notice. So a
 * project is kept only when its street, house number and postal code all match the register, the
 * address is not the buyer's, and no other project of that buyer claims the same address — unless
 * the notice's own text names the street too.
 */
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../src/data/tenders.json');
const TED = 'https://api.ted.europa.eu/v3/notices/search';
const RYHTI = 'https://paikkatiedot.ymparisto.fi/geoserver/ryhti_building/ows';
/** Building takes a year or two, so tenders this old are still worth showing. */
export const MONTHS = 18;
const FIELDS = [
  'publication-number', 'publication-date', 'procedure-identifier', 'buyer-name', 'title-proc', 'description-proc',
  'contract-nature-main-proc', 'framework-agreement-lot', 'dps-usage-lot', 'winner-selection-status',
  'deadline-receipt-tender-date-lot', 'deadline-receipt-request-date-lot',
  'BT-5101(a)-Lot', 'BT-5121-Lot', 'BT-5101(a)-Procedure', 'BT-5121-Procedure', 'organisation-street-buyer',
];

const list = (v) => (v == null ? [] : [v].flat());
/** A TED text field ({ fin: "…" } or { fin: ["…"] }) in Finnish, else Swedish, else whatever there is. */
const text = (v) => String(list(v?.fin ?? v?.swe ?? Object.values(v ?? {})[0])[0] ?? '').replace(/\s+/g, ' ').trim();
const fold = (s) => s.normalize('NFD').replace(/[^\p{L}\d]/gu, '').toLowerCase();

/** "Pihlankatu 7 ja 9" → { street: "Pihlankatu", number: 7 }; null without a house number. */
export function parseStreet(s) {
  const m = /^\s*(\p{L}[^\d,;/]*?)\s+(\d{1,4})(?!\d)/u.exec(s ?? '');
  return m && !/^pl$|^pb$/i.test(m[1]) ? { street: m[1], number: Number(m[2]) } : null;
}
const keyOf = (a) => `${fold(a.street)} ${a.number}`;

/** A title without what the notice is, only what it is about. */
export function cleanTitle(s) {
  return s
    .replace(/^\d{6,}\s*\/\s*/, '')
    .replace(/^(?:(?:korjattu ilmoitus|korjausilmoitus|hankintailmoitus|osallistumispyyntö|osallistumisilmoittautuminen|tarjouspyyntö|urakkatarjouspyyntö)(?:\s*[:,–-]\s*|\s+(?=\p{Lu})))+/iu, '')
    .replace(/\s*[-–,:]\s*(?:korjausilmoitus|osallistumispyyntö|tarjouspyyntö|tarjouskilpailukutsu|osallistumisvaihe)\s*$/i, '')
    .trim();
}

const TRADE = /urak|rakennu|korjau|saneerau|laajennu|parannu|hankin|hanke|muuto|työt|sähkö|putki|ilmanvaihto|automaatio|uudis|kokonais|vaihe|osoite|helsin|espoo|vantaa|turku|tampere|kaupun|kunta|kunnan|asunnot|koulu|päiväk|lasten|(?:talon?$)/;
/** The words that tell one project from another: long, and not about the work or the trade. */
const words = (s) => (s.toLowerCase().match(/\p{L}{5,}/gu) ?? []).filter((w) => !TRADE.test(w)).map((w) => w.slice(0, 6));

/** The trades of one project share a beginning: "Viertolan koulun peruskorjaus ja laajennus, putkiurakka". */
export function commonTitle(titles) {
  const last = titles[titles.length - 1];
  let n = 0;
  while (n < last.length && titles.every((t) => t[n] === last[n])) n++;
  if (n === last.length) return last;
  // Back to the separator that leads to the trade; without one the cut would fall mid-phrase.
  const cut = /^(.*\S)\s*(?:[,:;/]|\s[–-])\s/u.exec(`${last.slice(0, n)} `)?.[1] ?? '';
  return cut.length >= 12 ? cut : last;
}

/**
 * Whether a buyer is an organisation. Private people publish here too (a farm building with an
 * EU subsidy), and a person's name and home address are not ours to put on a map, so a name
 * must look like an organisation's to pass.
 */
export const isOrganisation = (name) =>
  /(?:^|[\s-])(?:oyj?|abp?|ky|ry|rf|sr|rs|sf|hy|osk|ltd|koy|hsy|hus)(?=$|[\s.,)-])|kaupun|kunta|kunnan|kommun|stad(?:en)?(?=$|\s)|alue|yhtymä|samkommun|säätiö|stiftelse|seurakun|församling|yliopisto|universitet|opisto|virasto|laitos|verket|kiinteistö|osuuskun|yhdisty|förening|liitto|keskus/i.test(name);

/** TED notice → what this file needs of it, or null when it is not one construction project at one place. */
export function parseNotice(n) {
  const nature = n['contract-nature-main-proc'];
  if (nature && list(nature)[0] !== 'works') return { skip: 'notWorks' };
  if (list(n['framework-agreement-lot']).some((v) => v !== 'none') || list(n['dps-usage-lot']).some((v) => v !== 'none')) return { skip: 'framework' };
  const own = list(n['BT-5101(a)-Lot']).length ? 'Lot' : 'Procedure';
  const streets = [...new Map(list(n[`BT-5101(a)-${own}`]).map(parseStreet).filter(Boolean).map((a) => [keyOf(a), a])).values()];
  const pnos = [...new Set(list(n[`BT-5121-${own}`]).map((p) => /^\s*(\d{5})(?!\d)/.exec(p)?.[1]).filter(Boolean))];
  if (!streets.length || !pnos.length) return { skip: 'noAddress' };
  if (new Set(streets.map((a) => fold(a.street))).size > 1 || pnos.length > 1) return { skip: 'manyPlaces' };
  const at = { ...streets[0], pno: pnos[0] };
  if (!isOrganisation(text(n['buyer-name']))) return { skip: 'notOrganisation' };
  const title = text(n['title-proc']);
  if (/asfalt|päällyst/i.test(title)) return { skip: 'manyPlaces' }; // a year's paving, pinned to the depot
  const body = fold(`${title} ${text(n['description-proc'])}`);
  const buyers = list(n['organisation-street-buyer']).map(parseStreet).filter(Boolean).map(keyOf);
  const named = body.includes(fold(at.street));
  if (buyers.includes(keyOf(at)) && !named) return { skip: 'buyersOwn' };
  const deadlines = [...list(n['deadline-receipt-tender-date-lot']), ...list(n['deadline-receipt-request-date-lot'])].map((d) => d.slice(0, 10)).sort();
  return {
    at, named, title: cleanTitle(title), buyer: text(n['buyer-name']), id: n['publication-number'], proc: n['procedure-identifier'],
    published: n['publication-date'].slice(0, 10), deadline: deadlines.at(-1) ?? null,
  };
}

/** Publication number as a sortable pair: "12205-2026" is older than "9-2027". */
const serial = (id) => { const [n, y] = id.split('-').map(Number); return y * 1e7 + n; };

/**
 * Notices → projects. A procedure counts by its newest notice (the others were corrections);
 * one whose every result says "closed without a contract" is dropped; the trades of a project
 * (same buyer, same address, a name in common) become one.
 */
export function toProjects(notices, awards, skipped = {}) {
  const skip = (why) => { skipped[why] = (skipped[why] ?? 0) + 1; };
  const newest = new Map();
  for (const n of [...notices].sort((a, b) => serial(a['publication-number']) - serial(b['publication-number'])))
    newest.set(n['procedure-identifier'] ?? n['publication-number'], n);
  const outcome = new Map();
  for (const a of awards) {
    const s = list(a['winner-selection-status']);
    const was = outcome.get(a['procedure-identifier']);
    if (s.includes('selec-w') || was === 'awarded') outcome.set(a['procedure-identifier'], 'awarded');
    else if (s.length && s.every((x) => x === 'clos-nw')) outcome.set(a['procedure-identifier'], 'closed');
  }
  const places = new Map();
  for (const raw of newest.values()) {
    const n = parseNotice(raw);
    if (n.skip) { skip(n.skip); continue; }
    if (outcome.get(n.proc) === 'closed') { skip('noContract'); continue; }
    const k = `${fold(n.buyer)}|${keyOf(n.at)}|${n.at.pno}`;
    places.set(k, [...(places.get(k) ?? []), n]);
  }
  const out = [];
  for (const here of places.values()) {
    const groups = [];
    for (const n of here) {
      const w = new Set(words(n.title));
      const mine = groups.filter((g) => g.some((o) => o.title === n.title || words(o.title).some((x) => w.has(x))));
      const rest = groups.filter((g) => !mine.includes(g));
      groups.splice(0, groups.length, ...rest, [...mine.flat(), n]);
    }
    for (const g of groups) {
      if (groups.length > 1 && !g.some((n) => n.named)) { skip('sharedAddress'); continue; }
      g.sort((a, b) => serial(a.id) - serial(b.id));
      const last = g[g.length - 1];
      out.push({
        at: last.at, title: commonTitle(g.map((n) => n.title)), buyer: last.buyer, id: last.id, published: last.published,
        deadline: g.map((n) => n.deadline).filter(Boolean).sort().at(-1) ?? null,
        awarded: g.some((n) => outcome.get(n.proc) === 'awarded'),
      });
    }
  }
  return out;
}

/** The register's point for exactly this street, number and postal code, or null. */
export function pointFor(at, rows) {
  const s = fold(at.street);
  const hits = rows
    .filter(({ properties: p }) => p.postal_code === at.pno && p.number_part_of_address_number === at.number && [p.address_name_fin, p.address_name_swe].some((n) => n && fold(n) === s))
    // The plain number before its staircases, then a fixed order, so two runs agree.
    .sort((a, b) => (a.properties.subdivision_letter_of_address_number ?? '').localeCompare(b.properties.subdivision_letter_of_address_number ?? '') || String(a.id).localeCompare(String(b.id)));
  if (!hits.length) return null;
  const [lon, lat] = hits[0].geometry.coordinates;
  // Two far-apart houses under one address: which one is meant cannot be told.
  const far = hits.some(({ geometry: { coordinates: [x, y] } }) => Math.hypot((x - lon) * 111_320 * Math.cos((lat * Math.PI) / 180), (y - lat) * 111_320) > 500);
  return far ? null : [Number(lon.toFixed(5)), Number(lat.toFixed(5))];
}

async function json(url, init) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { ...init, signal: AbortSignal.timeout(90_000) });
      if (!r.ok) throw Object.assign(new Error(`${new URL(url).host} answered ${r.status}: ${(await r.text()).slice(0, 200)}`), { final: r.status < 500 && r.status !== 429 });
      return await r.json();
    } catch (e) {
      if (i === 3 || e.final) throw e;
      await new Promise((ok) => setTimeout(ok, 2000 * 2 ** i));
    }
  }
}

/** Every Finnish works notice of a type since a date. Throws rather than return a part. */
async function ted(type, since) {
  const seen = new Map();
  for (let page = 1; ; page++) {
    const d = await json(TED, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: `buyer-country=FIN AND contract-nature=works AND notice-type=${type} AND publication-date>=${since.replaceAll('-', '')} SORT BY publication-number`, fields: FIELDS, limit: 250, page, scope: 'ALL' }),
    });
    if (d.timedOut) throw new Error('TED timed out');
    for (const n of d.notices) seen.set(n['publication-number'], n);
    if (seen.size >= d.totalNoticeCount && seen.size) return [...seen.values()];
    if (!d.notices.length) throw new Error(`TED gave ${seen.size} of ${d.totalNoticeCount} ${type} notices`);
  }
}

async function addresses(places) {
  const pairs = [...new Set(places.map((a) => `(postal_code='${a.pno}' AND number_part_of_address_number=${a.number})`))];
  const batches = [];
  for (let i = 0; i < pairs.length; i += 15) batches.push(pairs.slice(i, i + 15));
  const rows = [];
  const next = async () => {
    const batch = batches.pop();
    if (!batch) return;
    const q = new URLSearchParams({
      service: 'WFS', version: '2.0.0', request: 'GetFeature', typeNames: 'ryhti_building:open_address', outputFormat: 'application/json', srsName: 'EPSG:4326',
      propertyName: 'address_name_fin,address_name_swe,number_part_of_address_number,subdivision_letter_of_address_number,postal_code,location_geometry_data',
      cql_filter: batch.join(' OR '),
    });
    const d = await json(`${RYHTI}?${q}`);
    if (d.features.length !== d.numberMatched) throw new Error(`Ryhti gave ${d.features.length} of ${d.numberMatched} addresses`);
    rows.push(...d.features);
    await next();
  };
  await Promise.all([next(), next(), next()]);
  return rows;
}

async function main() {
  const today = new Date();
  const from = new Date(today);
  from.setUTCMonth(from.getUTCMonth() - MONTHS);
  const since = from.toISOString().slice(0, 10);
  const [notices, awards] = await Promise.all([ted('cn-standard', since), ted('can-standard', since)]);
  const skipped = {};
  const projects = toProjects(notices, awards, skipped);
  const rows = await addresses(projects.map((p) => p.at));
  const items = [], lost = [];
  for (const { at, ...p } of projects) {
    const c = pointFor(at, rows);
    if (c) items.push({ ...p, address: `${at.street} ${at.number}`, pno: at.pno, lon: c[0], lat: c[1] });
    else lost.push(`${at.street} ${at.number}, ${at.pno}`);
  }
  items.sort((a, b) => serial(b.id) - serial(a.id));
  console.log(`${notices.length} notices and ${awards.length} results since ${since}; procedures left out:`, skipped);
  console.log(`${projects.length} projects, ${items.length} located; not in the register: ${lost.slice(0, 40).join('; ')}`);
  if (process.argv.includes('--dry-run')) return;
  if (items.length < projects.length / 2) throw new Error('Too few addresses located; nothing written');
  writeFileSync(OUT, `{"snapshot":"${today.toISOString().slice(0, 10)}","since":"${since}","items":[\n${items.map((i) => JSON.stringify(i)).join(',\n')}\n]}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
