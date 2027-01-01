/**
 * Profile pages for the areas of the countries other than Finland, in all three languages
 * (FI/EN/SV), at the same /alue/, /en/area/ and /sv/omrade/ routes: Sweden's 3,363
 * RegSO areas and the 4,462 DeSO areas inside those made of several, Norway's 1,547
 * delområder, the Netherlands' 3,352 wijken, Ireland's 3,420 Electoral Divisions, the UK's 9,448 small areas, Spain's
 * 10,054 municipalities and parts of towns and France's 9,488 postal codes and districts. Called from prerender.mjs. A RegSO's page links the DeSOs inside it: the hubs
 * list the larger areas only, so these links are the way to the smaller ones' pages.
 *
 * Deliberately leaner than the Finnish page, because the page count matters (135,402 pages):
 *   - Content: the country's metrics in five sections, region and municipality, with its
 *     own statistics office named and the sources page linked. No quality index,
 *     percentiles, FAQ or "similar areas".
 *   - No per-area social card: the cards are rasterized on every deploy (~3m50s for
 *     Finland's), and these would multiply that and the published tree. The pages keep
 *     the template's site-wide og:image.
 *   - No oEmbed endpoint, for the same file-count reason.
 * The client page (NeighborhoodProfilePage) renders the same sections from the payload.
 * A country is one entry in PAGES.
 */
import { HOME_ORIGIN } from '../src/utils/site.ts';
import { areaCountry } from '../src/utils/countries.ts';
import { readFileSync } from 'fs';
import { join } from 'path';
import { loadCountryPages } from './lib/country-files.mjs';

const SECTIONS_SE = [
  { title: { fi: 'Talous', en: 'Economy', sv: 'Ekonomi' }, metrics: [
    { prop: 'economic_standard_median', label: 'layer.economic_standard', fmt: 'sek', schema: 'Median economic standard (SEK/year)' },
    { prop: 'low_economic_standard_pct', label: 'layer.low_economic_standard', fmt: 'pct', schema: 'Low economic standard (%)' },
    { prop: 'unemployment_rate', label: 'layer.unemployment', fmt: 'pct', schema: 'Unemployment, 20–64 labour force (%)' },
    { prop: 'employment_rate', label: 'layer.employment_rate', fmt: 'pct', schema: 'Employment, 20–64 (%)' },
    { prop: 'higher_education_rate', label: 'layer.education', fmt: 'pct', schema: 'Post-secondary education, 25–65 (%)' },
  ] },
  { title: { fi: 'Väestö', en: 'Population', sv: 'Befolkning' }, metrics: [
    { prop: 'he_vakiy', label: { fi: 'Väkiluku', en: 'Population', sv: 'Folkmängd' }, fmt: 'int', schema: 'Population' },
    { prop: 'population_density', label: 'layer.population_density', fmt: 'density', schema: 'Population density (per km² of land)' },
    { prop: 'foreign_background_pct', label: 'layer.foreign_background', fmt: 'pct', schema: 'Foreign background (%)' },
    { prop: 'elderly_ratio_pct', label: 'layer.elderly_ratio', fmt: 'pct', schema: 'Aged 65+ (%)' },
    { prop: 'gender_ratio', label: 'layer.gender_ratio', fmt: 'dec2', schema: 'Women per man' },
  ] },
  { title: { fi: 'Asuminen', en: 'Housing', sv: 'Boende' }, metrics: [
    { prop: 'ownership_rate', label: 'layer.ownership', fmt: 'pct', schema: 'Residents in owned homes (%)' },
    { prop: 'rental_rate', label: 'layer.rental', fmt: 'pct', schema: 'Residents in rented homes (%)' },
    { prop: 'detached_house_share', label: 'layer.detached_houses', fmt: 'pct', schema: 'Residents in small houses (%)' },
    { prop: 'avg_household_size', label: 'layer.avg_household_size', fmt: 'dec2', schema: 'Average household size' },
    { prop: 'families_with_children_pct', label: 'layer.families_with_children', fmt: 'pct', schema: 'Households with children (%)' },
    { prop: 'single_parent_hh_pct', label: 'layer.single_parent_hh', fmt: 'pct', schema: 'Single-parent households (%)' },
  ] },
  { title: { fi: 'Palvelut', en: 'Services', sv: 'Service' }, metrics: [
    { prop: 'transit_stop_density', label: 'layer.transit_access', fmt: 'poi', schema: 'Public transport stops per km² (OpenStreetMap)' },
    { prop: 'school_density', label: 'layer.school_density', fmt: 'poi', schema: 'Schools per km² (Skolverket)' },
    { prop: 'healthcare_density', label: 'layer.healthcare_access', fmt: 'poi', schema: 'Healthcare facilities per km² (OpenStreetMap)' },
    { prop: 'grocery_density', label: 'layer.grocery_access', fmt: 'poi', schema: 'Grocery stores per km² (OpenStreetMap)' },
    { prop: 'restaurant_density', label: 'layer.restaurant_density', fmt: 'poi', schema: 'Restaurants and cafés per km² (OpenStreetMap)' },
    { prop: 'cycling_density', label: 'layer.cycling_infra', fmt: 'poi', schema: 'Cycleway segments per km² (OpenStreetMap)' },
    { prop: 'walkability_index', label: 'layer.walkability', fmt: 'int', schema: 'Walkability (0–100, standing among Swedish areas)' },
  ] },
  { title: { fi: 'Ympäristö', en: 'Environment', sv: 'Miljö' }, metrics: [
    { prop: 'air_quality_index', label: 'layer.air_quality', fmt: 'dec1', schema: 'Air quality index (FMI SILAM; higher is worse)' },
    { prop: 'water_proximity_m', label: 'layer.water_proximity', fmt: 'm', schema: 'Residents\' mean distance to water (m)' },
    { prop: 'weather_score', label: 'layer.weather_score', fmt: 'int', schema: 'Weather score, April to October (0-100)' },
  ] },
];

const TEXT_SE = {
  fi: {
    country: 'Ruotsi',
    titleCat: 'asuinalue ja tilastot',
    intro: (n, m, r) => `${n} on DeSO-tilastoalue ${m}n kunnassa (${r}), Ruotsissa. Tiedot: Tilastokeskus SCB, DeSO 2025.`,
    desc: (n, m) => `${n}, ${m}, Ruotsi: väkiluku, taloudellinen standardi, työllisyys, koulutus ja asuminen. Lähde: SCB.`,
    sources: 'Lähde: Statistiska centralbyrån (SCB), DeSO 2025 -aluejako, CC0. Palvelut: Skolverket (koulut) ja © OpenStreetMap-tekijät (ODbL). Määritelmät noudattavat SCB:tä, eikä niitä verrata Suomen lukuihin samalla asteikolla.',
    mapLink: 'Avaa kartalla',
    sourcesLink: 'Tietolähteet',
    parts: 'Pienemmät alueet',
  },
  en: {
    country: 'Sweden',
    titleCat: 'neighbourhood & statistics',
    intro: (n, m, r) => `${n} is a DeSO statistical area in ${m} municipality (${r}), Sweden. Data: Statistics Sweden (SCB), DeSO 2025.`,
    desc: (n, m) => `${n}, ${m}, Sweden: population, economic standard, employment, education and housing. Source: SCB.`,
    sources: 'Source: Statistics Sweden (SCB), DeSO 2025 areas, CC0. Services: Skolverket (schools) and © OpenStreetMap contributors (ODbL). Definitions follow SCB and are never put on one scale with Finland\'s figures.',
    mapLink: 'Open on the map',
    sourcesLink: 'Data sources',
    parts: 'Smaller areas inside it',
  },
  sv: {
    country: 'Sverige',
    titleCat: 'bostadsområde och statistik',
    parts: 'Mindre områden',
    intro: (n, m, r) => `${n} är ett DeSO-område i ${m} kommun (${r}), Sverige. Data: Statistiska centralbyrån (SCB), DeSO 2025.`,
    desc: (n, m) => `${n}, ${m}: folkmängd, ekonomisk standard, sysselsättning, utbildning och boende. Källa: SCB.`,
    sources: 'Källa: Statistiska centralbyrån (SCB), DeSO 2025, CC0. Service: Skolverket (skolor) och © OpenStreetMaps bidragsgivare (ODbL). Definitionerna följer SCB och ställs aldrig på samma skala som Finlands siffror.',
    mapLink: 'Öppna på kartan',
    sourcesLink: 'Datakällor',
  },
};

const SECTIONS_NO = [
  { title: { fi: 'Talous', en: 'Economy', sv: 'Ekonomi' }, metrics: [
    { prop: 'household_income_nok', label: 'layer.household_income_no', fmt: 'nok', schema: 'Median household income after tax (NOK/year)' },
    { prop: 'unemployment_rate', label: 'layer.unemployment', fmt: 'pct', schema: 'Registered unemployment, 20–66 labour force (%, municipality)' },
    { prop: 'employment_rate', label: 'layer.employment_rate', fmt: 'pct', schema: 'Employment, 20–66 (%, municipality)' },
    { prop: 'higher_education_rate', label: 'layer.education', fmt: 'pct', schema: 'Higher education, 16+ (%, municipality or city district)' },
  ] },
  { title: { fi: 'Väestö', en: 'Population', sv: 'Befolkning' }, metrics: [
    { prop: 'he_vakiy', label: { fi: 'Väkiluku', en: 'Population', sv: 'Folkmängd' }, fmt: 'int', schema: 'Population' },
    { prop: 'population_density', label: 'layer.population_density', fmt: 'density', schema: 'Population density (per km² of land)' },
    { prop: 'foreign_background_pct', label: 'layer.foreign_background', fmt: 'pct', schema: 'Immigrants and Norwegian-born to immigrant parents (%, municipality or Oslo city district)' },
    { prop: 'elderly_ratio_pct', label: 'layer.elderly_67', fmt: 'pct', schema: 'Aged 67+ (%)' },
    { prop: 'gender_ratio', label: 'layer.gender_ratio', fmt: 'dec2', schema: 'Women per man' },
  ] },
  { title: { fi: 'Asuminen', en: 'Housing', sv: 'Boende' }, metrics: [
    { prop: 'house_price_sqm_nok', label: 'layer.house_price_no', fmt: 'nokm2', schema: 'Average home price per m² (NOK, municipality)' },
    { prop: 'ownership_rate', label: 'layer.ownership', fmt: 'pct', schema: 'Households owning their home (%, municipality or city district)' },
    { prop: 'rental_rate', label: 'layer.rental', fmt: 'pct', schema: 'Households renting (%, municipality or city district)' },
    { prop: 'detached_house_share', label: 'layer.detached_houses', fmt: 'pct', schema: 'Residents in small houses (%, municipality or city district)' },
    { prop: 'avg_household_size', label: 'layer.avg_household_size', fmt: 'dec2', schema: 'Average household size' },
    { prop: 'families_with_children_pct', label: 'layer.families_with_children', fmt: 'pct', schema: 'Households with children (%)' },
    { prop: 'single_parent_hh_pct', label: 'layer.single_parent_hh', fmt: 'pct', schema: 'Single-parent households (%)' },
  ] },
  { title: { fi: 'Palvelut', en: 'Services', sv: 'Service' }, metrics: [
    { prop: 'transit_stop_density', label: 'layer.transit_access', fmt: 'poi', schema: 'Public transport stops per km² (OpenStreetMap)' },
    { prop: 'school_density', label: 'layer.school_density', fmt: 'poi', schema: 'Schools per km² (Udir)' },
    { prop: 'daycare_density', label: 'layer.daycare_density', fmt: 'poi', schema: 'Kindergartens per km² (Udir)' },
    { prop: 'healthcare_density', label: 'layer.healthcare_access', fmt: 'poi', schema: 'Healthcare facilities per km² (OpenStreetMap)' },
    { prop: 'grocery_density', label: 'layer.grocery_access', fmt: 'poi', schema: 'Grocery stores per km² (OpenStreetMap)' },
    { prop: 'restaurant_density', label: 'layer.restaurant_density', fmt: 'poi', schema: 'Restaurants and cafés per km² (OpenStreetMap)' },
    { prop: 'cycling_density', label: 'layer.cycling_infra', fmt: 'poi', schema: 'Cycleway segments per km² (OpenStreetMap)' },
    { prop: 'walkability_index', label: 'layer.walkability', fmt: 'int', schema: 'Walkability (0–100, standing among Norwegian areas)' },
  ] },
  { title: { fi: 'Ympäristö', en: 'Environment', sv: 'Miljö' }, metrics: [
    { prop: 'air_quality_index', label: 'layer.air_quality', fmt: 'dec1', schema: 'Air quality index (FMI SILAM; higher is worse)' },
    { prop: 'water_proximity_m', label: 'layer.water_proximity', fmt: 'm', schema: 'Residents\' mean distance to water (m)' },
    { prop: 'weather_score', label: 'layer.weather_score', fmt: 'int', schema: 'Weather score, April to October (0-100)' },
  ] },
];

const TEXT_NO = {
  fi: {
    country: 'Norja',
    titleCat: 'asuinalue ja tilastot',
    intro: (n, m, r) => `${n} on tilastoalue (delområde) kunnassa ${m}, alue ${r}, Norjassa. Tiedot: Norjan tilastokeskus SSB.`,
    desc: (n, m) => `${n}, ${m}, Norja: väkiluku, kotitalouksien tulot, työllisyys, koulutus ja asuminen. Lähde: SSB.`,
    sources: 'Lähde: Statistisk sentralbyrå (SSB), CC BY 4.0. Koulut ja päiväkodit: Utdanningsdirektoratet (NLOD). Muut palvelut: © OpenStreetMap-tekijät (ODbL). Aluerajat: © Kartverket. Koulutus, asuminen, työ, hinnat ja ulkomaalaistausta ovat kunnan tai kaupunginosan lukuja. Määritelmät noudattavat SSB:tä.',
    mapLink: 'Avaa kartalla',
    sourcesLink: 'Tietolähteet',
  },
  en: {
    country: 'Norway',
    titleCat: 'neighbourhood & statistics',
    intro: (n, m, r) => `${n} is a statistical tract (delområde) in ${m} municipality (${r}), Norway. Data: Statistics Norway (SSB).`,
    desc: (n, m) => `${n}, ${m}, Norway: population, household income, employment, education and housing. Source: SSB.`,
    sources: 'Source: Statistics Norway (SSB), CC BY 4.0. Schools and kindergartens: Utdanningsdirektoratet (NLOD). Other services: © OpenStreetMap contributors (ODbL). Boundaries: © Kartverket. Education, housing, work, prices and foreign background are the municipality\'s or city district\'s figures. Definitions follow SSB.',
    mapLink: 'Open on the map',
    sourcesLink: 'Data sources',
  },
  sv: {
    country: 'Norge',
    titleCat: 'bostadsområde och statistik',
    intro: (n, m, r) => `${n} är ett statistikområde (delområde) i ${m} kommun (${r}), Norge. Data: Statistisk sentralbyrå (SSB).`,
    desc: (n, m) => `${n}, ${m}, Norge: folkmängd, hushållsinkomst, sysselsättning, utbildning och boende. Källa: SSB.`,
    sources: 'Källa: Statistisk sentralbyrå (SSB), CC BY 4.0. Skolor och förskolor: Utdanningsdirektoratet (NLOD). Övrig service: © OpenStreetMaps bidragsgivare (ODbL). Gränser: © Kartverket. Utbildning, boende, arbete, priser och utländsk bakgrund är kommunens eller stadsdelens siffror. Definitionerna följer SSB.',
    mapLink: 'Öppna på kartan',
    sourcesLink: 'Datakällor',
  },
};

/** The Netherlands (CBS, wijken 2023). */
const SECTIONS_NL = [
  { title: { fi: 'Talous', en: 'Economy', sv: 'Ekonomi' }, metrics: [
    { prop: 'household_income_eur', label: { fi: 'Kotitalouden tulot (vakioitu keskiarvo)', en: 'Household income (standardised mean)', sv: 'Hushållsinkomst (standardiserat medelvärde)' }, fmt: 'eur', schema: 'Mean standardised disposable household income (EUR/year)' },
    { prop: 'low_income_pct', label: 'layer.low_income', fmt: 'pct', schema: 'Households with a low income (%)' },
    { prop: 'employment_rate', label: 'layer.employment_rate', fmt: 'pct', schema: 'Employment, 15–74 (%)' },
    { prop: 'unemployment_rate', label: 'layer.unemployment', fmt: 'pct', schema: 'Unemployment, 15–74 labour force (%, municipality)' },
    { prop: 'higher_education_rate', label: 'layer.education', fmt: 'pct', schema: 'Higher education, 15–75 (%)' },
  ] },
  { title: { fi: 'Väestö', en: 'Population', sv: 'Befolkning' }, metrics: [
    { prop: 'he_vakiy', label: { fi: 'Väkiluku', en: 'Population', sv: 'Folkmängd' }, fmt: 'int', schema: 'Population' },
    { prop: 'population_density', label: 'layer.population_density', fmt: 'density', schema: 'Population density (per km² of land)' },
    { prop: 'foreign_background_pct', label: 'layer.foreign_background', fmt: 'pct', schema: 'Born abroad or with a parent born abroad (%)' },
    { prop: 'elderly_ratio_pct', label: 'layer.elderly_ratio', fmt: 'pct', schema: 'Aged 65+ (%)' },
    { prop: 'gender_ratio', label: 'layer.gender_ratio', fmt: 'dec2', schema: 'Women per man' },
  ] },
  { title: { fi: 'Asuminen', en: 'Housing', sv: 'Boende' }, metrics: [
    { prop: 'home_value_eur', label: { fi: 'Asunnon verotusarvo', en: 'Assessed home value', sv: 'Bostadens taxeringsvärde' }, fmt: 'eur', schema: 'Mean assessed home value, WOZ (EUR)' },
    { prop: 'ownership_rate', label: 'layer.ownership', fmt: 'pct', schema: 'Owner-occupied dwellings (%)' },
    { prop: 'rental_rate', label: 'layer.rental', fmt: 'pct', schema: 'Rented dwellings (%)' },
    { prop: 'detached_house_share', label: 'layer.detached_houses', fmt: 'pct', schema: 'Single-family houses, terraced included (% of dwellings)' },
    { prop: 'avg_construction_year', label: 'layer.building_age', fmt: 'year', schema: 'Mean construction year of homes' },
    { prop: 'avg_household_size', label: 'layer.avg_household_size', fmt: 'dec2', schema: 'Average household size' },
    { prop: 'families_with_children_pct', label: 'layer.families_with_children', fmt: 'pct', schema: 'Households with children (%)' },
  ] },
  { title: { fi: 'Turvallisuus', en: 'Safety', sv: 'Trygghet' }, metrics: [
    { prop: 'crime_index', label: 'panel.crime_rate', fmt: 'dec1', schema: 'Recorded offences per 1,000 residents a year' },
    { prop: 'traffic_accident_rate', label: 'layer.traffic_accidents', fmt: 'dec1', schema: 'Road accidents with injuries per 1,000 residents a year' },
  ] },
  { title: { fi: 'Palvelut', en: 'Services', sv: 'Service' }, metrics: [
    { prop: 'transit_stop_density', label: 'layer.transit_access', fmt: 'poi', schema: 'Public transport stops per km² (OpenStreetMap)' },
    { prop: 'school_density', label: 'layer.school_density', fmt: 'poi', schema: 'Schools per km² (DUO)' },
    { prop: 'daycare_density', label: 'layer.daycare_density', fmt: 'poi', schema: 'Daycare centres per km² (LRK)' },
    { prop: 'healthcare_density', label: 'layer.healthcare_access', fmt: 'poi', schema: 'Healthcare facilities per km² (OpenStreetMap)' },
    { prop: 'grocery_density', label: 'layer.grocery_access', fmt: 'poi', schema: 'Grocery stores per km² (OpenStreetMap)' },
    { prop: 'restaurant_density', label: 'layer.restaurant_density', fmt: 'poi', schema: 'Restaurants and cafés per km² (OpenStreetMap)' },
    { prop: 'cycling_density', label: 'layer.cycling_infra', fmt: 'poi', schema: 'Cycleway segments per km² (OpenStreetMap)' },
    { prop: 'walkability_index', label: 'layer.walkability', fmt: 'int', schema: 'Walkability (0–100, standing among Dutch areas)' },
  ] },
  { title: { fi: 'Ympäristö', en: 'Environment', sv: 'Miljö' }, metrics: [
    { prop: 'air_quality_index', label: 'layer.air_quality', fmt: 'dec1', schema: 'Air quality index (FMI SILAM; higher is worse)' },
    { prop: 'water_proximity_m', label: 'layer.water_proximity', fmt: 'm', schema: 'Residents\' mean distance to water (m)' },
    { prop: 'weather_score', label: 'layer.weather_score', fmt: 'int', schema: 'Weather score, April to October (0-100)' },
  ] },
];

const TEXT_NL = {
  fi: {
    country: 'Alankomaat',
    titleCat: 'asuinalue ja tilastot',
    intro: (n, m, r) => `${n} on tilastoalue (wijk) kunnassa ${m}, alue ${r}, Alankomaissa. Tiedot: Alankomaiden tilastokeskus CBS.`,
    desc: (n, m) => `${n}, ${m}, Alankomaat: väkiluku, tulot, asuntojen arvo, turvallisuus, koulutus ja asuminen. Lähde: CBS.`,
    sources: 'Lähde: Centraal Bureau voor de Statistiek (CBS), CC BY 4.0, aluejako 2023. Rikokset: Politie / CBS. Onnettomuudet: Rijkswaterstaat. Koulut: DUO. Päiväkodit: LRK. Rakennusvuodet: Kadaster (BAG). Muut palvelut: © OpenStreetMap-tekijät (ODbL). Työttömyys on kunnan luku. Määritelmät noudattavat CBS:ää.',
    mapLink: 'Avaa kartalla',
    sourcesLink: 'Tietolähteet',
  },
  en: {
    country: 'Netherlands',
    titleCat: 'neighbourhood & statistics',
    intro: (n, m, r) => `${n} is a district (wijk) in ${m} municipality (${r}), the Netherlands. Data: Statistics Netherlands (CBS).`,
    desc: (n, m) => `${n}, ${m}, Netherlands: population, income, home values, safety, education and housing. Source: CBS.`,
    sources: 'Source: Statistics Netherlands (CBS), CC BY 4.0, 2023 division. Crime: Politie / CBS. Accidents: Rijkswaterstaat. Schools: DUO. Daycare: LRK. Construction years: Kadaster (BAG). Other services: © OpenStreetMap contributors (ODbL). Unemployment is the municipality\'s figure. Definitions follow CBS.',
    mapLink: 'Open on the map',
    sourcesLink: 'Data sources',
  },
  sv: {
    country: 'Nederländerna',
    titleCat: 'bostadsområde och statistik',
    intro: (n, m, r) => `${n} är en stadsdel (wijk) i ${m} kommun (${r}), Nederländerna. Data: Nederländernas statistikbyrå CBS.`,
    desc: (n, m) => `${n}, ${m}, Nederländerna: folkmängd, inkomst, bostädernas värde, trygghet, utbildning och boende. Källa: CBS.`,
    sources: 'Källa: Centraal Bureau voor de Statistiek (CBS), CC BY 4.0, 2023 års indelning. Brott: Politie / CBS. Olyckor: Rijkswaterstaat. Skolor: DUO. Daghem: LRK. Byggår: Kadaster (BAG). Övrig service: © OpenStreetMaps bidragsgivare (ODbL). Arbetslösheten är kommunens siffra. Definitionerna följer CBS.',
    mapLink: 'Öppna på kartan',
    sourcesLink: 'Datakällor',
  },
};

/** Ireland (CSO, Electoral Divisions of the 2022 census). */
const INCOME_IE = { fi: 'Kotitalouden tulot (mediaani)', en: 'Household income (median)', sv: 'Hushållsinkomst (median)' };
const PRICE_IE = { fi: 'Myytyjen asuntojen mediaanihinta', en: 'Median price of homes sold', sv: 'Medianpris på sålda bostäder' };
const SECTIONS_IE = [
  { title: { fi: 'Talous', en: 'Economy', sv: 'Ekonomi' }, metrics: [
    { prop: 'household_income_eur', label: INCOME_IE, fmt: 'eur', schema: 'Median net household income (EUR/year)' },
    { prop: 'employment_rate', label: 'layer.employment_rate', fmt: 'pct', schema: 'At work, 15 and over (%)' },
    { prop: 'unemployment_rate', label: 'layer.unemployment', fmt: 'pct', schema: 'Unemployment, labour force 15 and over (%, census)' },
    { prop: 'higher_education_rate', label: 'layer.education', fmt: 'pct', schema: 'Third-level education, 15 and over (%)' },
  ] },
  { title: { fi: 'Väestö', en: 'Population', sv: 'Befolkning' }, metrics: [
    { prop: 'he_vakiy', label: { fi: 'Väkiluku', en: 'Population', sv: 'Folkmängd' }, fmt: 'int', schema: 'Population' },
    { prop: 'population_density', label: 'layer.population_density', fmt: 'density', schema: 'Population density (per km²)' },
    { prop: 'he_kika', label: 'layer.avg_age', fmt: 'dec1', schema: 'Mean age' },
    { prop: 'foreign_background_pct', label: 'layer.foreign_background', fmt: 'pct', schema: 'Born outside Ireland (%)' },
    { prop: 'elderly_ratio_pct', label: 'layer.elderly_ratio', fmt: 'pct', schema: 'Aged 65+ (%)' },
    { prop: 'gender_ratio', label: 'layer.gender_ratio', fmt: 'dec2', schema: 'Women per man' },
  ] },
  { title: { fi: 'Asuminen', en: 'Housing', sv: 'Boende' }, metrics: [
    { prop: 'home_value_eur', label: PRICE_IE, fmt: 'eur', schema: 'Median price of homes sold (EUR, local electoral area)' },
    { prop: 'ownership_rate', label: 'layer.ownership', fmt: 'pct', schema: 'Owner-occupying households (%)' },
    { prop: 'rental_rate', label: 'layer.rental', fmt: 'pct', schema: 'Renting households (%)' },
    { prop: 'detached_house_share', label: 'layer.detached_houses', fmt: 'pct', schema: 'Houses, terraced included (% of homes)' },
    { prop: 'avg_construction_year', label: 'layer.building_age', fmt: 'year', schema: 'Mean construction year of homes' },
    { prop: 'avg_household_size', label: 'layer.avg_household_size', fmt: 'dec2', schema: 'Average household size' },
    { prop: 'families_with_children_pct', label: 'layer.families_with_children', fmt: 'pct', schema: 'Households with children (%)' },
  ] },
  { title: { fi: 'Turvallisuus', en: 'Safety', sv: 'Trygghet' }, metrics: [
    { prop: 'crime_index', label: 'panel.crime_rate', fmt: 'dec1', schema: 'Recorded crime incidents per 1,000 residents a year (Garda station area)' },
    { prop: 'traffic_accident_rate', label: 'layer.traffic_accidents', fmt: 'dec1', schema: 'Road collisions with injuries per 1,000 residents a year (county)' },
  ] },
  { title: { fi: 'Palvelut', en: 'Services', sv: 'Service' }, metrics: [
    { prop: 'transit_stop_density', label: 'layer.transit_access', fmt: 'poi', schema: 'Public transport stops per km² (National Transport Authority)' },
    { prop: 'school_density', label: 'layer.school_density', fmt: 'poi', schema: 'Schools per km² (Department of Education)' },
    { prop: 'healthcare_density', label: 'layer.healthcare_access', fmt: 'poi', schema: 'Healthcare facilities per km² (OpenStreetMap)' },
    { prop: 'grocery_density', label: 'layer.grocery_access', fmt: 'poi', schema: 'Grocery stores per km² (OpenStreetMap)' },
    { prop: 'restaurant_density', label: 'layer.restaurant_density', fmt: 'poi', schema: 'Restaurants and cafés per km² (OpenStreetMap)' },
    { prop: 'walkability_index', label: 'layer.walkability', fmt: 'int', schema: 'Walkability (0–100)' },
  ] },
  { title: { fi: 'Ympäristö', en: 'Environment', sv: 'Miljö' }, metrics: [
    { prop: 'air_quality_index', label: 'layer.air_quality', fmt: 'dec1', schema: 'Air quality index (FMI SILAM; higher is worse)' },
    { prop: 'water_proximity_m', label: 'layer.water_proximity', fmt: 'm', schema: 'Residents\' mean distance to water (m)' },
    { prop: 'weather_score', label: 'layer.weather_score', fmt: 'int', schema: 'Weather score, April to October (0-100)' },
  ] },
];

const TEXT_IE = {
  fi: {
    country: 'Irlanti',
    titleCat: 'asuinalue ja tilastot',
    intro: (n, m, r) => `${n} on tilastoalue (Electoral Division) paikallishallintoalueella ${m}, kreivikunta ${r}, Irlannissa. Tiedot: Irlannin tilastokeskus CSO.`,
    desc: (n, m) => `${n}, ${m}, Irlanti: väkiluku, tulot, asuntojen hinnat, turvallisuus, koulutus ja asuminen. Lähde: CSO.`,
    sources: 'Lähde: Central Statistics Office (CSO), CC BY 4.0, väestölaskenta 2022. Rikokset: An Garda Síochána / CSO, poliisiaseman alue. Koulut: Department of Education. Muut palvelut: © OpenStreetMap-tekijät (ODbL). Asuntojen hinta on paikallisvaalien vaalipiirin ja liikenneonnettomuudet kreivikunnan luku. Määritelmät noudattavat CSO:ta.',
    mapLink: 'Avaa kartalla',
    sourcesLink: 'Tietolähteet',
  },
  en: {
    country: 'Ireland',
    titleCat: 'neighbourhood & statistics',
    intro: (n, m, r) => `${n} is an Electoral Division in the ${m} local authority area (County ${r}), Ireland. Data: Central Statistics Office (CSO).`,
    desc: (n, m) => `${n}, ${m}, Ireland: population, income, home prices, safety, education and housing. Source: CSO.`,
    sources: 'Source: Central Statistics Office (CSO), CC BY 4.0, Census 2022. Crime: An Garda Síochána / CSO, by station area. Schools: Department of Education. Other services: © OpenStreetMap contributors (ODbL). Home prices are the local electoral area\'s figure and road collisions the county\'s. Definitions follow the CSO.',
    mapLink: 'Open on the map',
    sourcesLink: 'Data sources',
  },
  sv: {
    country: 'Irland',
    titleCat: 'bostadsområde och statistik',
    intro: (n, m, r) => `${n} är ett statistikområde (Electoral Division) i lokalförvaltningen ${m}, grevskapet ${r}, Irland. Data: Irlands statistikbyrå CSO.`,
    desc: (n, m) => `${n}, ${m}, Irland: folkmängd, inkomst, bostadspriser, trygghet, utbildning och boende. Källa: CSO.`,
    sources: 'Källa: Central Statistics Office (CSO), CC BY 4.0, folkräkningen 2022. Brott: An Garda Síochána / CSO, polisstationens område. Skolor: Department of Education. Övrig service: © OpenStreetMaps bidragsgivare (ODbL). Bostadspriset är den lokala valkretsens siffra och trafikolyckorna grevskapets. Definitionerna följer CSO.',
    mapLink: 'Öppna på kartan',
    sourcesLink: 'Datakällor',
  },
};

/** The United Kingdom (areas of the 2021 and 2022 censuses). */
const SECTIONS_UK = [
  { title: { fi: 'Talous', en: 'Economy', sv: 'Ekonomi' }, metrics: [
    { prop: 'disposable_income_gbp', label: { fi: 'Käytettävissä oleva tulo asukasta kohti', en: 'Disposable income per resident', sv: 'Disponibel inkomst per invånare' }, fmt: 'gbp', schema: 'Gross disposable household income per resident (GBP/year, ONS 2023)' },
    { prop: 'employment_rate', label: 'layer.employment_rate', fmt: 'pct', schema: 'In work, 16 and over (%, census)' },
    { prop: 'unemployment_rate', label: 'layer.unemployment', fmt: 'pct', schema: 'Unemployment, labour force 16 and over (%, census)' },
    { prop: 'higher_education_rate', label: 'layer.education', fmt: 'pct', schema: 'Level 4 qualification or above, 16 and over (%; Scotland: degree)' },
  ] },
  { title: { fi: 'Väestö', en: 'Population', sv: 'Befolkning' }, metrics: [
    { prop: 'he_vakiy', label: { fi: 'Väkiluku', en: 'Population', sv: 'Folkmängd' }, fmt: 'int', schema: 'Population' },
    { prop: 'population_density', label: 'layer.population_density', fmt: 'density', schema: 'Population density (per km²)' },
    { prop: 'he_kika', label: 'layer.avg_age', fmt: 'dec1', schema: 'Mean age' },
    { prop: 'foreign_background_pct', label: 'layer.foreign_background', fmt: 'pct', schema: 'Born outside the United Kingdom (%)' },
    { prop: 'elderly_ratio_pct', label: 'layer.elderly_ratio', fmt: 'pct', schema: 'Aged 65+ (%)' },
    { prop: 'gender_ratio', label: 'layer.gender_ratio', fmt: 'dec2', schema: 'Women per man' },
  ] },
  { title: { fi: 'Asuminen', en: 'Housing', sv: 'Boende' }, metrics: [
    { prop: 'home_value_gbp', label: { fi: 'Myytyjen asuntojen mediaanihinta', en: 'Median price of homes sold', sv: 'Medianpris på sålda bostäder' }, fmt: 'gbp', schema: 'Median price of homes sold in 2023 (GBP)' },
    { prop: 'ownership_rate', label: 'layer.ownership', fmt: 'pct', schema: 'Owner-occupying households (%)' },
    { prop: 'rental_rate', label: 'layer.rental', fmt: 'pct', schema: 'Renting households (%)' },
    { prop: 'detached_house_share', label: 'layer.detached_houses', fmt: 'pct', schema: 'Houses, terraced included (% of homes)' },
    { prop: 'avg_construction_year', label: 'layer.building_age', fmt: 'year', schema: 'Mean construction year of homes' },
    { prop: 'avg_household_size', label: 'layer.avg_household_size', fmt: 'dec2', schema: 'Average household size' },
    { prop: 'families_with_children_pct', label: 'layer.families_with_children', fmt: 'pct', schema: 'Households with dependent children (%)' },
  ] },
  { title: { fi: 'Turvallisuus', en: 'Safety', sv: 'Trygghet' }, metrics: [
    { prop: 'crime_index', label: 'panel.crime_rate', fmt: 'dec1', schema: 'Recorded crimes per 1,000 residents a year' },
    { prop: 'traffic_accident_rate', label: 'layer.traffic_accidents', fmt: 'dec1', schema: 'Road collisions with injuries per 1,000 residents a year (local authority)' },
  ] },
  { title: { fi: 'Palvelut', en: 'Services', sv: 'Service' }, metrics: [
    { prop: 'transit_stop_density', label: 'layer.transit_access', fmt: 'poi', schema: 'Public transport stops per km² (NaPTAN)' },
    { prop: 'school_density', label: 'layer.school_density', fmt: 'poi', schema: 'State-funded schools per km²' },
    { prop: 'healthcare_density', label: 'layer.healthcare_access', fmt: 'poi', schema: 'Healthcare facilities per km² (OpenStreetMap)' },
    { prop: 'grocery_density', label: 'layer.grocery_access', fmt: 'poi', schema: 'Grocery stores per km² (OpenStreetMap)' },
    { prop: 'restaurant_density', label: 'layer.restaurant_density', fmt: 'poi', schema: 'Restaurants and cafés per km² (OpenStreetMap)' },
    { prop: 'walkability_index', label: 'layer.walkability', fmt: 'int', schema: 'Walkability (0–100)' },
  ] },
  { title: { fi: 'Ympäristö', en: 'Environment', sv: 'Miljö' }, metrics: [
    { prop: 'air_quality_index', label: 'layer.air_quality', fmt: 'dec1', schema: 'Air quality index (FMI SILAM; higher is worse)' },
    { prop: 'water_proximity_m', label: 'layer.water_proximity', fmt: 'm', schema: 'Residents\' mean distance to water (m)' },
  ] },
];

const TEXT_UK = {
  fi: {
    country: 'Yhdistynyt kuningaskunta',
    titleCat: 'asuinalue ja tilastot',
    intro: (n, m, r) => `${n} on väestölaskennan pienalue paikallishallintoalueella ${m}, seutu ${r}, Yhdistyneessä kuningaskunnassa. Tiedot: maan tilastoviranomaiset (ONS, NRS, NISRA).`,
    desc: (n, m) => `${n}, ${m}, Yhdistynyt kuningaskunta: väkiluku, tulot, asuntojen hinnat, turvallisuus, koulutus ja asuminen. Lähteet: ONS, NRS ja NISRA.`,
    sources: 'Lähteet: väestölaskennat 2021 ja 2022 (ONS, NRS, NISRA), ONS:n pienaluetulot, HM Land Registry ja Registers of Scotland, data.police.uk, Department for Transport, koulurekisterit; Open Government Licence v3.0. Muut palvelut: © OpenStreetMap-tekijät (ODbL). Liikenneonnettomuudet ovat paikallishallintoalueen luku, samoin rikokset Skotlannissa ja Suur-Manchesterissa. Määritelmät noudattavat maan omia tilastoja.',
    mapLink: 'Avaa kartalla',
    sourcesLink: 'Tietolähteet',
  },
  en: {
    country: 'United Kingdom',
    titleCat: 'neighbourhood & statistics',
    intro: (n, m, r) => `${n} is a small census area in ${m} (${r}), United Kingdom. Data: the UK's statistics offices (ONS, NRS, NISRA).`,
    desc: (n, m) => `${n}, ${m}, UK: population, income, home prices, crime, education and housing. Sources: ONS, NRS and NISRA.`,
    sources: 'Sources: Census 2021 and 2022 (ONS, NRS, NISRA), ONS small-area income, HM Land Registry and Registers of Scotland, data.police.uk, Department for Transport and school registers; Open Government Licence v3.0. Other services: © OpenStreetMap contributors (ODbL). Road collisions are the local authority\'s figure, and so is crime in Scotland and Greater Manchester. Definitions follow the UK\'s own statistics.',
    mapLink: 'Open on the map',
    sourcesLink: 'Data sources',
  },
  sv: {
    country: 'Storbritannien',
    titleCat: 'bostadsområde och statistik',
    intro: (n, m, r) => `${n} är ett småområde i folkräkningen i ${m} (${r}), Storbritannien. Data: landets statistikmyndigheter (ONS, NRS, NISRA).`,
    desc: (n, m) => `${n}, ${m}, Storbritannien: folkmängd, inkomst, bostadspriser, trygghet, utbildning och boende. Källor: ONS, NRS och NISRA.`,
    sources: 'Källor: folkräkningarna 2021 och 2022 (ONS, NRS, NISRA), ONS inkomster för småområden, HM Land Registry och Registers of Scotland, data.police.uk, Department for Transport och skolregister; Open Government Licence v3.0. Övrig service: © OpenStreetMaps bidragsgivare (ODbL). Trafikolyckorna är lokalförvaltningens siffra, liksom brotten i Skottland och Stormanchester. Definitionerna följer landets egen statistik.',
    mapLink: 'Öppna på kartan',
    sourcesLink: 'Datakällor',
  },
};

/** Spain (municipalities, and parts of those with 20,000 residents or more). */
const INCOME_MEAN = { fi: 'Tulot kulutusyksikköä kohti (keskiarvo)', en: 'Income per consumption unit (mean)', sv: 'Inkomst per konsumtionsenhet (medelvärde)' };
const SECTIONS_ES = [
  { title: { fi: 'Talous', en: 'Economy', sv: 'Ekonomi' }, metrics: [
    { prop: 'household_income_eur', label: INCOME_MEAN, fmt: 'eur', schema: 'Mean net income per consumption unit (EUR/year, 2024)' },
    { prop: 'employment_rate', label: 'layer.employment_rate', fmt: 'pct', schema: 'In work, 16 and over (%, census)' },
    { prop: 'unemployment_rate', label: 'layer.unemployment', fmt: 'pct', schema: 'Unemployment, labour force 16 and over (%, census)' },
    { prop: 'higher_education_rate', label: 'layer.education', fmt: 'pct', schema: 'Tertiary education, 16 and over (%)' },
  ] },
  { title: { fi: 'Väestö', en: 'Population', sv: 'Befolkning' }, metrics: [
    { prop: 'he_vakiy', label: { fi: 'Väkiluku', en: 'Population', sv: 'Folkmängd' }, fmt: 'int', schema: 'Population' },
    { prop: 'population_density', label: 'layer.population_density', fmt: 'density', schema: 'Population density (per km²)' },
    { prop: 'he_kika', label: 'layer.avg_age', fmt: 'dec1', schema: 'Mean age' },
    { prop: 'foreign_background_pct', label: 'layer.foreign_background', fmt: 'pct', schema: 'Born outside Spain (%)' },
    { prop: 'elderly_ratio_pct', label: 'layer.elderly_ratio', fmt: 'pct', schema: 'Aged 65+ (%)' },
    { prop: 'gender_ratio', label: 'layer.gender_ratio', fmt: 'dec2', schema: 'Women per man' },
  ] },
  { title: { fi: 'Asuminen', en: 'Housing', sv: 'Boende' }, metrics: [
    { prop: 'rental_price_sqm', label: { fi: 'Vuokra, €/m²/kk', en: 'Rent, €/m² a month', sv: 'Hyra, €/m² i månaden' }, fmt: 'dec2', schema: 'Median rent of leases in force (EUR per m² a month, 2024)' },
    { prop: 'ownership_rate', label: 'layer.ownership', fmt: 'pct', schema: 'Owner-occupying households (%)' },
    { prop: 'rental_rate', label: 'layer.rental', fmt: 'pct', schema: 'Renting households (%)' },
    { prop: 'avg_household_size', label: 'layer.avg_household_size', fmt: 'dec2', schema: 'Average household size' },
    { prop: 'single_person_hh_pct', label: 'layer.single_person_hh', fmt: 'pct', schema: 'One-person households (%)' },
  ] },
  { title: { fi: 'Turvallisuus', en: 'Safety', sv: 'Trygghet' }, metrics: [
    { prop: 'crime_index', label: 'panel.crime_rate', fmt: 'dec1', schema: 'Recorded crimes per 1,000 residents a year (municipality over 20,000, or rest of the province)' },
  ] },
  { title: { fi: 'Palvelut', en: 'Services', sv: 'Service' }, metrics: [
    { prop: 'transit_stop_density', label: 'layer.transit_access', fmt: 'poi', schema: 'Public transport stops per km² (OpenStreetMap)' },
    { prop: 'school_density', label: 'layer.school_density', fmt: 'poi', schema: 'Schools per km² (OpenStreetMap)' },
    { prop: 'healthcare_density', label: 'layer.healthcare_access', fmt: 'poi', schema: 'Healthcare facilities per km² (OpenStreetMap)' },
    { prop: 'grocery_density', label: 'layer.grocery_access', fmt: 'poi', schema: 'Grocery stores per km² (OpenStreetMap)' },
    { prop: 'restaurant_density', label: 'layer.restaurant_density', fmt: 'poi', schema: 'Restaurants and cafés per km² (OpenStreetMap)' },
    { prop: 'walkability_index', label: 'layer.walkability', fmt: 'int', schema: 'Walkability (0–100)' },
  ] },
  { title: { fi: 'Ympäristö', en: 'Environment', sv: 'Miljö' }, metrics: [
    { prop: 'air_quality_index', label: 'layer.air_quality', fmt: 'dec1', schema: 'Air quality index (FMI SILAM; higher is worse)' },
    { prop: 'water_proximity_m', label: 'layer.water_proximity', fmt: 'm', schema: 'Residents\' mean distance to water (m)' },
    { prop: 'weather_score', label: 'layer.weather_score', fmt: 'int', schema: 'Weather score, April to October (0-100)' },
  ] },
];

const SAME = (n, m, a, b) => (n === m ? a : b);
const TEXT_ES = {
  fi: {
    country: 'Espanja',
    titleCat: 'asuinalue ja tilastot',
    intro: (n, m, r) => `${SAME(n, m, `${n} on kunta`, `${n} on osa kuntaa ${m}`)}, maakunta ${r}, Espanjassa. Tiedot: Espanjan tilastokeskus INE.`,
    desc: (n, m) => `${SAME(n, m, n, `${n}, ${m}`)}, Espanja: väkiluku, tulot, vuokrat, turvallisuus, koulutus ja asuminen. Lähde: INE.`,
    sources: 'Lähde: Instituto Nacional de Estadística (INE), CC BY 4.0: väestörekisteri 2026, tuloatlas 2024 ja väestölaskenta 2021. Vuokrat: asuntoministeriö (SERPAVI). Rikokset: sisäministeriö, yli 20 000 asukkaan kunnan tai maakunnan muun osan luku. Palvelut: © OpenStreetMap-tekijät (ODbL).',
    mapLink: 'Avaa kartalla',
    sourcesLink: 'Tietolähteet',
  },
  en: {
    country: 'Spain',
    titleCat: 'neighbourhood & statistics',
    intro: (n, m, r) => `${SAME(n, m, `${n} is a municipality`, `${n} is part of the municipality of ${m}`)} in the province of ${r}, Spain. Data: National Statistics Institute (INE).`,
    desc: (n, m) => `${SAME(n, m, n, `${n}, ${m}`)}, Spain: population, income, rents, safety, education and housing. Source: INE.`,
    sources: 'Source: Instituto Nacional de Estadística (INE), CC BY 4.0: population register 2026, income atlas 2024 and Census 2021. Rents: Ministry of Housing (SERPAVI). Crime: Ministry of the Interior, for the municipality if over 20,000 residents, else the rest of its province. Services: © OpenStreetMap contributors (ODbL).',
    mapLink: 'Open on the map',
    sourcesLink: 'Data sources',
  },
  sv: {
    country: 'Spanien',
    titleCat: 'bostadsområde och statistik',
    intro: (n, m, r) => `${SAME(n, m, `${n} är en kommun`, `${n} är en del av kommunen ${m}`)} i provinsen ${r}, Spanien. Data: Spaniens statistikinstitut INE.`,
    desc: (n, m) => `${SAME(n, m, n, `${n}, ${m}`)}, Spanien: folkmängd, inkomst, hyror, trygghet, utbildning och boende. Källa: INE.`,
    sources: 'Källa: Instituto Nacional de Estadística (INE), CC BY 4.0: befolkningsregistret 2026, inkomstatlasen 2024 och folkräkningen 2021. Hyror: bostadsministeriet (SERPAVI). Brott: inrikesministeriet, för kommunen om den har över 20 000 invånare, annars resten av provinsen. Service: © OpenStreetMaps bidragsgivare (ODbL).',
    mapLink: 'Öppna på kartan',
    sourcesLink: 'Datakällor',
  },
};

/** France (postal codes, and districts of large communes). */
const SECTIONS_FR = [
  { title: { fi: 'Talous', en: 'Economy', sv: 'Ekonomi' }, metrics: [
    { prop: 'household_income_eur', label: INCOME_MEAN, fmt: 'eur', schema: 'Mean standard of living per consumption unit (EUR/year, 2021)' },
    { prop: 'employment_rate', label: 'layer.employment_rate', fmt: 'pct', schema: 'In work, 15–64 (%, census)' },
    { prop: 'unemployment_rate', label: 'layer.unemployment', fmt: 'pct', schema: 'Unemployment, labour force 15–64 (%, census)' },
    { prop: 'higher_education_rate', label: 'layer.education', fmt: 'pct', schema: 'Tertiary education, 15 and over (%)' },
  ] },
  { title: { fi: 'Väestö', en: 'Population', sv: 'Befolkning' }, metrics: [
    { prop: 'he_vakiy', label: { fi: 'Väkiluku', en: 'Population', sv: 'Folkmängd' }, fmt: 'int', schema: 'Population' },
    { prop: 'population_density', label: 'layer.population_density', fmt: 'density', schema: 'Population density (per km²)' },
    { prop: 'foreign_background_pct', label: 'layer.foreign_background', fmt: 'pct', schema: 'Immigrants (%)' },
    { prop: 'elderly_ratio_pct', label: 'layer.elderly_ratio', fmt: 'pct', schema: 'Aged 65+ (%)' },
    { prop: 'gender_ratio', label: 'layer.gender_ratio', fmt: 'dec2', schema: 'Women per man' },
  ] },
  { title: { fi: 'Asuminen', en: 'Housing', sv: 'Boende' }, metrics: [
    { prop: 'property_price_sqm', label: { fi: 'Neliöhinta (mediaani)', en: 'Price per m² (median)', sv: 'Pris per m² (median)' }, fmt: 'eurm2', schema: 'Median price of homes sold (EUR per m², 2023–2025)' },
    { prop: 'rental_price_sqm', label: { fi: 'Pyyntivuokra kuluineen, €/m²/kk', en: 'Advertised rent with charges, €/m² a month', sv: 'Utgångshyra med avgifter, €/m² i månaden' }, fmt: 'dec2', schema: 'Advertised rent of a typical flat, charges included (EUR per m² a month, commune)' },
    { prop: 'ownership_rate', label: 'layer.ownership', fmt: 'pct', schema: 'Owner-occupied main homes (%)' },
    { prop: 'rental_rate', label: 'layer.rental', fmt: 'pct', schema: 'Rented main homes (%)' },
    { prop: 'detached_house_share', label: 'layer.detached_houses', fmt: 'pct', schema: 'Houses, terraced included (% of main homes)' },
    { prop: 'avg_construction_year', label: 'layer.building_age', fmt: 'year', schema: 'Mean construction year of main homes' },
    { prop: 'avg_household_size', label: 'layer.avg_household_size', fmt: 'dec2', schema: 'Average household size' },
    { prop: 'families_with_children_pct', label: 'layer.families_with_children', fmt: 'pct', schema: 'Households with children under 25 (%)' },
  ] },
  { title: { fi: 'Turvallisuus', en: 'Safety', sv: 'Trygghet' }, metrics: [
    { prop: 'crime_index', label: 'panel.crime_rate', fmt: 'dec1', schema: 'Recorded crimes per 1,000 residents a year (commune)' },
    { prop: 'traffic_accident_rate', label: 'layer.traffic_accidents', fmt: 'dec1', schema: 'Road accidents with injuries per 1,000 residents a year' },
  ] },
  { title: { fi: 'Palvelut', en: 'Services', sv: 'Service' }, metrics: [
    { prop: 'transit_stop_density', label: 'layer.transit_access', fmt: 'poi', schema: 'Public transport stops per km² (transport.data.gouv.fr)' },
    { prop: 'school_density', label: 'layer.school_density', fmt: 'poi', schema: 'Schools per km² (Ministry of Education)' },
    { prop: 'healthcare_density', label: 'layer.healthcare_access', fmt: 'poi', schema: 'Healthcare facilities per km² (OpenStreetMap)' },
    { prop: 'grocery_density', label: 'layer.grocery_access', fmt: 'poi', schema: 'Grocery stores per km² (OpenStreetMap)' },
    { prop: 'restaurant_density', label: 'layer.restaurant_density', fmt: 'poi', schema: 'Restaurants and cafés per km² (OpenStreetMap)' },
    { prop: 'walkability_index', label: 'layer.walkability', fmt: 'int', schema: 'Walkability (0–100)' },
  ] },
  { title: { fi: 'Ympäristö', en: 'Environment', sv: 'Miljö' }, metrics: [
    { prop: 'air_quality_index', label: 'layer.air_quality', fmt: 'dec1', schema: 'Air quality index (FMI SILAM; higher is worse)' },
    { prop: 'water_proximity_m', label: 'layer.water_proximity', fmt: 'm', schema: 'Residents\' mean distance to water (m)' },
    { prop: 'weather_score', label: 'layer.weather_score', fmt: 'int', schema: 'Weather score, April to October (0-100)' },
  ] },
];

const TEXT_FR = {
  fi: {
    country: 'Ranska',
    titleCat: 'asuinalue ja tilastot',
    intro: (n, m, r) => `${SAME(n, m, n, `${n}, ${m}`)} on tilastoalue departementissa ${r}, Ranskassa. Tiedot: Ranskan tilastokeskus INSEE.`,
    desc: (n, m) => `${SAME(n, m, n, `${n}, ${m}`)}, Ranska: väkiluku, tulot, asuntojen hinnat, turvallisuus, koulutus ja asuminen. Lähde: INSEE.`,
    sources: 'Lähde: INSEE, Licence Ouverte 2.0: väestölaskenta 2023 ja Filosofi 2021. Asuntojen hinnat: kauppatiedot DVF (ei Alsacea eikä Mosellea). Vuokrat (ilmoituksista mallinnetut) ja rikokset ovat kunnan lukuja. Pysäkit: transport.data.gouv.fr. Koulut: opetusministeriö. Muut palvelut: © OpenStreetMap-tekijät (ODbL).',
    mapLink: 'Avaa kartalla',
    sourcesLink: 'Tietolähteet',
  },
  en: {
    country: 'France',
    titleCat: 'neighbourhood & statistics',
    intro: (n, m, r) => `${SAME(n, m, n, `${n}, ${m},`)} is a statistical area in the department of ${r}, France. Data: INSEE, the national statistics institute.`,
    desc: (n, m) => `${SAME(n, m, n, `${n}, ${m}`)}, France: population, income, home prices, safety, education and housing. Source: INSEE.`,
    sources: 'Source: INSEE, Licence Ouverte 2.0: census 2023 and Filosofi 2021. Home prices: the DVF sales register (without Alsace and Moselle). Rents (modelled from adverts) and crime are the commune\'s figures. Stops: transport.data.gouv.fr. Schools: Ministry of Education. Other services: © OpenStreetMap contributors (ODbL).',
    mapLink: 'Open on the map',
    sourcesLink: 'Data sources',
  },
  sv: {
    country: 'Frankrike',
    titleCat: 'bostadsområde och statistik',
    intro: (n, m, r) => `${SAME(n, m, n, `${n}, ${m},`)} är ett statistikområde i departementet ${r}, Frankrike. Data: Frankrikes statistikinstitut INSEE.`,
    desc: (n, m) => `${SAME(n, m, n, `${n}, ${m}`)}, Frankrike: folkmängd, inkomst, bostadspriser, trygghet, utbildning och boende. Källa: INSEE.`,
    sources: 'Källa: INSEE, Licence Ouverte 2.0: folkräkningen 2023 och Filosofi 2021. Bostadspriser: köpregistret DVF (utan Alsace och Moselle). Hyror (modellerade ur annonser) och brott är kommunens siffror. Hållplatser: transport.data.gouv.fr. Skolor: utbildningsministeriet. Övrig service: © OpenStreetMaps bidragsgivare (ODbL).',
    mapLink: 'Öppna på kartan',
    sourcesLink: 'Datakällor',
  },
};

/** One entry per country other than Finland. */
const PAGES = {
  se: { sections: SECTIONS_SE, text: TEXT_SE, iso: 'SE', rights: 'Data: Statistics Sweden (SCB), CC0' },
  no: { sections: SECTIONS_NO, text: TEXT_NO, iso: 'NO', rights: 'Data: Statistics Norway (SSB), CC BY 4.0' },
  nl: { sections: SECTIONS_NL, text: TEXT_NL, iso: 'NL', rights: 'Data: Statistics Netherlands (CBS), CC BY 4.0' },
  uk: { sections: SECTIONS_UK, text: TEXT_UK, iso: 'GB', rights: 'Data: ONS, NRS, NISRA, HM Land Registry and other UK public sources, Open Government Licence v3.0' },
  ie: { sections: SECTIONS_IE, text: TEXT_IE, iso: 'IE', rights: 'Data: Central Statistics Office (CSO), CC BY 4.0' },
  es: { sections: SECTIONS_ES, text: TEXT_ES, iso: 'ES', rights: 'Data: Instituto Nacional de Estadística (INE), CC BY 4.0' },
  fr: { sections: SECTIONS_FR, text: TEXT_FR, iso: 'FR', rights: 'Data: INSEE, Licence Ouverte 2.0' },
};

const SOURCES_PATH = { fi: '/tietolahteet/', en: '/en/data-sources/', sv: '/sv/datakallor/' };
// The area's region hub (prerender-hubs-countries.mjs), at Finland's hub routes.
const AREA_PREFIX = { fi: '/alue', en: '/en/area', sv: '/sv/omrade' };
const HUB_PREFIX = { fi: '/kaupunki', en: '/en/city', sv: '/sv/stad' };

/** Every region's averages (region_aggregates.json), for the pages' payload. */
export const loadRegionAverages = (root) =>
  JSON.parse(readFileSync(join(root, 'src', 'data', 'region_aggregates.json'), 'utf-8')).regions ?? {};

export { loadCountryPages };

/**
 * Build one profile page from the cloned template.
 * `ctx` carries prerender.mjs's own helpers so the head rewrites stay identical to Finland's.
 */
export function generateCountryPage(feature, lang, ctx) {
  const { template, LOCALES, LOCALE_TAG, escapeHtml, toSlug, getRegionName, localizeOgLocale, BUILD_DATE, regionAverages } = ctx;
  const p = feature.properties;
  const { sections, text, iso, rights } = PAGES[areaCountry(p.pno)];
  const T = text[lang];
  // Sweden's two levels: a code with an R names a RegSO, the larger area.
  const level = (s) => (/^\d{4}R/.test(p.pno) ? s.replaceAll('DeSO', 'RegSO') : s);
  const name = p.nimi;
  const muni = p.municipality || '';
  const region = getRegionName(p.city, lang);
  const slug = toSlug(p.pno, p.nimi);
  const urls = { fi: `${HOME_ORIGIN}/alue/${slug}/`, en: `${HOME_ORIGIN}/en/area/${slug}/`, sv: `${HOME_ORIGIN}/sv/omrade/${slug}/` };
  const canonicalUrl = urls[lang];
  const title = `${name} (${p.pno}) – ${muni} ${T.titleCat} – naapurustot.fi`;
  const description = T.desc(name, muni);

  const label = (l) => (typeof l === 'string' ? LOCALES[lang]?.[l] || LOCALES.fi[l] || l : l[lang]);
  const num = (v, d) => Number(v).toLocaleString(LOCALE_TAG[lang], { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmt = (v, f) => {
    if (v == null || !Number.isFinite(Number(v))) return null;
    switch (f) {
      case 'sek': case 'nok': return `${num(v, 0)} kr`;
      case 'eur': return `${num(v, 0)} €`;
      case 'gbp': return `£${num(v, 0)}`;
      // A year, not a quantity: no thousands separator.
      case 'year': return String(Math.round(v));
      case 'eurm2': return `${num(v, 0)} €/m²`;
      case 'nokm2': return `${num(v, 0)} kr/m²`;
      case 'pct': return `${num(v, 1)} %`;
      case 'int': return num(v, 0);
      case 'density': return `${num(v, v < 10 ? 2 : 0)} /km²`;
      // Service densities run from 0.0003 in a large rural DeSO to hundreds in a city
      // block, so the decimals follow the magnitude rather than rounding a real 0.004 to 0.
      case 'poi': return `${num(v, v === 0 || v >= 10 ? 0 : v >= 1 ? 1 : v >= 0.1 ? 2 : 3)} /km²`;
      case 'dec2': return num(v, 2);
      case 'dec1': return num(v, 1);
      case 'm': return `${num(v, 0)} m`;
      default: return String(v);
    }
  };

  // Noscript: the full statistics, readable without JavaScript.
  const sectionsHtml = sections.map((s) => {
    const rows = s.metrics
      .map((m) => [label(m.label), fmt(p[m.prop], m.fmt)])
      .filter(([, v]) => v != null)
      .map(([l, v]) => `<tr><th scope="row" style="text-align:left;font-weight:500;padding:.25rem 1rem .25rem 0">${escapeHtml(l)}</th><td>${escapeHtml(v)}</td></tr>`)
      .join('');
    return rows ? `<h2>${escapeHtml(s.title[lang])}</h2><table>${rows}</table>` : '';
  }).join('\n');
  const parts = (ctx.partsOf?.get(p.pno) ?? []).map(({ properties: q }) =>
    `<li><a href="${AREA_PREFIX[lang]}/${toSlug(q.pno, q.nimi)}/">${escapeHtml(q.nimi)} (${q.pno})</a></li>`).join('');
  const noscript = [
    `<h1>${escapeHtml(name)} (${p.pno})</h1>`,
    `<p>${escapeHtml(level(T.intro(name, muni, region)))} <a href="${HUB_PREFIX[lang]}/${p.city}/">${escapeHtml(region)}</a></p>`,
    sectionsHtml,
    parts && `<h2>${escapeHtml(T.parts)}</h2><ul>${parts}</ul>`,
    `<p>${escapeHtml(level(T.sources))} <a href="${SOURCES_PATH[lang]}">${escapeHtml(T.sourcesLink)}</a></p>`,
    `<p><a href="/?pno=${p.pno}">${escapeHtml(T.mapLink)}</a></p>`,
  ].join('\n');

  // Structured data: the place, its values, and a breadcrumb — nothing derived from
  // Finland's national distribution.
  const additionalProperty = [];
  for (const s of sections) for (const m of s.metrics) {
    const v = p[m.prop];
    if (v != null && Number.isFinite(Number(v))) additionalProperty.push({ '@type': 'PropertyValue', name: m.schema, value: v });
  }
  const place = {
    '@context': 'https://schema.org',
    '@type': 'Place',
    name,
    description: level(T.intro(name, muni, region)),
    url: canonicalUrl,
    address: { '@type': 'PostalAddress', addressLocality: muni, addressRegion: region, addressCountry: iso },
    geo: { '@type': 'GeoCoordinates', latitude: p.lat, longitude: p.lon },
    containedInPlace: { '@type': 'AdministrativeArea', name: muni },
    additionalProperty,
    isPartOf: { '@type': 'WebSite', name: 'naapurustot.fi', url: HOME_ORIGIN },
  };
  const crumbs = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'naapurustot.fi', item: `${HOME_ORIGIN}/` },
      { '@type': 'ListItem', position: 2, name: region || T.country, item: `${HOME_ORIGIN}${HUB_PREFIX[lang]}/${p.city}/` },
      { '@type': 'ListItem', position: 3, name, item: canonicalUrl },
    ],
  };
  const jsonLd = [place, crumbs].map((o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`).join('\n    ');

  let html = template;
  html = html.replace('<html lang="fi">', `<html lang="${lang}">`);
  html = html.replace(
    /<a class="skip-link" href="#main" lang="[^"]*">[^<]*<\/a>/,
    `<a class="skip-link" href="#main" lang="${lang}">${escapeHtml(LOCALES[lang]['aria.skip_to_content'])}</a>`,
  );
  html = html.replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(title)}</title>`);
  html = html.replace(/<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="${escapeHtml(description)}" />`);
  html = html.replace(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${canonicalUrl}" />`);
  for (const l of ['fi', 'en', 'sv']) {
    html = html.replace(new RegExp(`<link rel="alternate" hreflang="${l}" href="[^"]*" />`), `<link rel="alternate" hreflang="${l}" href="${urls[l]}" />`);
  }
  html = html.replace(/<link rel="alternate" hreflang="x-default" href="[^"]*" \/>/, `<link rel="alternate" hreflang="x-default" href="${urls.fi}" />`);
  html = html.replace(/<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${canonicalUrl}" />`);
  html = html.replace(/<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="${escapeHtml(title)}" />`);
  html = html.replace(/<meta property="og:description" content="[^"]*" \/>/, `<meta property="og:description" content="${escapeHtml(description)}" />`);
  html = html.replace(/<meta name="twitter:title" content="[^"]*" \/>/, `<meta name="twitter:title" content="${escapeHtml(title)}" />`);
  html = html.replace(/<meta name="twitter:description" content="[^"]*" \/>/, `<meta name="twitter:description" content="${escapeHtml(description)}" />`);
  html = localizeOgLocale(html, lang, title);
  html = html.replace(/\s*<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '');
  html = html.replace(/\s*<!-- Structured Data:[\s\S]*?-->/g, '');
  html = html.replace(/\s*<meta name="keywords"[^>]*>/, '');
  const dcMeta = [
    `<meta name="DC.title" content="${escapeHtml(title)}" />`,
    `<meta name="DC.creator" content="naapurustot.fi" />`,
    `<meta name="DC.publisher" content="naapurustot.fi" />`,
    BUILD_DATE && `<meta name="DC.date" content="${BUILD_DATE}" />`,
    `<meta name="DC.identifier" content="${canonicalUrl}" />`,
    `<meta name="DC.language" content="${lang}" />`,
    `<meta name="DC.type" content="Dataset" />`,
    `<meta name="DC.rights" content="${rights}" />`,
  ].filter(Boolean).map((m) => `    ${m}`).join('\n');
  html = html.replace('</head>', `${dcMeta}\n    ${jsonLd}\n  </head>`);
  html = html.replace(
    /<noscript>[\s\S]*?<\/noscript>/,
    `<noscript>\n    <div style="max-width:820px;margin:2rem auto;padding:1rem;font-family:system-ui,sans-serif;line-height:1.55">\n${noscript}\n    </div>\n  </noscript>`,
  );
  // The client page paints from this payload. `avg` is the area's own region: there are no
  // national averages for these countries here, and Finland's would not describe them.
  const payload = JSON.stringify({ p, avg: regionAverages[p.city] ?? {}, pct: null, nav: null }).replace(/</g, '\\u003c');
  html = html.replace('</body>', `    <script id="__naapurustot_profile__" type="application/json">${payload}</script>\n  </body>`);
  return html;
}
