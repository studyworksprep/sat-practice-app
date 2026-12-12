// Server Actions behind the Assignments list's row buttons and its
// select-several bar: mark reviewed / not reviewed, archive / restore,
// for one assignment or many at once.
//
// Reviewed is per student copy (assignment_students_v2.reviewed_at),
// written through set_assignments_reviewed in one transaction. The
// caller's RLS and the individual review RPC's access checks apply.
// Group and bulk review only mark completed copies. Individual reviews
// use setAssignmentReviewed.
//
// Archive is the shared assignment's archived_at; RLS on assignments_v2
// limits the update to the caller's own assignments.

'use server';

import { revalidatePath } from 'next/cache';
import { assertWriter, requireRole } from '@/lib/api/auth';
import { actionFail, actionOk, ApiError } from '@/lib/api/response';
import type { ActionResult } from '@/lib/types';
import { reviewAssignmentCopies } from '@/lib/tutor/assignment-review-batch';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IDS = 100;

export type ListActionOp = 'review' | 'unreview' | 'archive' | 'restore';

type ListActionResult =
  | { op: 'archive' | 'restore'; count: number; failed: number }
  | { op: 'review' | 'unreview'; count: number; skipped: number; unchanged: number };

export async function applyAssignmentListAction(input: {
  op: ListActionOp;
  assignmentIds: string[];
}): Promise<ActionResult<{ data: ListActionResult }>> {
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
    refreshAssignments();
    const done = data?.length ?? 0;
    return actionOk({ op, count: done, failed: ids.length - done });
  }

  const result = await reviewAssignmentCopies(supabase, ids, op === 'review').catch(() => null);
  if (!result) return actionFail('Could not confirm the review changes. Refresh and try again.');
  refreshAssignments();
  for (const id of ids) revalidatePath(`/tutor/assignments/${id}`);
  for (const student of result.studentIds) revalidatePath(`/tutor/students/${student}`);
  return actionOk({ op, ...result.summary });
}

function refreshAssignments() {
  revalidatePath('/tutor/assignments');
  revalidatePath('/tutor/dashboard');
  revalidatePath('/tutor/roster');
}
