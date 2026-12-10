// SAT vs ACT: the rules behind the comparison card (SatActComparisonCard)
// that puts a student's SAT and ACT scores on one scale with the 2018
// concordance (./sat-act-concordance.ts). Pure functions only; the
// loader is ./load-sat-act-scores.ts.
//
// Like with like: official scores are compared with official scores and
// practice tests with practice tests (practice scores are estimates).
// Each pairing shows the most recent score on each test, a total row
// (SAT Total ↔ ACT Composite) and two rougher section rows (Math ↔ Math,
// SAT Reading and Writing ↔ ACT English + Reading).
//
// The verdict ("the ACT is the stronger test") has to be earned: the two
// total scores must be close in time AND far enough apart to clear the
// concordance's own noise. In production the latest SAT and ACT scores
// of students with both were 44–120 days apart, so comparing the latest
// two would mostly measure growth over those months, not which test fits.

import { actToSat, concord, satToAct, SCALES, type ConcordanceMeasure, type ConcordanceTest, type ConcordedScore } from './sat-act-concordance.ts';

/** Two scores further apart than this are too far apart in time to call
 *  one test stronger. */
export const MAX_DAYS_APART = 45;
/** The smallest gap, on the ACT Composite scale, that earns a verdict. */
export const MIN_GAP_ACT_POINTS = 2;
/** The smallest gap, on the SAT Total scale, that earns a verdict (about
 *  two ACT points). Both gaps must clear, so the verdict reads the same
 *  whichever scale the card is drawn on. */
export const MIN_GAP_SAT_POINTS = 70;

export type ScoreKind = 'official' | 'practice';

/** One score report or practice test, normalized across the four
 *  sources. ACT `rw` is the English + Reading sum, set only when both
 *  sections have a score. */
export interface ScoreRecord {
  id: string;
  test: ConcordanceTest;
  kind: ScoreKind;
  /** Calendar day (yyyy-mm-dd): the test date, or the day a practice
   *  test was finished. */
  date: string;
  /** Actual completion time (starting time as fallback) for practice rows;
   *  kept separate from the calendar day used for display. */
  practiceAt?: string;
  /** "Official SAT", a practice test's or ACT form's name. */
  label: string;
  /** Official scores only: the student entered the row themselves
   *  (lib/practice/official-tests.ts isSelfReported). */
  selfReported?: boolean;
  /** SAT Total / ACT Composite; null for a section-only test. */
  total: number | null;
  math: number | null;
  rw: number | null;
  /** ACT only: the two scores behind `rw`. */
  rwParts?: { english: number; reading: number } | null;
  /** ACT only: each section on its own, for the score progress card
   *  (./score-progress.ts). Null where the section has no score. */
  actSections?: { english: number | null; reading: number | null; science: number | null };
}

export const MEASURES: readonly ConcordanceMeasure[] = ['total', 'math', 'rw'];

export const MEASURE_LABELS: Record<ConcordanceMeasure, Record<ConcordanceTest, string>> = {
  total: { sat: 'Total', act: 'Composite' },
  math: { sat: 'Math', act: 'Math' },
  rw: { sat: 'Reading & Writing', act: 'English + Reading' },
};

export const KIND_LABELS: Record<ScoreKind, string> = {
  official: 'Official scores',
  practice: 'Practice tests',
};

export function otherTest(test: ConcordanceTest): ConcordanceTest {
  return test === 'sat' ? 'act' : 'sat';
}

/** Whole days between two calendar days, either order. */
export function daysBetween(a: string, b: string): number {
  const ms = Math.abs(Date.parse(`${a.slice(0, 10)}T00:00:00Z`) - Date.parse(`${b.slice(0, 10)}T00:00:00Z`));
  return Math.round(ms / 86_400_000);
}

/** The card shows only for a student with a total on each test. */
export function hasBothTests(records: readonly ScoreRecord[]): boolean {
  return (['sat', 'act'] as const).every((test) => records.some((r) => r.test === test && r.total != null));
}

function latestWith(records: readonly ScoreRecord[], test: ConcordanceTest, kind: ScoreKind, measure: ConcordanceMeasure) {
  let best: ScoreRecord | null = null;
  for (const r of records) {
    if (r.test !== test || r.kind !== kind || r[measure] == null) continue;
    if (!best || r.date > best.date) best = r;
  }
  return best;
}

// ── Head to head ─────────────────────────────────────────────────────

export interface ComparisonSide {
  test: ConcordanceTest;
  record: ScoreRecord;
  native: number;
  /** On the other test's scale; null when the score is off the table. */
  equivalent: ConcordedScore | null;
}

export interface ComparisonRow {
  measure: ConcordanceMeasure;
  sat: ComparisonSide;
  act: ComparisonSide;
}

export type Verdict =
  | { kind: 'stronger'; test: ConcordanceTest; daysApart: number; gapAct: number; gapSat: number }
  | { kind: 'even'; daysApart: number; gapAct: number; gapSat: number }
  | { kind: 'too_far_apart'; daysApart: number }
  /** One of the two totals is below where the table starts. */
  | { kind: 'off_table'; test: ConcordanceTest };

export interface HeadToHead {
  kind: ScoreKind;
  /** Total first, then the section rows; only measures both tests have. */
  rows: ComparisonRow[];
  /** From the total row; null when one test has no total of this kind. */
  verdict: Verdict | null;
}

function side(record: ScoreRecord, measure: ConcordanceMeasure): ComparisonSide {
  const native = record[measure] as number;
  return { test: record.test, record, native, equivalent: concord(measure, record.test, native) };
}

/** The verdict for one SAT Total and one ACT Composite. */
export function verdictFor(sat: { total: number; date: string }, act: { total: number; date: string }): Verdict {
  const daysApart = daysBetween(sat.date, act.date);
  if (daysApart > MAX_DAYS_APART) return { kind: 'too_far_apart', daysApart };
  const satAsAct = satToAct('total', sat.total);
  if (!satAsAct) return { kind: 'off_table', test: 'sat' };
  const actAsSat = actToSat('total', act.total);
  if (!actAsSat) return { kind: 'off_table', test: 'act' };
  // Positive = the ACT score is the higher of the two.
  const gapAct = act.total - satAsAct.score;
  const gapSat = actAsSat.score - sat.total;
  const clears = Math.abs(gapAct) >= MIN_GAP_ACT_POINTS && Math.abs(gapSat) >= MIN_GAP_SAT_POINTS;
  if (clears && Math.sign(gapAct) === Math.sign(gapSat)) {
    return { kind: 'stronger', test: gapAct > 0 ? 'act' : 'sat', daysApart, gapAct, gapSat };
  }
  return { kind: 'even', daysApart, gapAct, gapSat };
}

/** One pairing per kind where both tests have a score of that kind:
 *  official first, then practice. */
export function buildHeadToHead(records: readonly ScoreRecord[]): HeadToHead[] {
  const out: HeadToHead[] = [];
  for (const kind of ['official', 'practice'] as const) {
    const rows: ComparisonRow[] = [];
    for (const measure of MEASURES) {
      const sat = latestWith(records, 'sat', kind, measure);
      const act = latestWith(records, 'act', kind, measure);
      if (sat && act) rows.push({ measure, sat: side(sat, measure), act: side(act, measure) });
    }
    if (rows.length === 0) continue;
    const total = rows.find((row) => row.measure === 'total');
    out.push({
      kind,
      rows,
      verdict: total
        ? verdictFor({ total: total.sat.native, date: total.sat.record.date }, { total: total.act.native, date: total.act.record.date })
        : null,
    });
  }
  return out;
}

// ── Wording ──────────────────────────────────────────────────────────

/** "SAT 1250", "ACT 28", "ACT E+R 57" — a native score with its test. */
export function scoreName(test: ConcordanceTest, measure: ConcordanceMeasure, score: number): string {
  if (measure === 'rw') return `${test === 'sat' ? 'SAT RW' : 'ACT E+R'} ${score}`;
  if (measure === 'math') return `${test.toUpperCase()} Math ${score}`;
  return `${test.toUpperCase()} ${score}`;
}

/** "ACT 28 ≈ SAT 1310 (1300–1320)": native first, then its equivalent. */
export function sideText(s: Pick<ComparisonSide, 'test' | 'native' | 'equivalent'>, measure: ConcordanceMeasure): string {
  const native = scoreName(s.test, measure, s.native);
  if (!s.equivalent) return `${native} (below the concordance table)`;
  const eq = scoreName(otherTest(s.test), measure, s.equivalent.score);
  const range = s.equivalent.range ? ` (${s.equivalent.range[0]}–${s.equivalent.range[1]})` : '';
  return `${native} ≈ ${eq}${range}`;
}

function dayWord(n: number): string {
  return n === 0 ? 'on the same day' : n === 1 ? '1 day apart' : `${n} days apart`;
}

/** The sentence under the total row, phrased on the card's scale (the
 *  other test's score is the one converted). Pronoun-free: students and
 *  tutors read the same words. */
export function verdictSentence(verdict: Verdict, totals: { sat: number; act: number }, scale: ConcordanceTest): string {
  const other = otherTest(scale);
  const name = (test: ConcordanceTest) => scoreName(test, 'total', totals[test]);
  switch (verdict.kind) {
    case 'too_far_apart':
      return `The latest SAT and ACT were taken ${verdict.daysApart} days apart, too far apart to compare fairly. `
        + `Scores move over that much practice, so the gap would mostly measure growth, not which test fits better. `
        + `A verdict needs the two within ${MAX_DAYS_APART} days of each other.`;
    case 'off_table': {
      const floor = verdict.test === 'sat' ? 'SAT 590' : 'ACT 9';
      return `${name(verdict.test)} is below where the concordance table starts (${floor}), so there is no match on the other test to compare.`;
    }
    case 'stronger': {
      const converted = concord('total', other, totals[other])!.score;
      // Both gaps clear their minimum (70 / 2), so always plural.
      const gap = Math.abs(scale === 'sat' ? verdict.gapSat : verdict.gapAct);
      const direction = verdict.test === other ? 'above' : 'below';
      return `Taken ${dayWord(verdict.daysApart)}, the ${name(other)} matches ${scoreName(scale, 'total', converted)}, `
        + `${gap} points ${direction} the ${name(scale)}. On these two tests the ${verdict.test.toUpperCase()} is the stronger test.`;
    }
    case 'even': {
      const converted = concord('total', other, totals[other])!.score;
      return `Taken ${dayWord(verdict.daysApart)}, the ${name(scale)} and ${name(other)} `
        + `(about ${scoreName(scale, 'total', converted)}) are about even, too close to call with the concordance.`;
    }
  }
}

// ── Timeline ─────────────────────────────────────────────────────────

export interface TimelinePoint {
  id: string;
  test: ConcordanceTest;
  kind: ScoreKind;
  date: string;
  label: string;
  native: number;
  /** On the timeline's scale: the native score, or the converted one.
   *  Null when a converted score is off the table (not drawn). */
  value: number | null;
  converted: boolean;
  range: readonly [number, number] | null;
}

/** Every total on both tests, oldest first, on one scale. */
export function buildTimeline(records: readonly ScoreRecord[], scale: ConcordanceTest): TimelinePoint[] {
  return records
    .filter((r) => r.total != null)
    .map((r) => {
      const native = r.total as number;
      const converted = r.test !== scale;
      const eq = converted ? concord('total', r.test, native) : null;
      return {
        id: r.id,
        test: r.test,
        kind: r.kind,
        date: r.date,
        label: r.label,
        native,
        value: converted ? (eq?.score ?? null) : native,
        converted,
        range: eq?.range ?? null,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.test.localeCompare(b.test));
}

/** A y-axis for the timeline: padded around the data, snapped to clean
 *  ticks, kept inside the scale. */
export function timelineAxis(values: readonly number[], scale: ConcordanceTest): { min: number; max: number; ticks: number[] } {
  const { min: floor, max: ceil } = SCALES.total[scale];
  const tick = scale === 'sat' ? 100 : 2;
  const pad = scale === 'sat' ? 40 : 1;
  if (values.length === 0) return { min: floor, max: ceil, ticks: [floor, ceil] };
  let min = Math.max(floor, Math.floor((Math.min(...values) - pad) / tick) * tick);
  let max = Math.min(ceil, Math.ceil((Math.max(...values) + pad) / tick) * tick);
  // At least two ticks of room so a flat history isn't a line on the edge.
  while (max - min < 2 * tick && (min > floor || max < ceil)) {
    if (max < ceil) max = Math.min(ceil, max + tick);
    else min = Math.max(floor, min - tick);
  }
  // The finest tick step that keeps the axis to 7 labels.
  const steps = scale === 'sat' ? [100, 200] : [2, 5];
  const step = steps.find((st) => Math.floor(max / st) - Math.ceil(min / st) + 1 <= 7) ?? steps[steps.length - 1];
  const ticks: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max; v += step) ticks.push(v);
  return { min, max, ticks };
}
