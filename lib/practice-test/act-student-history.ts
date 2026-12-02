// Pure builders behind the tutor's ACT view of a student's Tests &
// scores tab: per-section and composite score summaries (with trends),
// the superscore, a category-by-test grid, and which forms and
// sections the student has taken. No I/O — the loader is
// app/(tutor)/tutor/students/[studentId]/load-act-tests.ts.

import { ACT_SECTIONS, sectionLabel, type ActSection } from '../practice/act-taxonomy.ts';
import { ACT_FORMAT_SPECS } from '../practice/act-test-plan.ts';
import { compareActForms } from '../practice/act-form-names.ts';
import { scoreTrend, type ActHistoryAttempt, type ActScoreKey, type ActScoreTrend } from './act-report-insights.ts';
import type { ActReportCategory, ActReportMetric } from './act-report.ts';

/** A completed attempt as the history builders read it. */
export type ActStudentAttempt = ActHistoryAttempt & { sourceTest: string };

// ── Score summaries ──────────────────────────────────────────────────

export interface ActScoreSummary {
  key: ActScoreKey;
  label: string;
  latest: number;
  latestFormName: string;
  latestFinishedAt: string | null;
  best: number;
  first: number;
  count: number;
  /** Ends at the latest attempt with this score. */
  trend: ActScoreTrend | null;
}

function summarize(history: readonly ActHistoryAttempt[], key: ActScoreKey, label: string): ActScoreSummary | null {
  const scored = history
    .filter((attempt) => typeof attempt.scores[key] === 'number' && attempt.finishedAt)
    .sort((a, b) => (a.finishedAt ?? '').localeCompare(b.finishedAt ?? ''));
  if (scored.length === 0) return null;
  const scores = scored.map((attempt) => attempt.scores[key] as number);
  const latest = scored[scored.length - 1];
  return {
    key,
    label,
    latest: scores[scores.length - 1],
    latestFormName: latest.formName,
    latestFinishedAt: latest.finishedAt,
    best: Math.max(...scores),
    first: scores[0],
    count: scored.length,
    trend: scoreTrend(history, key, latest.id),
  };
}

/** One summary per section the student has a scaled score in (test
 *  order), plus the composite when any attempt has one. */
export function summarizeActScores(history: readonly ActHistoryAttempt[]) {
  return {
    sections: ACT_SECTIONS
      .map((section) => summarize(history, section, sectionLabel(section)))
      .filter((entry): entry is ActScoreSummary => entry != null),
    composite: summarize(history, 'composite', 'Composite'),
  };
}

export interface ActSuperscore {
  score: number;
  parts: Array<{ section: ActSection; score: number; formName: string }>;
}

/** ACT's superscore on the current (enhanced) rule: the rounded average
 *  of the best English, Math and Reading scores, whichever tests they
 *  came from. Null until all three have a score. */
export function actSuperscore(history: readonly ActHistoryAttempt[]): ActSuperscore | null {
  const parts: ActSuperscore['parts'] = [];
  for (const section of ACT_FORMAT_SPECS.enhanced.compositeSections) {
    let best: { score: number; formName: string } | null = null;
    for (const attempt of history) {
      const score = attempt.scores[section];
      if (typeof score === 'number' && (!best || score > best.score)) best = { score, formName: attempt.formName };
    }
    if (!best) return null;
    parts.push({ section, ...best });
  }
  return {
    score: Math.round(parts.reduce((sum, part) => sum + part.score, 0) / parts.length),
    parts,
  };
}

// ── Category grid ────────────────────────────────────────────────────

/** One section of one completed attempt, broken down by category. */
export interface ActAttemptSectionBreakdown {
  attemptId: string;
  formName: string;
  finishedAt: string | null;
  timeMultiplier: number;
  untimed: boolean;
  section: ActSection;
  categories: ActReportCategory[];
  modeling: ActReportMetric | null;
}

export interface ActGridColumn {
  attemptId: string;
  formName: string;
  finishedAt: string | null;
  timeMultiplier: number;
  untimed: boolean;
}

export interface ActGridRow {
  name: string;
  /** The parent category when the row is a Math subcategory. */
  parent: string | null;
  /** Drawn apart: Modeling overlaps the other rows. */
  overlapping: boolean;
  cells: Array<ActReportMetric | null>;
  total: { correct: number; total: number };
}

export interface ActCategoryGrid {
  section: ActSection;
  label: string;
  columns: ActGridColumn[];
  rows: ActGridRow[];
}

// ACT's own order for the Math subcategories.
const MATH_SUBCATEGORY_ORDER = ['Number & Quantity', 'Algebra', 'Functions', 'Geometry', 'Statistics & Probability'];

type RowKey = { name: string; parent: string | null; overlapping: boolean };

/** Rows a section breakdown contributes: each category, a category's
 *  Math subcategories right under it (plus an "other" row for questions
 *  the import left unclassified), and Modeling last. */
function rowsOf(breakdown: ActAttemptSectionBreakdown): Array<RowKey & { metric: ActReportMetric }> {
  const out: Array<RowKey & { metric: ActReportMetric }> = [];
  for (const category of breakdown.categories) {
    const subs = category.subcategories ?? [];
    out.push({
      name: category.name, parent: null, overlapping: false,
      metric: { name: category.name, correct: category.correct, total: category.total },
    });
    if (subs.length === 0) continue;
    for (const sub of subs) out.push({ name: sub.name, parent: category.name, overlapping: false, metric: sub });
    const subTotal = subs.reduce((sum, sub) => sum + sub.total, 0);
    if (category.total > subTotal) {
      const subCorrect = subs.reduce((sum, sub) => sum + sub.correct, 0);
      out.push({
        name: `${category.name} (other)`, parent: category.name, overlapping: false,
        metric: { name: `${category.name} (other)`, total: category.total - subTotal, correct: category.correct - subCorrect },
      });
    }
  }
  if (breakdown.modeling) out.push({ name: 'Modeling', parent: null, overlapping: true, metric: breakdown.modeling });
  return out;
}

/** Categories alphabetically, each followed by its subcategories in
 *  ACT order, Modeling last. */
function rowRank(row: RowKey): [number, string, number, number, string] {
  if (row.overlapping) return [1, row.name, 0, 0, row.name];
  if (row.parent == null) return [0, row.name, 0, 0, row.name];
  const index = MATH_SUBCATEGORY_ORDER.indexOf(row.name);
  return [0, row.parent, 1, index < 0 ? MATH_SUBCATEGORY_ORDER.length : index, row.name];
}

/** One grid per section: rows are categories, columns the latest
 *  `maxColumns` tests that included the section (oldest first). */
export function buildCategoryGrids(
  breakdowns: readonly ActAttemptSectionBreakdown[],
  maxColumns = 6,
): ActCategoryGrid[] {
  const grids: ActCategoryGrid[] = [];
  for (const section of ACT_SECTIONS) {
    const columns = breakdowns
      .filter((entry) => entry.section === section)
      .sort((a, b) => (a.finishedAt ?? '').localeCompare(b.finishedAt ?? ''))
      .slice(-maxColumns);
    if (columns.length === 0) continue;
    const rows = new Map<string, ActGridRow & RowKey>();
    columns.forEach((column, index) => {
      for (const { metric, ...key } of rowsOf(column)) {
        const id = `${key.parent ?? ''}\u0000${key.name}`;
        const row = rows.get(id) ?? { ...key, cells: columns.map(() => null), total: { correct: 0, total: 0 } };
        row.cells[index] = { name: metric.name, correct: metric.correct, total: metric.total };
        row.total.correct += metric.correct;
        row.total.total += metric.total;
        rows.set(id, row);
      }
    });
    grids.push({
      section,
      label: sectionLabel(section),
      columns: columns.map(({ attemptId, formName, finishedAt, timeMultiplier, untimed }) =>
        ({ attemptId, formName, finishedAt, timeMultiplier, untimed })),
      rows: [...rows.values()].sort((a, b) => {
        const [ra, rb] = [rowRank(a), rowRank(b)];
        return ra[0] - rb[0] || ra[1].localeCompare(rb[1]) || ra[2] - rb[2] || ra[3] - rb[3] || ra[4].localeCompare(rb[4]);
      }),
    });
  }
  return grids;
}

// ── Form coverage ────────────────────────────────────────────────────

export interface ActFormCoverage {
  sourceTest: string;
  name: string;
  kind: 'released' | 'practice' | null;
  sections: Array<{
    section: ActSection;
    /** Latest scaled score on this form and section; null if not taken. */
    score: number | null;
    taken: boolean;
  }>;
  taken: boolean;
}

/** Every form with live questions, the sections it has, and which of
 *  them the student has completed, in catalog order. */
export function buildFormCoverage(
  questions: ReadonlyArray<{ source_test: string | null; section: string }>,
  forms: ReadonlyArray<{ source_test: string; kind?: string | null }>,
  attempts: readonly ActStudentAttempt[],
  nameOf: (sourceTest: string) => string,
): ActFormCoverage[] {
  const sectionsByForm = new Map<string, Set<ActSection>>();
  for (const question of questions) {
    if (!question.source_test || !(ACT_SECTIONS as readonly string[]).includes(question.section)) continue;
    const set = sectionsByForm.get(question.source_test) ?? new Set<ActSection>();
    set.add(question.section as ActSection);
    sectionsByForm.set(question.source_test, set);
  }
  const kindByForm = new Map(forms.map((form) => [form.source_test, form.kind]));
  const latest = new Map<string, number>();
  for (const attempt of [...attempts].sort((a, b) => (a.finishedAt ?? '').localeCompare(b.finishedAt ?? ''))) {
    for (const section of ACT_SECTIONS) {
      const score = attempt.scores[section];
      if (typeof score === 'number') latest.set(`${attempt.sourceTest}\u0000${section}`, score);
    }
  }
  const out = [...sectionsByForm.entries()].map(([sourceTest, available]): ActFormCoverage => {
    const sections = ACT_SECTIONS.filter((section) => available.has(section)).map((section) => {
      const score = latest.get(`${sourceTest}\u0000${section}`) ?? null;
      return { section, score, taken: score != null };
    });
    const kind = kindByForm.get(sourceTest);
    return {
      sourceTest,
      name: nameOf(sourceTest),
      kind: kind === 'released' || kind === 'practice' ? kind : null,
      sections,
      taken: sections.some((section) => section.taken),
    };
  });
  return out.sort((a, b) => compareActForms(a.sourceTest, b.sourceTest));
}
