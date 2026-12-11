// Server Actions behind the Assignments list's row buttons and its
// select-several bar: mark reviewed / not reviewed, archive / restore,
// for one assignment or many at once.
//
// Reviewed is per student copy (assignment_students_v2.reviewed_at),
// written through set_assignment_reviewed() (migration 20261115152919),
// the same SECURITY DEFINER RPC as the Reviewed checkbox on the student
// page; it gates on is_teacher() + can_view(student) itself, so the
// RLS-scoped client is right here. Marking an assignment reviewed marks
// the copies of students who finished it; when nobody has finished, it
// marks every copy (the tutor went over the work anyway), which is the
// "reviewed but unfinished" state the list already flags.
//
// Archive is the shared assignment's archived_at; RLS on assignments_v2
// limits the update to the caller's own assignments.

'use server';

import { revalidatePath } from 'next/cache';
import { assertWriter, requireRole } from '@/lib/api/auth';
import { actionFail, actionOk, ApiError } from '@/lib/api/response';
import type { ActionResult } from '@/lib/types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IDS = 100;

export type ListActionOp = 'review' | 'unreview' | 'archive' | 'restore';

export async function applyAssignmentListAction(input: {
  op: ListActionOp;
  assignmentIds: string[];
}): Promise<ActionResult<{ data: { op: ListActionOp; assignments: number; failed: number } }>> {
  const op = input?.op;
  if (op !== 'review' && op !== 'unreview' && op !== 'archive' && op !== 'restore') return actionFail('Unknown action');
  const ids = Array.isArray(input?.assignmentIds) ? [...new Set(input.assignmentIds)] : [];
  if (ids.length === 0) return actionFail('Select at least one assignment');
  if (ids.length > MAX_IDS) return actionFail(`Select at most ${MAX_IDS} assignments at a time`);
  if (!ids.every((id) => typeof id === 'string' && UUID_RE.test(id))) return actionFail('Invalid assignment id');

  let supabase;
  try {
    const ctx = await requireRole(['teacher', 'manager', 'admin']);
    assertWriter(ctx);
    supabase = ctx.supabase;
  } catch (e) {
    if (e instanceof ApiError) return e.toActionResult();
    return actionFail('Unexpected error');
  }

  if (op === 'archive' || op === 'restore') {
    const { data, error } = await supabase
      .from('assignments_v2')
      .update({ archived_at: op === 'archive' ? new Date().toISOString() : null })
      .in('id', ids)
      .select('id');
    if (error) return actionFail(`Could not ${op}: ${error.message}`);
    revalidatePath('/tutor/assignments');
    const done = data?.length ?? 0;
    return actionOk({ op, assignments: done, failed: ids.length - done });
  }

  const { data: copies, error: readError } = await supabase
    .from('assignment_students_v2')
    .select('assignment_id, student_id, completed_at')
    .in('assignment_id', ids);
  if (readError) return actionFail(readError.message);

  const byAssignment = new Map<string, Array<{ student_id: string; completed_at: string | null }>>();
  for (const c of copies ?? []) {
    const list = byAssignment.get(c.assignment_id);
    if (list) list.push(c);
    else byAssignment.set(c.assignment_id, [c]);
  }

  const targets: Array<{ assignment: string; student: string }> = [];
  for (const [assignment, list] of byAssignment) {
    const finished = list.filter((c) => c.completed_at);
    const chosen = op === 'unreview' || finished.length === 0 ? list : finished;
    for (const c of chosen) targets.push({ assignment, student: c.student_id });
  }

  const failedAssignments = new Set<string>();
  // A handful of RPCs at a time keeps a large selection from opening
  // dozens of connections at once.
  for (let i = 0; i < targets.length; i += 8) {
    const batch = targets.slice(i, i + 8);
    const results = await Promise.all(batch.map((t) => supabase.rpc('set_assignment_reviewed', {
      p_assignment: t.assignment,
      p_student: t.student,
      p_reviewed: op === 'review',
    })));
    results.forEach((r, j) => { if (r.error) failedAssignments.add(batch[j].assignment); });
  }

  revalidatePath('/tutor/assignments');
  for (const student of new Set(targets.map((t) => t.student))) revalidatePath(`/tutor/students/${student}`);
  const reached = byAssignment.size;
  return actionOk({
    op,
    assignments: reached - failedAssignments.size,
    failed: ids.length - reached + failedAssignments.size,
  });
}
