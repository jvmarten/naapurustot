/**
 * The quiz's data: Finnish postal areas with the measured figures questions ask about
 * (`src/data/quiz_areas.json`) and their simplified outlines (`quiz_shapes.json`), both
 * built by scripts/build_quiz_data.mjs from the same GeoJSON the map is built from.
 *
 * Fetched as static assets (`?url`), never bundled — the same rule as the region files.
 */
import areasUrl from '../data/quiz_areas.json?url';
import shapesUrl from '../data/quiz_shapes.json?url';
import factsUrl from './facts.json?url';
import fiUrl from './locales/fi.json?url';
import enUrl from './locales/en.json?url';
import svUrl from './locales/sv.json?url';
import type { Dict, QuizLang } from './questions';

import { decodeAreas, type Columnar, type QuizArea, type RegionNames, type WideRecord } from './quizArea';
import { decodeFacts, type Fact } from './facts';
import { rebrand } from '../utils/site';

export { areaLabel, decodeAreas, type QuizArea } from './quizArea';

export interface QuizTable {
  areas: QuizArea[];
  /** The hand-written questions (facts.ts), fetched with the areas. */
  facts: Fact[];
  regions: RegionNames;
  /** Figures for each region and (`fi`) the whole country. */
  wide: Record<string, WideRecord>;
}

let areasPromise: Promise<QuizTable> | null = null;

export function loadQuizAreas(): Promise<QuizTable> {
  if (!areasPromise) {
    const json = (url: string, what: string) => fetch(url).then((r) => {
      if (!r.ok) throw new Error(`quiz ${what}: HTTP ${r.status}`);
      return r.json() as Promise<unknown>;
    });
    areasPromise = Promise.all([json(areasUrl, 'areas'), json(factsUrl, 'facts')])
      .then(([raw, facts]) => {
        const c = raw as Columnar;
        return { areas: decodeAreas(c), facts: decodeFacts(facts), regions: c.regions ?? {}, wide: c.wide ?? {} };
      })
      .catch((e) => {
        areasPromise = null; // let a retry fetch again
        throw e;
      });
  }
  return areasPromise;
}

/** pno or region id → outer rings, each `[x0, y0, dx1, dy1, …]` at 1e-4°. */
export type ShapeTable = Record<string, number[][]>;

let shapesPromise: Promise<ShapeTable> | null = null;

export function loadQuizShapes(): Promise<ShapeTable> {
  if (!shapesPromise) {
    shapesPromise = fetch(shapesUrl)
      .then((r) => {
        if (!r.ok) throw new Error(`quiz shapes: HTTP ${r.status}`);
        return r.json() as Promise<ShapeTable>;
      })
      .catch((e) => {
        shapesPromise = null;
        throw e;
      });
  }
  return shapesPromise;
}

/**
 * The quiz's words in one language — questions, facts and interface alike. A JSON asset
 * per language rather than bundled text, so the page's JS carries none of the three.
 */
const STRINGS_URL: Record<QuizLang, string> = { fi: fiUrl, en: enUrl, sv: svUrl };
const stringsPromise: Partial<Record<QuizLang, Promise<Dict>>> = {};

export function loadQuizStrings(lang: QuizLang): Promise<Dict> {
  let p = stringsPromise[lang];
  if (!p) {
    p = fetch(STRINGS_URL[lang])
      .then((r) => {
        if (!r.ok) throw new Error(`quiz ${lang}: HTTP ${r.status}`);
        return r.text();
      })
      .then((text) => JSON.parse(rebrand(text, undefined, lang === 'fi')) as Dict)
      .catch((e) => {
        delete stringsPromise[lang];
        throw e;
      });
    stringsPromise[lang] = p;
  }
  return p;
}
