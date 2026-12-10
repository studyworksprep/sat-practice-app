// A student's assignments (SAT and ACT), the report session behind each
// one, and the name of whoever marked it reviewed. Read by the Overview
// and Assignments tabs.

import type { TypedSupabaseClient } from '@/lib/supabase/server';
import { actTestAssignmentTitle } from '@/lib/practice/act-form-names';

export type StudentAssignment = {
  id: string;
  assignment_type: string;
  title: string | null;
  due_date: string | null;
  archived_at: string | null;
  deleted_at: string | null;
  created_at: string | null;
  question_ids: unknown;
  test_type: string | null;
  act_source_test: string | null;
  lesson: { title: string | null } | null;
  practice_test: { name: string | null } | null;
  /** SAT practice-test assignments: the test, so a finished attempt can
   *  be matched to the assignment it completed (./recent-work.ts). */
  practice_test_id: string | null;
  completed_at: string | null;
  /** When a tutor marked this student's copy reviewed; null = not yet. */
  reviewed_at: string | null;
  reviewed_by: string | null;
  /** Display name of whoever marked it, when the viewer can see them. */
  reviewed_by_name: string | null;
};

export interface StudentAssignments {
  /** Newest-assigned first; deleted and archived assignments left out. */
  assignments: StudentAssignment[];
  /** Assignment id → the session whose report the row links to. */
  reportSessionByAssignment: Map<string, string>;
}

/** The assignments and their report sessions, in one round of reads.
 *  `reviewed_by_name` is left null: fill it with applyReviewerNames, or
 *  call loadStudentAssignments, which does both. */
export async function loadAssignmentRows(
  supabase: TypedSupabaseClient,
  studentId: string,
): Promise<StudentAssignments> {
  const [{ data: junctions }, { data: linkedSessions }] = await Promise.all([
    // SAT and ACT assignments; each row carries its own test_type.
    supabase.from('assignment_students_v2')
      .select(`
        completed_at, reviewed_at, reviewed_by,
        assignment:assignments_v2 (
          id, assignment_type, title, due_date, archived_at, deleted_at, created_at,
          question_ids, test_type, act_source_test, practice_test_id,
          lesson:lessons (title),
          practice_test:practice_tests_v2 (name)
        )
      `)
      .eq('student_id', studentId)
      .in('test_type', ['sat', 'act']),
    // Every session the student started for an assignment. Read beside
    // the assignments rather than after them (it does not need their
    // ids), and matched to them below.
    supabase.from('practice_sessions')
      .select('id, status, filter_criteria')
      .eq('user_id', studentId)
      .in('test_type', ['sat', 'act'])
      .not('filter_criteria->>assignment_id', 'is', null)
      .order('created_at', { ascending: false }),
  ]);

  // PostgREST types the one-to-one embed as an array; the response is a
  // single object.
  type Junction = {
    completed_at: string | null;
    reviewed_at: string | null;
    reviewed_by: string | null;
    assignment: StudentAssignment;
  };
  const assignments: StudentAssignment[] = ((junctions ?? []) as unknown as Junction[])
    .map((j) => ({
      ...j.assignment,
      title: j.assignment?.assignment_type === 'practice_test' && j.assignment.act_source_test
        ? actTestAssignmentTitle(j.assignment.act_source_test, j.assignment.title)
        : j.assignment?.title,
      completed_at: j.completed_at,
      reviewed_at: j.reviewed_at,
      reviewed_by: j.reviewed_by,
      reviewed_by_name: null,
    }))
    .filter((a) => a && a.id && !a.deleted_at && !a.archived_at)
    .sort((a, b) => (b.created_at ? Date.parse(b.created_at) : 0) - (a.created_at ? Date.parse(a.created_at) : 0));

  // Best session per assignment for the report link: completed >
  // in_progress > other, newest first within a rank. The assignment's
  // own completed_at decides whether the work is done.
  const wanted = new Set(assignments.map((a) => a.id));
  const rank = (st: string | null | undefined) => (st === 'completed' ? 0 : st === 'in_progress' ? 1 : 2);
  const reportSessionByAssignment = new Map<string, string>();
  const bestStatus = new Map<string, string | null>();
  for (const r of linkedSessions ?? []) {
    const aid = (r.filter_criteria as { assignment_id?: unknown } | null)?.assignment_id;
    if (typeof aid !== 'string' || !wanted.has(aid)) continue;
    if (!bestStatus.has(aid) || rank(r.status) < rank(bestStatus.get(aid))) {
      reportSessionByAssignment.set(aid, r.id);
      bestStatus.set(aid, r.status);
    }
  }

  return { assignments, reportSessionByAssignment };
}

/** Display names for staff ids, from profile_cards, so a co-instructor's
 *  name shows only to someone who can see them. */
export async function loadStaffNames(
  supabase: TypedSupabaseClient,
  ids: Array<string | null | undefined>,
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0) return names;
  const { data: cards } = await supabase
    .from('profile_cards').select('id, first_name, last_name, tutor_name').in('id', wanted);
  for (const c of cards ?? []) {
    const name = (c.tutor_name ?? '').trim() || [c.first_name, c.last_name].filter(Boolean).join(' ').trim();
    if (c.id && name) names.set(c.id, name);
  }
  return names;
}

export function applyReviewerNames(assignments: StudentAssignment[], names: Map<string, string>): void {
  for (const a of assignments) {
    if (a.reviewed_by) a.reviewed_by_name = names.get(a.reviewed_by) ?? null;
  }
}

export async function loadStudentAssignments(
  supabase: TypedSupabaseClient,
  studentId: string,
): Promise<StudentAssignments> {
  const result = await loadAssignmentRows(supabase, studentId);
  applyReviewerNames(
    result.assignments,
    await loadStaffNames(supabase, result.assignments.map((a) => a.reviewed_by)),
  );
  return result;
}
