// Work the student started on their own: practice sets (including
// review sets and study-plan tasks) and practice tests taken outside an
// assignment. Read by the Overview's Recent work card beside the
// assignments.
//
// Self-started work counts as recent for RECENT_WORK_DAYS: finished in
// that window and not marked Reviewed = Ready to review, still running
// with activity in that window = Open. Ticking Reviewed
// (practice_work_reviews, migration 20261210190000) takes finished work
// off the card early; past the window it drops off either way (it stays
// on the Practice and Tests & scores tabs).
//
// Assignment work is left out here because it shows as its assignment:
// a session carries filter_criteria.assignment_id, and a practice-test
// attempt that completed an assignment is matched back to it with
// pickPracticeTestAssignment (attempts carry no assignment link). An
// unfinished attempt of a test that is assigned and still open is the
// assignment's work too.

import type { TypedSupabaseClient } from '@/lib/supabase/server';
import { loadActFormNamer } from '@/lib/practice/act-form-names';
import { pickPracticeTestAssignment, type PracticeTestAssignmentRow } from '@/lib/tutor/assignment-review';
import type { PracticeWorkKind } from '@/lib/tutor/review-actions';
import type { StudentAssignment } from './assignments';

export const RECENT_WORK_DAYS = 14;

export interface OwnWork {
  kind: 'set' | 'test';
  id: string;
  /** practice_work_reviews.item_kind for this item. */
  reviewKind: PracticeWorkKind;
  reviewedAt: string | null;
  reviewedBy: string | null;
  testType: 'sat' | 'act';
  title: string;
  /** "Review set", "Study plan task", "Math only"… */
  detail: string | null;
  questionCount: number | null;
  /** Answered so far, for an open set. */
  answered: number | null;
  /** SAT total / ACT composite, for a finished full test. */
  score: number | null;
  startedAt: string | null;
  finishedAt: string | null;
  /** Last activity: the finish, or for open work the latest answer. */
  at: string;
  done: boolean;
  href: string;
}

const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) || 0 : 0);

export async function loadOwnWork(
  supabase: TypedSupabaseClient,
  studentId: string,
  assignments: readonly StudentAssignment[],
): Promise<OwnWork[]> {
  const since = new Date(Date.now() - RECENT_WORK_DAYS * 86_400_000).toISOString();
  // A test finished in the window may have started a little before it.
  const testSince = new Date(Date.now() - (RECENT_WORK_DAYS + 7) * 86_400_000).toISOString();

  const [{ data: sessions }, { data: satAttempts }, { data: actAttempts }, actFormName, { data: reviewRows }] = await Promise.all([
    supabase.from('practice_sessions')
      .select('id, created_at, last_activity_at, status, mode, question_ids, current_position, test_type, plan_task_id')
      .eq('user_id', studentId)
      .in('mode', ['practice', 'review'])
      .in('test_type', ['sat', 'act'])
      .in('status', ['in_progress', 'completed'])
      .is('filter_criteria->>assignment_id', null)
      .gte('last_activity_at', since)
      .order('last_activity_at', { ascending: false })
      .limit(30),
    supabase.from('practice_test_attempts_v2')
      .select('id, status, started_at, finished_at, composite_score, sections_only, practice_test_id, practice_test:practice_tests_v2(name)')
      .eq('user_id', studentId)
      .in('status', ['in_progress', 'completed'])
      .gte('started_at', testSince)
      .order('started_at', { ascending: false }),
    supabase.from('act_practice_test_attempts')
      .select('id, status, source_test, started_at, finished_at, composite_score, sections')
      .eq('user_id', studentId)
      .in('status', ['in_progress', 'completed'])
      .gte('started_at', testSince)
      .order('started_at', { ascending: false }),
    loadActFormNamer(supabase),
    supabase.from('practice_work_reviews')
      .select('item_kind, item_id, reviewed_at, reviewed_by')
      .eq('student_id', studentId)
      .gte('reviewed_at', testSince),
  ]);
  const reviews = new Map((reviewRows ?? []).map((r) => [`${r.item_kind}:${r.item_id}`, r]));
  const review = (kind: PracticeWorkKind, id: string) => {
    const r = reviews.get(`${kind}:${id}`);
    return { reviewKind: kind, reviewedAt: r?.reviewed_at ?? null, reviewedBy: r?.reviewed_by ?? null };
  };

  const work: OwnWork[] = [];

  for (const r of sessions ?? []) {
    const ids = Array.isArray(r.question_ids) ? (r.question_ids as unknown[]) : [];
    if (ids.length === 0) continue;
    const done = r.status === 'completed';
    work.push({
      kind: 'set',
      id: r.id,
      ...review('session', r.id),
      testType: r.test_type === 'act' ? 'act' : 'sat',
      title: r.mode === 'review' ? 'Review set' : 'Practice set',
      detail: r.plan_task_id ? 'Study plan task' : null,
      questionCount: ids.length,
      answered: done ? null : Math.min(ids.length, Number(r.current_position ?? 0)),
      score: null,
      startedAt: r.created_at,
      finishedAt: done ? r.last_activity_at : null,
      at: r.last_activity_at ?? r.created_at,
      done,
      href: `/tutor/sessions/${r.id}`,
    });
  }

  // Practice tests: drop the ones that are an assignment's work.
  const assignmentRows: PracticeTestAssignmentRow[] = assignments
    .filter((a) => a.assignment_type === 'practice_test')
    .map((a) => ({
      assignment_id: a.id,
      completed_at: a.completed_at,
      assignment: {
        assignment_type: a.assignment_type,
        test_type: a.test_type,
        practice_test_id: a.practice_test_id,
        act_source_test: a.act_source_test,
        deleted_at: a.deleted_at,
        archived_at: a.archived_at,
        created_at: a.created_at,
      },
    }));
  const openAssigned = (testType: 'sat' | 'act', testId: string | null) => assignmentRows.some((r) =>
    !r.completed_at && (r.assignment?.test_type ?? 'sat') === testType
    && (testType === 'act' ? r.assignment?.act_source_test : r.assignment?.practice_test_id) === testId);
  const isAssignmentWork = (testType: 'sat' | 'act', testId: string | null, finishedAt: string | null, siblings: Array<string | null>) => {
    if (!testId) return false;
    if (!finishedAt) return openAssigned(testType, testId);
    return pickPracticeTestAssignment(assignmentRows, { testType, testId, finishedAt, otherFinishedAt: siblings }) != null;
  };

  type SatAttempt = {
    id: string; status: string; started_at: string | null; finished_at: string | null;
    composite_score: number | null; sections_only: string | null; practice_test_id: string | null;
    practice_test: { name: string | null } | null;
  };
  const sat = (satAttempts ?? []) as unknown as SatAttempt[];
  for (const a of sat) {
    const siblings = sat.filter((o) => o.practice_test_id === a.practice_test_id && o.status === 'completed').map((o) => o.finished_at);
    const done = a.status === 'completed';
    if (isAssignmentWork('sat', a.practice_test_id, done ? a.finished_at : null, siblings)) continue;
    work.push({
      kind: 'test',
      id: a.id,
      ...review('sat_test', a.id),
      testType: 'sat',
      title: a.practice_test?.name ?? 'SAT practice test',
      detail: a.sections_only ? (a.sections_only === 'MATH' ? 'Math only' : 'Reading and Writing only') : null,
      questionCount: null,
      answered: null,
      score: done ? a.composite_score : null,
      startedAt: a.started_at,
      finishedAt: done ? a.finished_at : null,
      at: (done ? a.finished_at : a.started_at) ?? a.started_at ?? '',
      done,
      href: done ? `/tutor/students/${studentId}/tests/${a.id}/results` : `/tutor/students/${studentId}/tests`,
    });
  }

  const act = actAttempts ?? [];
  for (const a of act) {
    const siblings = act.filter((o) => o.source_test === a.source_test && o.status === 'completed').map((o) => o.finished_at);
    const done = a.status === 'completed';
    if (isAssignmentWork('act', a.source_test, done ? a.finished_at : null, siblings)) continue;
    work.push({
      kind: 'test',
      id: a.id,
      ...review('act_test', a.id),
      testType: 'act',
      title: a.source_test ? actFormName(a.source_test) : 'ACT practice test',
      detail: null,
      questionCount: null,
      answered: null,
      score: done ? a.composite_score : null,
      startedAt: a.started_at,
      finishedAt: done ? a.finished_at : null,
      at: (done ? a.finished_at : a.started_at) ?? a.started_at ?? '',
      done,
      href: done ? `/tutor/students/${studentId}/tests/${a.id}/results` : `/tutor/students/${studentId}/tests`,
    });
  }

  const cutoff = time(since);
  return work
    .filter((w) => time(w.at) >= cutoff)
    // Reviewed finished work is done with, like a reviewed assignment.
    .filter((w) => !(w.done && w.reviewedAt))
    .sort((x, y) => time(y.at) - time(x.at));
}
