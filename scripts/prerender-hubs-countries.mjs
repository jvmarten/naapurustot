/**
 * Hub pages for the regions of the countries other than Finland (Sweden's 71 FA25 regions,
 * Norway's 85 economic regions), in all three languages, at the same /kaupunki/, /en/city/
 * and /sv/stad/ routes as Finland's seutukunta hubs. Called from prerender-hubs.mjs, which
 * passes its page shell and helpers so every country's hubs share one template, one
 * head-integrity check and one stylesheet.
 *
 * Region hubs and municipality pages (at Finland's /kunta/ routes), but no ranking pages,
 * comparison pages or social cards. Each of those is a separate decision about page count
 * and about which metrics to rank (docs/SWEDEN_EXPANSION.md §18).
 *
 * Every figure is the country's own: the area rows straight from its build input, the region
 * figures from region_aggregates.json (computeMetroAverages, the same numbers the map shows
 * for the region). Nothing here is put on a scale with Finland's. A country is one entry in
 * HUBS.
 */
import { HOME_ORIGIN } from '../src/utils/site.ts';
import { regionCountry } from '../src/utils/countries.ts';
import { readFileSync } from 'fs';
import { join } from 'path';
import { loadCountryFeatures } from './lib/country-files.mjs';

/** The texts below get their counts already formatted, as strings. */
const one = (n) => String(n) === '1';

const TEXT_SE = {
  fi: {
    title: (r) => `${r} (Ruotsi) — RegSO-alueet ja tilastot | naapurustot.fi`,
    desc: (r, n) => `${r}, Ruotsi: ${n} RegSO-tilastoaluetta ja niiden tilastot — väkiluku, taloudellinen standardi, työllisyys, asuminen ja palvelut. Lähde: SCB.`,
    lead: (r, n, pop, k) => `${r} on Ruotsin toiminnallinen analyysialue (FA25), johon kuuluu ${k === 1 ? 'yksi kunta' : `${k} kuntaa`}. naapurustot.fi kattaa sen ${n} RegSO-tilastoaluetta, joissa asuu noin ${pop} ihmistä.`,
    summary: (n, pop) => `${n} RegSO-aluetta · noin ${pop} asukasta`,
    country: 'Ruotsi',
    statsHeading: 'Alueen tunnusluvut',
    munisHeading: 'Kunnat',
    areasHeading: 'RegSO-alueet',
    tableCaption: (r) => `${r} — RegSO-alueet väkiluvun mukaan`,
    colArea: 'Alue', colCode: 'Aluekoodi', colPop: 'Väkiluku', colIncome: 'Taloudellinen standardi (mediaani)',
    mapCta: (r) => `Avaa ${r} kartalla`,
    sources: 'Lähde: Statistiska centralbyrån (SCB), RegSO 2025 -aluejako, CC0. Alueet: Tillväxtverketin toiminnalliset analyysialueet FA25. Määritelmät noudattavat SCB:tä, eikä lukuja verrata Suomen lukuihin samalla asteikolla.',
    footer: 'Tiedot: Statistiska centralbyrån (SCB), Skolverket, OpenStreetMap ja muut avoimet julkiset lähteet.',
    back: '← Kaikki alueet',
    dirHeading: 'Ruotsi',
    dirLead: (n, pop) => `${n} Ruotsin toiminnallista analyysialuetta (FA25), yhteensä noin ${pop} asukasta.`,
    dirCaption: 'Ruotsin alueet',
    colRegion: 'Alue', colAreas: 'RegSO-alueita',
  },
  en: {
    title: (r) => `${r} (Sweden) — RegSO areas & statistics | naapurustot.fi`,
    desc: (r, n) => `${r}, Sweden: ${n} RegSO statistical areas and their statistics — population, economic standard, employment, housing and services. Source: SCB.`,
    lead: (r, n, pop, k) => `${r} is a Swedish functional analysis region (FA25) made up of ${k === 1 ? 'one municipality' : `${k} municipalities`}. naapurustot.fi covers its ${n} RegSO statistical areas, home to about ${pop} people.`,
    summary: (n, pop) => `${n} RegSO areas · about ${pop} residents`,
    country: 'Sweden',
    statsHeading: 'The region in figures',
    munisHeading: 'Municipalities',
    areasHeading: 'RegSO areas',
    tableCaption: (r) => `${r} — RegSO areas by population`,
    colArea: 'Area', colCode: 'Area code', colPop: 'Population', colIncome: 'Economic standard (median)',
    mapCta: (r) => `Open ${r} on the map`,
    sources: 'Source: Statistics Sweden (SCB), RegSO 2025 areas, CC0. Regions: Tillväxtverket\'s functional analysis regions FA25. Definitions follow SCB and are never put on one scale with Finland\'s figures.',
    footer: 'Data: Statistics Sweden (SCB), Skolverket, OpenStreetMap and other open public sources.',
    back: '← All areas',
    dirHeading: 'Sweden',
    dirLead: (n, pop) => `${n} Swedish functional analysis regions (FA25), about ${pop} residents in all.`,
    dirCaption: 'Swedish regions',
    colRegion: 'Region', colAreas: 'RegSO areas',
  },
  sv: {
    title: (r) => `${r} (Sverige) — RegSO-områden och statistik | naapurustot.fi`,
    desc: (r, n) => `${r}, Sverige: ${n} RegSO-områden och deras statistik — folkmängd, ekonomisk standard, sysselsättning, boende och service. Källa: SCB.`,
    lead: (r, n, pop, k) => `${r} är en funktionell analysregion (FA25) i Sverige med ${k === 1 ? 'en kommun' : `${k} kommuner`}. naapurustot.fi täcker dess ${n} RegSO-områden, där omkring ${pop} personer bor.`,
    summary: (n, pop) => `${n} RegSO-områden · omkring ${pop} invånare`,
    country: 'Sverige',
    statsHeading: 'Regionen i siffror',
    munisHeading: 'Kommuner',
    areasHeading: 'RegSO-områden',
    tableCaption: (r) => `${r} — RegSO-områden efter folkmängd`,
    colArea: 'Område', colCode: 'Områdeskod', colPop: 'Folkmängd', colIncome: 'Ekonomisk standard (median)',
    mapCta: (r) => `Öppna ${r} på kartan`,
    sources: 'Källa: Statistiska centralbyrån (SCB), RegSO 2025, CC0. Regioner: Tillväxtverkets funktionella analysregioner FA25. Definitionerna följer SCB och ställs aldrig på samma skala som Finlands siffror.',
    footer: 'Data: Statistiska centralbyrån (SCB), Skolverket, OpenStreetMap och andra öppna offentliga källor.',
    back: '← Alla områden',
    dirHeading: 'Sverige',
    dirLead: (n, pop) => `${n} svenska funktionella analysregioner (FA25), sammanlagt omkring ${pop} invånare.`,
    dirCaption: 'Svenska regioner',
    colRegion: 'Region', colAreas: 'RegSO-områden',
  },
};

/** Region figures shown on the hub: SCB's measures, each formatted as on the map. */
const STATS_SE = [
  { prop: 'economic_standard_median', label: 'layer.economic_standard', fmt: 'sek' },
  { prop: 'unemployment_rate', label: 'layer.unemployment', fmt: 'pct' },
  { prop: 'employment_rate', label: 'layer.employment_rate', fmt: 'pct' },
  { prop: 'higher_education_rate', label: 'layer.education', fmt: 'pct' },
  { prop: 'foreign_background_pct', label: 'layer.foreign_background', fmt: 'pct' },
  { prop: 'elderly_ratio_pct', label: 'layer.elderly_ratio', fmt: 'pct' },
  { prop: 'ownership_rate', label: 'layer.ownership', fmt: 'pct' },
];

/**
 * Kommun figures: properties the pipeline writes per kommun (is_proxy), shown on a kommun
 * page only when every RegSO of the kommun carries the same value — that value is then the
 * kommun's published figure, read back, not a sum or average of ours. Where a source is
 * finer than the kommun (rent in Stockholm's and Malmö's districts) the values differ and
 * the row is left out rather than summarised.
 */
const MUNI_STATS_SE = [
  { prop: 'he_kika', label: 'layer.avg_age', fmt: 'years' },
  { prop: 'house_price_sek', label: 'layer.house_price_se', fmt: 'sek' },
  { prop: 'rent_sqm_month_sek', label: 'layer.rent_se', fmt: 'dec0' },
  { prop: 'job_self_sufficiency', label: 'layer.job_self_sufficiency', fmt: 'pct0' },
  { prop: 'pensioners_6574_pct', label: 'layer.pensioners_se', fmt: 'pct' },
  { prop: 'sickness_days', label: 'layer.sickness_se', fmt: 'dec1' },
  { prop: 'broadband_coverage_pct', label: 'layer.broadband_coverage', fmt: 'pct' },
  { prop: 'population_projection_pct', label: 'layer.population_projection', fmt: 'signed' },
];
const YEARS = { fi: 'v', en: 'yrs', sv: 'år' };

const MUNI_TEXT_SE = {
  fi: {
    title: (m) => `${m} (Ruotsi) — RegSO-alueet ja tilastot | naapurustot.fi`,
    desc: (m, n) => `${m}, Ruotsi: kunnan ${n} RegSO-tilastoaluetta ja niiden tilastot — väkiluku, taloudellinen standardi, asuminen ja palvelut. Lähde: SCB.`,
    lead: (m, r, n, pop) => `${m} on ruotsalainen kunta, joka kuuluu toiminnalliseen analyysialueeseen ${r}. naapurustot.fi kattaa kunnan ${n} RegSO-tilastoaluetta, joissa asuu noin ${pop} ihmistä.`,
    statsHeading: 'Kunnan tunnusluvut',
    statsNote: 'Kunnan omat luvut (SCB, Kolada, PTS), samat jotka kartta näyttää kunnan jokaiselle alueelle.',
    regionLabel: 'Alue',
    tableCaption: (m) => `${m} — RegSO-alueet väkiluvun mukaan`,
  },
  en: {
    title: (m) => `${m} (Sweden) — RegSO areas & statistics | naapurustot.fi`,
    desc: (m, n) => `${m}, Sweden: the municipality's ${n} RegSO statistical areas and their statistics — population, economic standard, housing and services. Source: SCB.`,
    lead: (m, r, n, pop) => `${m} is a Swedish municipality in the ${r} functional analysis region. naapurustot.fi covers its ${n} RegSO statistical areas, home to about ${pop} people.`,
    statsHeading: 'The municipality in figures',
    statsNote: 'The municipality\'s own figures (SCB, Kolada, PTS), the same the map shows for each of its areas.',
    regionLabel: 'Region',
    tableCaption: (m) => `${m} — RegSO areas by population`,
  },
  sv: {
    title: (m) => `${m} (Sverige) — RegSO-områden och statistik | naapurustot.fi`,
    desc: (m, n) => `${m}, Sverige: kommunens ${n} RegSO-områden och deras statistik — folkmängd, ekonomisk standard, boende och service. Källa: SCB.`,
    lead: (m, r, n, pop) => `${m} är en kommun i Sverige, i den funktionella analysregionen ${r}. naapurustot.fi täcker kommunens ${n} RegSO-områden, där omkring ${pop} personer bor.`,
    statsHeading: 'Kommunen i siffror',
    statsNote: 'Kommunens egna siffror (SCB, Kolada, PTS), samma som kartan visar för vart och ett av dess områden.',
    regionLabel: 'Region',
    tableCaption: (m) => `${m} — RegSO-områden efter folkmängd`,
  },
};

const TEXT_NO = {
  fi: {
    title: (r) => `${r} (Norja) — asuinalueet ja tilastot | naapurustot.fi`,
    desc: (r, n) => `${r}, Norja: ${one(n) ? 'tilastoalue ja sen' : `${n} tilastoaluetta ja niiden`} tilastot — väkiluku, kotitalouksien tulot, työllisyys, asuminen ja palvelut. Lähde: SSB.`,
    lead: (r, n, pop, k) => `${r} on Norjan talousalue, johon kuuluu ${k === 1 ? 'yksi kunta' : `${k} kuntaa`}. naapurustot.fi kattaa sen ${one(n) ? 'ainoan tilastoalueen (delområde), jolla' : `${n} tilastoaluetta (delområde), joissa`} asuu noin ${pop} ihmistä.`,
    summary: (n, pop) => `${n} ${one(n) ? 'tilastoalue' : 'tilastoaluetta'} · noin ${pop} asukasta`,
    country: 'Norja',
    statsHeading: 'Alueen tunnusluvut',
    munisHeading: 'Kunnat',
    areasHeading: 'Tilastoalueet',
    tableCaption: (r) => `${r} — tilastoalueet väkiluvun mukaan`,
    colArea: 'Alue', colCode: 'Aluekoodi', colPop: 'Väkiluku', colIncome: 'Kotitalouden tulot verojen jälkeen (mediaani)',
    mapCta: (r) => `Avaa ${r} kartalla`,
    sources: 'Lähde: Statistisk sentralbyrå (SSB), CC BY 4.0. Alueet: SSB:n tilastoalueet ja talousalueet, rajat © Kartverket. Tulot ovat Norjan kruunuina kotitaloutta kohden. Määritelmät noudattavat SSB:tä, eivätkä luvut ole suoraan verrattavissa Suomen lukuihin.',
    footer: 'Tiedot: Statistisk sentralbyrå (SSB), Utdanningsdirektoratet, OpenStreetMap ja muut avoimet julkiset lähteet.',
    back: '← Kaikki alueet',
    dirHeading: 'Norja',
    dirLead: (n, pop) => `${n} Norjan talousaluetta, yhteensä noin ${pop} asukasta.`,
    dirCaption: 'Norjan alueet',
    colRegion: 'Alue', colAreas: 'Tilastoalueita',
  },
  en: {
    title: (r) => `${r} (Norway) — neighbourhoods & statistics | naapurustot.fi`,
    desc: (r, n) => `${r}, Norway: ${one(n) ? 'one statistical tract and its' : `${n} statistical tracts and their`} statistics — population, household income, employment, housing and services. Source: SSB.`,
    lead: (r, n, pop, k) => `${r} is a Norwegian economic region made up of ${k === 1 ? 'one municipality' : `${k} municipalities`}. naapurustot.fi covers its ${one(n) ? 'one statistical tract (delområde)' : `${n} statistical tracts (delområder)`}, home to about ${pop} people.`,
    summary: (n, pop) => `${n} statistical ${one(n) ? 'tract' : 'tracts'} · about ${pop} residents`,
    country: 'Norway',
    statsHeading: 'The region in figures',
    munisHeading: 'Municipalities',
    areasHeading: 'Statistical tracts',
    tableCaption: (r) => `${r} — statistical tracts by population`,
    colArea: 'Area', colCode: 'Tract code', colPop: 'Population', colIncome: 'Household income after tax (median)',
    mapCta: (r) => `Open ${r} on the map`,
    sources: 'Source: Statistics Norway (SSB), CC BY 4.0. Areas: SSB\'s statistical tracts and economic regions, boundaries © Kartverket. Income is in Norwegian kroner per household. Definitions follow SSB, and the figures do not compare directly with Finland\'s.',
    footer: 'Data: Statistics Norway (SSB), Utdanningsdirektoratet, OpenStreetMap and other open public sources.',
    back: '← All areas',
    dirHeading: 'Norway',
    dirLead: (n, pop) => `${n} Norwegian economic regions, about ${pop} residents in all.`,
    dirCaption: 'Norwegian regions',
    colRegion: 'Region', colAreas: 'Tracts',
  },
  sv: {
    title: (r) => `${r} (Norge) — bostadsområden och statistik | naapurustot.fi`,
    desc: (r, n) => `${r}, Norge: ${one(n) ? 'ett statistikområde och dess' : `${n} statistikområden och deras`} statistik — folkmängd, hushållsinkomst, sysselsättning, boende och service. Källa: SSB.`,
    lead: (r, n, pop, k) => `${r} är en ekonomisk region i Norge med ${k === 1 ? 'en kommun' : `${k} kommuner`}. naapurustot.fi täcker dess ${one(n) ? 'enda statistikområde (delområde)' : `${n} statistikområden (delområder)`}, där omkring ${pop} personer bor.`,
    summary: (n, pop) => `${n} ${one(n) ? 'statistikområde' : 'statistikområden'} · omkring ${pop} invånare`,
    country: 'Norge',
    statsHeading: 'Regionen i siffror',
    munisHeading: 'Kommuner',
    areasHeading: 'Statistikområden',
    tableCaption: (r) => `${r} — statistikområden efter folkmängd`,
    colArea: 'Område', colCode: 'Områdeskod', colPop: 'Folkmängd', colIncome: 'Hushållsinkomst efter skatt (median)',
    mapCta: (r) => `Öppna ${r} på kartan`,
    sources: 'Källa: Statistisk sentralbyrå (SSB), CC BY 4.0. Områden: SSB:s delområden och ekonomiska regioner, gränser © Kartverket. Inkomsten är i norska kronor per hushåll. Definitionerna följer SSB, och siffrorna är inte direkt jämförbara med Finlands.',
    footer: 'Data: Statistisk sentralbyrå (SSB), Utdanningsdirektoratet, OpenStreetMap och andra öppna offentliga källor.',
    back: '← Alla områden',
    dirHeading: 'Norge',
    dirLead: (n, pop) => `${n} norska ekonomiska regioner, sammanlagt omkring ${pop} invånare.`,
    dirCaption: 'Norska regioner',
    colRegion: 'Region', colAreas: 'Statistikområden',
  },
};

/** Norway publishes most of these per kommune, so the region's figure is their mean weighted
 *  by residents (computeMetroAverages), as the map shows it. */
const STATS_NO = [
  { prop: 'household_income_nok', label: 'layer.household_income_no', fmt: 'sek' },
  { prop: 'house_price_sqm_nok', label: 'layer.house_price_no', fmt: 'krm2' },
  { prop: 'unemployment_rate', label: 'layer.unemployment', fmt: 'pct' },
  { prop: 'employment_rate', label: 'layer.employment_rate', fmt: 'pct' },
  { prop: 'higher_education_rate', label: 'layer.education', fmt: 'pct' },
  { prop: 'foreign_background_pct', label: 'layer.foreign_background', fmt: 'pct' },
  { prop: 'elderly_ratio_pct', label: 'layer.elderly_67', fmt: 'pct' },
  { prop: 'ownership_rate', label: 'layer.ownership', fmt: 'pct' },
];

const MUNI_STATS_NO = [
  { prop: 'he_kika', label: 'layer.avg_age', fmt: 'years' },
  { prop: 'house_price_sqm_nok', label: 'layer.house_price_no', fmt: 'krm2' },
  { prop: 'employment_rate', label: 'layer.employment_rate', fmt: 'pct' },
  { prop: 'unemployment_rate', label: 'layer.unemployment', fmt: 'pct' },
  { prop: 'higher_education_rate', label: 'layer.education', fmt: 'pct' },
  { prop: 'foreign_background_pct', label: 'layer.foreign_background', fmt: 'pct' },
  { prop: 'ownership_rate', label: 'layer.ownership', fmt: 'pct' },
  { prop: 'job_self_sufficiency', label: 'layer.job_self_sufficiency', fmt: 'pct0' },
  { prop: 'crime_index', label: 'panel.crime_rate', fmt: 'dec1' },
  { prop: 'population_projection_pct', label: 'layer.population_projection', fmt: 'signed' },
];

const MUNI_TEXT_NO = {
  fi: {
    title: (m) => `${m} (Norja) — asuinalueet ja tilastot | naapurustot.fi`,
    desc: (m, n) => `${m}, Norja: kunnan ${one(n) ? 'tilastoalue ja sen' : `${n} tilastoaluetta ja niiden`} tilastot — väkiluku, kotitalouksien tulot, asuminen ja palvelut. Lähde: SSB.`,
    lead: (m, r, n, pop) => `${m} on norjalainen kunta, joka kuuluu talousalueeseen ${r}. naapurustot.fi kattaa kunnan ${one(n) ? 'ainoan tilastoalueen, jolla' : `${n} tilastoaluetta, joissa`} asuu noin ${pop} ihmistä.`,
    statsHeading: 'Kunnan tunnusluvut',
    statsNote: 'Kunnan omat luvut (SSB), samat jotka kartta näyttää kunnan jokaiselle alueelle.',
    regionLabel: 'Alue',
    tableCaption: (m) => `${m} — tilastoalueet väkiluvun mukaan`,
  },
  en: {
    title: (m) => `${m} (Norway) — neighbourhoods & statistics | naapurustot.fi`,
    desc: (m, n) => `${m}, Norway: the municipality's ${one(n) ? 'one statistical tract and its' : `${n} statistical tracts and their`} statistics — population, household income, housing and services. Source: SSB.`,
    lead: (m, r, n, pop) => `${m} is a Norwegian municipality in the ${r} economic region. naapurustot.fi covers its ${one(n) ? 'one statistical tract' : `${n} statistical tracts`}, home to about ${pop} people.`,
    statsHeading: 'The municipality in figures',
    statsNote: 'The municipality\'s own figures (SSB), the same the map shows for each of its areas.',
    regionLabel: 'Region',
    tableCaption: (m) => `${m} — statistical tracts by population`,
  },
  sv: {
    title: (m) => `${m} (Norge) — bostadsområden och statistik | naapurustot.fi`,
    desc: (m, n) => `${m}, Norge: kommunens ${one(n) ? 'statistikområde och dess' : `${n} statistikområden och deras`} statistik — folkmängd, hushållsinkomst, boende och service. Källa: SSB.`,
    lead: (m, r, n, pop) => `${m} är en kommun i Norge, i den ekonomiska regionen ${r}. naapurustot.fi täcker kommunens ${one(n) ? 'enda statistikområde' : `${n} statistikområden`}, där omkring ${pop} personer bor.`,
    statsHeading: 'Kommunen i siffror',
    statsNote: 'Kommunens egna siffror (SSB), samma som kartan visar för vart och ett av dess områden.',
    regionLabel: 'Region',
    tableCaption: (m) => `${m} — statistikområden efter folkmängd`,
  },
};

/** One entry per country other than Finland. `income` is the area table's last column. */
const HUBS = {
  se: {
    text: TEXT_SE, muniText: MUNI_TEXT_SE, stats: STATS_SE, muniStats: MUNI_STATS_SE,
    income: 'economic_standard_median', iso: 'SE', sort: 'sv',
    rights: 'Data: Statistics Sweden (SCB), CC0, and other public sources',
  },
  no: {
    text: TEXT_NO, muniText: MUNI_TEXT_NO, stats: STATS_NO, muniStats: MUNI_STATS_NO,
    income: 'household_income_nok', iso: 'NO', sort: 'nb',
    rights: 'Data: Statistics Norway (SSB), CC BY 4.0, and other public sources',
  },
};
const hubOf = (regionId) => HUBS[regionCountry(regionId)];

/** A country's regions from its build input, largest first. */
export function loadCountryRegions(root, country) {
  const features = loadCountryFeatures(root, country);
  const aggregates = JSON.parse(readFileSync(join(root, 'src', 'data', 'region_aggregates.json'), 'utf-8')).regions ?? {};
  const byRegion = new Map();
  for (const f of features) {
    const p = f.properties;
    if (!p?.pno || !p?.nimi || !p?.city) continue;
    if (!byRegion.has(p.city)) byRegion.set(p.city, []);
    byRegion.get(p.city).push(f);
  }
  return [...byRegion.entries()]
    .map(([id, feats]) => {
      let totalPop = 0, lat = 0, lon = 0;
      const munis = new Map();
      for (const f of feats) {
        const p = f.properties;
        if (Number.isFinite(Number(p.he_vakiy))) totalPop += Number(p.he_vakiy);
        lat += p.lat; lon += p.lon;
        if (p.municipality) munis.set(p.municipality, (munis.get(p.municipality) || 0) + 1);
      }
      return {
        id, features: feats, count: feats.length, totalPop, avg: aggregates[id] ?? {},
        center: [lon / feats.length, lat / feats.length],
        munis: [...munis.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], HUBS[country].sort)),
      };
    })
    .sort((a, b) => b.totalPop - a.totalPop || a.id.localeCompare(b.id));
}

/**
 * Municipality (kommun) pages, at Finland's /kunta/ routes. As in Finland, a region holding
 * a single kommun gets none: its region hub already is that kommun's page (25 of Sweden's 71
 * regions), so a second page would be duplicate content. A slug shared with another kommun
 * (Habo and Håbo both slugify to "habo") or with another country's (`takenSlugs`)
 * takes the kommun code, for every kommun that shares it, so no page overwrites another.
 * Sets `region.muniSlugs` (name → slug) for the region hub's links.
 */
export function loadCountryMunicipalities(regions, slugify, takenSlugs = new Set()) {
  const all = [];
  for (const region of regions) {
    const byName = new Map();
    for (const f of region.features) {
      const p = f.properties;
      if (!p.municipality) continue;
      if (!byName.has(p.municipality)) byName.set(p.municipality, []);
      byName.get(p.municipality).push(f);
    }
    for (const [name, features] of byName) all.push({ name, region, features });
  }
  const counts = new Map();
  for (const m of all) counts.set(slugify(m.name), (counts.get(slugify(m.name)) || 0) + 1);
  const out = [];
  for (const m of all) {
    const code = String(m.features[0].properties.kunta || '');
    const base = slugify(m.name);
    const slug = (counts.get(base) > 1 || takenSlugs.has(base)) && code ? `${base}-${code}` : base;
    if (m.region.munis.length < 2) continue;
    let totalPop = 0;
    for (const f of m.features) if (Number.isFinite(Number(f.properties.he_vakiy))) totalPop += Number(f.properties.he_vakiy);
    const kommun = {};
    for (const s of hubOf(m.region.id).muniStats) {
      const vals = new Set(m.features.map((f) => f.properties[s.prop]));
      const [v] = vals;
      if (vals.size === 1 && v != null && Number.isFinite(Number(v))) kommun[s.prop] = Number(v);
    }
    (m.region.muniSlugs ??= new Map()).set(m.name, slug);
    out.push({ name: m.name, code, slug, regionId: m.region.id, features: m.features, count: m.features.length, totalPop, kommun });
  }
  return out.sort((a, b) => b.totalPop - a.totalPop || a.code.localeCompare(b.code));
}

/** One country's section of the /kaupungit/ directory page. */
export function buildCountryDirectorySection(regions, lang, h) {
  const T = hubOf(regions[0].id).text[lang];
  const pop = regions.reduce((s, r) => s + r.totalPop, 0);
  const rows = regions.map((r) =>
    `        <tr><td><a href="${h.CITY_PREFIX[lang]}/${h.escapeHtml(r.id)}/">${h.escapeHtml(h.getRegionName(r.id, lang))}</a></td>` +
    `<td class="num">${h.fmtNum(r.count, lang)}</td><td class="num">${h.fmtNum(r.totalPop, lang)}</td></tr>`).join('\n');
  return `      <h2>${h.escapeHtml(T.dirHeading)}</h2>
      <p>${h.escapeHtml(T.dirLead(regions.length, h.fmtNum(pop, lang)))}</p>
      <table>
        <caption>${h.escapeHtml(T.dirCaption)}</caption>
        <thead><tr><th scope="col">${h.escapeHtml(T.colRegion)}</th><th scope="col" class="num">${h.escapeHtml(T.colAreas)}</th><th scope="col" class="num">${h.escapeHtml(T.colPop)}</th></tr></thead>
        <tbody>
${rows}
        </tbody>
      </table>`;
}

/** Area table rows, largest first, each linked to its profile page. */
function areaRows(features, incomeProp, lang, h) {
  const { escapeHtml, fmtNum, toSlug } = h;
  return [...features]
    .sort((a, b) => (Number(b.properties.he_vakiy) || 0) - (Number(a.properties.he_vakiy) || 0) || a.properties.pno.localeCompare(b.properties.pno))
    .map((f) => {
      const p = f.properties;
      const income = Number(p[incomeProp]) > 0 ? `${fmtNum(p[incomeProp], lang)} kr` : '—';
      const pop = Number.isFinite(Number(p.he_vakiy)) ? fmtNum(p.he_vakiy, lang) : '—';
      return `        <tr><td><a href="${h.AREA_PREFIX[lang]}/${escapeHtml(toSlug(p.pno, p.nimi))}/">${escapeHtml(p.nimi)}</a></td>` +
        `<td>${escapeHtml(p.pno)}</td><td class="num">${pop}</td><td class="num">${income}</td></tr>`;
    }).join('\n');
}

/** One kommun page. `h` carries prerender-hubs.mjs's shell and helpers. */
export function buildCountryMunicipalityHub(muni, lang, h) {
  const { escapeHtml, fmtNum, getRegionName, htmlPage, safeJson, LOCALES, LOCALE_TAG } = h;
  const hub = hubOf(muni.regionId);
  const T = hub.text[lang];
  const M = hub.muniText[lang];
  const regionName = getRegionName(muni.regionId, lang);
  const alternates = Object.fromEntries(['fi', 'en', 'sv'].map((l) => [l, h.muniUrl(muni.slug, l)]));
  const label = (k) => LOCALES[lang]?.[k] || LOCALES.fi[k] || k;
  const num = (v, d) => Number(v).toLocaleString(LOCALE_TAG[lang], { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmt = (v, f) => {
    switch (f) {
      case 'sek': return `${fmtNum(v, lang)} kr`;
      case 'krm2': return `${fmtNum(v, lang)} kr/m²`;
      case 'years': return `${num(v, 1)} ${YEARS[lang]}`;
      case 'pct': return `${num(v, 1)} %`;
      case 'pct0': return `${num(v, 0)} %`;
      case 'signed': return `${v > 0 ? '+' : ''}${num(v, 1)} %`;
      case 'dec0': return num(v, 0);
      default: return num(v, 1);
    }
  };
  const stats = hub.muniStats.filter((s) => muni.kommun[s.prop] != null)
    .map((s) => `        <tr><th scope="row">${escapeHtml(label(s.label))}</th><td class="num">${escapeHtml(fmt(muni.kommun[s.prop], s.fmt))}</td></tr>`).join('\n');
  const largest = [...muni.features].sort((a, b) => (Number(b.properties.he_vakiy) || 0) - (Number(a.properties.he_vakiy) || 0))[0];

  const nameEsc = escapeHtml(muni.name);
  const regionEsc = escapeHtml(regionName);
  const regionHref = `${h.CITY_PREFIX[lang]}/${escapeHtml(muni.regionId)}/`;
  const body = `      <p class="crumbs"><a href="/">naapurustot.fi</a> / <a href="${h.DIRECTORY_PATH[lang]}">${escapeHtml(h.TEXT[lang].dirCrumb)}</a> / ${escapeHtml(T.country)} / <a href="${regionHref}">${regionEsc}</a> / ${nameEsc}</p>
      <h1>${nameEsc}</h1>
      <p class="lead">${escapeHtml(M.lead(muni.name, regionName, fmtNum(muni.count, lang), fmtNum(muni.totalPop, lang)))}</p>
      <p class="summary"><span>${escapeHtml(T.summary(fmtNum(muni.count, lang), fmtNum(muni.totalPop, lang)))}</span></p>
      <p><a class="cta" href="/?pno=${escapeHtml(String(largest.properties.pno))}">${escapeHtml(T.mapCta(muni.name))}</a></p>
      <p>${escapeHtml(M.regionLabel)}: <a href="${regionHref}">${regionEsc}</a></p>
${stats ? `      <h2>${escapeHtml(M.statsHeading)}</h2>
      <table>
        <tbody>
${stats}
        </tbody>
      </table>
      <p class="note">${escapeHtml(M.statsNote)}</p>` : ''}
      <h2>${escapeHtml(T.areasHeading)}</h2>
      <table>
        <caption>${escapeHtml(M.tableCaption(muni.name))}</caption>
        <thead><tr><th scope="col">${escapeHtml(T.colArea)}</th><th scope="col">${escapeHtml(T.colCode)}</th><th scope="col" class="num">${escapeHtml(T.colPop)}</th><th scope="col" class="num">${escapeHtml(T.colIncome)}</th></tr></thead>
        <tbody>
${areaRows(muni.features, hub.income, lang, h)}
        </tbody>
      </table>
      <p class="note">${escapeHtml(T.sources)}</p>
${h.bestLink?.(muni.name, lang) ?? ''}
      <p><a href="${regionHref}">← ${regionEsc}</a></p>`;

  const collection = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: muni.name,
    description: M.desc(muni.name, muni.count),
    url: alternates[lang],
    inLanguage: lang,
    isPartOf: { '@type': 'WebSite', name: 'naapurustot.fi', url: HOME_ORIGIN },
    about: {
      '@type': 'Place',
      name: muni.name,
      address: { '@type': 'PostalAddress', addressLocality: muni.name, addressCountry: hub.iso },
    },
  };
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'naapurustot.fi', item: `${HOME_ORIGIN}/` },
      { '@type': 'ListItem', position: 2, name: h.TEXT[lang].dirCrumb, item: h.dirUrl(lang) },
      { '@type': 'ListItem', position: 3, name: regionName, item: h.cityUrl(muni.regionId, lang) },
      { '@type': 'ListItem', position: 4, name: muni.name },
    ],
  };
  const jsonLd = [collection, breadcrumb].map((o) => `    <script type="application/ld+json">${safeJson(o)}</script>`).join('\n');

  return htmlPage({
    lang,
    title: M.title(muni.name),
    description: M.desc(muni.name, muni.count),
    canonical: alternates[lang],
    alternates,
    jsonLd,
    body,
    footer: T.footer,
    rights: hub.rights,
  });
}

/** One region hub page. `h` carries prerender-hubs.mjs's shell and helpers. */
export function buildCountryRegionHub(region, lang, h) {
  const { escapeHtml, fmtNum, getRegionName, htmlPage, safeJson, LOCALES, LOCALE_TAG } = h;
  const hub = hubOf(region.id);
  const T = hub.text[lang];
  const name = getRegionName(region.id, lang);
  const alternates = Object.fromEntries(['fi', 'en', 'sv'].map((l) => [l, h.cityUrl(region.id, l)]));
  const label = (k) => LOCALES[lang]?.[k] || LOCALES.fi[k] || k;
  const num = (v, d) => Number(v).toLocaleString(LOCALE_TAG[lang], { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmt = (v, f) => (v == null || !Number.isFinite(Number(v)) ? null : f === 'sek' ? `${fmtNum(v, lang)} kr` : f === 'krm2' ? `${fmtNum(v, lang)} kr/m²` : `${num(v, 1)} %`);

  const stats = hub.stats.map((s) => [label(s.label), fmt(region.avg[s.prop], s.fmt)]).filter(([, v]) => v != null)
    .map(([l, v]) => `        <tr><th scope="row">${escapeHtml(l)}</th><td class="num">${escapeHtml(v)}</td></tr>`).join('\n');
  const munis = region.munis.map(([m, n]) => {
    const slug = region.muniSlugs?.get(m);
    const text = `${escapeHtml(m)} (${fmtNum(n, lang)})`;
    return slug && h.MUNI_PREFIX ? `<a href="${h.MUNI_PREFIX[lang]}/${escapeHtml(slug)}/">${text}</a>` : text;
  }).join(' · ');
  const rows = areaRows(region.features, hub.income, lang, h);

  const nameEsc = escapeHtml(name);
  const body = `      <p class="crumbs"><a href="/">naapurustot.fi</a> / <a href="${h.DIRECTORY_PATH[lang]}">${escapeHtml(h.TEXT[lang].dirCrumb)}</a> / ${escapeHtml(T.country)} / ${nameEsc}</p>
      <h1>${nameEsc}</h1>
      <p class="lead">${escapeHtml(T.lead(name, fmtNum(region.count, lang), fmtNum(region.totalPop, lang), region.munis.length))}</p>
      <p class="summary"><span>${escapeHtml(T.summary(fmtNum(region.count, lang), fmtNum(region.totalPop, lang)))}</span></p>
      <p><a class="cta" href="/?city=${escapeHtml(region.id)}">${escapeHtml(T.mapCta(name))}</a></p>
${stats ? `      <h2>${escapeHtml(T.statsHeading)}</h2>
      <table>
        <tbody>
${stats}
        </tbody>
      </table>` : ''}
      <h2>${escapeHtml(T.munisHeading)}</h2>
      <p>${munis}</p>
${h.bestRegionNav?.(region, lang) ?? ''}
      <h2>${escapeHtml(T.areasHeading)}</h2>
      <table>
        <caption>${escapeHtml(T.tableCaption(name))}</caption>
        <thead><tr><th scope="col">${escapeHtml(T.colArea)}</th><th scope="col">${escapeHtml(T.colCode)}</th><th scope="col" class="num">${escapeHtml(T.colPop)}</th><th scope="col" class="num">${escapeHtml(T.colIncome)}</th></tr></thead>
        <tbody>
${rows}
        </tbody>
      </table>
      <p class="note">${escapeHtml(T.sources)}</p>
      <p><a href="${h.DIRECTORY_PATH[lang]}">${escapeHtml(T.back)}</a></p>`;

  const collection = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name,
    description: T.desc(name, region.count),
    url: alternates[lang],
    inLanguage: lang,
    isPartOf: { '@type': 'WebSite', name: 'naapurustot.fi', url: HOME_ORIGIN },
    about: {
      '@type': 'Place',
      name,
      address: { '@type': 'PostalAddress', addressCountry: hub.iso },
      geo: { '@type': 'GeoCoordinates', latitude: Math.round(region.center[1] * 1e5) / 1e5, longitude: Math.round(region.center[0] * 1e5) / 1e5 },
    },
  };
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'naapurustot.fi', item: `${HOME_ORIGIN}/` },
      { '@type': 'ListItem', position: 2, name: h.TEXT[lang].dirCrumb, item: h.dirUrl(lang) },
      { '@type': 'ListItem', position: 3, name },
    ],
  };
  const jsonLd = [collection, breadcrumb].map((o) => `    <script type="application/ld+json">${safeJson(o)}</script>`).join('\n');

  return htmlPage({
    lang,
    title: T.title(name),
    description: T.desc(name, region.count),
    canonical: alternates[lang],
    alternates,
    jsonLd,
    body,
    footer: T.footer,
    rights: hub.rights,
  });
}
