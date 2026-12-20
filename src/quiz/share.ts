/** The quiz's share card: an emoji row a friend can read at a glance, and the link. */
import { formatNumber, type Grade } from './questions';

export type Mode = 'daily' | 'free';

const SITE = 'naapurustot.fi/peli/';
export const GRADE_EMOJI: Record<Grade, string> = { hit: '🟩', near: '🟨', miss: '⬛' };

/** "2026-12-20" → "20.12.2026". */
export function fiDate(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return `${d}.${m}.${y}`;
}

export function shareText(mode: Mode, day: string, points: number, grades: Grade[]): string {
  const title = mode === 'daily' ? `Naapurustovisa ${fiDate(day)}` : 'Naapurustovisa';
  const hits = grades.filter((g) => g === 'hit').length;
  return `${title} 🗺️\n${grades.map((g) => GRADE_EMOJI[g]).join('')}\n${hits}/${grades.length} oikein · ${formatNumber(points)} pistettä\n${SITE}`;
}
