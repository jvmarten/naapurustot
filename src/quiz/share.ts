/**
 * The quiz's URLs and share card.
 *
 * A game is its seed and its region, so a link carrying both deals a friend the same nine
 * questions — in whichever of the three languages they open it. A daily game is carried
 * by its date instead, so the friend gets that day's quiz rather than today's.
 */
import { formatDay, formatNumber, tr, MAX_POINTS, THEMES, DIFFICULTIES, type Difficulty, type Grade, type Loc, type QuizLang, type Theme } from './questions';
import { SITE_ORIGINS } from '../utils/site';

export type Mode = 'daily' | 'free';

/** The quiz's address in each language (the old `/peli/` redirects to the Finnish one). */
export const QUIZ_PATH: Record<QuizLang, string> = { fi: '/visa', en: '/en/quiz', sv: '/sv/fragesport' };

export const GRADE_EMOJI: Record<Grade, string> = { hit: '🟩', near: '🟨', miss: '⬛' };

/** What a shared link asks for. */
export interface GameRef {
  /** A daily quiz, by its Helsinki calendar day. */
  day?: string;
  /** A free game's seed. */
  seed?: number;
  region?: string | null;
  /** A free game's topic and difficulty; left out of the link when they are the defaults. */
  theme?: Theme;
  difficulty?: Difficulty;
  /** The sharer's score, to beat. */
  points?: number;
  /** A free game's fingerprint: new content can deal its seed other questions, and then the score means nothing. */
  h?: string;
}

export function gameQuery(ref: GameRef): string {
  const p = new URLSearchParams();
  if (ref.day) p.set('pv', ref.day);
  else if (ref.seed !== undefined) p.set('s', ref.seed.toString(36));
  if (!ref.day && ref.region) p.set('r', ref.region);
  if (!ref.day && ref.theme && ref.theme !== 'all') p.set('t', ref.theme);
  if (!ref.day && ref.difficulty && ref.difficulty !== 'normal') p.set('d', ref.difficulty);
  if (ref.points !== undefined) p.set('p', String(ref.points));
  if (!ref.day && ref.h) p.set('h', ref.h);
  const q = p.toString();
  return q ? `?${q}` : '';
}

export function parseGameQuery(search: string): GameRef | null {
  const p = new URLSearchParams(search);
  const pts = p.get('p') ?? '';
  const score = /^\d{1,4}$/.test(pts) && Number(pts) <= MAX_POINTS ? { points: Number(pts) } : {};
  const day = p.get('pv');
  if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) return { day, ...score };
  const s = p.get('s');
  if (s && /^[0-9a-z]{1,7}$/.test(s)) {
    const seed = parseInt(s, 36);
    if (Number.isFinite(seed) && seed >= 0 && seed < 2 ** 32) {
      const r = p.get('r');
      const t = p.get('t') as Theme | null;
      const d = p.get('d') as Difficulty | null;
      const h = p.get('h');
      return {
        ...score,
        ...(h && /^[0-9a-z]{1,7}$/.test(h) ? { h } : {}),
        seed,
        region: r && /^[a-z0-9_]{1,40}$/.test(r) ? r : null,
        theme: t && THEMES.includes(t) ? t : 'all',
        difficulty: d && DIFFICULTIES.includes(d) ? d : 'normal',
      };
    }
  }
  return null;
}

export function shareUrl(lang: QuizLang, ref: GameRef): string {
  return `${SITE_ORIGINS[lang]}${QUIZ_PATH[lang]}/${gameQuery(ref)}`;
}

export function shareText(L: Loc, mode: Mode, ref: GameRef, points: number, grades: Grade[]): string {
  const title = mode === 'daily' && ref.day ? `${tr(L, 'title')} ${formatDay(L, ref.day)}` : tr(L, 'title');
  const hits = grades.filter((g) => g === 'hit').length;
  return [
    `${title} 🗺️`,
    grades.map((g) => GRADE_EMOJI[g]).join(''),
    tr(L, 'share_hits', { hits, n: grades.length, p: formatNumber(L, points) }),
    tr(L, 'share_dare'),
    shareUrl(L.lang, { ...ref, points }),
  ].join('\n');
}
