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
 * same questions (share.ts) — in any of the three languages, because the generator decides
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
import {
  buildGame, dailyKey, dailySeed, regionChoices, scoreChoice, scoreSlider, formatValue, formatNumber, formatDay, tr,
  MAX_POINTS, QUESTION_MS, READ_MS, QUESTIONS_PER_GAME,
  type Dict, type Grade, type Loc, type Outcome, type Question, type QuizLang, type SliderQuestion, type Term,
} from './questions';

const QuizMap = lazy(() => import('./QuizMap'));

/** The area profile pages, per language (`src/utils/profileUrl.ts`; slug from the Finnish name). */
const PROFILE_BASE: Record<QuizLang, string> = { fi: '/alue/', en: '/en/area/', sv: '/sv/omrade/' };


interface Answer extends Outcome {
  /** Option index, slider value, or null when the clock ran out. */
  given: number | null;
}

interface DailyRecord {
  points: number;
  grades: Grade[];
}

/** One game: everything needed to deal it again. */
interface Game {
  mode: Mode;
  seed: number;
  region: string | null;
  /** A daily quiz's day — today's, or an earlier one opened from a shared link. */
  day?: string;
}

const LETTERS = ['A', 'B', 'C', 'D'];
const REGION_KEY = 'quiz-region';

const dailyStoreKey = (day: string) => `quiz-daily-${day}`;

function readDaily(day: string): DailyRecord | null {
  try {
    const raw = localStorage.getItem(dailyStoreKey(day));
    if (!raw) return null;
    const r = JSON.parse(raw) as DailyRecord;
    return typeof r.points === 'number' && Array.isArray(r.grades) ? r : null;
  } catch {
    return null;
  }
}

function writeDaily(day: string, rec: DailyRecord) {
  try { localStorage.setItem(dailyStoreKey(day), JSON.stringify(rec)); } catch { /* private mode */ }
}

function readRegion(): string {
  try { return localStorage.getItem(REGION_KEY) ?? ''; } catch { return ''; }
}

// ── small parts ──────────────────────────────────────────────────────────────

const TimerBar: React.FC<{ elapsed: number; stopped: boolean }> = ({ elapsed, stopped }) => {
  const reading = elapsed < READ_MS;
  const left = Math.max(0, QUESTION_MS - elapsed);
  const frac = left / QUESTION_MS;
  const urgent = left < 5_000 && !stopped;
  return (
    <div className="flex items-center gap-3" aria-hidden="true">
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-200 dark:bg-surface-800">
        <div
          className={`h-full rounded-full transition-[width] duration-100 ease-linear ${urgent ? 'bg-rose-500' : reading ? 'bg-brand-400' : 'bg-brand-600'}`}
          style={{ width: `${frac * 100}%` }}
        />
      </div>
      <span className={`w-8 text-right text-sm font-semibold tabular-nums ${urgent ? 'text-rose-600 dark:text-rose-400' : 'text-surface-500'}`}>
        {Math.ceil(left / 1000)}
      </span>
    </div>
  );
};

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
        : 'border-surface-200 bg-white hover:border-brand-500 hover:bg-brand-50 dark:border-surface-700 dark:bg-surface-900 dark:hover:bg-surface-800');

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
          <button key={i} type="button" disabled={done} onClick={() => onPick(i)} className={`${optionClass(state)} ${compare ? 'sm:min-h-24 sm:text-center' : ''}`}>
            <span className={`mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${compare ? 'sm:mb-1 sm:mr-0 sm:flex sm:mx-auto' : ''} ${state === 'idle' ? 'bg-indigo-500 text-white' : 'bg-surface-200 text-surface-600 dark:bg-surface-700 dark:text-surface-200'}`}>
              {tag}
            </span>
            {opt}
          </button>
        );
      })}
    </div>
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
  return (
    <div>
      <div className="mb-3 text-center font-display text-4xl font-bold tabular-nums text-brand-700 dark:text-brand-300" aria-live="polite">
        {f(value)}
      </div>
      <div className="relative">
        {/* Once answered, the knob and its filled track would repeat the amber mark: a bare track instead. */}
        {done ? (
          <div className="flex h-6 items-center"><div className="h-1.5 w-full rounded-full bg-surface-200 dark:bg-surface-700" /></div>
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
        <p className="mt-3 text-center text-sm">
          {tr(L, 'correct_answer')} <strong className="text-emerald-700 dark:text-emerald-400">{f(q.answer)}</strong>
          {answer.given !== null && <> · {tr(L, 'your_guess')} <strong className="text-amber-600 dark:text-amber-400">{f(answer.given)}</strong></>}
        </p>
      )}
    </div>
  );
};

// ── the page ─────────────────────────────────────────────────────────────────

export const QuizPage: React.FC = () => {
  const { theme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  // The language is the route's (/visa, /en/quiz, /sv/fragesport): read here rather than
  // passed as a prop, which keeps the three routes in main.tsx byte-identical and cheap.
  const lang: QuizLang = location.pathname.startsWith('/en/') ? 'en' : location.pathname.startsWith('/sv/') ? 'sv' : 'fi';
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
  const [region, setRegion] = useState(readRegion);
  const startRef = useRef(0);
  const today = useMemo(() => dailyKey(), []);
  const [dailyDone, setDailyDone] = useState<DailyRecord | null>(() => readDaily(today));
  // A link someone shared: read once, from the address the page was opened at.
  const [challenge, setChallenge] = useState(() => parseGameQuery(location.search));

  const fetchAll = useCallback(() => {
    setLoadError(false);
    loadQuizAreas().then(setTable, () => setLoadError(true));
  }, []);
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
  const questions = useMemo(
    () => (game && table && L ? buildGame(table.areas, game.seed, L, { region: game.region }) : null),
    [game, table, L],
  );
  const q = questions?.[index] ?? null;
  const answer = answers[index] ?? null;
  const [showResults, setShowResults] = useState(false);
  const qKey = game && q ? `${game.seed}:${game.region}:${index}` : '';

  const byPno = useMemo(() => new Map((table?.areas ?? []).map((a) => [a.pno, a])), [table]);
  const regions = useMemo(() => (table && L ? regionChoices(L, table.areas, table.regions) : []), [table, L]);
  const regionName = useCallback((id: string | null) => {
    if (!L) return '';
    if (!id || !table?.regions[id]) return tr(L, 'region_all');
    return table.regions[id][{ fi: 0, en: 1, sv: 2 }[L.lang]];
  }, [L, table]);

  const ref: GameRef | null = game ? (game.day ? { day: game.day } : { seed: game.seed, region: game.region }) : null;

  const start = useCallback((g: Game) => {
    setGame(g);
    setIndex(0);
    setAnswers([]);
    setShowResults(false);
    setCopied(false);
    // The address names the game, so it can be reloaded or copied straight from the bar.
    const r: GameRef = g.day ? { day: g.day } : { seed: g.seed, region: g.region };
    navigate({ pathname: location.pathname, search: g.mode === 'daily' ? '' : gameQuery(r) }, { replace: true });
    trackEvent('quiz_start', { mode: g.mode, region: g.region ?? 'all', lang });
  }, [navigate, location.pathname, lang]);

  const startDaily = () => start({ mode: 'daily', seed: dailySeed(today), region: null, day: today });
  const startFree = () => {
    const r = region && regions.some(([id]) => id === region) ? region : null;
    start({ mode: 'free', seed: (Math.random() * 2 ** 32) >>> 0, region: r });
  };
  const startChallenge = () => {
    if (!challenge) return;
    if (challenge.day) {
      if (challenge.day === today && !dailyDone) startDaily();
      else start({ mode: 'free', seed: dailySeed(challenge.day), region: null, day: challenge.day });
      return;
    }
    start({ mode: 'free', seed: challenge.seed!, region: challenge.region ?? null });
  };

  // Back to the start screen, where the area can be changed. The shared link it was opened
  // with has been played (or set aside), so its card does not come back.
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
    navigate({ pathname: QUIZ_PATH[l], search: location.search }, { replace: true });
    void setSiteLang(l);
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

  const total = answers.reduce((s, a) => s + (a?.points ?? 0), 0);
  const grades = answers.map((a) => a.grade);

  const next = useCallback(() => {
    if (!questions || !game) return;
    if (index < questions.length - 1) {
      setIndex(index + 1);
      return;
    }
    setShowResults(true);
    trackEvent('quiz_finish', { mode: game.mode, points: total });
    if (game.mode === 'daily') {
      const rec = { points: total, grades };
      writeDaily(today, rec);
      setDailyDone(rec);
    }
  }, [questions, game, index, total, grades, today]);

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

  // ── screens ────────────────────────────────────────────────────────────────

  const header = (
    <header className="flex items-center justify-between gap-3 border-b border-surface-200 px-4 py-3 dark:border-surface-800">
      <Link to={home} className="font-display text-lg font-bold">naapurustot<span className="text-brand-600">.fi</span></Link>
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

  const day = (d: string) => formatDay(L, d);
  const pts = (p: number) => formatNumber(L, p);

  if (!game || !q || !questions) {
    const showChallenge = challenge && !(challenge.day === today && dailyDone);
    return shell(
      <main className="mx-auto max-w-xl px-4 py-10">
        <h1 className="font-display text-3xl font-bold">{tr(L, 'title')}</h1>
        <p className="mt-3 text-surface-600 dark:text-surface-300">{tr(L, 'intro')}</p>
        <ul className="mt-5 space-y-1.5 text-sm text-surface-600 dark:text-surface-300">
          <li>{tr(L, 'intro_time', { s: Math.round(QUESTION_MS / 1000) })}</li>
          <li>{tr(L, 'intro_kinds')}</li>
          <li>{tr(L, 'intro_data')}</li>
        </ul>
        {loadError && (
          <p className="mt-6 rounded-lg bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/50 dark:text-rose-200">
            {tr(L, 'load_error')} <button type="button" className="underline" onClick={fetchAll}>{tr(L, 'retry')}</button>
          </p>
        )}
        {showChallenge && (
          <div className="mt-8 rounded-xl border-2 border-brand-600 bg-white p-4 dark:bg-surface-900">
            <p className="font-semibold">{tr(L, 'challenge')}</p>
            <p className="mt-1 text-sm text-surface-600 dark:text-surface-300">
              {challenge.day ? tr(L, 'challenge_daily', { date: day(challenge.day) }) : tr(L, 'challenge_free', { region: regionName(challenge.region ?? null) })}
            </p>
            <button type="button" disabled={!table} onClick={startChallenge} className="mt-3 w-full rounded-xl bg-brand-600 px-5 py-3 font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
              {table ? tr(L, 'challenge_play') : tr(L, 'loading')}
            </button>
          </div>
        )}
        <div className="mt-8 space-y-3">
          {dailyDone ? (
            <div className="rounded-xl bg-white p-4 dark:bg-surface-900">
              <p className="font-semibold">{tr(L, 'daily_done', { date: day(today) })}</p>
              <p className="mt-1 text-2xl">{dailyDone.grades.map((g) => GRADE_EMOJI[g]).join('')}</p>
              <p className="mt-1 text-sm text-surface-600 dark:text-surface-300">{tr(L, 'daily_done_score', { p: pts(dailyDone.points), max: pts(MAX_POINTS) })}</p>
              <button type="button" onClick={() => void share(dailyDone.points, dailyDone.grades, 'daily', { day: today })} className="mt-3 rounded-lg border border-surface-300 px-3 py-1.5 text-sm font-semibold dark:border-surface-700">
                {copied ? tr(L, 'copied') : tr(L, 'share')}
              </button>
            </div>
          ) : (
            <button type="button" disabled={!table} onClick={startDaily} className="w-full rounded-xl bg-brand-600 px-5 py-4 text-lg font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
              {table ? tr(L, 'play_daily', { date: day(today) }) : tr(L, 'loading')}
            </button>
          )}
          <div className="rounded-xl border-2 border-brand-600 p-3">
            <label className="block text-sm font-medium text-surface-600 dark:text-surface-300" htmlFor="quiz-region">{tr(L, 'region_label')}</label>
            <select
              id="quiz-region" value={region}
              onChange={(e) => {
                setRegion(e.target.value);
                try { localStorage.setItem(REGION_KEY, e.target.value); } catch { /* private mode */ }
              }}
              className="mt-1 w-full rounded-lg border border-surface-300 bg-white px-3 py-2 dark:border-surface-700 dark:bg-surface-900"
            >
              <option value="">{tr(L, 'region_all')}</option>
              {regions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
            <button type="button" disabled={!table} onClick={startFree} className="mt-3 w-full rounded-xl px-5 py-3 font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-60 dark:text-brand-300 dark:hover:bg-surface-900">
              {tr(L, 'play_free')}
            </button>
          </div>
        </div>
        <p className="mt-6 text-xs text-surface-500">{tr(L, 'footnote')}</p>
      </main>,
    );
  }

  if (showResults && ref) {
    const hits = grades.filter((g) => g === 'hit').length;
    return shell(
      <main className="mx-auto max-w-2xl px-4 py-8">
        <h1 className="font-display text-3xl font-bold">{game.day ? tr(L, 'results_daily', { date: day(game.day) }) : tr(L, 'results_free')}</h1>
        {!game.day && <p className="mt-1 text-surface-600 dark:text-surface-300">{regionName(game.region)}</p>}
        <p className="mt-4 text-3xl tracking-tight sm:text-4xl">{grades.map((g) => GRADE_EMOJI[g]).join('')}</p>
        <p className="mt-3 text-xl font-semibold">{tr(L, 'results_line', { hits, n: questions.length, p: pts(total), max: pts(MAX_POINTS) })}</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <button type="button" onClick={() => void share(total, grades, game.day ? 'daily' : 'free', ref)} className="rounded-xl bg-brand-600 px-5 py-3 font-semibold text-white hover:bg-brand-700">
            {copied ? tr(L, 'copied') : tr(L, 'share')}
          </button>
          <button type="button" onClick={startFree} className="rounded-xl border-2 border-brand-600 px-5 py-3 font-semibold text-brand-700 dark:text-brand-300">
            {tr(L, 'new_game')}
          </button>
          <button type="button" onClick={toMenu} className="rounded-xl border-2 border-surface-300 px-5 py-3 font-semibold text-surface-700 hover:border-surface-400 dark:border-surface-700 dark:text-surface-200">
            {tr(L, 'change_area')}
          </button>
          <Link to={home} className="rounded-xl px-5 py-3 font-semibold text-surface-600 hover:underline dark:text-surface-300">{tr(L, 'explore')}</Link>
        </div>
        <p className="mt-2 text-sm text-surface-500">{tr(L, 'share_hint')}</p>
        <ol className="mt-8 space-y-3">
          {questions.map((gq, i) => (
            <li key={gq.id} className="rounded-xl bg-white p-4 text-sm dark:bg-surface-900">
              <div className="flex items-start gap-2">
                <span aria-hidden="true">{GRADE_EMOJI[answers[i]?.grade ?? 'miss']}</span>
                <div>
                  <p className="font-semibold">{gq.prompt}</p>
                  <p className="mt-1 text-surface-600 dark:text-surface-300">{gq.explain}</p>
                  {gq.term && <p className="mt-1 text-xs text-surface-500">{gq.term.text}</p>}
                  {gq.points.some((pt) => pt.pno && byPno.has(pt.pno)) && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {gq.points.map((pt) => {
                        const a = pt.pno ? byPno.get(pt.pno) : undefined;
                        if (!a) return null;
                        return (
                          <a
                            key={a.pno} href={`${PROFILE_BASE[lang]}${quizSlug(a.pno, a.name)}/`} target="_blank" rel="noopener"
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
    <main className="mx-auto grid max-w-6xl gap-4 px-4 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-8 lg:py-8">
      <section aria-labelledby="quiz-q" className="order-2 lg:order-1">
        <div className="mb-3 flex items-center justify-between text-sm text-surface-500">
          <span>{tr(L, 'question_n', { i: index + 1, n: QUESTIONS_PER_GAME })} · {tr(L, `cat.${q.category}`)}</span>
          <span className="font-semibold tabular-nums">{tr(L, 'points', { p: pts(total) })}</span>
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
          <div className="mt-5 rounded-xl bg-white p-4 text-sm dark:bg-surface-900" role="status">
            <p className="font-semibold">
              {answer.given === null ? tr(L, 'time_up') : answer.grade === 'hit' ? tr(L, 'right') : answer.grade === 'near' ? tr(L, 'near') : tr(L, 'wrong')}
              <span className="ml-2 font-normal text-surface-500">+{tr(L, 'points', { p: answer.points })}</span>
            </p>
            <p className="mt-1 text-surface-700 dark:text-surface-200">{q.explain}</p>
            <p className="mt-1 text-xs text-surface-500">{tr(L, 'source', { s: q.source })}</p>
            <button type="button" onClick={next} autoFocus className="mt-4 w-full rounded-xl bg-brand-600 px-4 py-3 font-semibold text-white hover:bg-brand-700">
              {index < questions.length - 1 ? tr(L, 'next') : tr(L, 'see_result')}
            </button>
          </div>
        )}
      </section>
      <aside className="order-1 lg:order-2" aria-label={tr(L, 'map_label')}>
        <div className="relative h-44 overflow-hidden rounded-xl bg-surface-200 sm:h-56 lg:sticky lg:top-6 lg:h-[min(70vh,560px)] dark:bg-surface-800">
          <Suspense fallback={null}>
            <QuizMap points={mapPoints} shapes={shapes} theme={theme} correctTag={correctTag} />
          </Suspense>
          {mapHidden && (
            <div className="absolute inset-0 flex items-center justify-center bg-surface-200/80 p-4 text-center text-sm text-surface-600 dark:bg-surface-800/80 dark:text-surface-300">
              {tr(L, 'map_hidden')}
            </div>
          )}
        </div>
      </aside>
    </main>,
  );
};

export default QuizPage;
