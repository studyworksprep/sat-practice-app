// Server Actions for official ACT scores on the tutor student page
// (public.act_official_scores, migration 20261202144303). The SAT/PSAT
// equivalents live in ./actions.js.
//
// Authorization: a tutor, manager or admin who can_view the student,
// and not a demo account. RLS enforces the same (tutor insert/delete
// policies plus the restrictive demo policies) and pins created_by to
// the caller, so a tutor's row is never read as self-reported.

'use server';

import { revalidatePath } from 'next/cache';
import { assertWriter, requireRole } from '@/lib/api/auth';
import { actionFail, actionOk, ApiError } from '@/lib/api/response';
import { isDuplicateError, isIsoDate } from '@/lib/practice/official-tests';
import {
  EARLIEST_ACT_DATE,
  parseOptionalScore,
  validateActOfficialScore,
} from '@/lib/practice/act-official-scores';
import type { ActionResult, AuthContext, Fail } from '@/lib/types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function asFail(err: unknown): Fail {
  if (err instanceof ApiError) return err.toActionResult();
  return actionFail('Unexpected error');
}

async function authorizeTutorFor(studentId: string): Promise<AuthContext> {
  const ctx = await requireRole(['teacher', 'manager', 'admin']);
  assertWriter(ctx);
  const { data: canView } = await ctx.supabase.rpc('can_view', { target: studentId });
  if (!canView) throw new ApiError('Forbidden', 403);
  return ctx;
}

export async function addActOfficialScore(
  _prev: ActionResult | null,
  fd: FormData,
): Promise<ActionResult> {
  const studentId = String(fd.get('student_id') ?? '');
  if (!UUID_RE.test(studentId)) return actionFail('Missing student.');

  const testDate = String(fd.get('test_date') ?? '');
  const today = new Date().toISOString().slice(0, 10);
  if (!isIsoDate(testDate)) return actionFail('Enter the test date.');
  if (testDate > today) return actionFail('The test date can’t be in the future.');
  if (testDate < EARLIEST_ACT_DATE) return actionFail('Check the test date.');

  const scores = {
    english: Number(fd.get('english_score')),
    math: Number(fd.get('math_score')),
    reading: Number(fd.get('reading_score')),
    science: parseOptionalScore(fd.get('science_score')),
    composite: Number(fd.get('composite_score')),
  };
  const invalid = validateActOfficialScore(scores);
  if (invalid) return actionFail(invalid);

  let ctx: AuthContext;
  try {
    ctx = await authorizeTutorFor(studentId);
  } catch (err) {
    return asFail(err);
  }

  const { error } = await ctx.supabase
    .from('act_official_scores')
    .insert({
      student_id: studentId,
      test_date: testDate,
      english_score: scores.english,
      math_score: scores.math,
      reading_score: scores.reading,
      science_score: scores.science,
      composite_score: scores.composite,
      created_by: ctx.user.id,
    });
  if (error) {
    // One row per sitting. When the student already self-reported this
    // test, the tutor removes theirs and re-adds it from the report.
    return actionFail(isDuplicateError(error)
      ? 'An ACT score for that date is already recorded. Remove it first to replace it.'
      : error.message);
  }

  revalidatePath(`/tutor/students/${studentId}`);
  return actionOk();
}

export async function removeActOfficialScore(
  _prev: ActionResult | null,
  fd: FormData,
): Promise<ActionResult> {
  const studentId = String(fd.get('student_id') ?? '');
  const id = String(fd.get('id') ?? '');
  if (!UUID_RE.test(studentId) || !UUID_RE.test(id)) return actionFail('Missing score.');

  let ctx: AuthContext;
  try {
    ctx = await authorizeTutorFor(studentId);
  } catch (err) {
    return asFail(err);
  }

  const { data, error } = await ctx.supabase
    .from('act_official_scores')
    .delete()
    .eq('id', id)
    .eq('student_id', studentId)
    .select('id');
  if (error) return actionFail(error.message);
  if (!data?.length) return actionFail('That score was already removed.');

  revalidatePath(`/tutor/students/${studentId}`);
  return actionOk();
}
