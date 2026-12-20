/**
 * The quiz's data: Finnish postal areas with the measured figures questions ask about
 * (`src/data/quiz_areas.json`) and their simplified outlines (`quiz_shapes.json`), both
 * built by scripts/build_quiz_data.mjs from the same GeoJSON the map is built from.
 *
 * Fetched as static assets (`?url`), never bundled — the same rule as the region files.
 */
import areasUrl from '../data/quiz_areas.json?url';
import shapesUrl from '../data/quiz_shapes.json?url';

import { decodeAreas, type QuizArea } from './quizArea';

export { areaLabel, decodeAreas, type QuizArea } from './quizArea';

interface Columnar { keys: string[]; cols: unknown[][] }

let areasPromise: Promise<QuizArea[]> | null = null;

export function loadQuizAreas(): Promise<QuizArea[]> {
  if (!areasPromise) {
    areasPromise = fetch(areasUrl)
      .then((r) => {
        if (!r.ok) throw new Error(`quiz areas: HTTP ${r.status}`);
        return r.json() as Promise<Columnar>;
      })
      .then(decodeAreas)
      .catch((e) => {
        areasPromise = null; // let a retry fetch again
        throw e;
      });
  }
  return areasPromise;
}

/** pno → outer rings, each `[x0, y0, dx1, dy1, …]` at 1e-4°. */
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
