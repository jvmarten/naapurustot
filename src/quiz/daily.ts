/**
 * The daily quiz's frozen games: `public/data/quiz_daily/<day>.json`, one per calendar day,
 * dealt ahead of time by scripts/build_quiz_daily.mjs and never changed once the day has
 * come. A game is otherwise dealt from its seed AND the current questions and data, so any
 * content change re-dealt every day's quiz — today's included, halfway through the day.
 *
 * The file holds each question once with its words in all three languages. A day without a
 * file (before the first frozen one, or past the last) is dealt from its seed instead.
 */
import type { MapPoint, Question, QuizLang } from './questions';

interface Words {
  prompt: string;
  explain: string;
  source: string;
  options?: string[];
  term?: Question['term'];
  /** The map points' labels, in order. */
  labels: string[];
}

export interface FrozenDay {
  day: string;
  /** Per question: everything but its words, and its words per language. */
  questions: { q: Record<string, unknown> & { points: Omit<MapPoint, 'label'>[] }; w: Record<QuizLang, Words> }[];
}

/** The same game dealt in each language → its frozen form. */
export function freezeDay(day: string, games: Record<QuizLang, Question[]>): FrozenDay {
  const words = (x: Question): Words => ({
    prompt: x.prompt, explain: x.explain, source: x.source,
    ...(x.kind === 'slider' ? {} : { options: x.options }),
    ...(x.term ? { term: x.term } : {}),
    labels: x.points.map((p) => p.label),
  });
  return {
    day,
    questions: games.fi.map((x, i) => {
      const q: Record<string, unknown> = { ...x };
      for (const k of ['prompt', 'explain', 'source', 'options', 'term', 'check']) delete q[k];
      const points = x.points.map((p) => {
        const bare: Partial<MapPoint> = { ...p };
        delete bare.label;
        return bare as Omit<MapPoint, 'label'>;
      });
      return { q: { ...q, points }, w: { fi: words(x), en: words(games.en[i]), sv: words(games.sv[i]) } };
    }),
  };
}

export function thawDay(f: FrozenDay, lang: QuizLang): Question[] {
  return f.questions.map(({ q, w }) => {
    const { labels, ...words } = w[lang];
    return { ...q, ...words, points: q.points.map((p, i) => ({ ...p, label: labels[i] })) } as unknown as Question;
  });
}

/**
 * A day's frozen game, or null when it has none. Any other failure throws: dealing a
 * different game because a request was dropped is the very thing freezing prevents.
 */
export async function loadDay(day: string): Promise<FrozenDay | null> {
  const r = await fetch(`/data/quiz_daily/${day}.json`);
  // A dev server answers a missing file with the app's HTML.
  if (r.status === 404 || (r.ok && r.headers.get('content-type')?.includes('html'))) return null;
  if (!r.ok) throw new Error(`quiz ${day}: HTTP ${r.status}`);
  return r.json() as Promise<FrozenDay>;
}
