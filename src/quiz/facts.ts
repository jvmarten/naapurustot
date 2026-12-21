/**
 * Hand-written history, culture, nature and geography questions about Finnish places —
 * their SHAPE. The table itself is `facts.json`, fetched as a `?url` asset with the area
 * table (quizData.ts) rather than bundled, so a new fact costs the page's JS nothing.
 *
 * The words live in the quiz's locale files (`src/quiz/locales/{fi,en,sv}.json`, keys
 * `fact.<id>.q` question, `.a` options separated by `|` with the right one first, `.x`
 * explanation, `.src` source), so the table is the same in every language and a seed
 * deals the same game in all three.
 *
 * Every fact must be well established and checkable — the project's data-integrity rule
 * applies to a quiz answer as much as to a map value. Each carries the kind of source that
 * confirms it; a fact nobody can point a source at does not belong here. Where a date is
 * genuinely disputed (a town's "founding" vs its charter, a capital's decree vs its move)
 * the question names which event it asks about.
 *
 * facts.json rows, compact:
 *   ["y", id, year, min, max, [lon, lat] | null, precision?]  a year on a slider
 *   ["c", id, category, [lon, lat] | null]                    four options, from the locale
 *   ["s", swedishName, finnishName, [3 wrong], [lon, lat]]    "which city is X in Swedish"
 *     (official bilingual names, Kotimaisten kielten keskus; the options are the Finnish
 *     names in every language — that is what the question asks for)
 * A year question's slider starts mid-track, so keep the answer well away from the middle
 * of [min, max] (quizQuestions.test.ts checks it).
 */

export interface ChoiceFact {
  kind: 'choice';
  id: string;
  category: 'historia' | 'sekalainen' | 'maantieto' | 'luonto';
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

type At = [number, number] | null;
export type FactRow =
  | ['y', string, number, number, number, At, ('decade' | 'century')?]
  | ['c', string, ChoiceFact['category'], At]
  | ['s', string, string, string[], At];

/** facts.json → facts. */
export function decodeFacts(rows: unknown): Fact[] {
  return (rows as FactRow[]).map((r): Fact => {
    if (r[0] === 'y') return { kind: 'year', id: r[1], category: 'historia', year: r[2], min: r[3], max: r[4], at: r[5] ?? undefined, precision: r[6] };
    if (r[0] === 'c') return { kind: 'choice', id: r[1], category: r[2], at: r[3] ?? undefined };
    const [, sv, fi, wrong, at] = r;
    return { kind: 'choice', id: `sv-${fi}`, category: 'sekalainen', at: at ?? undefined, template: { key: 'svname', vars: { sv, fi }, options: [fi, ...wrong] } };
  });
}
