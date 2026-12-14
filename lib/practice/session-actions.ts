// Shared practice-session Server Actions. See
// docs/architecture-plan.md §3.3, §3.4.
//
// submitAnswer is identical for student practice and tutor training
// — both flows use the same grading logic, the same practice_sessions
// ownership check, and the same watermarked rationale delivery. The
// only differences between the two flows are at the wrapper layer:
// the role gate (handled by each tree's page.js) and the URL prefix
// (handled by the basePath prop on PracticeInteractive). The action
// itself runs with requireUser() and verifies session.user_id ===
// auth.uid(), so a tutor answering their own training session gets
// the exact same code path as a student.
//
// This module exists so that both app/next/(student)/practice/s/.../
// and app/next/(tutor)/tutor/training/s/.../ import the same action.
// Phase 2 §3.1 principle: one canonical answer per question.

'use server';

import { sessionAttemptFilter } from '@/lib/practice/attempt-scope';
import { after } from 'next/server';
import { revalidatePath } from 'next/cache';
import { invalidatePracticeSessions, invalidatePracticeTests } from './invalidate';
import { requireUser } from '@/lib/api/auth';
import { actionFail, ApiError } from '@/lib/api/response';
import { rateLimit } from '@/lib/api/rateLimit';
import { actSessionClock, matchesActRunner } from './act-session-clock';
import { completeActSection, finalizeLegacyActSession } from '@/lib/practice-test/act-attempt';
import { applyWatermark } from '@/lib/content/watermark';
import { extractMcqCorrectId, formatSprCorrect } from '@/lib/practice/correct-answer';
import { gradeActMcq } from '@/lib/practice/load-act-question';
import { recordQuestionOutcome } from '@/lib/review/queue';
import { recommendLessonsForSkills } from '@/lib/lesson/recommend';
import { loadDetourPreference } from '@/lib/practice/detour-preference.mjs';
import { gradeSprAnswer } from '@/lib/practice/spr-grade.mjs';
import type { ActionResult, QuestionType } from '@/lib/types';

type SubmitAnswerResult = ActionResult<{
  /** Null in test mode (ACT practice tests): the answer is recorded
   *  but correctness, the correct option and the rationale are all
   *  withheld until the set is submitted. */
  isCorrect: boolean | null;
  questionType: QuestionType;
  correctOptionId: string | null;
  correctAnswerDisplay: string | null;
  rationaleHtml: string | null;
}>;

type SessionLifecycleResult = ActionResult<{
  sessionId: string;
  // Set on ACT practice-test submits — the runner client uses this
  // to route to the ACT results page rather than the standard
  // session-review page.
  actAttemptId?: string | null;
  // Where the runner should send the student next when the server
  // knows better than the client: a multi-section ACT test goes to
  // the attempt page between sections and to results after the last.
  redirectTo?: string | null;
}>;

// practice_sessions.filter_criteria is jsonb; these are the keys the
// session actions read from it. Written by session creation
// (assignment start / practice-test start).
type SessionFilterCriteria = {
  assignment_id?: string;
  kind?: string;
  // Phase 3 multi-section ACT tests: the attempt a section session
  // belongs to (lib/practice-test/act-attempt.ts).
  attempt_id?: string;
} | null;

function sessionCriteria(raw: unknown): SessionFilterCriteria {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as SessionFilterCriteria;
  }
  return null;
}

// Attribution for a new attempt (§1.6). Refines the coarse
// attempts.source into the specific context that drove the attempt, so
// Phase 2 adherence and Phase 3 lesson practice can attribute directly
// instead of re-inferring from session windows. context_id points at
// the driving entity: the assignment for assignment work, else the
// session itself.
function deriveAttemptContext(session: {
  id: string;
  mode?: string | null;
  filter_criteria?: unknown;
}): { context_type: string; context_id: string } {
  const fc = sessionCriteria(session.filter_criteria);
  if (fc?.assignment_id) {
    return { context_type: 'assignment', context_id: fc.assignment_id };
  }
  if (session.mode === 'training') {
    return { context_type: 'training', context_id: session.id };
  }
  if (session.mode === 'review' || fc?.kind === 'weak_queue') {
    return { context_type: 'review', context_id: session.id };
  }
  return { context_type: 'practice', context_id: session.id };
}

/**
 * Submit an answer for the current question in a practice session.
 * Handles both MCQ (optionId) and SPR (responseText) question types.
 *
 * Used by both student practice and tutor training flows — the action
 * doesn't care which tree invoked it, because it runs as the
 * authenticated user and verifies session ownership against
 * auth.uid(). The difference between practice and training is
 * expressed at the session-creation layer (mode='practice' vs
 * 'training'), not here.
 *
 * Uses the (_prev, formData) signature shared by countAvailable /
 * createSession on the start page — the client PracticeInteractive
 * posts a FormData with sessionId, position, and either optionId
 * (MCQ) or responseText (SPR).
 */
export async function submitAnswer(
  _prev: unknown,
  formData: FormData,
): Promise<SubmitAnswerResult> {
  let ctx;
  try {
    ctx = await requireUser();
  } catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error loading user');
  }
  const { user, supabase } = ctx;

  const sessionId = String(formData.get('sessionId') ?? '');
  const position = Number(formData.get('position'));
  const selectedOptionId = formData.get('optionId');
  const responseText = (formData.get('responseText') ?? '').toString().trim();
  // §3.2: how many progressive hints the student revealed before
  // answering. Clamped defensively — the client can't send more than
  // the question has, but the attempt record shouldn't trust it.
  const hintsUsedRaw = Number(formData.get('hintsUsed') ?? 0);
  const hintsUsed = Number.isInteger(hintsUsedRaw)
    ? Math.max(0, Math.min(hintsUsedRaw, 10))
    : 0;
  // Client-reported active ms on this question since the last flush
  // (the runner accumulates earlier unanswered visits client-side and
  // sends the total here). Clamped to [0, 1h] like the practice-test
  // time-ping route; the increment RPCs clamp again server-side.
  const timeSpentRaw = Number(formData.get('timeSpentMs') ?? 0);
  const timeSpentMs = Number.isFinite(timeSpentRaw) && timeSpentRaw > 0
    ? Math.min(Math.round(timeSpentRaw), 3_600_000)
    : 0;

  // Load the session and verify ownership + position. We pull
  // test_type so the grading + write paths fork between SAT (queries
  // questions_v2 + writes attempts) and ACT (act_questions /
  // act_answer_options + act_attempts). See §3.4 — the loader / write-
  // action layer is where the fork lives, the action interface stays
  // unified.
  //
  // Rate limit (120 submits/min per user — a real student does ~1
  // every 30–180s) runs concurrently with the session fetch: both are
  // network round-trips with no data dependency, and nothing is
  // written until both have resolved.
  const [rl, { data: session, error: sessionErr }] = await Promise.all([
    rateLimit(`practice-submit:${user.id}`, { limit: 120, windowMs: 60_000 }),
    supabase
      .from('practice_sessions')
      .select('id, user_id, status, question_ids, filter_criteria, created_at, test_type, mode')
      .eq('id', sessionId)
      .maybeSingle(),
  ]);
  if (!rl.ok) {
    return actionFail('Too many submissions. Please slow down.');
  }
  if (sessionErr || !session) return actionFail('Session not found');
  if (session.user_id !== user.id) return actionFail('Session not found');

  const questionIds: string[] = Array.isArray(session.question_ids)
    ? session.question_ids.filter((q): q is string => typeof q === 'string')
    : [];
  if (!Number.isInteger(position) || position < 0 || position >= questionIds.length) {
    return actionFail('Invalid session position');
  }
  const questionId = questionIds[position];
  const isAct = session.test_type === 'act';
  // ACT practice tests run the shared runner in test mode: answers
  // can be changed until the set is submitted (last answer wins, as
  // on the real test) and no grading leaves the server per question.
  const clock = actSessionClock(session.test_type, session.filter_criteria);
  const isTestMode = !!clock;
  if (clock && (session.status !== 'in_progress' || !matchesActRunner(clock, formData.get('clockVersion')))) {
    return actionFail('This section has changed. Reopen it from Practice Tests.');
  }
  const sessionFloor = session.created_at ?? '1970-01-01T00:00:00Z';

  const assignmentId = sessionCriteria(session.filter_criteria)?.assignment_id;
  const scope = sessionAttemptFilter(session.id, isAct ? 'act' : 'sat', assignmentId);
  const attribution = { practice_session_id: session.id, ...deriveAttemptContext(session) };

  let isCorrect = false;
  let questionType: QuestionType = 'mcq';
  let correctOptionIdOut: string | null = null;
  let correctAnswerDisplay: string | null = null;
  let rationaleHtml: string | null = null;

  if (isAct) {
    // ACT is MCQ-only today. selectedOptionId carries the
    // act_answer_options.id UUID; we grade by looking up the
    // question's correct option and comparing UUIDs.
    if (!selectedOptionId) {
      return actionFail('Please select an option before submitting.');
    }
    // Grade and load the first answer for this specific session in parallel.
    const [grade, { data: questionRow }, { data: existing, error: lookupError }] = await Promise.all([
      gradeActMcq(supabase, questionId, String(selectedOptionId)),
      supabase
        .from('act_questions')
        .select('rationale_html')
        .eq('id', questionId)
        .maybeSingle(),
      supabase
        .from('act_attempts')
        .select('id')
        .eq('user_id', user.id)
        .eq('question_id', questionId)
        .or(scope)
        .gte('created_at', sessionFloor)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle(),
    ]);
    if (lookupError) return actionFail('Could not check previous answers. Please retry.');
    isCorrect = grade.isCorrect;
    correctOptionIdOut = grade.correctOptionId;

    if (!questionRow) return actionFail('Question not found');
    rationaleHtml = applyWatermark(
      (questionRow as { rationale_html: string | null }).rationale_html ?? '',
      user.id,
    );

    if (!existing) {
      const { error: insertErr } = await supabase.from('act_attempts').insert({
        user_id: user.id,
        ...attribution,
        question_id: questionId,
        selected_option_id: String(selectedOptionId),
        is_correct: isCorrect,
        source: isTestMode ? 'practice_test' : 'practice',
        time_spent_ms: timeSpentMs > 0 ? timeSpentMs : null,
      });
      if (insertErr) {
        if (insertErr.code === '23505') return actionFail('Another tab saved this answer. Reload to see it.');
        return actionFail(`Failed to record attempt: ${insertErr.message}`);
      }

      // Spaced-repetition intake for ACT (Phase 4) — the same rule as
      // the SAT branch below: a wrong first answer enqueues the
      // question, a correct one advances it if it was queued. Test
      // mode is excluded: no feedback is shown and the answer can
      // still change until the section closes, so a test-mode first
      // insert is not an outcome.
      if (!isTestMode) {
        const answeredAt = new Date().toISOString();
        after(async () => {
          try {
            await recordQuestionOutcome(
              supabase, user.id, questionId, isCorrect, answeredAt, 'act_question',
            );
          } catch {
            // Swallow — the attempt is recorded either way.
          }
        });
      }
    } else if (isTestMode) {
      // Test mode: the student changed their answer before
      // submitting the set. Overwrite in place so the single row per
      // (question, session window) reflects the final choice — the
      // finalize step, the results page and the session review all
      // read that one row. Time still accumulates.
      // .select() so a row the policy filters out surfaces as a
      // failure instead of a silent zero-row update.
      const { data: updated, error: updateErr } = await supabase
        .from('act_attempts')
        .update({
          selected_option_id: String(selectedOptionId),
          is_correct: isCorrect,
        })
        .eq('id', existing.id)
        .select('id');
      if (updateErr) {
        return actionFail(`Failed to record attempt: ${updateErr.message}`);
      }
      if (!updated || updated.length === 0) {
        return actionFail('Failed to record attempt: answer could not be updated.');
      }
      if (timeSpentMs > 0) {
        await supabase.rpc('increment_act_attempt_time', {
          p_attempt_id: existing.id,
          p_delta_ms: timeSpentMs,
        });
      }
    } else if (timeSpentMs > 0) {
      // Re-submit inside the session window: first-attempt-wins keeps
      // the recorded answer, but the student is still spending time on
      // the question — accumulate it. Atomic RPC (not read-then-write)
      // because a visibilitychange beacon can land concurrently;
      // best-effort because grading feedback must not fail over a
      // timing write.
      await supabase.rpc('increment_act_attempt_time', {
        p_attempt_id: existing.id,
        p_delta_ms: timeSpentMs,
      });
    }
  } else {
    // SAT path. Look up the question from v2 — question_type +
    // rationale_html + correct_answer (jsonb) all live on the single row.
    const [{ data: question }, { data: existing, error: lookupError }] = await Promise.all([
      supabase
        .from('questions_v2')
        .select('question_type, rationale_html, correct_answer')
        .eq('id', questionId)
        .maybeSingle(),
      supabase
        .from('attempts')
        .select('id')
        .eq('user_id', user.id)
        .eq('question_id', questionId)
        .or(scope)
        .gte('created_at', sessionFloor)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle(),
    ]);
    if (lookupError) return actionFail('Could not check previous answers. Please retry.');
    if (!question) return actionFail('Question not found');

    const isSpr = question.question_type === 'spr';
    const correct = question.correct_answer;
    questionType = question.question_type as QuestionType;

    if (isSpr && !responseText) {
      return actionFail('Please enter an answer before submitting.');
    }
    if (!isSpr && !selectedOptionId) {
      return actionFail('Please select an option before submitting.');
    }

    if (isSpr) {
      isCorrect = gradeSprAnswer(responseText, correct);
    } else if (selectedOptionId) {
      isCorrect = gradeMcqAnswer(String(selectedOptionId), correct);
    }

    correctOptionIdOut = !isSpr ? extractMcqCorrectId(correct) : null;
    correctAnswerDisplay = isSpr ? formatSprCorrect(correct) : null;
    rationaleHtml = applyWatermark(question.rationale_html ?? '', user.id);

    // First-attempt-wins inside the session window (checked above,
    // concurrently with the question fetch).
    if (!existing) {
      const { error: insertErr } = await supabase.from('attempts').insert({
        user_id: user.id,
        ...attribution,
        question_id: questionId,
        is_correct: isCorrect,
        selected_option_id: null,
        response_text: isSpr ? responseText : String(selectedOptionId),
        source: 'practice',
        // §3.2 hint usage. Only set when hints were used — mastery
        // (get_skill_mastery_asof) half-weights hint-assisted
        // corrects, and a null response_json means unassisted.
        response_json: hintsUsed > 0 ? { hints_used: hintsUsed } : null,
        time_spent_ms: timeSpentMs > 0 ? timeSpentMs : null,
      });
      if (insertErr) {
        if (insertErr.code === '23505') return actionFail('Another tab saved this answer. Reload to see it.');
        return actionFail(`Failed to record attempt: ${insertErr.message}`);
      }

      // Spaced-repetition intake (§3.1): a wrong answer enqueues the
      // question for review; a correct answer advances it if it was
      // already queued. Keyed to the attempt insert (first-attempt-
      // wins), so re-answers inside one session can't move the
      // schedule. Deferred + best-effort like the assignment
      // bookkeeping below — queue upkeep never delays or breaks the
      // student's Correct/Incorrect feedback.
      const answeredAt = new Date().toISOString();
      after(async () => {
        try {
          await recordQuestionOutcome(supabase, user.id, questionId, isCorrect, answeredAt);
        } catch {
          // Swallow — the attempt is recorded either way.
        }
      });
    } else if (timeSpentMs > 0) {
      // Re-submit inside the session window — same accumulate
      // semantics as the ACT branch above.
      await supabase.rpc('increment_attempt_time', {
        p_attempt_id: existing.id,
        p_delta_ms: timeSpentMs,
      });
    }
  }

  // Assignment auto-completion. The attempts table follows the
  // session's test type (SAT `attempts`, ACT `act_attempts`, Phase 4B);
  // everything else about the check is the same.
  //
  // Deferred via after(): this bookkeeping chain is 4 more DB
  // round-trips and the student's Correct/Incorrect feedback must not
  // wait on it. It was already best-effort (errors swallowed);
  // after() keeps the same semantics but runs it once the response
  // has been sent.
  {
    if (assignmentId) {
      after(async () => {
        try {
          await markAssignmentCompletedIfDone(
            supabase, user.id, assignmentId, sessionFloor, scope, isAct ? 'act_attempts' : 'attempts',
          );
        } catch {
          // Swallow — the student's attempt is recorded either way.
        }
      });
    }
  }

  if (isTestMode) {
    // Nothing that reveals the answer leaves the server mid-test.
    return {
      ok: true,
      isCorrect: null,
      questionType,
      correctOptionId: null,
      correctAnswerDisplay: null,
      rationaleHtml: null,
    };
  }

  return {
    ok: true,
    isCorrect,
    questionType,
    correctOptionId: correctOptionIdOut,
    correctAnswerDisplay,
    rationaleHtml,
  };
}

// ──────────────────────────────────────────────────────────────
// Session lifecycle: Submit Set and Abandon Set
// ──────────────────────────────────────────────────────────────
//
// Both flip practice_sessions.status — submit → 'completed',
// abandon → 'abandoned' — and both verify ownership. Neither is
// destructive on the content side: attempts rows stay where they
// are, and a submitted-but-incomplete session's unanswered
// questions render on the review report as Unanswered via the
// existing firstAttemptByQid-null branch.
//
// Only transition from 'in_progress' — calling submit/abandon on
// an already-closed session is a no-op so double-clicks are safe.

/**
 * Mark a practice session as completed. Callers redirect into the
 * session report afterwards; this action only touches the DB.
 * Any questions the student didn't answer stay unanswered — the
 * review report surfaces them as Unanswered automatically.
 */
export async function submitPracticeSession(
  _prev: unknown,
  formData: FormData,
): Promise<SessionLifecycleResult> {
  let ctx;
  try {
    ctx = await requireUser();
  } catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error loading user');
  }
  const { user, supabase } = ctx;

  const sessionId = String(formData.get('sessionId') ?? '');
  if (!sessionId) return actionFail('sessionId required');

  const { data: session } = await supabase
    .from('practice_sessions')
    .select('id, user_id, status, filter_criteria, test_type, plan_task_id')
    .eq('id', sessionId)
    .maybeSingle();
  if (!session) return actionFail('Session not found');
  if (session.user_id !== user.id) return actionFail('Session not found');
  if (session.status === 'abandoned') return actionFail('Session was abandoned');

  const clock = actSessionClock(session.test_type, session.filter_criteria);
  if (clock && session.status !== 'completed' && !matchesActRunner(clock, formData.get('clockVersion'))) {
    return actionFail('This section has changed. Reopen it from Practice Tests.');
  }

  let actAttemptId: string | null = null;
  let redirectTo: string | null = null;
  const fc = sessionCriteria(session.filter_criteria);
  const isActTest = session.test_type === 'act' && fc?.kind === 'practice_test';
  const isActSection = isActTest && typeof fc?.attempt_id === 'string' && Boolean(fc.attempt_id);
  if (isActTest) {
    // Grade before the generic close; a failed read must leave the
    // runner retryable instead of redirecting to a bogus report.
    if (isActSection) {
      const result = await completeActSection(supabase, user.id, sessionId, clock ? JSON.stringify(clock) : undefined);
      if (!result.ok) return actionFail(result.error);
      actAttemptId = result.attemptId;
      redirectTo = result.redirectTo;
    } else {
      const result = await finalizeLegacyActSession(supabase, user.id, sessionId);
      if (!result.ok) return actionFail(result.error);
      actAttemptId = result.attemptId;
    }
  }

  // Flip the session to completed if it isn't already. The
  // ownership check above covers the security gate; the status
  // guard here just means a re-submit is a no-op write rather
  // than a redundant flip.
  if (!isActSection && session.status !== 'completed') {
    const close = supabase
      .from('practice_sessions')
      .update({
        status: 'completed',
        last_activity_at: new Date().toISOString(),
      })
      .eq('id', sessionId)
      .eq('status', 'in_progress');
    const { data: completed, error } = await (clock
      ? close.eq('filter_criteria', JSON.stringify(clock)) : close).select('id').maybeSingle();
    if (error) return actionFail(`Could not submit session: ${error.message}`);
    if (!completed) {
      // A concurrent Finish may already have succeeded.
      const { data: current } = await supabase.from('practice_sessions')
        .select('status').eq('id', sessionId).eq('user_id', user.id).maybeSingle();
      if (current?.status !== 'completed') return actionFail('Could not confirm that this session finished.');
    }
  }
  invalidatePracticeSessions();
  if (isActTest) invalidatePracticeTests();
  else if (fc?.assignment_id) revalidatePath('/assignments');
  if (fc?.kind === 'srs_due') revalidatePath('/review');
  if (session.plan_task_id) revalidatePath('/plan');

  // Assignment completion. Submit Set is the explicit "I'm done"
  // signal — bump completed_at on every submit (even re-submits)
  // so the report-of-record always points to the latest run.
  // Unlike the per-attempt path this does not require every
  // question to have an attempt: hitting Submit Set means the
  // student/trainee considers the set done, and unanswered items
  // render as Unanswered on the review page.
  const assignmentId = sessionCriteria(session.filter_criteria)?.assignment_id;
  if (assignmentId) {
    // Deferred via after() — 3 DB round-trips of bookkeeping the
    // student's redirect-to-report must not wait on. Same best-effort
    // semantics as before, just off the critical path.
    after(async () => {
      try {
        await markAssignmentCompletedOnSubmit(supabase, user.id, assignmentId);
      } catch {
        // Best-effort. The session is already completed; the only
        // user-visible cost of a failure here is a stale completion
        // timestamp on the assignment junction.
      }
    });
  }

  return { ok: true, sessionId, actAttemptId, redirectTo };
}

/** Save the question the student is viewing before leaving a plan session. */
export async function savePlanPracticePosition(
  sessionId: string,
  position: number,
): Promise<ActionResult> {
  let ctx;
  try {
    ctx = await requireUser();
  } catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Could not save your place. Try again.');
  }
  const { user, supabase } = ctx;
  const now = new Date().toISOString();
  const { data: session } = await supabase.from('practice_sessions')
    .select('question_ids')
    .eq('id', sessionId)
    .eq('user_id', user.id)
    .eq('status', 'in_progress')
    .gt('expires_at', now)
    .maybeSingle();
  if (!Array.isArray(session?.question_ids) || !Number.isInteger(position)
    || position < 0 || position >= session.question_ids.length) {
    return actionFail('Could not save your place. This session may have ended.');
  }

  const { data: saved, error } = await supabase.from('practice_sessions')
    .update({ current_position: position, last_activity_at: now })
    .eq('id', sessionId)
    .eq('user_id', user.id)
    .eq('status', 'in_progress')
    .gt('expires_at', now)
    .select('id')
    .maybeSingle();
  if (error || !saved) return actionFail('Could not save your place. Try again.');
  revalidatePath('/dashboard');
  revalidatePath('/plan');
  return { ok: true };
}

/**
 * Mark a practice session as abandoned. No review report is
 * generated — the session just disappears from the in-progress
 * list. Existing attempts stay on the student's record (they
 * answered those questions, after all).
 */
export async function abandonPracticeSession(
  _prev: unknown,
  formData: FormData,
): Promise<SessionLifecycleResult> {
  let ctx;
  try {
    ctx = await requireUser();
  } catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error loading user');
  }
  const { user, supabase } = ctx;

  const sessionId = String(formData.get('sessionId') ?? '');
  if (!sessionId) return actionFail('sessionId required');

  const { data: session } = await supabase
    .from('practice_sessions')
    .select('id, user_id, status')
    .eq('id', sessionId)
    .maybeSingle();
  if (!session) return actionFail('Session not found');
  if (session.user_id !== user.id) return actionFail('Session not found');

  if (session.status !== 'in_progress') {
    invalidatePracticeSessions();
    return { ok: true, sessionId };
  }

  const { error } = await supabase
    .from('practice_sessions')
    .update({
      status: 'abandoned',
      last_activity_at: new Date().toISOString(),
    })
    .eq('id', sessionId)
    .eq('status', 'in_progress');
  if (error) return actionFail(`Could not abandon session: ${error.message}`);

  invalidatePracticeSessions();
  return { ok: true, sessionId };
}

// ──────────────────────────────────────────────────────────────
// Mark for review
// ──────────────────────────────────────────────────────────────

/**
 * Toggle mark-for-review on a single position inside a practice
 * session. Stores positions as int[] on practice_sessions; the
 * column was added in migration 20240101000037. Cheap, idempotent,
 * and uses an UPDATE with a SQL array operation so two clicks
 * from a flaky network can't drift the state.
 */
export async function togglePracticeMark(
  _prev: unknown,
  formData: FormData,
): Promise<{ ok: true; sessionId: string; position: number; marked: boolean } | { ok: false; error: string }> {
  let ctx;
  try {
    ctx = await requireUser();
  } catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error loading user');
  }
  const { user, supabase } = ctx;

  const sessionId = String(formData.get('sessionId') ?? '');
  const position = Number(formData.get('position') ?? -1);
  if (!sessionId) return actionFail('sessionId required');
  if (!Number.isInteger(position) || position < 0) {
    return actionFail('position required');
  }

  const { data: session } = await supabase
    .from('practice_sessions')
    .select('id, user_id, status, marked_positions')
    .eq('id', sessionId)
    .maybeSingle();
  if (!session) return actionFail('Session not found');
  if (session.user_id !== user.id) return actionFail('Session not found');
  if (session.status !== 'in_progress') {
    return actionFail('Session not in progress');
  }

  const current: number[] = Array.isArray(session.marked_positions)
    ? session.marked_positions
    : [];
  const isMarked = current.includes(position);
  const next = isMarked
    ? current.filter((p) => p !== position)
    : [...current, position];

  const { error } = await supabase
    .from('practice_sessions')
    .update({
      marked_positions: next,
      last_activity_at: new Date().toISOString(),
    })
    .eq('id', sessionId)
    .eq('status', 'in_progress');
  if (error) return actionFail(`Could not update mark: ${error.message}`);

  return { ok: true, sessionId, position, marked: !isMarked };
}

// ──────────────────────────────────────────────────────────────
// Dynamic detours (§3.2)
// ──────────────────────────────────────────────────────────────
//
// When a student misses repeatedly mid-session, the runner offers a
// step back instead of marching on: append a lower-difficulty
// same-skill question to the walk, or link out to the skill's tagged
// lesson (§3.3 resolver). Two actions: a read-only probe the client
// calls when a miss streak hits the threshold (so the card only
// offers options that actually exist), and the injection itself.
//
// Session-model constraints (why this is append-only):
// - marked_positions is a positional int[] and the review report maps
//   question_ids by index — inserting mid-array would silently shift
//   both. Appending is invisible to them.
// - Completion is `position >= question_ids.length` in the loader, so
//   a longer walk just moves the finish line; the plan-task trigger
//   keys on plan_task_id only.
// - The runner client owns the return hop (answer the detour, then
//   jump back to where the student left off) — see
//   PracticeInteractive's detourReturnRef.
//
// Student practice/review sessions only: training is tutor self-drill
// (no scaffolding, and /learn is a student route), and the test runner
// is a separate component that never reaches these actions (Bluebook
// parity). SAT only — the detour queries read questions_v2.
//
// The whole feature is switchable per student
// (profiles.practice_detours_enabled — off by default for a student
// with an assigned tutor, so a crafted assignment runs as it was
// built). The runner hides the offer client-side, and
// loadDetourSession re-checks it here so a direct action call can't
// inject a question the student opted out of.

const DETOUR_MAX_PER_SESSION = 2;
const DETOUR_MODES = new Set(['practice', 'review']);
// Unrated questions are treated as hardest, so a detour from an
// unrated question may offer any rated one.
const DETOUR_UNRATED_DIFFICULTY = 4;

type DetourSession = {
  id: string;
  question_ids: string[];
  filter_criteria: Record<string, unknown>;
  detour_count: number;
};

type DetourOptionsResult = ActionResult<{
  easierAvailable: boolean;
  lesson: { lessonId: string; title: string } | null;
}>;

type DetourInjectResult = ActionResult<{
  // Index of the appended question and the new walk length.
  position: number;
  total: number;
}>;

/** Load + guard a session for detour actions. Returns null (with a
 *  reason) rather than throwing so both actions fail soft. */
async function loadDetourSession(
  supabase: Awaited<ReturnType<typeof requireUser>>['supabase'],
  userId: string,
  sessionId: string,
): Promise<{ session: DetourSession; error: null } | { session: null; error: string }> {
  const { data: session } = await supabase
    .from('practice_sessions')
    .select('id, user_id, status, mode, test_type, question_ids, filter_criteria')
    .eq('id', sessionId)
    .maybeSingle();
  if (!session || session.user_id !== userId) {
    return { session: null, error: 'Session not found' };
  }
  if (session.status !== 'in_progress') {
    return { session: null, error: 'Session not in progress' };
  }
  if (session.test_type !== 'sat' || !DETOUR_MODES.has(session.mode ?? '')) {
    return { session: null, error: 'Detours are not available in this session' };
  }
  const { enabled } = await loadDetourPreference(supabase, userId);
  if (!enabled) {
    return { session: null, error: 'Step-back offers are turned off for this student' };
  }
  const fc =
    session.filter_criteria && typeof session.filter_criteria === 'object'
    && !Array.isArray(session.filter_criteria)
      ? (session.filter_criteria as Record<string, unknown>)
      : {};
  const detourCountRaw = fc.detour_count;
  const detourCount = typeof detourCountRaw === 'number' && Number.isInteger(detourCountRaw)
    ? detourCountRaw
    : 0;
  if (detourCount >= DETOUR_MAX_PER_SESSION) {
    return { session: null, error: 'No more detours in this session' };
  }
  const questionIds: string[] = Array.isArray(session.question_ids)
    ? session.question_ids.filter((q): q is string => typeof q === 'string')
    : [];
  return {
    session: { id: session.id, question_ids: questionIds, filter_criteria: fc, detour_count: detourCount },
    error: null,
  };
}

/** Current question's scope, for the easier-candidate query. */
async function loadDetourAnchor(
  supabase: Awaited<ReturnType<typeof requireUser>>['supabase'],
  questionIds: string[],
  position: number,
) {
  if (!Number.isInteger(position) || position < 0 || position >= questionIds.length) {
    return null;
  }
  const { data: q } = await supabase
    .from('questions_v2')
    .select('skill_code, difficulty, drill_lesson_id')
    .eq('id', questionIds[position])
    .maybeSingle();
  if (!q || (!q.skill_code && !q.drill_lesson_id)) return null;
  return {
    skillCode: q.skill_code,
    lessonId: q.drill_lesson_id,
    difficulty: q.difficulty ?? DETOUR_UNRATED_DIFFICULTY,
  };
}

/** Easier questions from the same lesson or standard-bank skill. */
async function findEasierCandidates(
  supabase: Awaited<ReturnType<typeof requireUser>>['supabase'],
  anchor: { skillCode: string | null; lessonId: string | null; difficulty: number },
  excludeIds: string[],
  limit: number,
) {
  const query = supabase
    .from('questions_v2')
    .select('id, difficulty, display_code')
    .eq('is_published', true)
    .eq('is_broken', false)
    .is('deleted_at', null)
    .not('difficulty', 'is', null)
    .lt('difficulty', anchor.difficulty)
    .order('difficulty', { ascending: true })
    .order('display_code', { ascending: true })
    .limit(limit + excludeIds.length);
  const { data } = await (anchor.lessonId
    ? query.eq('pool', 'lesson_drill').eq('drill_lesson_id', anchor.lessonId)
    : query.eq('pool', 'standard').eq('skill_code', anchor.skillCode!));
  const excluded = new Set(excludeIds);
  return (data ?? []).filter((q) => !excluded.has(q.id)).slice(0, limit);
}

/**
 * Probe what a detour could offer at this position: whether an easier
 * same-skill question exists, and whether the skill has a tagged
 * published lesson. Read-only; the client calls it once when a miss
 * streak hits the threshold, and only renders the card when at least
 * one option exists.
 */
export async function getDetourOptions(
  _prev: unknown,
  formData: FormData,
): Promise<DetourOptionsResult> {
  let ctx;
  try {
    ctx = await requireUser();
  } catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error loading user');
  }
  const { user, supabase } = ctx;

  const sessionId = String(formData.get('sessionId') ?? '');
  const position = Number(formData.get('position') ?? -1);
  const loaded = await loadDetourSession(supabase, user.id, sessionId);
  if (!loaded.session) return actionFail(loaded.error);

  const anchor = await loadDetourAnchor(supabase, loaded.session.question_ids, position);
  if (!anchor) return actionFail('No skill attached to this question');

  const [candidates, lessonRecs] = await Promise.all([
    findEasierCandidates(supabase, anchor, loaded.session.question_ids, 1),
    recommendLessonsForSkills(supabase, [anchor.lessonId ? null : anchor.skillCode]),
  ]);
  const lesson = anchor.skillCode ? lessonRecs.get(anchor.skillCode)?.[0] : null;

  return {
    ok: true,
    easierAvailable: candidates.length > 0,
    lesson: lesson ? { lessonId: lesson.lessonId, title: lesson.title } : null,
  };
}

/**
 * Append a lower-difficulty same-skill question to the session walk.
 * Prefers questions the student has never attempted. Capped at
 * DETOUR_MAX_PER_SESSION per session (tracked on filter_criteria) so
 * a rough day can't balloon a 10-question drill indefinitely.
 */
export async function injectEasierQuestion(
  _prev: unknown,
  formData: FormData,
): Promise<DetourInjectResult> {
  let ctx;
  try {
    ctx = await requireUser();
  } catch (err) {
    if (err instanceof ApiError) return err.toActionResult();
    return actionFail('Unexpected error loading user');
  }
  const { user, supabase } = ctx;

  const rl = await rateLimit(`detour:${user.id}`, { limit: 10, windowMs: 60_000 });
  if (!rl.ok) return actionFail('Too many detours. Please slow down.');

  const sessionId = String(formData.get('sessionId') ?? '');
  const position = Number(formData.get('position') ?? -1);
  const loaded = await loadDetourSession(supabase, user.id, sessionId);
  if (!loaded.session) return actionFail(loaded.error);
  const { session } = loaded;

  const anchor = await loadDetourAnchor(supabase, session.question_ids, position);
  if (!anchor) return actionFail('No skill attached to this question');

  const candidates = await findEasierCandidates(
    supabase, anchor, session.question_ids, 25,
  );
  if (candidates.length === 0) {
    return actionFail('No easier question available for this skill');
  }

  // Prefer a question the student has never attempted — the detour
  // should rebuild footing on fresh ground, not replay old answers.
  const candidateIds = candidates.map((c) => c.id);
  const { data: answered } = await supabase
    .from('attempts')
    .select('question_id')
    .eq('user_id', user.id)
    .in('question_id', candidateIds);
  const answeredSet = new Set((answered ?? []).map((r) => r.question_id));
  const pick = candidates.find((c) => !answeredSet.has(c.id)) ?? candidates[0];

  const newIndex = session.question_ids.length;
  const priorPositions = Array.isArray(session.filter_criteria.detour_positions)
    ? session.filter_criteria.detour_positions
    : [];
  const { error } = await supabase
    .from('practice_sessions')
    .update({
      question_ids: [...session.question_ids, pick.id],
      filter_criteria: {
        ...session.filter_criteria,
        detour_count: session.detour_count + 1,
        detour_positions: [...priorPositions, newIndex],
      },
      last_activity_at: new Date().toISOString(),
    })
    .eq('id', sessionId)
    .eq('status', 'in_progress');
  if (error) return actionFail(`Could not add the question: ${error.message}`);

  return { ok: true, position: newIndex, total: newIndex + 1 };
}

// ──────────────────────────────────────────────────────────────
// Assignment auto-completion
// ──────────────────────────────────────────────────────────────
//
// "Completed" = the student has at least one attempt against every
// question in the assignment's question_ids, made within the current
// session, using its ID and a bounded fallback for older records. Order-
// independent, so skipping around or returning later both work
// correctly.
//
// The window floor is essential, not cosmetic. An assignment session
// is a "fresh attempt": the runner scopes a question's saved answer to
// session.created_at (load-question.ts: `since = sessionCreatedAt`),
// and submitAttempt records a new attempt per session window for the
// same reason. If completion counted all-time attempts instead, a
// student who had already practiced these questions elsewhere would
// trip completion on their first in-session answer — which flips the
// in_progress session to 'completed' via closeOpenSessionsForAssignment.
// Continue then can't find an in_progress session to resume, mints a
// fresh one, and every in-window answer falls below the new floor:
// the whole assignment renders undone. Scoping the count to the
// session floor keeps this detector in agreement with what the student
// actually answered in this attempt.
//
// We query attempts directly instead of question_status: the latter
// is maintained by a legacy RPC that may not exist in every
// environment (see the "legacy helper may not exist" comment above),
// and attempts is the authoritative record anyway. An index on
// attempts(user_id, question_id) makes the IN-lookup cheap.
//
// The UPDATE is guarded by completed_at IS NULL — two near-
// simultaneous attempts can't race-set it twice, and once set, it
// stays set.
//
// Only runs for 'questions' assignments: for 'practice_test' and
// 'lesson', completion is a different concept and lives elsewhere.
async function markAssignmentCompletedIfDone(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  userId: string,
  assignmentId: string,
  sessionFloor: string,
  scope: string,
  // Which bank the assignment's question_ids live in: SAT
  // `attempts` (questions_v2 ids) or ACT `act_attempts`
  // (act_questions ids). The ids never collide, so the table is
  // the only thing that differs.
  attemptsTable: 'attempts' | 'act_attempts' = 'attempts',
): Promise<void> {
  const { data: assignment } = await supabase
    .from('assignments_v2')
    .select('id, assignment_type, question_ids')
    .eq('id', assignmentId)
    .maybeSingle();
  if (!assignment) return;
  // lesson_pack materializes its pack's question_ids into the same
  // column at creation and is started / displayed / progressed exactly
  // like a 'questions' assignment everywhere else (start action, detail
  // page, list page). Gate completion on the same pair so a finished
  // lesson_pack actually records completed_at — otherwise it stays
  // "pending" forever, the detail CTA stays "Continue" instead of
  // flipping to "Redo" + "View report", and Continue mints a fresh
  // blank session past the answers' created_at floor.
  if (assignment.assignment_type !== 'questions'
      && assignment.assignment_type !== 'lesson_pack') return;

  const questionIds: string[] = Array.isArray(assignment.question_ids)
    ? assignment.question_ids
    : [];
  if (questionIds.length === 0) return;

  const { data: attempted } = await supabase
    .from(attemptsTable)
    .select('question_id')
    .eq('user_id', userId)
    .in('question_id', questionIds)
    .or(scope)
    .gte('created_at', sessionFloor);

  const distinct = new Set(
    ((attempted ?? []) as Array<{ question_id: string }>).map((r) => r.question_id),
  );
  if (distinct.size < questionIds.length) return;

  await supabase
    .from('assignment_students_v2')
    .update({ completed_at: new Date().toISOString() })
    .eq('assignment_id', assignmentId)
    .eq('student_id', userId)
    .is('completed_at', null);

  await closeOpenSessionsForAssignment(supabase, userId, assignmentId);
}

// Submit Set companion to markAssignmentCompletedIfDone. The
// per-attempt helper above only flips completed_at when every
// question has been attempted and only on the first crossing —
// good for "auto-complete on the last answer" semantics. This
// helper is fired from submitPracticeSession when the set is
// explicitly submitted, so it always bumps completed_at to now,
// even if the student didn't answer everything and even if the
// assignment was already completed. That's how a re-do flows back
// into the same assignment slot: the latest submit wins.
async function markAssignmentCompletedOnSubmit(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  userId: string,
  assignmentId: string,
): Promise<void> {
  const { data: assignment } = await supabase
    .from('assignments_v2')
    .select('id, assignment_type')
    .eq('id', assignmentId)
    .maybeSingle();
  if (!assignment) return;
  // lesson_pack is treated like 'questions' everywhere else; include it
  // here too so Submit Set stamps completed_at (and closes the session)
  // for a finished lesson_pack. See markAssignmentCompletedIfDone.
  if (assignment.assignment_type !== 'questions'
      && assignment.assignment_type !== 'lesson_pack') return;

  await supabase
    .from('assignment_students_v2')
    .update({ completed_at: new Date().toISOString() })
    .eq('assignment_id', assignmentId)
    .eq('student_id', userId);

  await closeOpenSessionsForAssignment(supabase, userId, assignmentId);
}

// Flip every in_progress practice_session for this (user, assignment)
// to completed. Called by both completion-marker paths above so the
// session table can't lag the assignment table. Without this, an
// assignment row's completed_at can be set while a sibling session
// stays in_progress, which the tutor students page treats as "report
// not ready" and hides the deep-link.
async function closeOpenSessionsForAssignment(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  userId: string,
  assignmentId: string,
): Promise<void> {
  await supabase
    .from('practice_sessions')
    .update({
      status: 'completed',
      last_activity_at: new Date().toISOString(),
    })
    .eq('user_id', userId)
    .eq('status', 'in_progress')
    .eq('filter_criteria->>assignment_id', assignmentId);
}

// MCQ grading against v2's object-shaped correct_answer:
//   { option_label: "B" }                     → single-answer
//   { option_labels: ["A","C"], option_label: null } → multi-answer
// Legacy shapes ("B" as a plain string, or ["A","C"] as a bare
// array) stay accepted for any row that still surfaces them.
function gradeMcqAnswer(selectedId: string, correct: unknown): boolean {
  if (correct == null) return false;
  if (typeof correct === 'string') return correct === selectedId;
  if (Array.isArray(correct)) return correct.map(String).includes(selectedId);
  if (typeof correct === 'object') {
    const obj = correct as { option_label?: unknown; option_labels?: unknown };
    if (typeof obj.option_label === 'string' && obj.option_label) {
      return obj.option_label === selectedId;
    }
    if (Array.isArray(obj.option_labels) && obj.option_labels.length > 0) {
      return obj.option_labels.map(String).includes(selectedId);
    }
  }
  return false;
}

// ──────────────────────────────────────────────────────────────
// SPR grading lives in lib/practice/spr-grade.mjs (shared with the
// practice-test grader and the lesson runtime's numeric checks).
// ──────────────────────────────────────────────────────────────

