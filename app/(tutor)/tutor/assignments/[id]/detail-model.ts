// View model for /tutor/assignments/[id]. page.js loads and derives
// everything; SingleAssignmentView / GroupAssignmentView only render.
//
// The page is built around one student's copy of an assignment (most
// assignments have exactly one student). A group assignment is the same
// thing per student, plus the cohort layer: the Group report and the
// cohort columns on the questions list.

import type { LessonRollupRow } from './LessonProgressSections';
import type { TestProgress } from '@/lib/tutor/assignment-tests';
import type { ReviewState } from '@/lib/tutor/assignment-review-state';

export type DetailKind = 'questions' | 'lesson' | 'other';

export interface DetailStudent {
  id: string;
  name: string;
  email: string | null;
  /** profiles.role: students get the Reviewed box, trainees don't. */
  role: string | null;
  profileHref: string;
  completedAt: string | null;
  reviewedAt: string | null;
  /** Question-like: first attempts in the assignment window. */
  done: number;
  correct: number;
  lesson: {
    completedBlocks: number;
    totalBlocks: number;
    historical: boolean;
    completedAt: string | null;
    answered: number;
    tracked: number;
    firstTryCorrect: number;
  } | null;
  reportSessionId: string | null;
  test: TestProgress | null;
}

export interface DetailQuestion {
  id: string;
  code: string;
  domain: string | null;
  skill: string | null;
  band: number | null;
  /** Students who answered it / got it right on the first try. */
  done: number;
  correct: number;
}

export interface DetailPerson {
  id: string;
  name: string;
  email?: string | null;
  role: 'student' | 'trainee';
}

export interface DetailModel {
  assignment: {
    id: string;
    title: string;
    type: string;
    description: string | null;
    dueDate: string | null;
    archivedAt: string | null;
    createdAt: string | null;
    teacherName: string | null;
    /** ACT practice test: which sections were assigned. */
    scopeLabel: string | null;
  };
  kind: DetailKind;
  isAct: boolean;
  isOverdue: boolean;
  /** Days until the due date (negative once past); null without one. */
  dueInDays: number | null;
  students: DetailStudent[];
  questions: DetailQuestion[];
  totalLessonBlocks: number;
  lessonEditionCount: number;
  lessonRollup: LessonRollupRow[];
  canDelete: boolean;
  eligible: DetailPerson[];
  reassignEligible: DetailPerson[];
  /** Single-student pages: the Reviewed box's state (with reviewer). */
  singleReview: ReviewState | null;
}

export function pct(num: number, den: number): number | null {
  return den > 0 ? Math.round((num / den) * 100) : null;
}

export type Palette = 'navy' | 'violet' | 'success' | 'danger' | 'amber' | 'gold' | 'cyan' | 'slate';

/** Accuracy color: the same 80 / 50 cut points the reports use. */
export function accuracyPalette(p: number | null): Palette {
  if (p == null) return 'slate';
  if (p >= 80) return 'success';
  if (p >= 50) return 'amber';
  return 'danger';
}

export function isTrainee(stu: DetailStudent): boolean {
  return ['teacher', 'manager', 'admin'].includes(stu.role ?? '');
}

/** Where a student's work on this assignment stands. */
export type StudentState = 'completed' | 'in_progress' | 'not_started' | 'overdue';

export function studentState(stu: DetailStudent, model: DetailModel): StudentState {
  if (stu.completedAt) return 'completed';
  if (model.isOverdue && !stu.reviewedAt) return 'overdue';
  const started = stu.done > 0
    || (stu.lesson?.completedBlocks ?? 0) > 0
    || (stu.lesson?.answered ?? 0) > 0
    || stu.test?.started
    || Boolean(stu.reportSessionId);
  return started ? 'in_progress' : 'not_started';
}

/** Progress through the work, 0–100; null when there is nothing to count. */
export function studentProgress(stu: DetailStudent, model: DetailModel): { done: number; total: number; pct: number | null } {
  if (model.kind === 'lesson') {
    const done = stu.lesson?.completedBlocks ?? 0;
    const total = stu.lesson?.totalBlocks ?? model.totalLessonBlocks;
    return { done, total, pct: stu.completedAt ? 100 : pct(done, total) };
  }
  if (model.kind === 'questions') {
    return { done: stu.done, total: model.questions.length, pct: pct(stu.done, model.questions.length) };
  }
  return { done: stu.completedAt ? 1 : 0, total: 1, pct: stu.completedAt ? 100 : 0 };
}

/** Question accuracy, or first-try accuracy on lesson checks. */
export function studentAccuracy(stu: DetailStudent, model: DetailModel): { num: number; den: number; pct: number | null } {
  if (model.kind === 'lesson') {
    const num = stu.lesson?.firstTryCorrect ?? 0;
    const den = stu.lesson?.tracked ?? 0;
    return { num, den, pct: pct(num, den) };
  }
  return { num: stu.correct, den: stu.done, pct: pct(stu.correct, stu.done) };
}

/** Untouched copies can be deleted; anything with work on it can't. */
export function isUntouched(stu: DetailStudent): boolean {
  return !stu.completedAt && stu.done === 0 && !stu.reportSessionId && !stu.test?.started
    && !stu.lesson?.completedBlocks && !stu.lesson?.answered && !stu.lesson?.completedAt;
}

/** The per-student page: the report, or the questions before any answers. */
export function studentReportHref(stu: DetailStudent, model: DetailModel): string | null {
  if (model.kind === 'other') return stu.test?.reportHref ?? null;
  return `/tutor/assignments/${model.assignment.id}/students/${stu.id}`;
}

export function reportLabel(stu: DetailStudent, model: DetailModel): string {
  if (model.kind === 'questions' && !stu.completedAt && stu.done === 0) return 'Open questions';
  if (model.kind === 'lesson' && !stu.completedAt && !stu.lesson?.completedBlocks) return 'Open lesson report';
  return 'View report';
}
