#!/usr/bin/env node
/**
 * PO-4 part 4: regenerate the data-derived sections of public/llms.txt and
 * public/llms-full.txt so the AI-assistant reference never drifts from the actual
 * layer catalogue, data sources, and build date. Runs in the `build:pages` chain.
 *
 * What is regenerated (everything else — the curated prose — is preserved in place):
 *   - llms-full.txt "## 4. Data layers": the grouped layer catalogue, derived from
 *     LAYER_GROUPS (LayerSelector.tsx) + the layer labels/explanations in the locale.
 *   - llms-full.txt "## 7. Data sources and licensing": one row per publisher with the
 *     layers it provides + its licence, derived from src/data/data_sources.json.
 *   - "Last reviewed: YYYY": the year from src/data/build_metadata.json.
 *   - llms.txt "Primary data sources:" sentence: the publisher list from the registry.
 *
 * The colorScales.ts → formatting.ts → i18n.ts chain reaches Vite-only `?url`
 * specifiers, so it can't be imported under plain Node; instead the LAYERS triples
 * (id / labelKey / property) are STATICALLY EXTRACTED from colorScales.ts by regex,
 * which is sufficient to map a registry metric (a property) to its display label.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const r = (...p) => resolve(ROOT, ...p);

const en = JSON.parse(readFileSync(r('src/locales/en.json'), 'utf-8'));
const registry = JSON.parse(readFileSync(r('src/data/data_sources.json'), 'utf-8'));
const buildMeta = JSON.parse(readFileSync(r('src/data/build_metadata.json'), 'utf-8'));
const colorScalesSrc = readFileSync(r('src/utils/colorScales.ts'), 'utf-8');
const layerSelectorSrc = readFileSync(r('src/components/LayerSelector.tsx'), 'utf-8');
const planning = JSON.parse(readFileSync(r('scripts/area_planning.json'), 'utf-8'));
const planningManifest = JSON.parse(readFileSync(r('src/data/planning_manifest.json'), 'utf-8'));

// --- Static extraction: LAYERS triples (id, labelKey, property) ---
const layerById = new Map();
const idByProperty = new Map();
// Other fields may sit between labelKey and property (a layer's crossCountryNoteKey or
// byCountry does); requiring them adjacent silently dropped those layers. The gap may
// not cross the next layer's `id:`.
const re = /\bid:\s*'([^']+)',\s*labelKey:\s*'([^']+)',(?:(?!\bid:\s*')[\s\S])*?\bproperty:\s*'([^']+)'/g;
for (let m; (m = re.exec(colorScalesSrc)); ) {
  const [, id, labelKey, property] = m;
  layerById.set(id, { id, labelKey, property, label: en[labelKey] ?? id });
  idByProperty.set(property, id);
}

// --- LAYER_GROUPS (group labelKey → ordered layer ids) ---
const groups = [];
const gre = /labelKey:\s*'(layers\.[^']+)',\s*ids:\s*\[([^\]]*)\]/g;
for (let m; (m = gre.exec(layerSelectorSrc)); ) {
  const labelKey = m[1];
  const ids = [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  groups.push({ label: en[labelKey] ?? labelKey, ids });
}

// --- Section 4: grouped layer catalogue ---
function buildLayerCatalogue() {
  const lines = ['## 4. Data layers', '',
    'naapurustot.fi presents the following indicators, grouped as in the app. Each is',
    'an area-level statistic shown on the map and on every neighbourhood profile where',
    'data is available. This catalogue is generated from the live layer registry.', ''];
  for (const g of groups) {
    const items = g.ids.map((id) => layerById.get(id)).filter(Boolean);
    if (items.length === 0) continue;
    lines.push(`### ${g.label}`);
    for (const it of items) {
      const expl = en[`metric_explanation.${it.id}`];
      lines.push(`- **${it.label}**${expl ? ` — ${expl}` : ''}`);
    }
    lines.push('');
  }
  lines.push('Quality Index is a composite score (see section 5). Not every metric is',
    'available for every area; missing values are shown as blank, never estimated.', '');
  return lines.join('\n');
}

// --- Section 7: data sources & licensing (one row per publisher) ---
const LICENCE_LABEL = (l) => (l && l.toLowerCase() !== 'open' ? l : 'Open / public');
function buildSourcesTable() {
  // publisher id → set of layer labels it provides (via metric property → layer)
  const byPub = new Map();
  for (const [prop, meta] of Object.entries(registry.metrics ?? {})) {
    if (!meta || meta.stored === false) continue;
    const pub = meta.publisher;
    if (!pub) continue;
    const id = idByProperty.get(prop);
    const label = id ? layerById.get(id)?.label : null;
    if (!byPub.has(pub)) byPub.set(pub, new Set());
    if (label) byPub.get(pub).add(label);
  }
  const lines = ['## 7. Data sources and licensing', '',
    'Generated from the data-source registry; every metric traces to one of these',
    'publishers.', '', '| Source | Provides | Licence |', '|---|---|---|'];
  // Order publishers by how many layers they provide (richest first).
  const ordered = [...byPub.entries()].sort((a, b) => b[1].size - a[1].size);
  for (const [pubId, labels] of ordered) {
    const pub = registry.publishers?.[pubId] ?? { name: pubId, license: 'Open' };
    const provides = [...labels].sort().join(', ') || '—';
    lines.push(`| ${pub.name} | ${provides} | ${LICENCE_LABEL(pub.license)} |`);
  }
  lines.push('');
  return lines.join('\n');
}

// --- Section: Kaavat ja hankkeet (planning corpus, CF-10) ---
function buildPlanningSection(heading) {
  let projects = 0;
  let plans = 0;
  for (const arr of Object.values(planning)) {
    for (const e of arr) {
      if (e.kind === 'plan') plans++;
      else projects++;
    }
  }
  const pnoCount = Object.keys(planning).length;
  const planCities = (planningManifest.plans?.cities ?? []).join(', ');
  return [heading, '',
    'naapurustot.fi also publishes a planning corpus — land-use plans (asemakaavat)',
    'and infrastructure projects (rata- ja tiehankkeet) — alongside the statistical',
    `layers. It currently covers ${projects + plans} entries across ${pnoCount} postal-code`,
    `areas: ${projects} infrastructure projects and ${plans} detailed plans.`, '',
    `- **Infrastructure projects** are nationwide, sourced from Väylävirasto (the`,
    '  Finnish Transport Infrastructure Agency): rail and road projects with status',
    '  and schedule.',
    `- **Detailed plans (asemakaavat)** currently cover ${planManifestCityList(planCities)},`,
    '  sourced from each municipality\'s open zoning WFS. Plan geometry is real, not a',
    '  proxy.',
    '',
    'National zoning coverage is incomplete because Finland has no single national',
    'zoning register yet; it is expected once the Ryhti built-environment information',
    'system (SYKE) reaches national coverage around 2029. Until then, plans are added',
    'city by city as open WFS endpoints become available.',
    '',
    'This corpus is downloadable as `naapurustot.fi/avoin-data/naapurustot_kaavat_hankkeet.csv`',
    '(long format: pno, region, type, status, name, date, source URL) and is attached',
    'per area in the static API at `https://naapurustot.fi/api/v1/areas/{postal_code}.json`',
    'under a `planning` array.', ''].join('\n');
}
function planManifestCityList(cities) {
  return cities && cities.length ? cities : 'a small set of cities';
}

// --- Idempotently insert/replace a "## " section (by its heading) ---
function upsertSection(text, heading, body, beforeHeading) {
  const start = text.indexOf(heading);
  if (start !== -1) {
    const next = text.indexOf('\n## ', start + heading.length);
    if (next === -1) return text.slice(0, start) + body.trimEnd() + '\n';
    return text.slice(0, start) + body.trimEnd() + '\n\n' + text.slice(next + 1);
  }
  const section = body.trimEnd() + '\n\n';
  if (beforeHeading) {
    const at = text.indexOf(beforeHeading);
    if (at !== -1) return text.slice(0, at) + section + text.slice(at);
  }
  return text.trimEnd() + '\n\n' + body.trimEnd() + '\n';
}

// --- Splice a regenerated body between two "## N." headers ---
function replaceSection(text, header, nextHeader, body) {
  const start = text.indexOf(header);
  const end = text.indexOf(nextHeader, start + header.length);
  if (start === -1 || end === -1) {
    console.warn(`generate-llms: could not locate section ${header.trim()}`);
    return text;
  }
  return text.slice(0, start) + body.trimEnd() + '\n\n' + text.slice(end);
}

const year = String(buildMeta.generated ?? '').slice(0, 4) || '2026';

// --- llms-full.txt ---
let full = readFileSync(r('public/llms-full.txt'), 'utf-8');
full = full.replace(/Last reviewed: \d{4}/, `Last reviewed: ${year}`);
full = replaceSection(full, '## 4. Data layers', '## 5. ', buildLayerCatalogue());
full = replaceSection(full, '## 7. Data sources and licensing', '## 8. ', buildSourcesTable());
const FULL_PLANNING_HEADING = '## 10. Kaavat ja hankkeet — planning and infrastructure projects';
full = upsertSection(full, FULL_PLANNING_HEADING, buildPlanningSection(FULL_PLANNING_HEADING));
writeFileSync(r('public/llms-full.txt'), full);

// --- llms.txt: regenerate the "Primary data sources:" sentence ---
const pubNames = [...new Set(Object.values(registry.metrics ?? {})
  .filter((m) => m && m.stored !== false && m.publisher)
  .map((m) => registry.publishers?.[m.publisher]?.name)
  .filter(Boolean))];
const sourcesSentence = `Primary data sources: ${pubNames.join(', ')}. ` +
  'Statistics Finland data is licensed CC BY 4.0; OpenStreetMap data under the ODbL. ' +
  'Swedish areas use Statistics Sweden (SCB) DeSO statistics and other Swedish public sources; ' +
  'Norwegian areas use Statistics Norway (SSB) statistics for delområder and municipalities (CC BY 4.0) and other Norwegian public sources; ' +
  'Dutch areas use Statistics Netherlands (CBS) statistics for wijken and municipalities (CC BY 4.0) and other Dutch public sources; ' +
  'Irish areas use Central Statistics Office (CSO) statistics for Electoral Divisions (CC BY 4.0) and other Irish public sources; ' +
  'British areas use the censuses and income estimates of the Office for National Statistics, National Records of Scotland and NISRA for small areas (Open Government Licence v3.0) and other UK public sources; ' +
  'Spanish areas use the National Statistics Institute (INE) statistics for census sections (CC BY 4.0) and other Spanish public sources; ' +
  'French areas use INSEE statistics for IRIS and 200 m squares (Licence Ouverte 2.0) and other French public sources.';
let brief = readFileSync(r('public/llms.txt'), 'utf-8');
brief = brief.replace(/Primary data sources:[^\n]*\n/, sourcesSentence + '\n');
const BRIEF_PLANNING_HEADING = '## Kaavat ja hankkeet (planning & infrastructure)';
brief = upsertSection(brief, BRIEF_PLANNING_HEADING, buildPlanningSection(BRIEF_PLANNING_HEADING), '## Attribution');
writeFileSync(r('public/llms.txt'), brief);

console.log(`generate-llms: regenerated ${layerById.size} layers across ${groups.length} groups, ` +
  `${new Set(Object.values(registry.metrics ?? {}).map((m) => m?.publisher).filter(Boolean)).size} publishers, year ${year}.`);
