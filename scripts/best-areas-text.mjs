/**
 * Words for the "best areas" pages in searchers' phrasing (prerender-hubs.mjs): one heading
 * per ranking metric — "Helsingin parhaat asuinalueet joukkoliikenteen kannalta", "Best
 * areas in Espoo for families" — what the list is ordered by, and the sections that say how
 * the score is made, where the figures come from and why people should weight them
 * differently. Strings only; every figure is filled in from the data by the caller.
 *
 * Finnish headings are "<genitive> <phrase>"; a place without a known genitive (a region, a
 * small municipality) is appended after a dash instead, which is grammatical for any name.
 */
const FI_PHRASE = {
  'quality-index': 'parhaat asuinalueet laatuindeksin mukaan',
  income: 'hyvätuloisimmat asuinalueet',
  safety: 'turvallisimmat asuinalueet',
  families: 'parhaat asuinalueet lapsiperheille',
  transit: 'parhaat asuinalueet joukkoliikenteen kannalta',
  value: 'parhaat asuinalueet hinta-laatusuhteeltaan',
  'air-quality': 'puhtaimman ilman asuinalueet',
  walkability: 'parhaat asuinalueet kävellen liikkuville',
  education: 'korkeimmin koulutetut asuinalueet',
  students: 'opiskelijavaltaisimmat asuinalueet',
  employment: 'matalimman työttömyyden asuinalueet',
};
const EN_HEADING = {
  'quality-index': (p) => `Best neighbourhoods in ${p} by quality of life`,
  income: (p) => `Highest-income neighbourhoods in ${p}`,
  safety: (p) => `Safest neighbourhoods in ${p}`,
  families: (p) => `Best areas in ${p} for families`,
  transit: (p) => `Best neighbourhoods in ${p} for public transport`,
  value: (p) => `Best areas in ${p} for value`,
  'air-quality': (p) => `Neighbourhoods in ${p} with the cleanest air`,
  walkability: (p) => `Most walkable neighbourhoods in ${p}`,
  education: (p) => `Most educated neighbourhoods in ${p}`,
  students: (p) => `Neighbourhoods in ${p} with the most students`,
  employment: (p) => `Neighbourhoods in ${p} with the lowest unemployment`,
};
const SV_HEADING = {
  'quality-index': (p) => `Bästa bostadsområdena i ${p} enligt kvalitetsindex`,
  income: (p) => `Bostadsområdena med högst inkomster i ${p}`,
  safety: (p) => `Tryggaste bostadsområdena i ${p}`,
  families: (p) => `Bästa områdena för barnfamiljer i ${p}`,
  transit: (p) => `Bästa bostadsområdena för kollektivtrafik i ${p}`,
  value: (p) => `Mest prisvärda bostadsområdena i ${p}`,
  'air-quality': (p) => `Bostadsområdena med renast luft i ${p}`,
  walkability: (p) => `Mest gångvänliga bostadsområdena i ${p}`,
  education: (p) => `Bostadsområdena med högst utbildningsnivå i ${p}`,
  students: (p) => `Bostadsområdena med störst andel studerande i ${p}`,
  employment: (p) => `Bostadsområdena med lägst arbetslöshet i ${p}`,
};
export const RANKED_SLUGS = Object.keys(FI_PHRASE);

/** The page heading for a metric in `place` (null = Finland). `genitive` is Finnish only. */
export function rankHeading(slug, lang, place, genitive) {
  if (lang === 'en') return EN_HEADING[slug](place || 'Finland');
  if (lang === 'sv') return SV_HEADING[slug](place || 'Finland');
  const phrase = FI_PHRASE[slug];
  if (!place) return `Suomen ${phrase}`;
  return genitive ? `${genitive} ${phrase}` : `${phrase[0].toUpperCase()}${phrase.slice(1)} – ${place}`;
}

/** What a list is ordered by, where the column's own name does not say it all. */
export const RANK_BASIS = {
  families: {
    fi: 'laatuindeksi lapsiperheen painotuksilla: palvelut, turvallisuus, koulutustaso, koulut, joukkoliikenne ja ilmanlaatu painavat eniten',
    en: 'the quality index weighted for families: services, safety, education, schools, public transport and air quality count most',
    sv: 'kvalitetsindexet med barnfamiljens viktning: service, säkerhet, utbildning, skolor, kollektivtrafik och luftkvalitet väger mest',
  },
  value: {
    fi: 'halvin neliöhinta niistä alueista, joiden laatuindeksi on vähintään vertailun keskitasoa (mediaani)',
    en: 'the lowest price per m² among the areas whose quality index is at least the median of those compared',
    sv: 'lägst pris per m² bland de områden vars kvalitetsindex är minst medianen av de jämförda',
  },
  transit: {
    fi: 'joukkoliikenteen pysäkkejä neliökilometrillä',
    en: 'public transport stops per km²',
    sv: 'kollektivtrafikhållplatser per km²',
  },
};

export const SCORE_TEXT = {
  fi: {
    slug: 'laatuindeksi',
    title: 'Miten asuinalueiden pisteet lasketaan? Laatuindeksi, lähteet ja päivitykset',
    h1: 'Miten asuinalueiden pisteet lasketaan',
    desc: (n) => `Näin naapurustot.fi laskee asuinalueiden laatuindeksin (0–100): ${n} mittaria painoineen, tietolähteet ja päivitysajankohdat sekä se, miksi eri ihmisten kannattaa painottaa mittareita eri tavoin.`,
    how: 'Miten pisteet lasketaan',
    lead: (dims) => `Laatuindeksi on painotettu keskiarvo asteikolla 0–100. Painot jakautuvat näin: ${dims}.`,
    steps: 'Jokainen mittari muutetaan pisteiksi 0–100 sen mukaan, mihin alueen arvo asettuu koko maan postinumeroalueiden joukossa. Kaksi prosenttia äärimmäisistä arvoista kummassakin päässä ei venytä asteikkoa. Haitoissa, kuten rikoksissa, melussa ja onnettomuuksissa, pienempi arvo antaa enemmän pisteitä. Jos alueelta puuttuu mittarin tieto, siitä annetaan neutraalit 50 pistettä.',
    limits: 'Pisteet kertovat alueesta tilastojen valossa, eivät siitä, miltä siellä asuminen tuntuu. Rikostilasto julkaistaan Suomessa kunnittain, joten se ei erota saman kunnan alueita toisistaan. Pisteet riippuvat siitä, mihin aluetta verrataan, ja 50 on aina vertailun keskikohta: Suomen sisällä maan mediaanialue, kaikkien maiden vertailussa niiden tyypillisen asukkaan alue. Siksi sama suomalainen alue saa maiden välisessä vertailussa eri luvun kuin Suomen sisäisessä. Tulot, työttömyys, koulutus, rikokset ja onnettomuudet tilastoidaan eri maissa eri tavoin: alueiden erot tulevat oman maan tilastosta ja maan taso Eurostatin yhtenäisistä luvuista. Turvallisuudessa taso perustuu henkirikoksiin, joten se on maiden välillä karkein mittari.',
    sources: 'Tietolähteet ja päivitysajat',
    sourcesNote: (date) => `Aineisto on koottu viimeksi ${date}. Vuosi kertoo, miltä ajalta kunkin mittarin tieto on.`,
    colFactor: 'Mittari', colWeight: 'Paino', colSource: 'Lähde', colYear: 'Tiedot vuodelta',
    why: 'Miksi eri ihmisten kannattaa painottaa mittareita eri tavoin',
    whyLead: 'Yhtä parasta asuinaluetta ei ole. Lapsiperheelle painavat koulut ja palvelut, autottomalle joukkoliikenne ja luontoa kaipaavalle hiljaisuus. Kun painot vaihtuvat, myös järjestys vaihtuu:',
    persona: 'Kenelle', top: 'Kärkialue', topThree: 'Kärkikolmikko',
    more: 'Näin pisteet lasketaan: kaikki mittarit ja painot →',
    own: 'Kokeile omia painotuksia kartalla',
    ownNote: 'Kartalla painotuksia muutetaan venyttämällä kuviota kuuteen suuntaan. Tarkat säädöt avaavat kaikki mittarit.',
    allSources: 'Kaikki tietolähteet', best: 'Parhaat asuinalueet kunnittain',
  },
  en: {
    slug: 'quality-index',
    title: 'How is the neighbourhood score calculated? Quality index, sources and updates',
    h1: 'How the neighbourhood score is calculated',
    desc: (n) => `How naapurustot.fi calculates the quality index (0–100) of a neighbourhood: ${n} indicators with their weights, data sources and update dates, and why different people should weight them differently.`,
    how: 'How the score is calculated',
    lead: (dims) => `The quality index is a weighted average on a scale of 0–100. The weights are split like this: ${dims}.`,
    steps: "Each indicator is turned into 0–100 points by where the area's value falls among all postal code areas in the country. The most extreme two per cent at each end do not stretch the scale. For harms such as crime, noise and accidents, a lower value earns more points. An area with no figure for an indicator gets a neutral 50 for it.",
    limits: 'The score describes an area through statistics, not what living there feels like. Finland publishes crime figures per municipality, so they cannot tell two areas of the same municipality apart. The score depends on what an area is compared with, and 50 is always the middle of that comparison: within Finland the median area, and among all countries the area of their typical resident. The same Finnish area therefore gets a different number between countries than within Finland. Income, unemployment, education, crime and accidents are counted differently in each country: the differences between areas come from the country’s own statistics, and the country’s level from Eurostat’s harmonised figures. For safety that level is based on homicides, which makes it the roughest measure between countries.',
    sources: 'Data sources and update dates',
    sourcesNote: (date) => `The dataset was last compiled on ${date}. The year says which period each indicator covers.`,
    colFactor: 'Indicator', colWeight: 'Weight', colSource: 'Source', colYear: 'Data from',
    why: 'Why different people should weight metrics differently',
    whyLead: 'There is no single best neighbourhood. Schools and services weigh most for a family, public transport for someone without a car, and quiet for someone who wants nature. When the weights change, so does the order:',
    persona: 'For whom', top: 'Top area', topThree: 'Top three',
    more: 'How the score is calculated: every indicator and weight →',
    own: 'Try your own weights on the map',
    ownNote: 'On the map you change the weights by stretching a shape in six directions. The advanced view opens every indicator.',
    allSources: 'All data sources', best: 'Best neighbourhoods by municipality',
  },
  sv: {
    slug: 'kvalitetsindex',
    title: 'Hur räknas områdets poäng ut? Kvalitetsindex, källor och uppdateringar',
    h1: 'Så räknas bostadsområdenas poäng ut',
    desc: (n) => `Så räknar naapurustot.fi ut ett bostadsområdes kvalitetsindex (0–100): ${n} mätare med vikter, datakällor och uppdateringstider, och varför olika människor bör vikta mätarna olika.`,
    how: 'Så räknas poängen ut',
    lead: (dims) => `Kvalitetsindexet är ett viktat medelvärde på skalan 0–100. Vikterna fördelas så här: ${dims}.`,
    steps: 'Varje mätare görs om till 0–100 poäng efter var områdets värde ligger bland alla postnummerområden i landet. De mest extrema två procenten i vardera änden töjer inte ut skalan. För olägenheter som brott, buller och olyckor ger ett lägre värde fler poäng. Ett område som saknar uppgift för en mätare får neutrala 50 poäng för den.',
    limits: 'Poängen beskriver området genom statistik, inte hur det känns att bo där. I Finland publiceras brottsstatistik per kommun, så den kan inte skilja två områden i samma kommun åt. Poängen beror på vad området jämförs med, och 50 är alltid mitten av jämförelsen: inom Finland landets medianområde, bland alla länder området för deras typiska invånare. Samma finländska område får därför ett annat tal mellan länderna än inom Finland. Inkomst, arbetslöshet, utbildning, brott och olyckor räknas olika i olika länder: skillnaderna mellan områden kommer från landets egen statistik och landets nivå från Eurostats harmoniserade siffror. För säkerheten bygger nivån på dödligt våld, vilket gör den till det grövsta måttet mellan länder.',
    sources: 'Datakällor och uppdateringstider',
    sourcesNote: (date) => `Datamängden sammanställdes senast ${date}. Året visar vilken period varje mätare gäller.`,
    colFactor: 'Mätare', colWeight: 'Vikt', colSource: 'Källa', colYear: 'Data från',
    why: 'Varför olika människor bör vikta mätarna olika',
    whyLead: 'Det finns inget enda bästa bostadsområde. För en barnfamilj väger skolor och service tyngst, för den bilfria kollektivtrafiken och för den som vill ha natur tystnaden. När vikterna ändras ändras också ordningen:',
    persona: 'För vem', top: 'Toppområde', topThree: 'De tre bästa',
    more: 'Så räknas poängen ut: alla mätare och vikter →',
    own: 'Pröva egna vikter på kartan',
    ownNote: 'På kartan ändrar du vikterna genom att dra i en figur i sex riktningar. Den avancerade vyn öppnar alla mätare.',
    allSources: 'Alla datakällor', best: 'Bästa bostadsområdena per kommun',
  },
};
