// Score progress: the rules behind the Performance Overview's score
// card (./ScoreProgressCard.tsx). Pure functions only; the rows come
// from ./load-sat-act-scores.ts (every official score and completed
// practice test the student has, SAT and ACT).
//
// One test at a time (the sidebar's SAT/ACT choice). Official scores
// lead, practice tests follow and are always labeled as practice: a
// practice test is an estimate, an official sitting is the score a
// college sees. The two are never joined into one series or one
// change figure.
//
//   best sitting  the highest official total from a single test date
//   superscore    official only: SAT = best Reading and Writing + best
//                 Math; ACT = the rounded average of the best English,
//                 Math and Reading (the enhanced ACT's composite rule,
//                 lib/practice/act-official-scores.ts). Shown once there
//                 are two or more official sittings; with one it is the
//                 same as the best sitting.
//   practice      the latest practice test with a total, and the change
//                 from the first one to the latest.
//
// Self-reported official scores count here like any other: this is the
// student's own record (the tutor-impact numbers in ./superscore.js
// leave them out on purpose).

import { officialScoreBasis } from './dashboard-score.ts';
import type { ConcordanceTest } from './sat-act-concordance.ts';
import type { ScoreKind, ScoreRecord } from './sat-act-comparison.ts';

export type SectionKey = 'rw' | 'math' | 'english' | 'reading' | 'science';

export interface SectionDef {
  key: SectionKey;
  label: string;
  /** Column header and compact parts text. */
  short: string;
  min: number;
  max: number;
}

export const TOTAL_SCALE: Record<ConcordanceTest, { min: number; max: number; label: string }> = {
  sat: { min: 400, max: 1600, label: 'Total' },
  act: { min: 1, max: 36, label: 'Composite' },
};

export const PROGRESS_SECTIONS: Record<ConcordanceTest, readonly SectionDef[]> = {
  sat: [
    { key: 'rw', label: 'Reading and Writing', short: 'RW', min: 200, max: 800 },
    { key: 'math', label: 'Math', short: 'Math', min: 200, max: 800 },
  ],
  act: [
    { key: 'english', label: 'English', short: 'English', min: 1, max: 36 },
    { key: 'math', label: 'Math', short: 'Math', min: 1, max: 36 },
    { key: 'reading', label: 'Reading', short: 'Reading', min: 1, max: 36 },
    { key: 'science', label: 'Science', short: 'Science', min: 1, max: 36 },
  ],
};

export interface ProgressRow {
  id: string;
  kind: ScoreKind;
  /** Calendar day, yyyy-mm-dd. */
  date: string;
  practiceAt?: string;
  label: string;
  selfReported: boolean;
  total: number | null;
  sections: Partial<Record<SectionKey, number | null>>;
  /** Total minus the previous total of the same kind; null for the
   *  first one, or when either has no total. */
  change: number | null;
}

export interface Superscore {
  total: number;
  /** Each section's best, and the day it came from. */
  parts: Array<{ key: SectionKey; short: string; score: number; date: string }>;
  sittings: number;
}

export interface ScoreProgress {
  test: ConcordanceTest;
  /** Newest first. */
  rows: ProgressRow[];
  officialCount: number;
  practiceCount: number;
  bestSitting: ProgressRow | null;
  superscore: Superscore | null;
  latestPractice: ProgressRow | null;
  firstPractice: ProgressRow | null;
  /** Latest practice total minus the first; null with fewer than two. */
  practiceGain: number | null;
  target: number | null;
  /** Points from the displayed superscore (or best official sitting if
   *  there is no superscore) to the target; 0 once reached. */
  toGo: number | null;
  /** Sections that have a score in at least one row. */
  sections: SectionDef[];
}

function sectionsOf(r: ScoreRecord): Partial<Record<SectionKey, number | null>> {
  if (r.test === 'sat') return { rw: r.rw, math: r.math };
  const act = r.actSections;
  return {
    english: act?.english ?? r.rwParts?.english ?? null,
    math: r.math,
    reading: act?.reading ?? r.rwParts?.reading ?? null,
    science: act?.science ?? null,
  };
}

function practiceTime(r: ProgressRow): number {
  const timestamp = r.practiceAt ? Date.parse(r.practiceAt) : NaN;
  return Number.isFinite(timestamp) ? timestamp : Date.parse(r.date);
}

/** Oldest first; within a day use real practice times, then date-only official scores. */
function chronological(a: ProgressRow, b: ProgressRow): number {
  return a.date.localeCompare(b.date)
    || (a.kind !== b.kind ? (a.kind === 'official' ? 1 : -1) : 0)
    || (a.kind === 'practice' ? practiceTime(a) - practiceTime(b) : 0)
    || a.id.localeCompare(b.id);
}

function isScore(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

export function computeSuperscore(test: ConcordanceTest, official: readonly ProgressRow[]): Superscore | null {
  if (official.length < 2) return null;
  const keys: SectionKey[] = test === 'sat' ? ['rw', 'math'] : ['english', 'math', 'reading'];
  const parts: Superscore['parts'] = [];
  for (const key of keys) {
    let best: { score: number; date: string } | null = null;
    for (const r of official) {
      const v = r.sections[key];
      if (isScore(v) && (!best || v > best.score)) best = { score: v, date: r.date };
    }
    if (!best) return null;
    const def = PROGRESS_SECTIONS[test].find((d) => d.key === key) as SectionDef;
    parts.push({ key, short: def.short, ...best });
  }
  const sum = parts.reduce((n, p) => n + p.score, 0);
  // ACT rounds halves up; Math.round does too for positive numbers.
  const total = test === 'sat' ? sum : Math.round(sum / parts.length);
  return { total, parts, sittings: official.length };
}

export function buildScoreProgress(
  records: readonly ScoreRecord[],
  test: ConcordanceTest,
  target?: number | null,
): ScoreProgress {
  const rows: ProgressRow[] = records
    .filter((r) => r.test === test)
    .map((r) => ({
      id: r.id,
      kind: r.kind,
      date: r.date.slice(0, 10),
      practiceAt: r.practiceAt,
      label: r.label,
      selfReported: Boolean(r.selfReported),
      total: isScore(r.total) ? r.total : null,
      sections: sectionsOf(r),
      change: null,
    }))
    .sort(chronological);

  // Change vs the previous total of the same kind.
  const lastTotal: Partial<Record<ScoreKind, number>> = {};
  for (const r of rows) {
    if (r.total == null) continue;
    const prev = lastTotal[r.kind];
    r.change = prev == null ? null : r.total - prev;
    lastTotal[r.kind] = r.total;
  }

  const official = rows.filter((r) => r.kind === 'official');
  const practice = rows.filter((r) => r.kind === 'practice');
  const practiceTotals = practice.filter((r) => r.total != null);

  const bestSitting = official
    .filter((r) => r.total != null)
    .reduce<ProgressRow | null>((best, r) => (!best || (r.total as number) > (best.total as number) ? r : best), null);
  const superscore = computeSuperscore(test, official);
  const firstPractice = practiceTotals[0] ?? null;
  const latestPractice = practiceTotals[practiceTotals.length - 1] ?? null;
  const goal = isScore(target) && target > 0 ? target : null;
  const officialBasis = officialScoreBasis(superscore?.total, bestSitting?.total);

  return {
    test,
    rows: [...rows].reverse(),
    officialCount: official.length,
    practiceCount: practice.length,
    bestSitting,
    superscore,
    latestPractice,
    firstPractice,
    practiceGain: practiceTotals.length >= 2 && firstPractice && latestPractice
      ? (latestPractice.total as number) - (firstPractice.total as number)
      : null,
    target: goal,
    toGo: goal != null && officialBasis != null ? Math.max(0, goal - officialBasis) : null,
    sections: PROGRESS_SECTIONS[test].filter((d) => rows.some((r) => isScore(r.sections[d.key]))),
  };
}

/** "+40", "−20", "±0". */
export function signed(n: number): string {
  if (n > 0) return `+${n}`;
  if (n < 0) return `−${Math.abs(n)}`;
  return '±0';
}

/** A y-axis padded around the values, snapped to clean ticks, kept
 *  inside the scale, at most 6 labels. */
export function progressAxis(
  values: readonly number[],
  scale: { min: number; max: number },
): { min: number; max: number; ticks: number[] } {
  const wide = scale.max - scale.min > 100;
  const steps = wide ? [50, 100, 200] : [1, 2, 5];
  const pad = wide ? 30 : 1;
  if (values.length === 0) return { min: scale.min, max: scale.max, ticks: [scale.min, scale.max] };
  const lo = Math.min(...values) - pad;
  const hi = Math.max(...values) + pad;
  const base = steps[1];
  let min = Math.max(scale.min, Math.floor(lo / base) * base);
  let max = Math.min(scale.max, Math.ceil(hi / base) * base);
  // At least two ticks of room so a flat history isn't drawn on the edge.
  while (max - min < 2 * base && (min > scale.min || max < scale.max)) {
    if (max < scale.max) max = Math.min(scale.max, max + base);
    else min = Math.max(scale.min, min - base);
  }
  const step = steps.find((st) => Math.floor(max / st) - Math.ceil(min / st) + 1 <= 6) ?? steps[steps.length - 1];
  const ticks: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max; v += step) ticks.push(v);
  return { min, max, ticks };
}
