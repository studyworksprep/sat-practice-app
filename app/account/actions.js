// Server Actions for the Account page. Three concerns live here:
//
//   1. Profile edits — name, high school, graduation year, target
//      SAT score (the test date lives on Performance → Test dates &
//      scores, which also moves an active plan). Writes to profiles via
//      the user-scoped (RLS) client. Each user can only update
//      their own row by RLS policy, so no extra gate is needed.
//
//   2. Email change — routed through supabase.auth.updateUser,
//      which sends a confirmation email. profiles.email is the
//      mirror; it gets updated on confirmation by the existing
//      auth → profile sync. We do not touch it here.
//
//   3. Practice experience — the §3.2 step-back-offers switch.
//      Same RLS story as profile edits: the student owns their row.
//
//   4. Teacher connection — student enters a single-use invitation
//      code (admin- or tutor-issued) or a tutor's multi-use roster
//      code. The lookup, roster link, and invitation burn live in the
//      link_self_to_teacher_by_code SECURITY DEFINER RPC (migration
//      20261114011641) so the privilege boundary is in SQL, not in
//      Node. Only an admin-issued (sponsored) invitation to a
//      Studyworks tutor gives free access; every other code just
//      links the student for assignments.
//
// All actions use the { ok, data | error } envelope from
// lib/api/response.js and are consumed via useActionState in the
// client island.

'use server';

import { revalidatePath } from 'next/cache';
import { requireUser, assertNotActingAs } from '@/lib/api/auth';
import { actionOk, actionFail, ApiError } from '@/lib/api/response';

function trimOrNull(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  return s.length > 0 ? s : null;
}

function toIntOrNull(raw) {
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

/**
 * Update the caller's profile fields. Fields are merged — only
 * keys present in formData are touched, so the form can submit
 * partial updates without clobbering other columns.
 */
export async function updateProfile(_prev, formData) {
  let ctx;
  try {
    ctx = await requireUser();
  } catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error loading user');
  }

  const updates = {};

  if (formData.has('first_name')) {
    updates.first_name = trimOrNull(formData.get('first_name'));
  }
  if (formData.has('last_name')) {
    updates.last_name = trimOrNull(formData.get('last_name'));
  }
  if (formData.has('high_school')) {
    updates.high_school = trimOrNull(formData.get('high_school'));
  }
  if (formData.has('graduation_year')) {
    const year = toIntOrNull(formData.get('graduation_year'));
    if (year != null && (year < 2000 || year > 2100)) {
      return actionFail('Graduation year is out of range');
    }
    updates.graduation_year = year;
  }
  if (formData.has('target_sat_score')) {
    const raw = formData.get('target_sat_score');
    if (raw === '' || raw == null) {
      updates.target_sat_score = null;
    } else {
      const target = Number(raw);
      if (!Number.isFinite(target)) return actionFail('Target must be a number');
      if (target < 400 || target > 1600) return actionFail('Target must be between 400 and 1600');
      if (target % 10 !== 0) return actionFail('SAT scores are in 10-point increments');
      updates.target_sat_score = target;
    }
  }
  // sat_test_date is not editable here: Performance → Test dates &
  // scores sets it (app/(student)/performance/actions.ts), moving an
  // active plan along with it.

  if (Object.keys(updates).length === 0) {
    return actionFail('Nothing to update');
  }

  const { error } = await ctx.supabase
    .from('profiles')
    .update(updates)
    .eq('id', ctx.user.id);

  if (error) return actionFail(`Failed to save: ${error.message}`);

  revalidatePath('/account');
  revalidatePath('/dashboard');
  revalidatePath('/plan');
  revalidatePath('/welcome');
  revalidatePath(`/tutor/students/${ctx.user.id}/plan`);
  return actionOk(updates);
}

/**
 * Set the caller's §3.2 step-back-offers preference.
 *
 * Always writes an explicit boolean, never null: once a student
 * has touched the switch, linking a tutor later must not silently
 * flip it back to the derived default. See
 * lib/practice/detour-preference.mjs for the tri-state.
 */
export async function updateDetourPreference(_prev, formData) {
  let ctx;
  try {
    ctx = await requireUser();
  } catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error loading user');
  }

  const raw = formData.get('practice_detours_enabled');
  if (raw !== 'true' && raw !== 'false') {
    return actionFail('Invalid value');
  }
  const enabled = raw === 'true';

  const { error } = await ctx.supabase
    .from('profiles')
    .update({ practice_detours_enabled: enabled })
    .eq('id', ctx.user.id);

  if (error) return actionFail(`Failed to save: ${error.message}`);

  // The runner page is force-dynamic and re-reads the setting on
  // every question load, so only this page needs revalidating.
  revalidatePath('/account');
  return actionOk({ enabled });
}

/**
 * Standing extended-time accommodation for timed practice tests — see
 * lib/practice/time-accommodation.ts. Pre-selects the SAT launch page
 * and the ACT hub's timing select and applies outright to starts that
 * offer no choice (an ACT practice-test assignment); each attempt
 * still records the multiplier it ran with.
 */
export async function updateTimeAccommodation(_prev, formData) {
  let ctx;
  try {
    ctx = await requireUser();
  } catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error loading user');
  }

  const raw = String(formData.get('time_accommodation') ?? '');
  if (raw !== '1' && raw !== '1.5' && raw !== '2') {
    return actionFail('Invalid value');
  }
  const value = Number(raw);

  const { error } = await ctx.supabase
    .from('profiles')
    .update({ time_accommodation: value })
    .eq('id', ctx.user.id);

  if (error) return actionFail(`Failed to save: ${error.message}`);

  revalidatePath('/account');
  revalidatePath('/practice/tests');
  return actionOk({ value });
}

/**
 * Begin an email change. Supabase sends a confirmation link to
 * the NEW address; the change does not take effect until the
 * user clicks it. profiles.email is not updated here — the
 * existing auth → profile sync handles that on confirmation.
 */
export async function updateEmail(_prev, formData) {
  let ctx;
  try {
    ctx = await requireUser();
    // The login address stays with the account's owner ("Sign in as").
    assertNotActingAs(ctx);
  } catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error loading user');
  }

  const next = trimOrNull(formData.get('email'));
  if (!next) return actionFail('Email is required');
  // Lightweight format check — the auth API will do the real validation.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next)) {
    return actionFail('That does not look like a valid email address');
  }
  if (next.toLowerCase() === (ctx.user.email ?? '').toLowerCase()) {
    return actionFail('That is already your email address');
  }

  const { error } = await ctx.supabase.auth.updateUser({ email: next });
  if (error) return actionFail(error.message);

  return actionOk({ pending: next });
}

/**
 * Link the caller to a teacher via an invitation or teacher code.
 *
 * Delegates the entire transaction to the
 * link_self_to_teacher_by_code(p_code) SECURITY DEFINER RPC
 * (migration 20261114011641). The function:
 *
 *   1. Reads auth.uid() internally — the student_id can't be
 *      spoofed by the caller.
 *   2. Resolves the code, validates the caller's role, inserts
 *      the roster link (sponsored only for an admin-issued
 *      invitation to a Studyworks tutor), burns a single-use
 *      invitation, and promotes a 'practice' account to 'student',
 *      all in one transaction.
 *   3. Returns a jsonb { ok, error? | teacher_id, ... } envelope
 *      so we never have to parse Postgres exception messages
 *      for the user-visible "bad code" cases.
 *
 * The Node side stays on the user-scoped client — no service-
 * role bypass lives in this file.
 */
export async function addTeacherCode(_prev, formData) {
  let ctx;
  try {
    ctx = await requireUser();
    // Tutor links stay with the account's owner ("Sign in as").
    assertNotActingAs(ctx);
  } catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error loading user');
  }

  const code = trimOrNull(formData.get('code'));
  if (!code) return actionFail('Enter a teacher code');

  const { data, error } = await ctx.supabase.rpc(
    'link_self_to_teacher_by_code',
    { p_code: code },
  );

  if (error) return actionFail(`Failed to link: ${error.message}`);
  if (!data || data.ok !== true) {
    return actionFail(data?.error ?? 'Failed to link');
  }

  revalidatePath('/account');
  return actionOk({
    teacher: {
      id: data.teacher_id,
      first_name: data.teacher_first_name,
      last_name: data.teacher_last_name,
      exempt: data.teacher_exempt === true,
    },
    grantedExemption: data.sponsored === true,
  });
}

/**
 * Leave one of the caller's tutors (migration 20261114160750). RLS
 * (tsa_delete_own_student) lets a student delete only their own links.
 * Leaving a tutor who sponsored the student's access ends that
 * sponsorship; the UI says so before confirming.
 */
export async function leaveTeacher(input) {
  const teacherId = typeof input?.teacherId === 'string' ? input.teacherId : '';
  if (!teacherId) return actionFail('teacherId required');

  let ctx;
  try {
    ctx = await requireUser();
    // Tutor links stay with the account's owner ("Sign in as").
    assertNotActingAs(ctx);
  } catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error loading user');
  }
  if (!['student', 'practice'].includes(ctx.profile?.role)) {
    return actionFail('Only students can leave a teacher here');
  }

  const { data: removed, error } = await ctx.supabase
    .from('teacher_student_assignments')
    .delete()
    .eq('student_id', ctx.user.id)
    .eq('teacher_id', teacherId)
    .select('teacher_id');
  if (error) return actionFail(`Could not leave this teacher: ${error.message}`);
  if (!removed?.length) return actionFail('That teacher is no longer linked to your account.');

  revalidatePath('/account');
  revalidatePath('/', 'layout');
  return actionOk({ teacherId });
}
