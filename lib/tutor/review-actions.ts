// Server Action behind the "Reviewed" checkbox (./ReviewedCheckbox.tsx)
// on the tutor's student page and the homework report headers. A tutor
// ticks it once they have gone over an assignment with the student;
// unreviewed work stays on the student's Overview and at the top of
// their Assignments tab.
//
// Writes through set_assignment_reviewed() (migration 20261115152919),
// a SECURITY DEFINER RPC that gates on is_teacher() + can_view(student)
// inside the database, so the RLS-scoped client is the right one — no
// service-role bypass. The checkbox refreshes whichever page it sits
// on; this revalidates the student page, where the row changes section.

'use server';

import { revalidatePath } from 'next/cache';
import { assertWriter, requireRole } from '@/lib/api/auth';
import { actionFail, actionOk, ApiError } from '@/lib/api/response';
import type { ActionResult } from '@/lib/types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AssignmentReviewedInput {
  assignmentId: string;
  studentId: string;
  reviewed: boolean;
}

function str(obj: unknown, key: string): string | null {
  const v = obj && typeof obj === 'object' ? (obj as Record<string, unknown>)[key] : null;
  return typeof v === 'string' ? v : null;
}

/** Mark (or clear) one student's copy of an assignment as reviewed.
 *  Marking an already-reviewed assignment keeps who marked it first. */
export async function setAssignmentReviewed(
  input: AssignmentReviewedInput,
): Promise<ActionResult<{ data: { reviewedAt: string | null; reviewedByName: string | null } }>> {
  const assignmentId = input?.assignmentId;
  const studentId = input?.studentId;
  if (typeof assignmentId !== 'string' || !UUID_RE.test(assignmentId)) return actionFail('assignmentId required');
  if (typeof studentId !== 'string' || !UUID_RE.test(studentId)) return actionFail('studentId required');
  if (typeof input?.reviewed !== 'boolean') return actionFail('reviewed must be true or false');

  let supabase;
  try {
    const ctx = await requireRole(['teacher', 'manager', 'admin']);
    assertWriter(ctx);
    supabase = ctx.supabase;
  } catch (e) {
    if (e instanceof ApiError) return e.toActionResult();
    return actionFail('Unexpected error');
  }

  const { data, error } = await supabase.rpc('set_assignment_reviewed', {
    p_assignment: assignmentId,
    p_student: studentId,
    p_reviewed: input.reviewed,
  });
  if (error) return actionFail(error.message);

  revalidatePath(`/tutor/students/${studentId}`);
  revalidatePath('/tutor/assignments');
  revalidatePath(`/tutor/assignments/${assignmentId}`);
  revalidatePath('/tutor/dashboard');
  revalidatePath('/tutor/roster');
  return actionOk({ reviewedAt: str(data, 'reviewed_at'), reviewedByName: str(data, 'reviewed_by_name') });
}

export type PracticeWorkKind = 'session' | 'sat_test' | 'act_test';

export interface PracticeWorkReviewedInput {
  kind: PracticeWorkKind;
  itemId: string;
  studentId: string;
  reviewed: boolean;
}

/** Mark (or clear) a practice set or practice test the student started
 *  on their own as reviewed (migration 20261210190620). */
export async function setPracticeWorkReviewed(
  input: PracticeWorkReviewedInput,
): Promise<ActionResult<{ data: { reviewedAt: string | null; reviewedByName: string | null } }>> {
  const kind = input?.kind;
  const itemId = input?.itemId;
  const studentId = input?.studentId;
  if (kind !== 'session' && kind !== 'sat_test' && kind !== 'act_test') return actionFail('kind required');
  if (typeof itemId !== 'string' || !UUID_RE.test(itemId)) return actionFail('itemId required');
  if (typeof studentId !== 'string' || !UUID_RE.test(studentId)) return actionFail('studentId required');
  if (typeof input?.reviewed !== 'boolean') return actionFail('reviewed must be true or false');

  let supabase;
  try {
    const ctx = await requireRole(['teacher', 'manager', 'admin']);
    assertWriter(ctx);
    supabase = ctx.supabase;
  } catch (e) {
    if (e instanceof ApiError) return e.toActionResult();
    return actionFail('Unexpected error');
  }

  // Only a finished set or test may receive a final review. Undo remains
  // available for work that was marked before this rule was introduced.
  if (input.reviewed) {
    const source = kind === 'session' ? 'practice_sessions'
      : kind === 'sat_test' ? 'practice_test_attempts_v2' : 'act_practice_test_attempts';
    const completed = await supabase.from(source).select('id')
      .eq('id', itemId).eq('user_id', studentId).eq('status', 'completed').maybeSingle();
    if (completed.error) return actionFail('Could not verify completion. Try again.');
    if (!completed.data) return actionFail('You can mark this work reviewed after the student finishes.');
  }

  const { data, error } = await supabase.rpc('set_practice_work_reviewed', {
    p_kind: kind,
    p_item: itemId,
    p_reviewed: input.reviewed,
  });
  if (error) return actionFail(error.message);

  revalidatePath(`/tutor/students/${studentId}`);
  return actionOk({ reviewedAt: str(data, 'reviewed_at'), reviewedByName: str(data, 'reviewed_by_name') });
}
