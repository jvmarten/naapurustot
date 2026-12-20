/**
 * /peli/ — Naapurustovisa, a nine-question local-knowledge quiz about Finland.
 *
 * No account needed. Questions come from the map's own measured data (questions.ts) plus
 * hand-checked history and fun facts (facts.ts). Three styles: four options, a slider
 * estimate, and which-of-two. Each question has QUESTION_MS on the clock: a few seconds
 * to read, then THINK_MS to think, and answering early earns a time bonus.
 *
 * The daily quiz deals the same nine questions to everybody on a Finnish calendar day, so
 * a shared result means something; free play deals a fresh game every time.
 *
 * Finnish only for now (Finland's data, Finnish copy), so its strings live here rather
 * than in the locale files, and it is its own lazy chunk with its own bundle budget
 * (QUIZ_BUDGET in scripts/check-bundle-size.mjs).
 */
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTheme } from '../hooks/useTheme';
import { trackEvent } from '../utils/analytics';
import { loadQuizAreas, loadQuizShapes, type QuizArea, type ShapeTable } from './quizData';
import { shareText, fiDate, GRADE_EMOJI, type Mode } from './share';
import {
  buildGame, dailyKey, hashSeed, scoreChoice, scoreSlider, formatValue, formatNumber,
  CATEGORY_LABEL, MAX_POINTS, QUESTION_MS, READ_MS, QUESTIONS_PER_GAME,
  type Grade, type Outcome, type Question, type SliderQuestion,
} from './questions';

const QuizMap = lazy(() => import('./QuizMap'));

interface Answer extends Outcome {
  /** Option index, slider value, or null when the clock ran out. */
  given: number | null;
}

interface DailyRecord {
  points: number;
  grades: Grade[];
}

const LETTERS = ['A', 'B', 'C', 'D'];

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
  q: SliderQuestion;
  answer: Answer | null;
  value: number;
  onChange: (v: number) => void;
  onLock: () => void;
}> = ({ q, answer, value, onChange, onLock }) => {
  const done = answer !== null;
  const f = (v: number) => formatValue(v, q.unit, q.decimals, q.yearStep);
  const pos = (v: number) => `${((v - q.min) / (q.max - q.min)) * 100}%`;
  return (
    <div>
      <div className="mb-3 text-center font-display text-4xl font-bold tabular-nums text-brand-700 dark:text-brand-300" aria-live="polite">
        {f(value)}
      </div>
      <div className="relative">
        <input
          type="range" min={q.min} max={q.max} step={q.step} value={value} disabled={done}
          onChange={(e) => onChange(Number(e.target.value))}
          aria-label="Arvio"
          className="w-full accent-brand-600"
        />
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
          Lukitse vastaus
        </button>
      ) : (
        <p className="mt-3 text-center text-sm">
          Oikea vastaus: <strong className="text-emerald-700 dark:text-emerald-400">{f(q.answer)}</strong>
          {answer.given !== null && <> · sinun arviosi <strong className="text-amber-600 dark:text-amber-400">{f(answer.given)}</strong></>}
        </p>
      )}
    </div>
  );
};

// ── the page ─────────────────────────────────────────────────────────────────

export const QuizPage: React.FC = () => {
  const { theme } = useTheme();
  const [areas, setAreas] = useState<QuizArea[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [mode, setMode] = useState<Mode>('daily');
  const [game, setGame] = useState<Question[] | null>(null);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [elapsed, setElapsed] = useState(0);
  const [slider, setSlider] = useState(0);
  const [touched, setTouched] = useState(false);
  const [copied, setCopied] = useState(false);
  const startRef = useRef(0);
  const today = useMemo(() => dailyKey(), []);
  const [dailyDone, setDailyDone] = useState<DailyRecord | null>(() => readDaily(today));

  useEffect(() => {
    document.title = 'Naapurustovisa – paikallistietopeli | naapurustot.fi';
  }, []);

  const fetchAreas = useCallback(() => {
    setLoadError(false);
    loadQuizAreas().then(setAreas, () => setLoadError(true));
  }, []);
  useEffect(fetchAreas, [fetchAreas]);

  // Outlines for the map, fetched once a game starts (the intro screen has no map).
  const [shapes, setShapes] = useState<ShapeTable | null>(null);
  const wantShapes = game !== null;
  useEffect(() => {
    if (!wantShapes) return;
    let live = true;
    loadQuizShapes().then((s) => { if (live) setShapes(s); }, () => { /* the map keeps its dots */ });
    return () => { live = false; };
  }, [wantShapes]);

  const q = game?.[index] ?? null;
  const answer = answers[index] ?? null;
  const [showResults, setShowResults] = useState(false);

  const start = useCallback((m: Mode) => {
    if (!areas) return;
    const seed = m === 'daily' ? hashSeed(`naapurustovisa:${today}`) : (Math.random() * 2 ** 32) >>> 0;
    setMode(m);
    setGame(buildGame(areas, seed));
    setIndex(0);
    setAnswers([]);
    setShowResults(false);
    setCopied(false);
    trackEvent('quiz_start', { mode: m });
  }, [areas, today]);

  // Each question: reset the clock and the slider.
  useEffect(() => {
    if (!q) return;
    startRef.current = performance.now();
    setElapsed(0);
    setTouched(false);
    if (q.kind === 'slider') {
      const mid = q.min + (q.max - q.min) / 2;
      setSlider(Math.round(mid / q.step) * q.step);
    }
  }, [q]);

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
    if (!game) return;
    if (index < game.length - 1) {
      setIndex(index + 1);
      return;
    }
    setShowResults(true);
    trackEvent('quiz_finish', { mode, points: total });
    if (mode === 'daily') {
      const rec = { points: total, grades };
      writeDaily(today, rec);
      setDailyDone(rec);
    }
  }, [game, index, mode, total, grades, today]);

  // Keyboard: 1–4 / A–D answer, Enter moves on.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!q || showResults || e.metaKey || e.ctrlKey || e.altKey) return;
      // A focused button answers Enter itself; handling it here too would skip a question.
      if (e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement) return;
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

  const share = async (points: number, g: Grade[], m: Mode) => {
    const text = shareText(m, today, points, g);
    trackEvent('quiz_share', { mode: m });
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

  // ── screens ────────────────────────────────────────────────────────────────

  const header = (
    <header className="flex items-center justify-between gap-3 border-b border-surface-200 px-4 py-3 dark:border-surface-800">
      <Link to="/" className="font-display text-lg font-bold">naapurustot<span className="text-brand-600">.fi</span></Link>
      <span className="font-display font-semibold">Naapurustovisa</span>
    </header>
  );

  const shell = (body: React.ReactNode) => (
    <div className="min-h-dvh bg-surface-50 text-surface-900 dark:bg-surface-950 dark:text-surface-100">
      {header}
      {body}
    </div>
  );

  if (!game || !q) {
    return shell(
      <main className="mx-auto max-w-xl px-4 py-10">
        <h1 className="font-display text-3xl font-bold">Naapurustovisa</h1>
        <p className="mt-3 text-surface-600 dark:text-surface-300">
          Yhdeksän kysymystä Suomen kaupunginosista, kunnista ja historiasta. Kuinka hyvin tunnet naapurustosi?
        </p>
        <ul className="mt-5 space-y-1.5 text-sm text-surface-600 dark:text-surface-300">
          <li>⏱️ {Math.round(QUESTION_MS / 1000)} sekuntia per kysymys – nopea vastaus tuo lisäpisteitä</li>
          <li>🔤 Neljä vaihtoehtoa, liukusäädinarvio tai kumpi kahdesta</li>
          <li>📊 Vastaukset tulevat Tilastokeskuksen ja muiden avointen lähteiden mitatusta datasta</li>
        </ul>
        {loadError && (
          <p className="mt-6 rounded-lg bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950/50 dark:text-rose-200">
            Kysymysten lataus epäonnistui. <button type="button" className="underline" onClick={fetchAreas}>Yritä uudelleen</button>
          </p>
        )}
        <div className="mt-8 space-y-3">
          {dailyDone ? (
            <div className="rounded-xl bg-white p-4 dark:bg-surface-900">
              <p className="font-semibold">Päivän visa pelattu ({fiDate(today)})</p>
              <p className="mt-1 text-2xl">{dailyDone.grades.map((g) => GRADE_EMOJI[g]).join('')}</p>
              <p className="mt-1 text-sm text-surface-600 dark:text-surface-300">{formatNumber(dailyDone.points)} / {formatNumber(MAX_POINTS)} pistettä · uusi visa huomenna</p>
              <button type="button" onClick={() => void share(dailyDone.points, dailyDone.grades, 'daily')} className="mt-3 rounded-lg border border-surface-300 px-3 py-1.5 text-sm font-semibold dark:border-surface-700">
                {copied ? 'Kopioitu leikepöydälle ✓' : 'Jaa tulos kavereille'}
              </button>
            </div>
          ) : (
            <button type="button" disabled={!areas} onClick={() => start('daily')} className="w-full rounded-xl bg-brand-600 px-5 py-4 text-lg font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
              {areas ? `Pelaa päivän visa (${fiDate(today)})` : 'Ladataan kysymyksiä…'}
            </button>
          )}
          <button type="button" disabled={!areas} onClick={() => start('free')} className="w-full rounded-xl border-2 border-brand-600 px-5 py-3 font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-60 dark:text-brand-300 dark:hover:bg-surface-900">
            Vapaa peli – uudet kysymykset joka kerta
          </button>
        </div>
        <p className="mt-6 text-xs text-surface-500">Ei kirjautumista. Päivän visa on kaikille sama, joten tuloksia voi verrata kavereiden kanssa.</p>
      </main>,
    );
  }

  if (showResults) {
    const hits = grades.filter((g) => g === 'hit').length;
    return shell(
      <main className="mx-auto max-w-2xl px-4 py-8">
        <h1 className="font-display text-3xl font-bold">{mode === 'daily' ? `Päivän visa ${fiDate(today)}` : 'Peli päättyi'}</h1>
        <p className="mt-4 text-3xl tracking-tight sm:text-4xl">{grades.map((g) => GRADE_EMOJI[g]).join('')}</p>
        <p className="mt-3 text-xl font-semibold">{hits}/{game.length} oikein · {formatNumber(total)} / {formatNumber(MAX_POINTS)} pistettä</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <button type="button" onClick={() => void share(total, grades, mode)} className="rounded-xl bg-brand-600 px-5 py-3 font-semibold text-white hover:bg-brand-700">
            {copied ? 'Kopioitu leikepöydälle ✓' : 'Jaa tulos kavereille'}
          </button>
          <button type="button" onClick={() => start('free')} className="rounded-xl border-2 border-brand-600 px-5 py-3 font-semibold text-brand-700 dark:text-brand-300">
            Uusi peli
          </button>
          <Link to="/" className="rounded-xl px-5 py-3 font-semibold text-surface-600 hover:underline dark:text-surface-300">Tutki karttaa</Link>
        </div>
        <ol className="mt-8 space-y-3">
          {game.map((gq, i) => (
            <li key={gq.id} className="rounded-xl bg-white p-4 text-sm dark:bg-surface-900">
              <div className="flex items-start gap-2">
                <span aria-hidden="true">{GRADE_EMOJI[answers[i]?.grade ?? 'miss']}</span>
                <div>
                  <p className="font-semibold">{gq.prompt}</p>
                  <p className="mt-1 text-surface-600 dark:text-surface-300">{gq.explain}</p>
                  <p className="mt-1 text-xs text-surface-500">Lähde: {gq.source} · {answers[i]?.points ?? 0} p</p>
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
          <span>Kysymys {index + 1}/{QUESTIONS_PER_GAME} · {CATEGORY_LABEL[q.category]}</span>
          <span className="font-semibold tabular-nums">{formatNumber(total)} p</span>
        </div>
        <TimerBar elapsed={elapsed} stopped={!!answer} />
        <h1 id="quiz-q" className="mb-5 mt-4 font-display text-xl font-bold leading-snug sm:text-2xl">{q.prompt}</h1>
        {q.kind === 'slider' ? (
          <Slider q={q} answer={answer} value={answer?.given ?? slider} onChange={(v) => { setSlider(v); setTouched(true); }} onLock={() => commit(slider)} />
        ) : (
          <Choices q={q} answer={answer} onPick={commit} />
        )}
        {answer && (
          <div className="mt-5 rounded-xl bg-white p-4 text-sm dark:bg-surface-900" role="status">
            <p className="font-semibold">
              {answer.given === null && q.kind !== 'slider' ? '⏰ Aika loppui!' : answer.grade === 'hit' ? '✅ Oikein!' : answer.grade === 'near' ? '🟨 Lähellä!' : answer.given === null ? '⏰ Aika loppui!' : '❌ Väärin'}
              <span className="ml-2 font-normal text-surface-500">+{answer.points} p</span>
            </p>
            <p className="mt-1 text-surface-700 dark:text-surface-200">{q.explain}</p>
            <p className="mt-1 text-xs text-surface-500">Lähde: {q.source}</p>
            <button type="button" onClick={next} autoFocus className="mt-4 w-full rounded-xl bg-brand-600 px-4 py-3 font-semibold text-white hover:bg-brand-700">
              {index < game.length - 1 ? 'Seuraava kysymys →' : 'Katso tulos'}
            </button>
          </div>
        )}
      </section>
      <aside className="order-1 lg:order-2" aria-label="Kysymyksen alue kartalla">
        <div className="relative h-36 overflow-hidden rounded-xl bg-surface-200 sm:h-56 lg:sticky lg:top-6 lg:h-[min(70vh,560px)] dark:bg-surface-800">
          <Suspense fallback={null}>
            <QuizMap points={mapPoints} shapes={shapes} theme={theme} correctTag={correctTag} />
          </Suspense>
          {mapHidden && (
            <div className="absolute inset-0 flex items-center justify-center bg-surface-200/80 p-4 text-center text-sm text-surface-600 dark:bg-surface-800/80 dark:text-surface-300">
              Kartta paljastuu, kun olet vastannut.
            </div>
          )}
        </div>
      </aside>
    </main>,
  );
};

export default QuizPage;
