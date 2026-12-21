/**
 * Hand-written history and miscellany questions about Finnish places — their SHAPE.
 *
 * The words live in the quiz's locale files (`src/quiz/locales/{fi,en,sv}.json`, keys
 * `fact.<id>.q` question, `.a` options separated by `|` with the right one first, `.x`
 * explanation, `.src` source), so this table is the same in every language and a seed
 * deals the same game in all three.
 *
 * Every fact must be well established and checkable — the project's data-integrity rule
 * applies to a quiz answer as much as to a map value. Each carries the kind of source that
 * confirms it; a fact nobody can point a source at does not belong here. Where a date is
 * genuinely disputed (a town's "founding" vs its charter, a capital's decree vs its move)
 * the question names which event it asks about.
 */

export interface ChoiceFact {
  kind: 'choice';
  id: string;
  category: 'historia' | 'sekalainen' | 'maantieto';
  /** Where the answer is, so the map can show it once answered. */
  at?: [number, number];
  /** Text from a template instead of `fact.<id>.*` (the Swedish-name questions). */
  template?: { key: string; vars: Record<string, string>; options: string[] };
}

export interface YearFact {
  kind: 'year';
  id: string;
  category: 'historia';
  /** The exact year; a decade or century question is answered by the period holding it. */
  year: number;
  /** Slider span. Keep it wide, so the answer is not given away by sitting mid-track. */
  min: number;
  max: number;
  /** What the slider steps by, and what the prompt asks for (default: a year). */
  precision?: 'year' | 'decade' | 'century';
  at?: [number, number];
}

export type Fact = ChoiceFact | YearFact;

const HKI: [number, number] = [24.9384, 60.1699];
const TRE: [number, number] = [23.761, 61.4978];
const TKU: [number, number] = [22.2666, 60.4518];
const OULU: [number, number] = [25.4651, 65.0121];
const OLAVINLINNA: [number, number] = [28.9003, 61.8641];

const year = (id: string, y: number, min: number, max: number, at?: [number, number], precision?: YearFact['precision']): YearFact =>
  ({ kind: 'year', id, category: 'historia', year: y, min, max, at, precision });
const choice = (id: string, category: ChoiceFact['category'], at?: [number, number]): ChoiceFact =>
  ({ kind: 'choice', id, category, at });

export const FACTS: Fact[] = [
  year('hki-founded', 1550, 1200, 2000, HKI),
  year('hki-capital', 1812, 1600, 2000, HKI),
  year('turku-founded', 1229, 1000, 2000, TKU, 'century'),
  year('olavinlinna-built', 1475, 1000, 2000, OLAVINLINNA, 'century'),
  choice('capital-before', 'historia', TKU),
  year('tre-founded', 1779, 1500, 2000, TRE),
  choice('tre-rapids', 'maantieto', TRE),
  year('oulu-founded', 1605, 1300, 2000, OULU),
  year('turku-fire', 1827, 1600, 2000, TKU),
  year('olympics', 1952, 1896, 2026, HKI),
  year('metro', 1982, 1900, 2026, HKI),
  year('tre-tram', 2021, 1950, 2026, TRE),
  year('espoo-city', 1972, 1850, 2026, [24.6559, 60.2055]),
  year('lahti-city', 1905, 1750, 2026, [25.6612, 60.9827]),
  year('jkl-founded', 1837, 1600, 2000, [25.7473, 62.2426]),
  choice('nikolainkaupunki', 'historia', [21.6158, 63.0951]),
  year('suomenlinna', 1748, 1500, 2000, [24.9881, 60.1454], 'decade'),
  year('cathedral', 1852, 1600, 2000, [24.9522, 60.1703], 'decade'),
  choice('olavinlinna', 'historia', OLAVINLINNA),
  choice('manchester', 'sekalainen', TRE),
  choice('moomin', 'sekalainen', [22.0236, 60.4685]),
  choice('ruisrock', 'sekalainen', [22.1, 60.43]),
  choice('provinssi', 'sekalainen', [22.86, 62.78]),
  choice('santa', 'sekalainen', [25.8473, 66.5436]),
  choice('northernmost', 'maantieto', [27.0267, 69.9078]),
  choice('smallest', 'maantieto', [20.66, 60.13]),
  choice('halti', 'maantieto', [21.27, 69.31]),
  choice('saimaa', 'maantieto', [28.2, 61.3]),
  choice('mariehamn', 'maantieto', [19.9348, 60.0973]),
  // Swedish names: official bilingual names, Kotimaisten kielten keskus. The options are
  // the Finnish names in every language — that is what the question asks for.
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
    kind: 'choice', id: `sv-${fi}`, category: 'sekalainen', at,
    template: { key: 'svname', vars: { sv, fi }, options: [fi, ...wrong] },
  })),
];
