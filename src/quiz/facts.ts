/**
 * Hand-written history and fun questions about Finnish places.
 *
 * Every fact here must be well established and checkable — the project's data-integrity
 * rule applies to a quiz answer as much as to a map value. Each carries the kind of
 * source that confirms it; a fact nobody can point a source at does not belong here.
 * Where a date is genuinely disputed (a town's "founding" vs its charter, a capital's
 * decree vs its move) the question names which event it asks about.
 */

export interface ChoiceFact {
  kind: 'choice';
  id: string;
  category: 'historia' | 'hauska' | 'maantieto';
  prompt: string;
  options: string[]; // options[0] is the right answer; the game shuffles them
  explain: string;
  source: string;
  /** Where the answer is, so the map can show it once answered. */
  at?: [number, number];
}

export interface YearFact {
  kind: 'year';
  id: string;
  category: 'historia';
  prompt: string;
  /** The exact year; a decade or century question is answered by the period holding it. */
  year: number;
  /** Slider span. Keep it wide, so the answer is not given away by sitting mid-track. */
  min: number;
  max: number;
  /** What the slider steps by, and what the prompt asks for (default: a year). */
  precision?: 'year' | 'decade' | 'century';
  explain: string;
  source: string;
  at?: [number, number];
}

export type Fact = ChoiceFact | YearFact;

const HKI: [number, number] = [24.9384, 60.1699];
const TRE: [number, number] = [23.761, 61.4978];
const TKU: [number, number] = [22.2666, 60.4518];
const OULU: [number, number] = [25.4651, 65.0121];

export const FACTS: Fact[] = [
  {
    kind: 'year', id: 'hki-founded', category: 'historia',
    prompt: 'Minä vuonna Kustaa Vaasa perusti Helsingin?',
    year: 1550, min: 1200, max: 2000,
    explain: 'Kustaa Vaasa määräsi Helsingin perustettavaksi Vantaanjoen suulle vuonna 1550.',
    source: 'Helsingin kaupunki', at: HKI,
  },
  {
    kind: 'year', id: 'hki-capital', category: 'historia',
    prompt: 'Minä vuonna Helsinki määrättiin Suomen suuriruhtinaskunnan pääkaupungiksi?',
    year: 1812, min: 1600, max: 2000,
    explain: 'Keisari Aleksanteri I määräsi pääkaupungin siirrettäväksi Turusta Helsinkiin vuonna 1812.',
    source: 'Helsingin kaupunki', at: HKI,
  },
  {
    kind: 'year', id: 'turku-founded', category: 'historia', precision: 'century',
    prompt: 'Millä vuosisadalla Turku, Suomen vanhin kaupunki, perustettiin?',
    year: 1229, min: 1000, max: 2000,
    explain: 'Turun perustamisvuotena pidetään yleisesti vuotta 1229, joten oikea vastaus on 1200-luku.',
    source: 'Turun kaupunki', at: TKU,
  },
  {
    kind: 'year', id: 'olavinlinna-built', category: 'historia', precision: 'century',
    prompt: 'Millä vuosisadalla Olavinlinnan rakentaminen aloitettiin?',
    year: 1475, min: 1000, max: 2000,
    explain: 'Olavinlinnaa alettiin rakentaa Savonlinnaan vuonna 1475, eli 1400-luvulla.',
    source: 'Museovirasto', at: [28.9003, 61.8641],
  },
  {
    kind: 'choice', id: 'capital-before', category: 'historia',
    prompt: 'Mikä kaupunki oli Suomen pääkaupunki ennen Helsinkiä?',
    options: ['Turku', 'Porvoo', 'Hämeenlinna', 'Viipuri'],
    explain: 'Turku oli pääkaupunki, kunnes hallinto siirrettiin Helsinkiin 1810-luvulla.',
    source: 'Turun kaupunki', at: TKU,
  },
  {
    kind: 'year', id: 'tre-founded', category: 'historia',
    prompt: 'Minä vuonna Kustaa III perusti Tampereen kaupungin?',
    year: 1779, min: 1500, max: 2000,
    explain: 'Tampere perustettiin Tammerkosken rannalle 1. lokakuuta 1779.',
    source: 'Tampereen kaupunki', at: TRE,
  },
  {
    kind: 'choice', id: 'tre-rapids', category: 'maantieto',
    prompt: 'Minkä kosken rannalle Tampere on rakennettu?',
    options: ['Tammerkoski', 'Imatrankoski', 'Merikoski', 'Kuusinkoski'],
    explain: 'Tammerkoski virtaa Näsijärvestä Pyhäjärveen keskellä Tamperetta.',
    source: 'Tampereen kaupunki', at: TRE,
  },
  {
    kind: 'year', id: 'oulu-founded', category: 'historia',
    prompt: 'Minä vuonna Kaarle IX perusti Oulun?',
    year: 1605, min: 1300, max: 2000,
    explain: 'Oulu sai perustamiskirjansa Kaarle IX:ltä vuonna 1605.',
    source: 'Oulun kaupunki', at: OULU,
  },
  {
    kind: 'year', id: 'turku-fire', category: 'historia',
    prompt: 'Minä vuonna Turun palo tuhosi suurimman osan kaupungista?',
    year: 1827, min: 1600, max: 2000,
    explain: 'Turun palo syttyi 4. syyskuuta 1827 ja tuhosi valtaosan kaupungista.',
    source: 'Turun kaupunki', at: TKU,
  },
  {
    kind: 'year', id: 'olympics', category: 'historia',
    prompt: 'Minä vuonna Helsingissä järjestettiin kesäolympialaiset?',
    year: 1952, min: 1896, max: 2026,
    explain: 'Helsingin olympialaiset pidettiin kesällä 1952.',
    source: 'Kansainvälinen olympiakomitea', at: HKI,
  },
  {
    kind: 'year', id: 'metro', category: 'historia',
    prompt: 'Minä vuonna Helsingin metro avattiin matkustajille?',
    year: 1982, min: 1900, max: 2026,
    explain: 'Helsingin metro aloitti matkustajaliikenteen 2. elokuuta 1982.',
    source: 'HKL / Helsingin kaupunki', at: HKI,
  },
  {
    kind: 'year', id: 'tre-tram', category: 'historia',
    prompt: 'Minä vuonna Tampereen raitiotie aloitti liikennöinnin?',
    year: 2021, min: 1950, max: 2026,
    explain: 'Tampereen ratikka aloitti matkustajaliikenteen elokuussa 2021.',
    source: 'Tampereen Raitiotie Oy', at: TRE,
  },
  {
    kind: 'year', id: 'espoo-city', category: 'historia',
    prompt: 'Minä vuonna Espoosta tuli kaupunki?',
    year: 1972, min: 1850, max: 2026,
    explain: 'Espoo sai kaupunkioikeudet 1. tammikuuta 1972.',
    source: 'Espoon kaupunki', at: [24.6559, 60.2055],
  },
  {
    kind: 'year', id: 'lahti-city', category: 'historia',
    prompt: 'Minä vuonna Lahti sai kaupunkioikeudet?',
    year: 1905, min: 1750, max: 2026,
    explain: 'Lahti sai kaupunkioikeudet vuonna 1905.',
    source: 'Lahden kaupunki', at: [25.6612, 60.9827],
  },
  {
    kind: 'year', id: 'jkl-founded', category: 'historia',
    prompt: 'Minä vuonna Jyväskylän kaupunki perustettiin?',
    year: 1837, min: 1600, max: 2000,
    explain: 'Jyväskylä perustettiin keisari Nikolai I:n päätöksellä vuonna 1837.',
    source: 'Jyväskylän kaupunki', at: [25.7473, 62.2426],
  },
  {
    kind: 'choice', id: 'nikolainkaupunki', category: 'historia',
    prompt: 'Mikä kaupunki tunnettiin vuosina 1855–1917 nimellä Nikolainkaupunki?',
    options: ['Vaasa', 'Kokkola', 'Kristiinankaupunki', 'Hamina'],
    explain: 'Vaasa nimettiin Nikolainkaupungiksi keisari Nikolai I:n mukaan; nimi palasi Vaasaksi 1917.',
    source: 'Vaasan kaupunki', at: [21.6158, 63.0951],
  },
  {
    kind: 'year', id: 'suomenlinna', category: 'historia',
    prompt: 'Minä vuosikymmenenä Suomenlinnan (Viaporin) rakentaminen aloitettiin?',
    year: 1748, min: 1500, max: 2000, precision: 'decade',
    explain: 'Viaporin merilinnoitusta alettiin rakentaa vuonna 1748 Ruotsin vallan aikana.',
    source: 'Suomenlinnan hoitokunta', at: [24.9881, 60.1454],
  },
  {
    kind: 'year', id: 'cathedral', category: 'historia',
    prompt: 'Minä vuosikymmenenä Helsingin tuomiokirkko (Nikolainkirkko) valmistui?',
    year: 1852, min: 1600, max: 2000, precision: 'decade',
    explain: 'C. L. Engelin suunnittelema kirkko vihittiin käyttöön vuonna 1852.',
    source: 'Helsingin seurakuntayhtymä', at: [24.9522, 60.1703],
  },
  {
    kind: 'choice', id: 'olavinlinna', category: 'historia',
    prompt: 'Missä kaupungissa Olavinlinna sijaitsee?',
    options: ['Savonlinna', 'Hämeenlinna', 'Kajaani', 'Raasepori'],
    explain: 'Olavinlinna rakennettiin Savonlinnaan vuodesta 1475 alkaen.',
    source: 'Museovirasto', at: [28.9003, 61.8641],
  },
  {
    kind: 'choice', id: 'manchester', category: 'hauska',
    prompt: 'Mitä kaupunkia kutsutaan teollisuushistoriansa vuoksi Suomen Manchesteriksi?',
    options: ['Tampere', 'Pori', 'Lahti', 'Kotka'],
    explain: 'Tampereen koskivoimalla pyörineet tehtaat toivat sille lempinimen Suomen Manchester.',
    source: 'Tampereen kaupunki', at: TRE,
  },
  {
    kind: 'choice', id: 'moomin', category: 'hauska',
    prompt: 'Missä kaupungissa Muumimaailma sijaitsee?',
    options: ['Naantali', 'Hanko', 'Porvoo', 'Rauma'],
    explain: 'Muumimaailma on Naantalin Kailon saarella.',
    source: 'Naantalin kaupunki', at: [22.0236, 60.4685],
  },
  {
    kind: 'choice', id: 'ruisrock', category: 'hauska',
    prompt: 'Missä kaupungissa Ruisrock järjestetään?',
    options: ['Turku', 'Pori', 'Seinäjoki', 'Joensuu'],
    explain: 'Ruisrock on järjestetty Turun Ruissalossa vuodesta 1970.',
    source: 'Ruisrock', at: [22.1, 60.43],
  },
  {
    kind: 'choice', id: 'provinssi', category: 'hauska',
    prompt: 'Missä kaupungissa Provinssi-festivaali järjestetään?',
    options: ['Seinäjoki', 'Kuopio', 'Kotka', 'Oulu'],
    explain: 'Provinssi järjestetään Seinäjoen Törnävänsaarella.',
    source: 'Provinssi', at: [22.86, 62.78],
  },
  {
    kind: 'choice', id: 'santa', category: 'hauska',
    prompt: 'Missä kaupungissa Joulupukin pajakylä sijaitsee?',
    options: ['Rovaniemi', 'Kemi', 'Sodankylä', 'Kittilä'],
    explain: 'Joulupukin pajakylä on Rovaniemellä napapiirillä.',
    source: 'Visit Rovaniemi', at: [25.8473, 66.5436],
  },
  {
    kind: 'choice', id: 'northernmost', category: 'maantieto',
    prompt: 'Mikä on Suomen pohjoisin kunta?',
    options: ['Utsjoki', 'Inari', 'Enontekiö', 'Sodankylä'],
    explain: 'Utsjoki on Suomen ja koko EU:n pohjoisin kunta.',
    source: 'Maanmittauslaitos', at: [27.0267, 69.9078],
  },
  {
    kind: 'choice', id: 'smallest', category: 'maantieto',
    prompt: 'Mikä on Suomen asukasluvultaan pienin kunta?',
    options: ['Sottunga', 'Luhanka', 'Kustavi', 'Pelkosenniemi'],
    explain: 'Ahvenanmaan Sottungassa asuu noin sata ihmistä.',
    source: 'Tilastokeskus', at: [20.66, 60.13],
  },
  {
    kind: 'choice', id: 'halti', category: 'maantieto',
    prompt: 'Minkä tunturin rinteellä on Suomen korkein kohta?',
    options: ['Halti', 'Saana', 'Pallastunturi', 'Yllästunturi'],
    explain: 'Suomen korkein kohta (1 324 m) on Haltin rinteellä Enontekiöllä, Norjan rajalla.',
    source: 'Maanmittauslaitos', at: [21.27, 69.31],
  },
  {
    kind: 'choice', id: 'saimaa', category: 'maantieto',
    prompt: 'Mikä on Suomen suurin järvi?',
    options: ['Saimaa', 'Päijänne', 'Inarijärvi', 'Oulujärvi'],
    explain: 'Saimaa on pinta-alaltaan Suomen suurin järvi.',
    source: 'Suomen ympäristökeskus', at: [28.2, 61.3],
  },
  {
    kind: 'choice', id: 'mariehamn', category: 'maantieto',
    prompt: 'Mikä on Ahvenanmaan pääkaupunki?',
    options: ['Maarianhamina', 'Jomala', 'Eckerö', 'Kökar'],
    explain: 'Maarianhamina on Ahvenanmaan maakunnan ainoa kaupunki.',
    source: 'Ahvenanmaan maakuntahallitus', at: [19.9348, 60.0973],
  },
  // Swedish names: official bilingual names, Kotimaisten kielten keskus.
  ...([
    ['Åbo', 'Turku', ['Oulu', 'Pori', 'Vaasa'], TKU],
    ['Uleåborg', 'Oulu', ['Kokkola', 'Raahe', 'Tornio'], OULU],
    ['Björneborg', 'Pori', ['Rauma', 'Kristiinankaupunki', 'Uusikaupunki'], [21.797, 61.4851]],
    ['Tavastehus', 'Hämeenlinna', ['Lahti', 'Hämeenkyrö', 'Tampere'], [24.4643, 60.9959]],
    ['Villmanstrand', 'Lappeenranta', ['Kotka', 'Imatra', 'Hamina'], [28.1887, 61.0587]],
    ['Nyslott', 'Savonlinna', ['Uusikaupunki', 'Mikkeli', 'Kuopio'], [28.9003, 61.8689]],
    ['Tammerfors', 'Tampere', ['Hämeenlinna', 'Tammisaari', 'Turku'], TRE],
    ['Karleby', 'Kokkola', ['Kristiinankaupunki', 'Kaskinen', 'Vaasa'], [23.1307, 63.8378]],
  ] as [string, string, string[], [number, number]][]).map(([sv, fi, wrong, at]): ChoiceFact => ({
    kind: 'choice', id: `sv-${fi}`, category: 'hauska',
    prompt: `Minkä kaupungin ruotsinkielinen nimi on ${sv}?`,
    options: [fi, ...wrong],
    explain: `${fi} on ruotsiksi ${sv}.`,
    source: 'Kotimaisten kielten keskus', at,
  })),
];
