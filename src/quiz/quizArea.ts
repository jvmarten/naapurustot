/** The quiz's area record and the helpers that need no network (kept apart so tests and
 * the generator import nothing that resolves an asset URL). */

export interface QuizArea {
  pno: string;
  name: string;
  /** Swedish name, where it differs (Paavo's `namn`). */
  name_sv: string | null;
  muni: string;
  /** Swedish municipality name, where it differs (Statistics Finland's classification). */
  muni_sv: string | null;
  region: string | null;
  lon: number;
  lat: number;
  km2: number | null;
  pop: number;
  [metric: string]: string | number | null;
}

/** The same figures for a whole seutukunta, or (id `fi`) for all of Finland. */
export interface WideRecord {
  lon: number;
  lat: number;
  [metric: string]: number | null;
}

/** region id → its name in fi, en, sv. */
export type RegionNames = Record<string, [string, string, string]>;

export interface Columnar { keys: string[]; cols: unknown[][]; regions?: RegionNames; wide?: Record<string, WideRecord> }

/** Rehydrate the columnar payload (scripts/lib/columnar.mjs). */
export function decodeAreas(payload: Columnar): QuizArea[] {
  const { keys, cols } = payload;
  const n = cols[0]?.length ?? 0;
  const out: QuizArea[] = [];
  for (let i = 0; i < n; i++) {
    const r: Record<string, unknown> = {};
    for (let k = 0; k < keys.length; k++) r[keys[k]] = cols[k][i];
    out.push(r as QuizArea);
  }
  return out;
}

/** "Tapanila, Helsinki" — unless the area's own name already says the municipality. */
export function areaLabel(a: Pick<QuizArea, 'name' | 'muni'>): string {
  return a.name.toLowerCase().includes(a.muni.toLowerCase()) ? a.name : `${a.name}, ${a.muni}`;
}

/** `toSlug` of `src/utils/slug.ts`, copied: importing it split a chunk onto the map's budget
 * (+454 bytes). quizQuestions.test.ts pins the two together. */
export const quizSlug = (pno: string, name: string): string =>
  `${pno.toLowerCase()}-${name.toLowerCase().replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/å/g, 'a')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
