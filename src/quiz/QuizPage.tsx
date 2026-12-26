/**
 * /visa/ (/en/quiz/, /sv/fragesport/) — Naapurustovisa, a nine-question local-knowledge
 * quiz about Finland. The old /peli/ address redirects here (a prerendered page, prerender.mjs).
 *
 * No account needed. Questions come from the map's own measured data (questions.ts) plus
 * hand-checked history and miscellany (facts.ts). Three styles: four options, a slider
 * estimate, and which-of-two. Each question has QUESTION_MS on the clock: a few seconds
 * to read, then THINK_MS to think, and answering early earns a time bonus.
 *
 * The daily quiz deals the same nine questions to everybody on a Finnish calendar day, so
 * a shared result means something; free play deals a fresh game every time, optionally
 * from one region. A game is its seed and region, so its share link deals a friend the
 * same questions and the score to beat (share.ts) — in any of the three languages, because the generator decides
 * everything on Finnish names and only words the result per language.
 *
 * Its words are three JSON assets (src/quiz/locales), not bundled text, and the page is
 * its own lazy chunk with its own bundle budget (QUIZ_BUDGET in scripts/check-bundle-size.mjs).
 */
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTheme } from '../hooks/useTheme';
import { trackEvent } from '../utils/analytics';
import { setLang as setSiteLang } from '../utils/i18n';
import { quizSlug } from './quizArea';
import { loadQuizAreas, loadQuizShapes, loadQuizStrings, type QuizTable, type ShapeTable } from './quizData';
import { shareText, gameQuery, parseGameQuery, GRADE_EMOJI, QUIZ_PATH, type GameRef, type Mode } from './share';
import { readDaily, writeDaily, readProgress, writeProgress, dailyStreak, pastDays, readLate, writeLate, bestDaily, bestFree, recordFree, type Answer, type DailyRecord } from './progress';
import { submitDailyScore, fetchDailyStats, betterThan, crowdOf, type DailyStats } from './stats';
import { loadDay, thawDay, type FrozenDay } from './daily';
import {
  buildGame, fingerprint, dailyKey, dailySeed, regionChoices, scoreChoice, scoreSlider, scoringSpan, closeness, formatValue, formatNumber, formatDay, tr,
  MAX_POINTS, QUESTION_MS, READ_MS, QUESTIONS_PER_GAME, THEMES, DIFFICULTIES,
  type Difficulty, type Dict, type Grade, type Loc, type Question, type QuizLang, type SliderQuestion, type Term, type Theme,
} from './questions';
import { Wordmark } from '../components/Wordmark';
import { PATHS, langOfPath } from '../utils/site';

const QuizMap = lazy(() => import('./QuizMap'));

/** The area profile pages, per language (`src/utils/profileUrl.ts`; slug from the Finnish name). */


/** One game: everything needed to deal it again. */
interface Game {
  mode: Mode;
  seed: number;
  region: string | null;
  theme: Theme;
  difficulty: Difficulty;
  /** A daily quiz's day — today's, or an earlier one opened from a shared link. */
  day?: string;
  /** The score of the friend who shared it. */
  rival?: number;
}

const LETTERS = ['A', 'B', 'C', 'D'];
const REGION_KEY = 'quiz-region';
const THEME_KEY = 'quiz-theme';
const DIFF_KEY = 'quiz-difficulty';

function readPref(key: string): string {
  try { return localStorage.getItem(key) ?? ''; } catch { return ''; }
}

function writePref(key: string, v: string) {
  try { localStorage.setItem(key, v); } catch { /* private mode */ }
}

const readTheme = (): Theme => { const t = readPref(THEME_KEY) as Theme; return THEMES.includes(t) ? t : 'all'; };
const readDifficulty = (): Difficulty => { const d = readPref(DIFF_KEY) as Difficulty; return DIFFICULTIES.includes(d) ? d : 'normal'; };

const CARD = 'rounded-2xl bg-white p-5 shadow-sm ring-1 ring-surface-200 dark:bg-surface-900 dark:ring-surface-800';
const PRIMARY = 'rounded-xl bg-brand-600 px-5 py-3 font-semibold text-white transition-colors hover:bg-brand-700 disabled:opacity-60';
const SECONDARY = 'rounded-xl border-2 border-brand-600 px-5 py-3 font-semibold text-brand-700 transition-colors hover:bg-brand-50 disabled:opacity-60 dark:text-brand-300 dark:hover:bg-surface-800';

// ── small parts ──────────────────────────────────────────────────────────────

const TimerBar: React.FC<{ elapsed: number; stopped: boolean }> = ({ elapsed, stopped }) => {
  const reading = elapsed < READ_MS;
  const left = Math.max(0, QUESTION_MS - elapsed);
  const frac = left / QUESTION_MS;
  const urgent = left < 5_000 && !stopped;
  return (
    <div className="flex items-center gap-3" aria-hidden="true">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-200 dark:bg-surface-800">
        <div
          className={`h-full rounded-full transition-[width] duration-100 ease-linear ${urgent ? 'bg-rose-500' : reading ? 'bg-brand-600/50' : 'bg-brand-600'}`}
          style={{ width: `${frac * 100}%` }}
        />
      </div>
      <span className={`w-8 text-right text-sm font-semibold tabular-nums ${urgent ? 'text-rose-600 dark:text-rose-400' : 'text-surface-500'}`}>
        {Math.ceil(left / 1000)}
      </span>
    </div>
  );
};

/** Nine segments: answered ones in their grade's colour, the current one in the accent. */
const Progress: React.FC<{ index: number; answers: Answer[]; label: string }> = ({ index, answers, label }) => (
  <ol className="flex gap-1" aria-label={label}>
    {Array.from({ length: QUESTIONS_PER_GAME }, (_, i) => {
      const a = answers[i];
      const cls = a
        ? a.grade === 'hit' ? 'bg-emerald-500' : a.grade === 'near' ? 'bg-amber-400' : 'bg-surface-400 dark:bg-surface-600'
        : i === index ? 'bg-brand-600' : 'bg-surface-200 dark:bg-surface-800';
      return <li key={i} className={`h-1.5 flex-1 rounded-full transition-colors ${cls}`} aria-label={a ? GRADE_EMOJI[a.grade] : undefined} />;
    })}
  </ol>
);

/** A row of mutually exclusive choices (topic, difficulty). */
function Chips<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map(([v, text]) => (
        <button
          key={v} type="button" role="radio" aria-checked={v === value} onClick={() => onChange(v)}
          className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${v === value
            ? 'border-brand-600 bg-brand-600 text-white'
            : 'border-surface-300 text-surface-700 hover:border-brand-500 hover:text-brand-700 dark:border-surface-700 dark:text-surface-200 dark:hover:text-brand-300'}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** The prompt, with its explained term (if any) as a dotted-underlined button. */
const Prompt: React.FC<{ text: string; term?: Term; open: boolean; onToggle: () => void; label: string }> = ({ text, term, open, onToggle, label }) => {
  const at = term ? text.toLowerCase().indexOf(term.word.toLowerCase()) : -1;
  if (!term || at < 0) return <>{text}</>;
  // Widen the stem to the whole word it sits in ("pientaloasuntojen", "småhusbostäder").
  const isWord = (c: string | undefined) => !!c && /[\p{L}-]/u.test(c);
  let a = at;
  let b = at + term.word.length;
  while (isWord(text[a - 1])) a--;
  while (isWord(text[b])) b++;
  return (
    <>
      {text.slice(0, a)}
      <button
        type="button" onClick={onToggle} aria-expanded={open} aria-label={`${text.slice(a, b)} – ${label}`}
        className="inline cursor-help rounded text-left underline decoration-brand-500 decoration-dotted decoration-2 underline-offset-4 hover:text-brand-700 dark:hover:text-brand-300"
      >
        {text.slice(a, b)}
        <svg viewBox="0 0 16 16" aria-hidden="true" className="ml-0.5 inline h-[0.6em] w-[0.6em] -translate-y-[0.55em] fill-brand-500">
          <path d="M8 0a8 8 0 1 0 0 16A8 8 0 0 0 8 0Zm1 12H7V7h2v5Zm0-6.5H7v-2h2v2Z" />
        </svg>
      </button>
      {text.slice(b)}
    </>
  );
};

const optionClass = (state: 'idle' | 'right' | 'wrong' | 'dim') =>
  'w-full rounded-xl border-2 px-4 py-3 text-left font-medium transition-colors disabled:cursor-default ' +
  (state === 'right'
    ? 'border-emerald-500 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100'
    : state === 'wrong'
      ? 'border-rose-500 bg-rose-50 text-rose-900 dark:bg-rose-950/50 dark:text-rose-100'
      : state === 'dim'
        ? 'border-surface-200 text-surface-400 dark:border-surface-800 dark:text-surface-500'
        : 'border-surface-200 bg-white hover:border-brand-500 hover:bg-brand-50 dark:border-surface-700 dark:bg-surface-900 dark:hover:border-brand-500 dark:hover:bg-surface-800');

const Choices: React.FC<{
  q: Question & { kind: 'choice' | 'compare' };
  answer: Answer | null;
  onPick: (i: number) => void;
}> = ({ q, answer, onPick }) => {
  const done = answer !== null;
  const compare = q.kind === 'compare';
  return (
    <div className={compare ? 'grid grid-cols-1 gap-3 sm:grid-cols-2' : 'grid grid-cols-1 gap-2.5'}>
      {q.options.map((opt, i) => {
        const state = !done ? 'idle' : i === q.correct ? 'right' : i === answer.given ? 'wrong' : 'dim';
        const tag = compare || (q.kind === 'choice' && q.tagged) ? LETTERS[i] : String(i + 1);
        return (
          <button
            key={i} type="button" disabled={done} onClick={() => onPick(i)}
            className={`${optionClass(state)} flex items-center gap-3 ${compare ? 'sm:min-h-28 sm:flex-col sm:justify-center sm:gap-2 sm:text-center' : ''}`}
          >
            <span className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${state === 'idle'
              ? 'bg-brand-600 text-white' : state === 'right' ? 'bg-emerald-600 text-white' : state === 'wrong' ? 'bg-rose-600 text-white'
                : 'bg-surface-200 text-surface-500 dark:bg-surface-700 dark:text-surface-300'}`}>
              {tag}
            </span>
            <span>{opt}</span>
          </button>
        );
      })}
    </div>
  );
};

/**
 * After a slider answer: a hill over the track, as high at each point as the share of the
 * points a guess there would have earned. Its foot is where points begin.
 */
const PointsHill: React.FC<{ q: SliderQuestion }> = ({ q }) => {
  const n = 120;
  const pts = Array.from({ length: n + 1 }, (_, i) => `${(100 * i) / n},${40 - 38 * closeness(q, q.min + ((q.max - q.min) * i) / n)}`);
  // The peak falls between two samples: draw it where it is.
  const at = (100 * (q.answer - q.min)) / (q.max - q.min);
  pts.splice(Math.floor((at / 100) * n) + 1, 0, `${at},2`);
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true" className="block h-10 w-full overflow-visible">
      <polygon points={`0,40 ${pts.join(' ')} 100,40`} className="fill-emerald-500/25 dark:fill-emerald-400/25" />
    </svg>
  );
};

const Slider: React.FC<{
  L: Loc;
  q: SliderQuestion;
  answer: Answer | null;
  value: number;
  onChange: (v: number) => void;
  onLock: () => void;
}> = ({ L, q, answer, value, onChange, onLock }) => {
  const done = answer !== null;
  const f = (v: number) => formatValue(L, v, q.unit, q.decimals, q.yearStep);
  const pos = (v: number) => `${((v - q.min) / (q.max - q.min)) * 100}%`;
  const [from, to] = done ? scoringSpan(q) : [0, 0];
  return (
    <div>
      <div className="mb-3 text-center font-display text-4xl font-bold tabular-nums text-brand-700 dark:text-brand-300" aria-live="polite">
        {f(value)}
      </div>
      {done && <PointsHill q={q} />}
      <div className={`relative ${done ? '-mt-[9px]' : ''}`}>
        {/* Once answered, the knob and its filled track would repeat the amber mark: a bare track instead. */}
        {done ? (
          <div className="flex h-6 items-center"><div className="relative h-1.5 w-full overflow-hidden rounded-full bg-surface-200 dark:bg-surface-700">
            <div className="absolute inset-y-0 bg-emerald-300 dark:bg-emerald-700" style={{ left: pos(from), right: `${100 - parseFloat(pos(to))}%` }} />
          </div></div>
        ) : (
          <input
            type="range" min={q.min} max={q.max} step={q.step} value={value}
            onChange={(e) => onChange(Number(e.target.value))}
            aria-label={tr(L, 'guess_aria')}
            className="h-6 w-full accent-brand-600"
          />
        )}
        {done && answer.given !== null && (
          <div className="pointer-events-none absolute -top-1 h-6 w-1 -translate-x-1/2 rounded bg-amber-400" style={{ left: pos(answer.given) }} />
        )}
        {done && (
          <div className="pointer-events-none absolute -top-1 h-6 w-1 -translate-x-1/2 rounded bg-emerald-500" style={{ left: pos(q.answer) }} />
        )}
      </div>
      <div className="mt-1 flex justify-between text-xs text-surface-500">
        <span>{f(q.min)}</span>
        <span>{f(q.max)}</span>
      </div>
      {!done ? (
        <button type="button" onClick={onLock} className="mt-4 w-full rounded-xl bg-brand-600 px-4 py-3 font-semibold text-white hover:bg-brand-700">
          {tr(L, 'lock')}
        </button>
      ) : (
        <><p className="mt-3 text-center text-sm">
          {tr(L, 'correct_answer')} <strong className="text-emerald-700 dark:text-emerald-400">{f(q.answer)}</strong>
          {answer.given !== null && <> · {tr(L, 'your_guess')} <strong className="text-amber-600 dark:text-amber-400">{f(answer.given)}</strong></>}
        </p>
        <p className="mt-1 flex items-center justify-center gap-1.5 text-xs text-surface-500">
          <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-sm bg-emerald-300 dark:bg-emerald-700" />
          {tr(L, 'points_span', { a: f(from), b: f(to) })}
        </p></>
      )}
    </div>
  );
};

/** An answer in words: the option, or the slider's value. */
const answerText = (L: Loc, q: Question, v: number) => (q.kind === 'slider' ? formatValue(L, v, q.unit, q.decimals, q.yearStep) : q.options[v]);

/** One question on the results list: how everyone answered, once enough have. */
const Crowd: React.FC<{ L: Loc; q: Question; given: number | null; dist: [number, number][] | undefined }> = ({ L, q, given, dist }) => {
  const c = crowdOf(dist, q.kind === 'slider' ? 0 : q.options.length);
  if (!c) return null;
  if (q.kind === 'slider') {
    return <p className="mt-2 text-xs font-medium text-surface-600 dark:text-surface-300">{tr(L, 'crowd_median', { v: formatValue(L, c.median!, q.unit, q.decimals, q.yearStep) })}</p>;
  }
  return (
    <div className="mt-2 text-xs">
      <p className="font-medium text-surface-600 dark:text-surface-300">{tr(L, 'crowd_right', { pct: c.shares![q.correct] })}</p>
      <ul className="mt-1 space-y-1">
        {q.options.map((o, i) => (
          <li key={i} className="relative overflow-hidden rounded bg-surface-100 px-2 py-1 dark:bg-surface-800">
            <div
              className={`absolute inset-y-0 left-0 ${i === q.correct ? 'bg-emerald-200 dark:bg-emerald-900' : i === given ? 'bg-rose-200 dark:bg-rose-900' : 'bg-surface-200 dark:bg-surface-700'}`}
              style={{ width: `${c.shares![i]}%` }}
            />
            <span className="relative flex justify-between gap-2"><span>{o}</span><span className="tabular-nums">{formatValue(L, c.shares![i], '%', 0)}</span></span>
          </li>
        ))}
      </ul>
    </div>
  );
};

// ── the page ─────────────────────────────────────────────────────────────────

export const QuizPage: React.FC = () => {
  const { theme: colorTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  // The language is the route's (/visa, /en/quiz, /sv/fragesport): read here rather than
  // passed as a prop, which keeps the three routes in main.tsx byte-identical and cheap.
  const lang: QuizLang = langOfPath(location.pathname);
  const [table, setTable] = useState<QuizTable | null>(null);
  const [strings, setStrings] = useState<Partial<Record<QuizLang, Dict>>>({});
  const [loadError, setLoadError] = useState(false);
  const [game, setGame] = useState<Game | null>(null);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [elapsed, setElapsed] = useState(0);
  const [slider, setSlider] = useState(0);
  const [touched, setTouched] = useState(false);
  const [termOpen, setTermOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [region, setRegion] = useState(() => readPref(REGION_KEY));
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [difficulty, setDifficulty] = useState<Difficulty>(readDifficulty);
  const startRef = useRef(0);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const today = useMemo(() => dailyKey(), []);
  const [dailyDone, setDailyDone] = useState<DailyRecord | null>(() => readDaily(today));
  const [stats, setStats] = useState<DailyStats | null>(null);
  const [newBest, setNewBest] = useState(false);
  // A link someone shared: read once, from the address the page was opened at.
  const [challenge, setChallenge] = useState(() => parseGameQuery(location.search));

  // The frozen games of the days this page can play: today's and a shared link's. `null`
  // is a day without one, dealt from its seed; a day still missing has not been answered.
  const [days, setDays] = useState<Record<string, FrozenDay | null>>({});
  const sharedDay = challenge?.day;

  const fetchAll = useCallback(() => {
    setLoadError(false);
    loadQuizAreas().then(setTable, () => setLoadError(true));
    for (const d of new Set([today, sharedDay ?? today])) {
      loadDay(d).then((f) => setDays((p) => ({ ...p, [d]: f })), () => setLoadError(true));
    }
  }, [today, sharedDay]);
  useEffect(fetchAll, [fetchAll]);

  useEffect(() => {
    if (strings[lang]) return;
    let live = true;
    loadQuizStrings(lang).then((s) => { if (live) setStrings((p) => ({ ...p, [lang]: s })); }, () => setLoadError(true));
    return () => { live = false; };
  }, [lang, strings]);

  // The words on screen: this route's language once it has loaded, the last one until then.
  const L: Loc | null = useMemo(() => {
    const s = strings[lang];
    if (s) return { lang, s };
    const other = (Object.keys(strings) as QuizLang[])[0];
    return other ? { lang: other, s: strings[other]! } : null;
  }, [strings, lang]);

  useEffect(() => {
    if (!L) return;
    document.title = tr(L, 'doc_title');
    document.documentElement.lang = L.lang;
  }, [L]);

  // Today's comparison, once today's quiz has been played (on this device).
  const dailyPoints = dailyDone?.points ?? null;
  useEffect(() => {
    if (dailyPoints === null) return;
    let live = true;
    fetchDailyStats(today, dailyPoints).then((s) => { if (live && s) setStats(s); });
    return () => { live = false; };
  }, [today, dailyPoints]);

  // Outlines for the map, fetched once a game starts (the intro screen has no map).
  const [shapes, setShapes] = useState<ShapeTable | null>(null);
  const wantShapes = game !== null;
  useEffect(() => {
    if (!wantShapes) return;
    let live = true;
    loadQuizShapes().then((s) => { if (live) setShapes(s); }, () => { /* the map keeps its dots */ });
    return () => { live = false; };
  }, [wantShapes]);

  // The questions, dealt again when the language changes: same seed, same game, new words.
  const deal = useCallback((g: Pick<Game, 'seed' | 'region' | 'theme' | 'difficulty' | 'day'>): Question[] | null => {
    if (!table || !L || (g.day && days[g.day] === undefined)) return null;
    const frozen = g.day ? days[g.day] : null;
    return frozen ? thawDay(frozen, L.lang) : buildGame(table, g.seed, L, g);
  }, [table, L, days]);
  const questions = useMemo(() => (game ? deal(game) : null), [game, deal]);
  /** Today's quiz: its identity, and how far an unfinished one has got. */
  const todayGame: Game = useMemo(() => ({ mode: 'daily', seed: dailySeed(today), region: null, theme: 'all', difficulty: 'normal', day: today }), [today]);
  const todayH = useMemo(() => { const g = deal(todayGame); return g && fingerprint(g); }, [deal, todayGame]);
  // Read when the start screen shows (`game` is null), not while playing.
  const saved = useMemo(() => (!game && todayH && !dailyDone ? readProgress(today, todayH) : []), [game, todayH, dailyDone, today]);
  /** The shared game deals other questions than the friend got: its content has changed since. */
  const changed = useMemo(() => {
    if (!challenge?.h || challenge.seed === undefined) return false;
    const g = deal({ seed: challenge.seed, region: challenge.region ?? null, theme: challenge.theme ?? 'all', difficulty: challenge.difficulty ?? 'normal' });
    return !!g && fingerprint(g) !== challenge.h;
  }, [challenge, deal]);
  const q = questions?.[index] ?? null;
  const answer = answers[index] ?? null;
  const [showResults, setShowResults] = useState(false);
  const qKey = game && q ? `${game.seed}:${game.region}:${game.theme}:${game.difficulty}:${index}` : '';

  const byPno = useMemo(() => new Map((table?.areas ?? []).map((a) => [a.pno, a])), [table]);
  const regions = useMemo(() => (table && L ? regionChoices(L, table.areas, table.regions) : []), [table, L]);
  const regionName = useCallback((id: string | null) => {
    if (!L) return '';
    if (!id || !table?.regions[id]) return tr(L, 'region_all');
    return table.regions[id][{ fi: 0, en: 1, sv: 2 }[L.lang]];
  }, [L, table]);
  /** "Uusimaa · Historia ja kulttuuri · Vaikea" — the defaults left out. */
  const describe = useCallback((r: string | null, t: Theme = 'all', d: Difficulty = 'normal') => {
    if (!L) return '';
    return [regionName(r), t !== 'all' ? tr(L, `theme.${t}`) : '', d !== 'normal' ? tr(L, `diff.${d}`) : ''].filter(Boolean).join(' · ');
  }, [L, regionName]);

  const ref: GameRef | null = game
    ? (game.day ? { day: game.day } : { seed: game.seed, region: game.region, theme: game.theme, difficulty: game.difficulty, h: questions ? fingerprint(questions) : undefined })
    : null;

  const start = useCallback((g: Game, done: Answer[] = []) => {
    setGame(g);
    // An unfinished daily goes on from its first open question.
    setIndex(Math.min(done.length, QUESTIONS_PER_GAME - 1));
    setAnswers(done);
    setShowResults(false);
    setCopied(false);
    setNewBest(false);
    // The address names the game, so it can be reloaded or copied straight from the bar.
    const r: GameRef = { ...(g.day ? { day: g.day } : { seed: g.seed, region: g.region, theme: g.theme, difficulty: g.difficulty }), points: g.rival };
    navigate({ pathname: location.pathname, search: g.mode === 'daily' && g.rival === undefined ? '' : gameQuery(r) }, { replace: true });
    window.scrollTo(0, 0);
    trackEvent('quiz_start', { mode: g.mode, region: g.region ?? 'all', theme: g.theme, difficulty: g.difficulty, lang });
  }, [navigate, location.pathname, lang]);

  const startDaily = (rival?: number) => start({ ...todayGame, rival }, saved);
  /** Today's finished quiz again, as its results list. */
  const review = () => {
    if (!dailyDone?.answers) return;
    setGame(todayGame);
    setAnswers(dailyDone.answers);
    setNewBest(false);
    setShowResults(true);
    window.scrollTo(0, 0);
  };
  const startFree = () => {
    const r = region && regions.some(([id]) => id === region) ? region : null;
    start({ mode: 'free', seed: (Math.random() * 2 ** 32) >>> 0, region: r, theme, difficulty });
  };
  /** After the daily: one region's game, whatever free play is set to. */
  const startLocal = () => start({ mode: 'free', seed: (Math.random() * 2 ** 32) >>> 0, region, theme: 'all', difficulty: 'normal' });
  /** An earlier day's quiz, its frozen game fetched on the way. */
  const startPast = (d: string) => {
    loadDay(d).then((f) => {
      setDays((p) => ({ ...p, [d]: f }));
      start({ mode: 'free', seed: dailySeed(d), region: null, theme: 'all', difficulty: 'normal', day: d });
    }, () => setLoadError(true));
  };
  const startChallenge = () => {
    if (!challenge) return;
    const rival = changed ? undefined : challenge.points;
    if (challenge.day) {
      if (challenge.day === today && !dailyDone) startDaily(rival);
      else start({ mode: 'free', seed: dailySeed(challenge.day), region: null, theme: 'all', difficulty: 'normal', day: challenge.day, rival });
      return;
    }
    start({ mode: 'free', seed: challenge.seed!, region: challenge.region ?? null, theme: challenge.theme ?? 'all', difficulty: challenge.difficulty ?? 'normal', rival });
  };

  // Back to the start screen, where the settings can be changed. The shared link it was
  // opened with has been played (or set aside), so its card does not come back.
  const toMenu = () => {
    setGame(null);
    setIndex(0);
    setAnswers([]);
    setShowResults(false);
    setChallenge(null);
    navigate({ pathname: location.pathname, search: '' }, { replace: true });
    window.scrollTo(0, 0);
  };

  const changeLang = useCallback((l: QuizLang) => {
    void setSiteLang(l);
    navigate({ pathname: QUIZ_PATH[l], search: location.search }, { replace: true });
  }, [navigate, location.search]);

  // Each question: reset the clock and the slider. Keyed on the question's place in the
  // game, not the object, so a language switch does not restart the clock.
  // The slider's range is the same in every language, so these do not change on a switch.
  const sMin = q?.kind === 'slider' ? q.min : null;
  const sMax = q?.kind === 'slider' ? q.max : null;
  const sStep = q?.kind === 'slider' ? q.step : null;
  useEffect(() => {
    if (!qKey) return;
    startRef.current = performance.now();
    setElapsed(0);
    setTouched(false);
    setTermOpen(false);
    if (sMin !== null && sMax !== null && sStep !== null) {
      const mid = sMin + (sMax - sMin) / 2;
      setSlider(Math.round(mid / sStep) * sStep);
    }
  }, [qKey, sMin, sMax, sStep]);

  const commit = useCallback((given: number | null) => {
    if (!q || answers[index]) return;
    const t = performance.now() - startRef.current;
    const outcome = q.kind === 'slider' ? scoreSlider(q, given, t) : scoreChoice(given === q.correct, t);
    setAnswers((prev) => {
      if (prev[index]) return prev;
      const next = prev.slice();
      next[index] = { ...outcome, given };
      return next;
    });
  }, [q, answers, index]);

  // Every answer to today's quiz is kept as it is given, so a reload goes on from there.
  useEffect(() => {
    if (game?.mode === 'daily' && todayH && !showResults && answers.length) writeProgress(today, todayH, answers);
  }, [game, today, todayH, showResults, answers]);

  // The clock. Runs only while a question is open.
  useEffect(() => {
    if (!q || answer) return;
    const id = window.setInterval(() => {
      const t = performance.now() - startRef.current;
      setElapsed(t);
      if (t >= QUESTION_MS) {
        // The buzzer takes a moved slider as the answer — an untouched one is no answer.
        commit(q.kind === 'slider' && touched ? slider : null);
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [q, answer, commit, touched, slider]);

  // On a phone the explanation lands below the fold: bring it into view.
  const answered = !!answer;
  useEffect(() => {
    if (!answered || window.matchMedia?.('(min-width: 1024px)').matches) return;
    feedbackRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [answered, index]);

  const total = answers.reduce((s, a) => s + (a?.points ?? 0), 0);
  const grades = answers.map((a) => a.grade);

  const next = useCallback(() => {
    if (!questions || !game) return;
    if (index < questions.length - 1) {
      setIndex(index + 1);
      return;
    }
    setShowResults(true);
    window.scrollTo(0, 0);
    trackEvent('quiz_finish', { mode: game.mode, points: total, theme: game.theme, difficulty: game.difficulty });
    if (game.mode === 'daily' && game.day) {
      const day = game.day;
      const rec: DailyRecord = { points: total, grades, answers, h: todayH ?? undefined };
      writeDaily(day, rec);
      setDailyDone(rec);
      // Counted once, and the answers only for a frozen game (the same questions for everyone): the record remembers that this score has been sent.
      void submitDailyScore(day, total, days[day] ? answers.map((a) => a.given) : undefined).then((s) => {
        if (!s) return;
        setStats(s);
        writeDaily(day, { ...rec, sent: true });
      });
    } else {
      if (game.day) writeLate(game.day, total);
      else setNewBest(recordFree(total));
    }
  }, [questions, game, index, total, grades, answers, days, todayH]);

  // Keyboard: 1–4 / A–D answer, Enter moves on.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!q || showResults || e.metaKey || e.ctrlKey || e.altKey) return;
      // A focused control answers keys itself; handling them here too would skip a question.
      if (e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement || e.target instanceof HTMLSelectElement) return;
      if (answer) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); next(); }
        return;
      }
      if (q.kind === 'slider') {
        if (e.key === 'Enter') { e.preventDefault(); commit(slider); }
        return;
      }
      const k = e.key.toLowerCase();
      const i = '1234'.indexOf(k) >= 0 ? '1234'.indexOf(k) : 'abcd'.indexOf(k);
      if (i >= 0 && i < q.options.length) commit(i);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [q, answer, showResults, next, commit, slider]);

  const share = async (points: number, g: Grade[], mode: Mode, r: GameRef) => {
    if (!L) return;
    const text = shareText(L, mode, r, points, g);
    trackEvent('quiz_share', { mode });
    try {
      if (navigator.share && window.matchMedia?.('(pointer: coarse)').matches) {
        await navigator.share({ text });
        return;
      }
    } catch { /* cancelled — fall back to copying */ }
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch { /* no clipboard: nothing more we can do */ }
  };

  const mapPoints = useMemo(() => (!q ? [] : q.mapAfter && !answer ? [] : q.points), [q, answer]);
  const correctTag = answer && q && q.kind !== 'slider' && (q.kind === 'compare' || q.tagged) ? LETTERS[q.correct] : undefined;
  const mapHidden = !!q && q.mapAfter && !answer;
  const home = lang === 'fi' ? '/' : `/${lang}/`;
  // Recomputed when today's record changes: playing today's quiz extends it.
  const streak = useMemo(() => dailyStreak(today), [today, dailyDone]); // eslint-disable-line react-hooks/exhaustive-deps
  const records = useMemo(() => ({ daily: bestDaily(), free: bestFree() }), [dailyDone, showResults]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── screens ────────────────────────────────────────────────────────────────

  const header = (
    <header className="flex items-center justify-between gap-3 border-b border-surface-200 px-4 py-3 dark:border-surface-800">
      <Link to={home} className="font-display text-lg font-bold"><Wordmark accent="text-brand-600" /></Link>
      <div className="flex items-center gap-3">
        <span className="hidden font-display font-semibold sm:inline">{L ? tr(L, 'title') : ''}</span>
        {/* The site's FI/EN/SV toggle, drawn here: importing the shared component split it
            into a chunk of its own on the map's budget. */}
        <div className="flex overflow-hidden rounded-lg border border-surface-200 dark:border-surface-700/40" role="group" aria-label={L ? tr(L, 'language') : undefined}>
          {(['fi', 'en', 'sv'] as const).map((l) => (
            <button
              key={l} type="button" aria-pressed={lang === l} onClick={() => { if (l !== lang) changeLang(l); }}
              className={`px-3 py-1.5 text-xs font-semibold uppercase transition-colors ${lang === l
                ? 'bg-brand-500/15 text-brand-700 dark:bg-brand-600/20 dark:text-brand-300'
                : 'text-surface-500 hover:bg-surface-100 dark:text-surface-400 dark:hover:bg-surface-800'}`}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
    </header>
  );

  const shell = (body: React.ReactNode) => (
    <div className="min-h-dvh bg-surface-50 text-surface-900 dark:bg-surface-950 dark:text-surface-100">
      {header}
      {body}
    </div>
  );

  if (!L) {
    return shell(
      <main className="mx-auto max-w-xl px-4 py-10">
        {loadError
          ? <button type="button" className="underline" onClick={() => window.location.reload()}>↻</button>
          : <div className="h-8 w-48 animate-pulse rounded bg-surface-200 dark:bg-surface-800" />}
      </main>,
    );
  }

  const rivalLine = (mine: number, theirs: number | undefined) => theirs !== undefined && (
    <p className="mt-3 text-lg font-semibold text-brand-700 dark:text-brand-300">
      {tr(L, mine > theirs ? 'rival_win' : mine < theirs ? 'rival_loss' : 'rival_tie', { a: formatNumber(L, mine), b: formatNumber(L, theirs) })}
    </p>
  );
  const day = (d: string) => formatDay(L, d);
  const pts = (p: number) => formatNumber(L, p);
  const statsLine = (s: DailyStats | null) => {
    if (!s) return null;
    const pct = betterThan(s);
    return (
      <p className="mt-2 text-sm font-medium text-brand-700 dark:text-brand-300">
        {pct === null ? tr(L, 'stats_first') : `${tr(L, 'stats_better', { pct })} · ${tr(L, 'stats_n', { n: pts(s.n) })}`}
      </p>
    );
  };
  // One day is not a streak yet.
  const streakBadge = streak > 1 && (
    <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
      {tr(L, 'streak', { n: streak })}
    </span>
  );

  const regionSelect = (id: string, none: string) => (
    <select
      id={id} value={region}
      onChange={(e) => { setRegion(e.target.value); writePref(REGION_KEY, e.target.value); }}
      className="mt-1 w-full rounded-lg border border-surface-300 bg-white px-3 py-2 dark:border-surface-700 dark:bg-surface-900"
    >
      <option value="">{none}</option>
      {regions.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
    </select>
  );

  if (!game || !q || !questions) {
    const past = pastDays(today);
    const showChallenge = challenge && !(challenge.day === today && dailyDone);
    return shell(
      <main className="mx-auto max-w-xl px-4 py-8 sm:py-10">
        <h1 className="font-display text-3xl font-bold sm:text-4xl">{tr(L, 'title')}</h1>
        <p className="mt-3 text-surface-600 dark:text-surface-300">{tr(L, 'intro')}</p>
        {loadError && (
          <p className="mt-6 rounded-lg bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/50 dark:text-rose-200">
            {tr(L, 'load_error')} <button type="button" className="underline" onClick={fetchAll}>{tr(L, 'retry')}</button>
          </p>
        )}
        {showChallenge && (
          <div className={`mt-8 ${CARD} ring-2 ring-brand-600 dark:ring-brand-500`}>
            <p className="font-semibold">{tr(L, 'challenge')}</p>
            <p className="mt-1 text-sm text-surface-600 dark:text-surface-300">
              {challenge.day
                ? tr(L, 'challenge_daily', { date: day(challenge.day) })
                : tr(L, 'challenge_free', { region: describe(challenge.region ?? null, challenge.theme, challenge.difficulty) })}
            </p>
            {changed ? <p className="mt-2 text-sm">{tr(L, 'challenge_changed')}</p>
              : challenge.points !== undefined && <p className="mt-2 text-lg font-bold">{tr(L, 'challenge_beat', { p: pts(challenge.points) })}</p>}
            <button type="button" disabled={!table || (!!sharedDay && days[sharedDay] === undefined)} onClick={startChallenge} className={`mt-4 w-full ${PRIMARY}`}>
              {table ? tr(L, 'challenge_play') : tr(L, 'loading')}
            </button>
          </div>
        )}

        <section className={`mt-8 ${CARD}`} aria-labelledby="quiz-daily">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="quiz-daily" className="font-display text-xl font-bold">{tr(L, 'daily_title')}</h2>
              <p className="text-sm text-surface-500">{day(today)} · {tr(L, 'daily_sub')}</p>
            </div>
            {streakBadge}
          </div>
          {dailyDone ? (
            <div className="mt-4">
              <p className="whitespace-nowrap text-xl tracking-tight sm:text-2xl">{dailyDone.grades.map((g) => GRADE_EMOJI[g]).join('')}</p>
              <p className="mt-1 font-semibold">{tr(L, 'daily_done_score', { p: pts(dailyDone.points), max: pts(MAX_POINTS) })}</p>
              {statsLine(stats)}
              {challenge?.day === today && rivalLine(dailyDone.points, challenge.points)}
              <div className="mt-4 flex flex-wrap gap-3">
                {dailyDone.answers && dailyDone.h === todayH && (
                  <button type="button" onClick={review} className={`${SECONDARY} py-2 text-sm`}>{tr(L, 'daily_review')}</button>
                )}
                <button type="button" onClick={() => void share(dailyDone.points, dailyDone.grades, 'daily', { day: today })} className={`${SECONDARY} py-2 text-sm`}>
                  {copied ? tr(L, 'copied') : tr(L, 'share')}
                </button>
              </div>
            </div>
          ) : (
            <button type="button" disabled={!todayH} onClick={() => startDaily()} className={`mt-4 w-full ${PRIMARY} py-4 text-lg`}>
              {!todayH ? tr(L, 'loading') : saved.length
                ? tr(L, 'daily_resume', { i: Math.min(saved.length + 1, QUESTIONS_PER_GAME), n: QUESTIONS_PER_GAME })
                : tr(L, 'play_daily', { date: day(today) })}
            </button>
          )}
          {records.daily !== null && <p className="mt-3 text-xs text-surface-500">{tr(L, 'best_daily', { p: pts(records.daily) })}</p>}
        </section>

        {past.length > 0 && (
          <details className={`group mt-5 ${CARD}`}>
            <summary className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
              <h2 className="flex-1 font-display text-xl font-bold">{tr(L, 'past_title')}</h2>
              <svg aria-hidden="true" viewBox="0 0 20 20" className="h-5 w-5 shrink-0 text-surface-500 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="2"><path d="m5 8 5 5 5-5" /></svg>
            </summary>
            <p className="mt-2 text-sm text-surface-500">{tr(L, 'past_sub')}</p>
            <ul className="mt-3 grid grid-cols-2 gap-2">
              {past.map((d) => {
                const score = readDaily(d)?.points ?? readLate(d);
                return (
                  <li key={d}>
                    <button
                      type="button" disabled={!table} onClick={() => startPast(d)}
                      className="flex w-full items-baseline justify-between gap-2 rounded-lg border border-surface-300 px-3 py-2 text-left text-sm font-medium transition-colors hover:border-brand-500 disabled:opacity-60 dark:border-surface-700"
                    >
                      <span className="whitespace-nowrap tabular-nums">{day(d)}</span>
                      <span className={score === null ? 'text-brand-700 dark:text-brand-300' : 'whitespace-nowrap tabular-nums text-surface-500'}>
                        {score === null ? tr(L, 'past_play') : tr(L, 'points', { p: pts(score) })}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </details>
        )}

        <section className={`mt-5 ${CARD}`} aria-labelledby="quiz-free">
          <h2 id="quiz-free" className="font-display text-xl font-bold">{tr(L, 'free_title')}</h2>
          <label className="mt-4 block text-sm font-medium text-surface-600 dark:text-surface-300" htmlFor="quiz-region">{tr(L, 'region_label')}</label>
          {regionSelect('quiz-region', tr(L, 'region_all'))}
          <p className="mb-2 mt-4 text-sm font-medium text-surface-600 dark:text-surface-300">{tr(L, 'theme_label')}</p>
          <Chips
            value={theme} label={tr(L, 'theme_label')}
            options={THEMES.map((t): [Theme, string] => [t, tr(L, `theme.${t}`)])}
            onChange={(t) => { setTheme(t); writePref(THEME_KEY, t); }}
          />
          <p className="mb-2 mt-4 text-sm font-medium text-surface-600 dark:text-surface-300">{tr(L, 'difficulty_label')}</p>
          <Chips
            value={difficulty} label={tr(L, 'difficulty_label')}
            options={DIFFICULTIES.map((d): [Difficulty, string] => [d, tr(L, `diff.${d}`)])}
            onChange={(d) => { setDifficulty(d); writePref(DIFF_KEY, d); }}
          />
          <p className="mt-2 text-xs text-surface-500">{tr(L, `diff_hint.${difficulty}`)}</p>
          <button type="button" disabled={!table} onClick={startFree} className={`mt-5 w-full ${SECONDARY}`}>
            {table ? tr(L, 'play_free') : tr(L, 'loading')}
          </button>
          {records.free !== null && <p className="mt-3 text-xs text-surface-500">{tr(L, 'best_free', { p: pts(records.free) })}</p>}
        </section>
        <p className="mt-6 text-xs text-surface-500">{tr(L, 'footnote')}</p>
      </main>,
    );
  }

  if (showResults && ref) {
    const hits = grades.filter((g) => g === 'hit').length;
    return shell(
      <main className="mx-auto max-w-2xl px-4 py-8">
        <div className={CARD}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h1 className="font-display text-2xl font-bold sm:text-3xl">{game.day ? tr(L, 'results_daily', { date: day(game.day) }) : tr(L, 'results_free')}</h1>
              {!game.day && <p className="mt-1 text-sm text-surface-500">{describe(game.region, game.theme, game.difficulty)}</p>}
            </div>
            {game.mode === 'daily' && streakBadge}
          </div>
          <p className="mt-4 whitespace-nowrap text-2xl tracking-tight sm:text-4xl">{grades.map((g) => GRADE_EMOJI[g]).join('')}</p>
          <p className="mt-3 text-xl font-semibold">{tr(L, 'results_line', { hits, n: questions.length, p: pts(total), max: pts(MAX_POINTS) })}</p>
          {rivalLine(total, game.rival)}
          {game.mode === 'daily' && statsLine(stats)}
          {newBest && <p className="mt-2 text-sm font-semibold text-amber-700 dark:text-amber-300">{tr(L, 'new_best')}</p>}
          <div className="mt-5 grid grid-cols-2 gap-3">
            <button type="button" onClick={() => void share(total, grades, game.day ? 'daily' : 'free', ref)} className={PRIMARY}>
              {copied ? tr(L, 'copied') : tr(L, 'share')}
            </button>
            <button type="button" onClick={startFree} className={SECONDARY}>{tr(L, 'new_game')}</button>
          </div>
          <p className="mt-2 text-xs text-surface-500">{tr(L, 'share_hint')}</p>
          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-surface-200 pt-4 text-sm font-semibold dark:border-surface-800">
            <button type="button" onClick={toMenu} className="text-brand-700 hover:underline dark:text-brand-300">{tr(L, 'change_area')}</button>
            <Link to={home} className="text-brand-700 hover:underline dark:text-brand-300">{tr(L, 'explore')} →</Link>
          </div>
        </div>
        {game.mode === 'daily' && (
          <section className={`mt-5 ${CARD}`} aria-labelledby="quiz-local">
            <h2 id="quiz-local" className="font-display text-xl font-bold">
              <label htmlFor="quiz-local-region">{tr(L, 'local_title')}</label>
            </h2>
            <p className="mb-3 text-sm text-surface-500">{tr(L, 'local_sub')}</p>
            {regionSelect('quiz-local-region', tr(L, 'local_pick'))}
            <button type="button" disabled={!regions.some(([id]) => id === region)} onClick={startLocal} className={`mt-3 w-full ${PRIMARY}`}>
              {tr(L, 'local_play')}
            </button>
          </section>
        )}
        <ol className="mt-6 space-y-3">
          {questions.map((gq, i) => (
            <li key={gq.id} className="rounded-xl bg-white p-4 text-sm ring-1 ring-surface-200 dark:bg-surface-900 dark:ring-surface-800">
              <div className="flex items-start gap-2">
                <span aria-hidden="true">{GRADE_EMOJI[answers[i]?.grade ?? 'miss']}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{gq.prompt}</p>
                  <p className="mt-1 text-surface-600 dark:text-surface-300">{gq.explain}</p>
                  {answers[i] && answers[i].given !== null && answers[i].grade !== 'hit' && (
                    <p className="mt-1 text-surface-600 first-letter:uppercase dark:text-surface-300">
                      {/* A slider's explanation has just stated the answer. */}
                      {!(gq.kind === 'slider' && gq.explain.includes(answerText(L, gq, gq.answer))) && (
                        <>{tr(L, 'correct_answer')} <strong>{answerText(L, gq, gq.kind === 'slider' ? gq.answer : gq.correct)}</strong> · </>
                      )}
                      {tr(L, 'your_guess')} <strong>{answerText(L, gq, answers[i].given!)}</strong>
                    </p>
                  )}
                  {game.mode === 'daily' && <Crowd L={L} q={gq} given={answers[i]?.given ?? null} dist={stats?.answers?.[i]} />}
                  {gq.term && <p className="mt-1 text-xs text-surface-500">{gq.term.text}</p>}
                  {gq.points.some((pt) => pt.pno && byPno.has(pt.pno)) && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {gq.points.map((pt) => {
                        const a = pt.pno ? byPno.get(pt.pno) : undefined;
                        if (!a) return null;
                        return (
                          <a
                            key={a.pno} href={`${PATHS.area[lang]}/${quizSlug(a.pno, a.name)}/`} target="_blank" rel="noopener"
                            className="rounded-full border border-surface-200 px-2.5 py-0.5 text-xs font-medium text-brand-700 hover:border-brand-500 hover:bg-brand-50 dark:border-surface-700 dark:text-brand-300 dark:hover:bg-surface-800"
                          >
                            {pt.label} →
                          </a>
                        );
                      })}
                    </div>
                  )}
                  <p className="mt-1 text-xs text-surface-500">{tr(L, 'source', { s: gq.source })} · {tr(L, 'points', { p: answers[i]?.points ?? 0 })}</p>
                </div>
              </div>
            </li>
          ))}
        </ol>
      </main>,
    );
  }

  return shell(
    <main className="mx-auto grid max-w-6xl gap-4 px-4 pb-28 pt-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-8 lg:py-8">
      <section aria-labelledby="quiz-q" className="order-2 lg:order-1">
        <Progress index={index} answers={answers} label={tr(L, 'progress_aria')} />
        <div className="mb-2 mt-3 flex items-center justify-between text-sm text-surface-500">
          <span>{tr(L, 'question_n', { i: index + 1, n: QUESTIONS_PER_GAME })} · {tr(L, `cat.${q.category}`)}</span>
          <span className="font-semibold tabular-nums text-surface-700 dark:text-surface-200">{tr(L, 'points', { p: pts(total) })}</span>
        </div>
        <TimerBar elapsed={elapsed} stopped={!!answer} />
        <h1 id="quiz-q" className="mb-5 mt-4 font-display text-xl font-bold leading-snug sm:text-2xl">
          <Prompt text={q.prompt} term={q.term} open={termOpen} onToggle={() => setTermOpen((o) => !o)} label={tr(L, 'term_aria')} />
        </h1>
        {q.term && termOpen && (
          <p className="-mt-2 mb-5 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm text-surface-700 dark:border-brand-800 dark:bg-brand-950/40 dark:text-surface-200">
            {q.term.text}
          </p>
        )}
        {q.kind === 'slider' ? (
          <Slider L={L} q={q} answer={answer} value={answer?.given ?? slider} onChange={(v) => { setSlider(v); setTouched(true); }} onLock={() => commit(slider)} />
        ) : (
          <Choices q={q} answer={answer} onPick={commit} />
        )}
        {answer && (
          <div ref={feedbackRef} className={`mt-5 ${CARD} p-4 text-sm`} role="status">
            <p className="font-semibold">
              {answer.given === null ? tr(L, 'time_up') : answer.grade === 'hit' ? tr(L, 'right') : answer.grade === 'near' ? tr(L, 'near') : tr(L, 'wrong')}
              <span className="ml-2 font-normal text-surface-500">+{tr(L, 'points', { p: answer.points })}</span>
            </p>
            <p className="mt-1 text-surface-700 dark:text-surface-200">{q.explain}</p>
            <p className="mt-1 text-xs text-surface-500">{tr(L, 'source', { s: q.source })}</p>
            {/* Pinned to the bottom of a phone's screen, where the thumb is; in the card on a desktop. */}
            <div className="fixed inset-x-0 bottom-0 z-20 border-t border-surface-200 bg-surface-50/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur dark:border-surface-800 dark:bg-surface-950/95 lg:static lg:mt-4 lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none dark:lg:bg-transparent">
              <button type="button" onClick={next} autoFocus className={`w-full ${PRIMARY}`}>
                {index < questions.length - 1 ? tr(L, 'next') : tr(L, 'see_result')}
              </button>
            </div>
          </div>
        )}
      </section>
      <aside className="order-1 lg:order-2" aria-label={tr(L, 'map_label')}>
        <div className="relative h-44 overflow-hidden rounded-2xl bg-surface-200 ring-1 ring-surface-200 sm:h-56 lg:sticky lg:top-6 lg:h-[min(70vh,560px)] dark:bg-surface-800 dark:ring-surface-800">
          <Suspense fallback={null}>
            <QuizMap points={mapPoints} shapes={shapes} theme={colorTheme} correctTag={correctTag} close={q.frame === 'close'} />
          </Suspense>
          {mapHidden && (
            <div className="absolute inset-0 flex items-center justify-center bg-surface-100/60 p-4 backdrop-blur-[3px] dark:bg-surface-900/60">
              <span className="rounded-full bg-white/90 px-4 py-2 text-sm font-medium text-surface-700 shadow-sm dark:bg-surface-800/90 dark:text-surface-200">
                🗺️ {tr(L, 'map_hidden')}
              </span>
            </div>
          )}
        </div>
      </aside>
    </main>,
  );
};

export default QuizPage;
