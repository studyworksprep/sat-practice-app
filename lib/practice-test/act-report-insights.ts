// Pure builders behind the ACT score report's per-section insights
// (lib/practice-test/ActSectionInsights.tsx): how the section's time
// compares with standard time, accuracy by difficulty level, the raw
// score each next scaled point needs, and the student's score trend
// across their other ACT practice tests. No I/O — the loaders feed
// these (load-act-test-results.ts, load-act-report-insights.ts).

import type { ActSection } from '../practice/act-taxonomy.ts';
import { sectionTimeLimitMs, type ActFormat, type PlanSection } from '../practice/act-test-plan.ts';
import type { ActReportItem } from './act-report.ts';

// ── Timing ───────────────────────────────────────────────────────────

export interface ActSectionTiming {
  /** Wall-clock time from the section's start to its submit, capped
   *  at the section's limit (an auto-submit can land a beat late). */
  usedMs: number | null;
  /** The clock the student ran against, extended time included; null
   *  for an untimed section. */
  limitMs: number | null;
  /** The same section at standard time. */
  standardMs: number;
  multiplier: number;
}

type TimingEntry = Pick<PlanSection, 'section' | 'question_count' | 'time_limit_ms' | 'started_at' | 'finished_at'>;

export function sectionTiming(entry: TimingEntry, format: ActFormat, multiplier: number, sourceTest?: string): ActSectionTiming {
  const limitMs = entry.time_limit_ms > 0 ? entry.time_limit_ms : null;
  const started = entry.started_at ? Date.parse(entry.started_at) : Number.NaN;
  const finished = entry.finished_at ? Date.parse(entry.finished_at) : Number.NaN;
  let usedMs = Number.isFinite(started) && Number.isFinite(finished) ? Math.max(0, finished - started) : null;
  if (usedMs != null && limitMs != null) usedMs = Math.min(usedMs, limitMs);
  return {
    usedMs,
    limitMs,
    standardMs: sectionTimeLimitMs(format, entry.section, entry.question_count, 1, sourceTest),
    multiplier: limitMs == null ? 1 : multiplier,
  };
}

/** Whether an extended-time or untimed section still fit in standard
 *  time — the question a tutor asks before comparing it with a
 *  standard-time score. Null for standard-time sections. */
export function fitsStandardTime(timing: ActSectionTiming): boolean | null {
  const extended = timing.limitMs == null || timing.multiplier > 1;
  if (!extended || timing.usedMs == null) return null;
  return timing.usedMs <= timing.standardMs;
}

/** Mean recorded time on correct vs. incorrect answers (unanswered
 *  questions and questions with no recorded time are left out). */
export function averageTimes(items: readonly ActReportItem[]) {
  const mean = (list: ActReportItem[]) => list.length
    ? Math.round(list.reduce((sum, item) => sum + item.timeMs, 0) / list.length)
    : null;
  const timed = items.filter((item) => item.timeMs > 0);
  return {
    correctMs: mean(timed.filter((item) => item.result === 'correct')),
    incorrectMs: mean(timed.filter((item) => item.result === 'incorrect')),
  };
}

// ── Difficulty ───────────────────────────────────────────────────────

export interface ActDifficultyBand {
  level: number;
  correct: number;
  total: number;
  /** First and last question number at this level (ACT orders each
   *  section roughly easy → hard, so the levels read as runs). */
  firstPosition: number;
  lastPosition: number;
}

/** Accuracy per difficulty level. Empty when fewer than two levels are
 *  known — a single bucket says nothing about where points were lost. */
export function difficultyBands(items: readonly ActReportItem[]): ActDifficultyBand[] {
  const bands = new Map<number, ActDifficultyBand>();
  for (const item of items) {
    if (item.difficulty == null) continue;
    const band = bands.get(item.difficulty) ?? {
      level: item.difficulty, correct: 0, total: 0,
      firstPosition: item.position, lastPosition: item.position,
    };
    band.total += 1;
    if (item.result === 'correct') band.correct += 1;
    band.firstPosition = Math.min(band.firstPosition, item.position);
    band.lastPosition = Math.max(band.lastPosition, item.position);
    bands.set(item.difficulty, band);
  }
  const out = [...bands.values()].sort((a, b) => a.level - b.level);
  return out.length >= 2 ? out : [];
}

// ── Next scaled points ───────────────────────────────────────────────

export interface ActConversionRow { raw: number; scaled: number }

export interface ActScoreStep {
  raw: number;
  scaled: number;
  /** Additional correct answers needed. */
  more: number;
}

/** The next distinct scaled scores above this one and the raw score
 *  each needs, read off the form's conversion table. Null without a
 *  table or a scaled score; an empty list means the score is the top
 *  of the table. */
export function nextScoreSteps(
  table: readonly ActConversionRow[],
  raw: number,
  scaled: number | null,
  limit = 3,
): ActScoreStep[] | null {
  if (scaled == null || table.length === 0) return null;
  const steps: ActScoreStep[] = [];
  let last = scaled;
  for (const row of [...table].sort((a, b) => a.raw - b.raw)) {
    if (row.raw <= raw || row.scaled <= last) continue;
    steps.push({ raw: row.raw, scaled: row.scaled, more: row.raw - raw });
    last = row.scaled;
    if (steps.length >= limit) break;
  }
  return steps;
}

// ── Score trend ──────────────────────────────────────────────────────

export type ActScoreKey = ActSection | 'composite';

export interface ActHistoryAttempt {
  id: string;
  formName: string;
  finishedAt: string | null;
  timeMultiplier: number;
  untimed: boolean;
  scores: Partial<Record<ActScoreKey, number | null>>;
}

export interface ActScorePoint {
  attemptId: string;
  formName: string;
  finishedAt: string | null;
  score: number;
  timeMultiplier: number;
  untimed: boolean;
  current: boolean;
}

export interface ActScoreTrend {
  /** Oldest first, ending with this attempt. Later attempts are left
   *  out so an old report reads the same as it did the day it was taken. */
  points: ActScorePoint[];
  previous: ActScorePoint | null;
  delta: number | null;
  best: number;
  /** This score is the highest on record (ties included). */
  isBest: boolean;
  /** The points mix standard, extended, or untimed attempts. */
  mixedTiming: boolean;
}

export function scoreTrend(
  history: readonly ActHistoryAttempt[],
  key: ActScoreKey,
  currentId: string,
): ActScoreTrend | null {
  const current = history.find((attempt) => attempt.id === currentId);
  const currentScore = current?.scores[key];
  if (!current || typeof currentScore !== 'number') return null;
  const cutoff = current.finishedAt ? Date.parse(current.finishedAt) : Number.POSITIVE_INFINITY;
  const points: ActScorePoint[] = history
    .filter((attempt) => {
      if (attempt.id === currentId) return true;
      if (typeof attempt.scores[key] !== 'number' || !attempt.finishedAt) return false;
      return Date.parse(attempt.finishedAt) <= cutoff;
    })
    .sort((a, b) => (a.finishedAt ?? '￿').localeCompare(b.finishedAt ?? '￿'))
    .map((attempt) => ({
      attemptId: attempt.id,
      formName: attempt.formName,
      finishedAt: attempt.finishedAt,
      score: attempt.scores[key] as number,
      timeMultiplier: attempt.timeMultiplier,
      untimed: attempt.untimed,
      current: attempt.id === currentId,
    }));
  const index = points.findIndex((point) => point.current);
  const previous = index > 0 ? points[index - 1] : null;
  const best = Math.max(...points.map((point) => point.score));
  return {
    points,
    previous,
    delta: previous ? currentScore - previous.score : null,
    best,
    isBest: currentScore >= best,
    mixedTiming: new Set(points.map(timingKey)).size > 1,
  };
}

/** "1.5× time", "Untimed", or null for standard time. */
export function timingLabel(point: { timeMultiplier: number; untimed: boolean }): string | null {
  if (point.untimed) return 'Untimed';
  return point.timeMultiplier > 1 ? `${point.timeMultiplier}× time` : null;
}

function timingKey(point: { timeMultiplier: number; untimed: boolean }): string {
  return point.untimed ? 'untimed' : String(point.timeMultiplier);
}
