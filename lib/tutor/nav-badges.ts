// Sidebar counts for the tutor shell. Each badge uses the same
// scope as the page it links to.
//
// The counts reuse the definitions the pages themselves use, so the
// badge and the page never disagree:
//   - Roster "behind": an active student whose active SAT plan is
//     `behind` per computeAdherence (the roster's Plan column).
//   - Assignments "late": an active (not archived) assignment the
//     tutor sent, past its due date, with unfinished, unreviewed work.
//   - Assigned to me "pending": an active SAT training assignment
//     the tutor received and has yet to complete.
//
// The pure counting half lives here so it can be unit-tested without
// a database; loadTutorNavBadges is the I/O half. Every read is
// best-effort — a failed query drops that badge, never the page.

import type { TypedSupabaseClient } from '@/lib/supabase/server';
import { computeAdherence, type AdherenceTask } from '../plan/adherence.ts';
import { isPastDueDate } from '../formatters.js';
import { TRAINING_ASSIGNMENTS_HREF } from '../ui/nav-links.ts';

export interface NavBadgeCount {
  label: string;
  tone: 'alert' | 'neutral';
}

export interface PlanRow {
  student_id: string;
  plan_tasks: readonly { status: AdherenceTask['status']; scheduled_date: string | null }[] | null;
}

export interface AssignmentRow {
  due_date: string | null;
  archived_at: string | null;
  assignment_students_v2: readonly { completed_at: string | null; reviewed_at: string | null }[] | null;
}

export const ROSTER_HREF = '/tutor/roster';
export const ASSIGNMENTS_HREF = '/tutor/assignments';

/** Active students whose active plan is behind schedule. */
export function countBehindStudents(
  plans: readonly PlanRow[],
  activeStudentIds: ReadonlySet<string>,
  today: string,
): number {
  const behind = new Set<string>();
  for (const plan of plans) {
    if (!activeStudentIds.has(plan.student_id)) continue;
    const summary = computeAdherence(
      (plan.plan_tasks ?? []).map((t) => ({ scheduledDate: t.scheduled_date, status: t.status })),
      today,
    );
    if (summary.status === 'behind') behind.add(plan.student_id);
  }
  return behind.size;
}

/** At least one student has unfinished, unreviewed work past its due date. */
export function isLateAssignment(row: AssignmentRow, nowMs: number): boolean {
  if (row.archived_at || !row.due_date) return false;
  if (!isPastDueDate(row.due_date, nowMs)) return false;
  const students = row.assignment_students_v2 ?? [];
  return students.some((st) => !st.completed_at && !st.reviewed_at);
}

export function countLateAssignments(rows: readonly AssignmentRow[], nowMs: number): number {
  return rows.filter((row) => isLateAssignment(row, nowMs)).length;
}

export function buildTutorNavBadges(
  { behind, late, trainingPending }: { behind: number; late: number; trainingPending: number },
): Record<string, NavBadgeCount> {
  const badges: Record<string, NavBadgeCount> = {};
  if (behind > 0) badges[ROSTER_HREF] = { label: `${behind} behind`, tone: 'neutral' };
  if (late > 0) badges[ASSIGNMENTS_HREF] = { label: `${late} late`, tone: 'alert' };
  if (trainingPending > 0) {
    badges[TRAINING_ASSIGNMENTS_HREF] = { label: `${trainingPending} pending`, tone: 'neutral' };
  }
  return badges;
}

/** Navigation counts for a teacher or manager. */
export async function loadTutorNavBadges(
  supabase: TypedSupabaseClient,
  userId: string,
  role: string,
): Promise<Record<string, NavBadgeCount>> {
  if (role !== 'teacher' && role !== 'manager') return {};

  // Profiles and plans are RLS-scoped (can_view), the same reads the
  // roster page makes, so the count covers exactly the roster's students.
  const [students, plans, assignments, trainingAssignments] = await Promise.all([
    supabase.from('profiles').select('id, is_active').eq('role', 'student'),
    supabase.from('study_plans')
      .select('student_id, plan_tasks(status, scheduled_date)')
      .eq('status', 'active').eq('test_type', 'sat'),
    supabase.from('assignments_v2')
      .select('due_date, archived_at, assignment_students_v2(completed_at, reviewed_at)')
      .eq('teacher_id', userId)
      .is('deleted_at', null)
      .is('archived_at', null)
      .not('due_date', 'is', null),
    // Same SAT scope as the training assignments inbox, counted in Postgres.
    supabase.from('assignment_students_v2')
      .select('assignment:assignments_v2!inner(id)', { count: 'exact', head: true })
      .eq('student_id', userId)
      .eq('test_type', 'sat')
      .is('completed_at', null)
      .is('assignment.archived_at', null)
      .is('assignment.deleted_at', null),
  ]);

  let behind = 0;
  if (!students.error && !plans.error) {
    const activeIds = new Set(
      (students.data ?? []).filter((p) => p.is_active !== false).map((p) => p.id),
    );
    const today = new Date().toISOString().slice(0, 10);
    behind = countBehindStudents((plans.data ?? []) as PlanRow[], activeIds, today);
  }

  const late = assignments.error
    ? 0
    : countLateAssignments((assignments.data ?? []) as AssignmentRow[], Date.now());

  const trainingPending = trainingAssignments.error ? 0 : (trainingAssignments.count ?? 0);

  return buildTutorNavBadges({ behind, late, trainingPending });
}
