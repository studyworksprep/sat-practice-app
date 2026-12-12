// Server Actions for the Bluebook-style practice-test runner.
//
// Four actions, each invoked by the client islands below the
// runner:
//
//   startTestAttempt — creates practice_test_attempts_v2 +
//     the first practice_test_module_attempts_v2 (RW module 1,
//     std route). Returns the attempt id; the page.js entry
//     routes the student into it.
//
//   recordItemAnswer — upserts one answer for the current module.
//     Inserts the attempts row (grading happens here, server
//     side) and ties it to practice_test_item_attempts_v2.
//     Idempotent per (module_attempt, item): changing an answer
//     updates the existing attempts row rather than stacking new
//     rows. First-touch creation goes through claimItemAttempt
//     (lib/practice-test/claim-item-attempt.ts), whose on-conflict
//     link insert stops a concurrent time-ping beacon and this
//     action from each creating their own attempts row.
//
//   toggleMarkForReview — toggles marked_for_review on the
//     practice_test_item_attempts_v2 row. Creates the row if the
//     student hasn't answered the question yet (so the flag
//     still persists).
//
//   finishModule — closes the current module (records correct
//     count + raw score + finished_at), then creates the next
//     module attempt based on the test's adaptive rules, or if
//     this was the last module, closes the test and scales its
//     score. The return value tells the client where to route.
//
// Timer policy. Clients run a countdown based on
// module_attempt.started_at + module.time_limit_seconds. This
// action trusts the module timestamp, not the wall clock sent by
// the client, so a client with a rewound clock can't extend time.
// A small grace period (15s) absorbs network delay on the last
// submit.

'use server';

import { revalidatePath } from 'next/cache';
import { invalidatePracticeTests } from '@/lib/practice/invalidate';
import { requireUser } from '@/lib/api/auth';
import { actionFail, ApiError } from '@/lib/api/response';
import { rateLimit } from '@/lib/api/rateLimit';
import { gradeAnswer } from '@/lib/practice-test/grading';
import {
  chooseModule2Route,
  availableRoutes,
  resolveRoute,
} from '@/lib/practice-test/adaptive-routing';
import { recomputeAttemptScores } from '@/lib/practice-test/recompute-scores';
import { claimItemAttempt } from '@/lib/practice-test/claim-item-attempt';
import { loadTimeAccommodation } from '@/lib/practice/time-accommodation';
import { parsePlanTaskId } from '@/lib/plan/student-task';

const GRACE_SECONDS = 15;

// ──────────────────────────────────────────────────────────────
// startTestAttempt
// ──────────────────────────────────────────────────────────────

export async function startTestAttempt(_prev, formData) {
  let ctx;
  try { ctx = await requireUser(); }
  catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error');
  }
  const { user, supabase } = ctx;

  const testId = String(formData.get('testId') ?? '');
  if (!testId) return actionFail('testId required');
  const planTaskId = parsePlanTaskId(formData.get('planTaskId'));
  if (formData.has('planTaskId') && !planTaskId) return actionFail('This test checkpoint is unavailable.');

  // Sections restriction. URL/legacy shape uses lowercase
  // 'rw' | 'math' | 'both'; we normalize to the uppercase subject_code
  // values used everywhere else in v2 and store null for "both".
  const sectionsRaw = String(formData.get('sections') ?? '').toLowerCase();
  const sectionsOnly =
    sectionsRaw === 'rw' ? 'RW' :
    sectionsRaw === 'math' ? 'MATH' :
    null;

  // Optional time-accommodation multiplier. Clamped to the same
  // [1.0, 3.0] range the DB check enforces so a malformed client
  // value doesn't reach the insert.
  // An explicit field wins (the launch page always sends one — 1 when
  // the student switched the accommodation off); a start with no field
  // falls back to the student's standing accommodation.
  const rawField = formData.get('timeMultiplier');
  const rawMultiplier = rawField == null || rawField === ''
    ? await loadTimeAccommodation(supabase, user.id)
    : Number(rawField);
  const timeMultiplier = Number.isFinite(rawMultiplier)
    ? Math.max(1, Math.min(3, Math.round(rawMultiplier * 100) / 100))
    : 1;

  // Rate limit: at most 10 test starts per hour. A student might
  // restart a test after a false start, but 10/hour is far above
  // any legitimate pattern.
  const rl = await rateLimit(`test-start:${user.id}`, { limit: 10, windowMs: 60 * 60_000 });
  if (!rl.ok) return actionFail('Too many test starts. Wait a few minutes.');

  if (planTaskId) {
    if (sectionsOnly) return actionFail('This checkpoint requires both SAT sections.');
    const { data: attemptId, error } = await supabase.rpc('start_study_plan_test', {
      p_task_id: planTaskId,
      p_test_id: testId,
      p_time_multiplier: timeMultiplier,
    });
    if (error || !attemptId) return actionFail(error?.message ?? 'Could not start your test.');
    invalidatePracticeTests();
    revalidatePath('/plan');
    return { ok: true, attemptId };
  }

  // Validate the test exists and is published.
  const { data: test } = await supabase
    .from('practice_tests_v2')
    .select('id, is_published, deleted_at, is_adaptive')
    .eq('id', testId)
    .maybeSingle();
  if (!test || !test.is_published || test.deleted_at) {
    return actionFail('Test not available');
  }

  // Pick the entry module. For full tests and RW-only attempts that's
  // RW module 1 std; for MATH-only it's MATH module 1 std. Adaptive
  // routing for module 1 → module 2 still applies within the chosen
  // section.
  const firstSubject = sectionsOnly === 'MATH' ? 'MATH' : 'RW';
  const { data: firstModule } = await supabase
    .from('practice_test_modules_v2')
    .select('id, subject_code, module_number, route_code, time_limit_seconds')
    .eq('practice_test_id', testId)
    .eq('subject_code', firstSubject)
    .eq('module_number', 1)
    .eq('route_code', 'std')
    .maybeSingle();
  if (!firstModule) {
    return actionFail(`This test is missing its first ${firstSubject} module. Contact support.`);
  }

  // Abandon any other in-progress attempt for this user so the
  // state machine stays well-defined: at most one active test per
  // student.
  await supabase
    .from('practice_test_attempts_v2')
    .update({ status: 'abandoned', finished_at: new Date().toISOString() })
    .eq('user_id', user.id)
    .eq('status', 'in_progress');

  const { data: attempt, error: attemptErr } = await supabase
    .from('practice_test_attempts_v2')
    .insert({
      user_id: user.id,
      practice_test_id: testId,
      status: 'in_progress',
      source: 'app',
      time_multiplier: timeMultiplier,
      sections_only: sectionsOnly,
    })
    .select('id')
    .single();
  if (attemptErr || !attempt) return actionFail(`Start failed: ${attemptErr?.message}`);

  const { data: moduleAttempt, error: moduleErr } = await supabase
    .from('practice_test_module_attempts_v2')
    .insert({
      practice_test_attempt_id: attempt.id,
      practice_test_module_id: firstModule.id,
    })
    .select('id')
    .single();
  if (moduleErr || !moduleAttempt) return actionFail(`Start failed: ${moduleErr?.message}`);

  invalidatePracticeTests();
  return {
    ok: true,
    attemptId: attempt.id,
    moduleAttemptId: moduleAttempt.id,
  };
}

// ──────────────────────────────────────────────────────────────
// recordItemAnswer
// ──────────────────────────────────────────────────────────────

export async function recordItemAnswer(_prev, formData) {
  let ctx;
  try { ctx = await requireUser(); }
  catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error');
  }
  const { user, supabase } = ctx;

  const moduleAttemptId = String(formData.get('moduleAttemptId') ?? '');
  const moduleItemId    = String(formData.get('moduleItemId') ?? '');
  const optionId        = formData.get('optionId');
  const responseText    = (formData.get('responseText') ?? '').toString().trim();
  if (!moduleAttemptId || !moduleItemId) return actionFail('Missing ids');

  // Time delta (ms) the client has ticked since its last save.
  // Clamp to sane bounds so a rogue client can't backfill an hour
  // of time onto one question. The server accumulates across
  // saves so partial progress isn't lost.
  const rawDelta = Number(formData.get('timeSpentMs') ?? 0);
  const timeDelta = Number.isFinite(rawDelta) && rawDelta > 0
    ? Math.min(Math.round(rawDelta), 3_600_000)
    : 0;

  const hasAnswer = (optionId != null && optionId !== '') ||
                    (responseText != null && responseText !== '');
  if (!hasAnswer && timeDelta === 0) {
    return actionFail('Nothing to record');
  }

  // All three lookups key off client-supplied ids and are pure reads
  // under RLS — run them concurrently. Nothing is written until every
  // ownership/status check below has passed.
  const [
    { data: moduleAttempt },
    { data: moduleItem },
    { data: existingItem },
  ] = await Promise.all([
    supabase
      .from('practice_test_module_attempts_v2')
      .select(`
        id, finished_at, started_at, paused_at,
        practice_test_attempt_id,
        practice_test_module:practice_test_modules_v2(time_limit_seconds),
        practice_test_attempt:practice_test_attempts_v2(user_id, status, time_multiplier)
      `)
      .eq('id', moduleAttemptId)
      .maybeSingle(),
    supabase
      .from('practice_test_module_items_v2')
      .select('id, question:questions_v2(id, question_type, correct_answer)')
      .eq('id', moduleItemId)
      .maybeSingle(),
    supabase
      .from('practice_test_item_attempts_v2')
      .select('id, attempt_id')
      .eq('practice_test_module_attempt_id', moduleAttemptId)
      .eq('practice_test_module_item_id', moduleItemId)
      .maybeSingle(),
  ]);
  if (!moduleAttempt) return actionFail('Module not found');
  if (moduleAttempt.practice_test_attempt.user_id !== user.id) return actionFail('Not allowed');
  if (moduleAttempt.finished_at) return actionFail('Module already submitted');
  if (moduleAttempt.practice_test_attempt.status !== 'in_progress') {
    return actionFail('Test is not in progress');
  }
  // Time-only writes against a paused module would bill seconds
  // the student wasn't actually testing for. An answer-bearing
  // write shouldn't happen on a paused module either (the runner
  // is unmounted while paused), but if it does, reject it for
  // the same reason.
  if (moduleAttempt.paused_at) return actionFail('Module is paused');

  // Timer check — reject writes past the grace period. Applies the
  // student's accommodation multiplier to the base time limit.
  const mult = Number(moduleAttempt.practice_test_attempt.time_multiplier) || 1;
  const elapsed = (Date.now() - new Date(moduleAttempt.started_at).getTime()) / 1000;
  const limit   = moduleAttempt.practice_test_module.time_limit_seconds * mult + GRACE_SECONDS;
  if (elapsed > limit) return actionFail('Time is up for this module');

  // Question row (fetched above via the module-item join) gives us
  // the correct_answer we need to grade.
  if (!moduleItem || !moduleItem.question) return actionFail('Question not found');

  const isCorrect = hasAnswer
    ? gradeAnswer(moduleItem.question, { optionId, responseText })
    : false;

  // Build the patch — answer fields only if an answer was sent,
  // so a time-only save doesn't blank out a student's previously
  // selected option.
  const attemptPatch = {};
  if (hasAnswer) {
    attemptPatch.is_correct = isCorrect;
    attemptPatch.selected_option_id = null;
    attemptPatch.response_text = moduleItem.question.question_type === 'spr'
      ? responseText
      : (optionId ?? null);
    attemptPatch.source = 'practice_test';
  }

  // Apply this save to an attempts row that already exists for the
  // item. Time accumulates via the increment_attempt_time RPC — a
  // visibilitychange beacon and this save can land concurrently,
  // and the old read-then-write pattern lost one of the two deltas
  // when they raced. The answer-field patch is a plain update; the
  // two writes are independent, so run them together.
  const applyToExisting = async (attemptId) => {
    await Promise.all([
      timeDelta > 0
        ? supabase.rpc('increment_attempt_time', {
            p_attempt_id: attemptId,
            p_delta_ms: timeDelta,
          })
        : Promise.resolve(),
      Object.keys(attemptPatch).length > 0
        ? supabase
            .from('attempts')
            .update(attemptPatch)
            .eq('id', attemptId)
        : Promise.resolve(),
    ]);
  };

  if (existingItem) {
    await applyToExisting(existingItem.attempt_id);
    return { ok: true, isCorrect: hasAnswer ? isCorrect : null, itemAttemptId: existingItem.id };
  }

  // No existing item row yet. Either a fresh answer or a time-only
  // save on a question the student hasn't touched — in both cases
  // we create an attempts row + item-attempt link. Placeholder
  // fields for the time-only case match the mark-for-review path.
  // The claim can lose to a concurrent first touch (typically the
  // time-ping beacon); then it hands back the winner's row and this
  // save is applied there, exactly as if the lookup had found it.
  const claim = await claimItemAttempt(supabase, {
    moduleAttemptId,
    moduleItemId,
    attempt: {
      ...attemptPatch,
      user_id: user.id,
      question_id: moduleItem.question.id,
      ...(hasAnswer ? {} : {
        is_correct: false,
        selected_option_id: null,
        response_text: null,
        source: 'practice_test',
      }),
      ...(timeDelta > 0 ? { time_spent_ms: timeDelta } : {}),
    },
  });
  if (!claim.ok) return actionFail(`Record failed: ${claim.error}`);
  if (!claim.created) await applyToExisting(claim.attemptId);

  return { ok: true, isCorrect: hasAnswer ? isCorrect : null, itemAttemptId: claim.itemAttemptId };
}

// ──────────────────────────────────────────────────────────────
// toggleMarkForReview
// ──────────────────────────────────────────────────────────────

export async function toggleMarkForReview(_prev, formData) {
  let ctx;
  try { ctx = await requireUser(); }
  catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error');
  }
  const { user, supabase } = ctx;

  const moduleAttemptId = String(formData.get('moduleAttemptId') ?? '');
  const moduleItemId    = String(formData.get('moduleItemId') ?? '');
  if (!moduleAttemptId || !moduleItemId) return actionFail('Missing ids');

  // Verify ownership via the module attempt → test attempt chain.
  const { data: moduleAttempt } = await supabase
    .from('practice_test_module_attempts_v2')
    .select('id, finished_at, practice_test_attempt:practice_test_attempts_v2(user_id)')
    .eq('id', moduleAttemptId)
    .maybeSingle();
  if (!moduleAttempt) return actionFail('Module not found');
  if (moduleAttempt.practice_test_attempt.user_id !== user.id) return actionFail('Not allowed');
  if (moduleAttempt.finished_at) return actionFail('Module already submitted');

  const { data: existing } = await supabase
    .from('practice_test_item_attempts_v2')
    .select('id, marked_for_review, attempt_id')
    .eq('practice_test_module_attempt_id', moduleAttemptId)
    .eq('practice_test_module_item_id', moduleItemId)
    .maybeSingle();

  if (existing) {
    const next = !existing.marked_for_review;
    await supabase
      .from('practice_test_item_attempts_v2')
      .update({ marked_for_review: next })
      .eq('id', existing.id);
    return { ok: true, marked: next };
  }

  // No item row yet (student hasn't answered) — create a placeholder
  // attempts row so we can link. The placeholder is an unanswered
  // attempt (response_text = null, is_correct = false). It gets
  // replaced when the student actually answers via recordItemAnswer.
  const { data: moduleItem } = await supabase
    .from('practice_test_module_items_v2')
    .select('question_id')
    .eq('id', moduleItemId)
    .maybeSingle();
  if (!moduleItem) return actionFail('Question not found');

  const claim = await claimItemAttempt(supabase, {
    moduleAttemptId,
    moduleItemId,
    markedForReview: true,
    attempt: {
      user_id: user.id,
      question_id: moduleItem.question_id,
      is_correct: false,
      selected_option_id: null,
      response_text: null,
      source: 'practice_test',
    },
  });
  if (!claim.ok) return actionFail(`Could not create flag placeholder: ${claim.error}`);
  if (claim.created) return { ok: true, marked: true, itemAttemptId: claim.itemAttemptId };

  // A concurrent first touch (answer save / time-ping) created the
  // row between our lookup and our insert. Toggle it, same as the
  // existing-row branch above would have.
  const next = !claim.markedForReview;
  await supabase
    .from('practice_test_item_attempts_v2')
    .update({ marked_for_review: next })
    .eq('id', claim.itemAttemptId);
  return { ok: true, marked: next, itemAttemptId: claim.itemAttemptId };
}

// ──────────────────────────────────────────────────────────────
// pauseTestModule — Save-and-Exit support.
//
// Stamps paused_at = now() and paused_at_position = the question
// the student was on. The runner's countdown is derived from
// (started_at, time_limit_seconds) on the module, so we don't
// need to write a "remaining" field — resume shifts started_at
// forward by the pause duration and the timer picks up where it
// left off.
//
// Idempotent: pausing an already-paused module is a no-op (we
// keep the original paused_at so the resume math still uses the
// real pause start, not a re-pause click).
// ──────────────────────────────────────────────────────────────

export async function pauseTestModule(_prev, formData) {
  let ctx;
  try { ctx = await requireUser(); }
  catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error');
  }
  const { user, supabase } = ctx;

  const moduleAttemptId = String(formData.get('moduleAttemptId') ?? '');
  if (!moduleAttemptId) return actionFail('Missing moduleAttemptId');

  const positionRaw = formData.get('position');
  const position = positionRaw == null ? null : Number(positionRaw);
  if (position != null && (!Number.isInteger(position) || position < 0)) {
    return actionFail('Invalid position');
  }

  const { data: moduleAttempt } = await supabase
    .from('practice_test_module_attempts_v2')
    .select(`
      id, finished_at, paused_at,
      practice_test_attempt:practice_test_attempts_v2(user_id, status)
    `)
    .eq('id', moduleAttemptId)
    .maybeSingle();
  if (!moduleAttempt) return actionFail('Module not found');
  if (moduleAttempt.practice_test_attempt.user_id !== user.id) {
    return actionFail('Not allowed');
  }
  if (moduleAttempt.finished_at) return actionFail('Module already submitted');
  if (moduleAttempt.practice_test_attempt.status !== 'in_progress') {
    return actionFail('Test is not in progress');
  }
  // Already paused — leave paused_at alone so a double-click
  // doesn't shift the resume math.
  if (moduleAttempt.paused_at) return { ok: true, alreadyPaused: true };

  const { error } = await supabase
    .from('practice_test_module_attempts_v2')
    .update({
      paused_at: new Date().toISOString(),
      paused_at_position: position,
    })
    .eq('id', moduleAttemptId);
  if (error) return actionFail(error.message);
  invalidatePracticeTests();
  return { ok: true };
}

// ──────────────────────────────────────────────────────────────
// resumeTestModule
//
// Clears paused_at + paused_at_position and shifts started_at
// forward by the pause duration so the countdown picks up at the
// same remaining time. Returns the position the student was on
// when they paused so the entry-page redirect can drop them back
// on the same question.
// ──────────────────────────────────────────────────────────────

export async function resumeTestModule(_prev, formData) {
  let ctx;
  try { ctx = await requireUser(); }
  catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error');
  }
  const { user, supabase } = ctx;

  const moduleAttemptId = String(formData.get('moduleAttemptId') ?? '');
  if (!moduleAttemptId) return actionFail('Missing moduleAttemptId');

  const { data: moduleAttempt } = await supabase
    .from('practice_test_module_attempts_v2')
    .select(`
      id, finished_at, started_at, paused_at, paused_at_position,
      practice_test_attempt:practice_test_attempts_v2(user_id, status)
    `)
    .eq('id', moduleAttemptId)
    .maybeSingle();
  if (!moduleAttempt) return actionFail('Module not found');
  if (moduleAttempt.practice_test_attempt.user_id !== user.id) {
    return actionFail('Not allowed');
  }
  if (moduleAttempt.finished_at) return actionFail('Module already submitted');
  if (moduleAttempt.practice_test_attempt.status !== 'in_progress') {
    return actionFail('Test is not in progress');
  }
  // Not paused — return cleanly so the caller can route the
  // student straight into the runner.
  if (!moduleAttempt.paused_at) {
    return { ok: true, position: 0, wasPaused: false };
  }

  const pauseDurationMs =
    Date.now() - new Date(moduleAttempt.paused_at).getTime();
  const newStartedAt = new Date(
    new Date(moduleAttempt.started_at).getTime() + Math.max(0, pauseDurationMs),
  ).toISOString();

  const resumePosition = Number.isInteger(moduleAttempt.paused_at_position)
    ? moduleAttempt.paused_at_position
    : 0;

  const { error } = await supabase
    .from('practice_test_module_attempts_v2')
    .update({
      started_at: newStartedAt,
      paused_at: null,
      paused_at_position: null,
    })
    .eq('id', moduleAttemptId);
  if (error) return actionFail(error.message);
  invalidatePracticeTests();
  return { ok: true, wasPaused: true, position: resumePosition };
}

// ──────────────────────────────────────────────────────────────
// finishModule
// ──────────────────────────────────────────────────────────────

export async function finishModule(_prev, formData) {
  let ctx;
  try { ctx = await requireUser(); }
  catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error');
  }
  const { user, supabase } = ctx;

  const moduleAttemptId = String(formData.get('moduleAttemptId') ?? '');
  if (!moduleAttemptId) return actionFail('Missing moduleAttemptId');

  // Load the module attempt, the module itself, and the parent test
  // attempt + test in one round trip via embedded selects.
  const { data: moduleAttempt } = await supabase
    .from('practice_test_module_attempts_v2')
    .select(`
      id, finished_at,
      practice_test_attempt_id,
      practice_test_module:practice_test_modules_v2(
        id, subject_code, module_number, route_code, practice_test_id
      ),
      practice_test_attempt:practice_test_attempts_v2(
        id, user_id, status, practice_test_id, sections_only,
        practice_test:practice_tests_v2(
          id, is_adaptive, rw_route_threshold, math_route_threshold
        )
      )
    `)
    .eq('id', moduleAttemptId)
    .maybeSingle();
  if (!moduleAttempt) return actionFail('Module not found');
  if (moduleAttempt.practice_test_attempt.user_id !== user.id) return actionFail('Not allowed');
  if (moduleAttempt.finished_at) {
    // Idempotent — if the student double-clicks submit, still return
    // the same routing answer we gave last time.
    return deriveFinishReturn(supabase, moduleAttempt);
  }
  if (moduleAttempt.practice_test_attempt.status !== 'in_progress') {
    return actionFail('Test is not in progress');
  }

  // Count this module's correct answers from practice_test_item_attempts_v2
  // joined with attempts. We use the embedded shape so PostgREST
  // does the join server-side.
  const { data: itemRows } = await supabase
    .from('practice_test_item_attempts_v2')
    .select('attempt:attempts(is_correct)')
    .eq('practice_test_module_attempt_id', moduleAttemptId);

  let correctCount = 0;
  for (const row of itemRows ?? []) {
    if (row.attempt?.is_correct) correctCount += 1;
  }

  // Close the current module.
  await supabase
    .from('practice_test_module_attempts_v2')
    .update({
      finished_at: new Date().toISOString(),
      correct_count: correctCount,
      raw_score: correctCount,
    })
    .eq('id', moduleAttemptId);

  // Decide what happens next.
  const currentModule = moduleAttempt.practice_test_module;
  const test          = moduleAttempt.practice_test_attempt.practice_test;
  const subject       = currentModule.subject_code;
  const moduleNumber  = currentModule.module_number;
  const testId        = test.id;
  const sectionsOnly  = moduleAttempt.practice_test_attempt.sections_only;

  // CASE A: module 1 of a section → route module 2 adaptively.
  if (moduleNumber === 1) {
    const threshold = subject === 'RW' ? test.rw_route_threshold : test.math_route_threshold;
    const preferred = chooseModule2Route({
      subject,
      module1CorrectCount: correctCount,
      threshold,
    });

    // Pick the available route for module 2 — fall back gracefully
    // if the test is missing its hard / easy module. The `order by`
    // is deliberate: resolveRoute's last-resort fallback iterates
    // the Set in insertion order, and without an ORDER BY the
    // physical row order (which for several existing tests happens
    // to be 'easy' first) silently routed every NULL-threshold
    // student to easy.
    const { data: module2Options } = await supabase
      .from('practice_test_modules_v2')
      .select('id, subject_code, module_number, route_code')
      .eq('practice_test_id', testId)
      .eq('subject_code', subject)
      .eq('module_number', 2)
      .order('route_code', { ascending: true });

    const routes = availableRoutes(module2Options ?? [], subject, 2);
    const resolved = resolveRoute(routes, preferred);
    if (!resolved) return actionFail(`Test is missing module 2 for ${subject}`);

    const nextModule = (module2Options ?? []).find((m) => m.route_code === resolved);
    const { data: nextAttempt } = await supabase
      .from('practice_test_module_attempts_v2')
      .insert({
        practice_test_attempt_id: moduleAttempt.practice_test_attempt_id,
        practice_test_module_id: nextModule.id,
      })
      .select('id')
      .single();

    return { ok: true, nextModuleAttemptId: nextAttempt.id, step: 'next-module' };
  }

  // CASE B: module 2 of RW → start Math module 1, unless the
  // student opted into an RW-only attempt, in which case the test
  // ends here and we score off the two RW modules alone.
  if (subject === 'RW' && moduleNumber === 2) {
    if (sectionsOnly === 'RW') {
      await closeTestAttempt(supabase, moduleAttempt.practice_test_attempt_id);
      return {
        ok: true,
        step: 'test-complete',
        attemptId: moduleAttempt.practice_test_attempt_id,
      };
    }
    const { data: mathModule1 } = await supabase
      .from('practice_test_modules_v2')
      .select('id')
      .eq('practice_test_id', testId)
      .eq('subject_code', 'MATH')
      .eq('module_number', 1)
      .eq('route_code', 'std')
      .maybeSingle();
    if (!mathModule1) return actionFail('Test is missing MATH module 1');

    const { data: nextAttempt } = await supabase
      .from('practice_test_module_attempts_v2')
      .insert({
        practice_test_attempt_id: moduleAttempt.practice_test_attempt_id,
        practice_test_module_id: mathModule1.id,
      })
      .select('id')
      .single();

    return { ok: true, nextModuleAttemptId: nextAttempt.id, step: 'section-break' };
  }

  // CASE C: module 2 of Math → test complete.
  if (subject === 'MATH' && moduleNumber === 2) {
    await closeTestAttempt(supabase, moduleAttempt.practice_test_attempt_id);
    return {
      ok: true,
      step: 'test-complete',
      attemptId: moduleAttempt.practice_test_attempt_id,
    };
  }

  return actionFail('Unexpected module state');
}

// Scores the full attempt and flips its status to 'completed'.
// Factored out so deriveFinishReturn (for the double-submit case)
// can reuse it if the test happened to be marked completed mid-
// flight on the initial finishModule.
//
// The scoring + status flip lives in recomputeAttemptScores so the
// import flow (which imports v1 attempts that need to be scored
// against the v2 lookup table) goes through the exact same code
// path. closeTestAttempt only adds the live-submit-only side effect:
// stamping finished_at if it isn't already set. The .is('finished_at',
// null) guard makes a double-call from deriveFinishReturn safe.
async function closeTestAttempt(supabase, attemptId) {
  const { data: updatedRows } = await supabase
    .from('practice_test_attempts_v2')
    .update({ finished_at: new Date().toISOString() })
    .eq('id', attemptId)
    .is('finished_at', null)
    .select('user_id, practice_test_id, plan_task_id');

  await recomputeAttemptScores(supabase, attemptId);

  // Mirror the question-assignment auto-completion path
  // (markAssignmentCompletedIfDone in lib/practice/session-actions.ts).
  // When this attempt's user has any practice-test assignments pointing
  // at this practice_test_id with an open assignment_students_v2 row,
  // flip completed_at to now so the assignment shows up in the tutor's
  // recent-completions panel and the student's recently-finished list.
  // Idempotent — the IS NULL guard on completed_at protects against
  // double calls (e.g. deriveFinishReturn's idempotent re-route).
  const closed = updatedRows?.[0];
  if (closed) {
    invalidatePracticeTests();
    if (closed.plan_task_id) {
      revalidatePath('/plan');
    }
    await markPracticeTestAssignmentsCompletedIfDone(
      supabase,
      closed.user_id,
      closed.practice_test_id,
    );
  }
}

// Practice-test counterpart to markAssignmentCompletedIfDone for the
// question-assignment flow. We don't track an explicit attempt ↔
// assignment link on practice_test_attempts_v2; the contract is
// simpler than question assignments: completing any attempt of the
// assigned test counts as completing the assignment. Mark every
// matching open assignment_students_v2 row for this student so a
// rare "student assigned the same test twice" still resolves cleanly.
async function markPracticeTestAssignmentsCompletedIfDone(supabase, userId, practiceTestId) {
  if (!userId || !practiceTestId) return;
  // SAT practice tests only — ACT practice tests have their own
  // attempts table (act_practice_test_attempts) and never appear as
  // assignments_v2 rows today (§3.4 forward-wires ACT assignments).
  const { data: matchingAssignments } = await supabase
    .from('assignments_v2')
    .select('id')
    .eq('assignment_type', 'practice_test')
    .eq('test_type', 'sat')
    .eq('practice_test_id', practiceTestId)
    .is('deleted_at', null);
  const ids = (matchingAssignments ?? []).map((a) => a.id);
  if (ids.length === 0) return;
  await supabase
    .from('assignment_students_v2')
    .update({ completed_at: new Date().toISOString() })
    .eq('student_id', userId)
    .in('assignment_id', ids)
    .is('completed_at', null);
}

// If finishModule runs a second time against an already-closed
// module (double-click), this helper returns the same "where do I
// route next" answer so the client lands in the right place.
async function deriveFinishReturn(supabase, moduleAttempt) {
  const m = moduleAttempt.practice_test_module;
  const sectionsOnly = moduleAttempt.practice_test_attempt?.sections_only ?? null;
  if (m.module_number === 1) {
    const { data: nextRow } = await supabase
      .from('practice_test_module_attempts_v2')
      .select('id, practice_test_module:practice_test_modules_v2(subject_code, module_number)')
      .eq('practice_test_attempt_id', moduleAttempt.practice_test_attempt_id)
      .order('started_at', { ascending: true });
    const next = (nextRow ?? []).find((r) =>
      r.practice_test_module.subject_code === m.subject_code &&
      r.practice_test_module.module_number === 2,
    );
    return next
      ? { ok: true, nextModuleAttemptId: next.id, step: 'next-module' }
      : actionFail('Next module not created');
  }
  // RW mod 2 → MATH mod 1, except RW-only attempts terminate here.
  if (m.subject_code === 'RW' && m.module_number === 2 && sectionsOnly !== 'RW') {
    const { data: nextRow } = await supabase
      .from('practice_test_module_attempts_v2')
      .select('id, practice_test_module:practice_test_modules_v2(subject_code, module_number)')
      .eq('practice_test_attempt_id', moduleAttempt.practice_test_attempt_id);
    const mathMod1 = (nextRow ?? []).find((r) =>
      r.practice_test_module.subject_code === 'MATH' &&
      r.practice_test_module.module_number === 1,
    );
    return mathMod1
      ? { ok: true, nextModuleAttemptId: mathMod1.id, step: 'section-break' }
      : actionFail('Math module 1 not created');
  }
  return {
    ok: true,
    step: 'test-complete',
    attemptId: moduleAttempt.practice_test_attempt_id,
  };
}
