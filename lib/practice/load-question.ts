// Shared per-position loader for the practice / training session
// runners. Both server pages (app/next/(student)/practice/s/...
// and app/next/(tutor)/tutor/training/practice/s/...) call this on
// initial render, and the loadQuestionAction Server Action calls it
// for client-driven next/prev navigation. One canonical query path,
// one canonical view-model.
//
// The runner's "next button" used to be a full route change to a new
// [position] segment, which forced page.js to re-run end-to-end and
// re-mounted the client island. Centralizing the load here is what
// lets PracticeInteractive ask for "the data for position N" without
// re-routing — see lib/practice/load-question-action.ts and
// docs/architecture-plan.md §3.7 (Server-Component-protected content
// + client-driven question navigation).
//
// Returns a discriminated union so callers can switch on `.kind`:
//
//   ok      → render the question
//   removed → question is unavailable; render the soft "removed"
//             state with the question map still visible
//   expired / completed / abandoned / past_end → caller should
//             redirect to the URL in `redirectTo`
//   not_found → caller should call notFound() (server) or surface
//             an error (action)
//
// The loader does NOT call requireUser() — the caller passes its
// already-resolved auth context. Both server pages already have it
// (from their own requireUser()); the Server Action calls
// requireUser() once and passes it down. This keeps the loader
// itself a pure data step, so wrapping it in React.cache or a unit
// test doesn't need to mock auth.

import { applyWatermark } from '@/lib/content/watermark';
// Shared .mjs MathJax renderer (also used by the drafts preview);
// no type declarations.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore
import { safeRender } from '@/lib/content/render-math.mjs';
import { loadReviewData } from '@/lib/practice/load-review-data';
import { loadDesmosSavedState } from '@/lib/practice/load-desmos-saved-state';
import { loadConceptTags } from '@/lib/practice/load-concept-tags';
import { loadQuestionNotes } from '@/lib/practice/load-question-notes';
import { inferLayoutMode } from '@/lib/ui/question-layout';
import { actSessionClock, remainingActTime } from './act-session-clock';
import { isCalculatorEligible } from '@/lib/practice/act-taxonomy';
import {
  loadActQuestionContent,
  loadActLastAttempt,
  loadActSessionAttempts,
  loadActPublishedFlags,
  buildActMapItems,
  loadActReviewData,
} from '@/lib/practice/load-act-question';
import type { UserRole } from '@/lib/types';

// Mirrors CALCULATOR_DOMAINS in PracticeInteractive / ReviewInteractive.
// Drives whether the loader fires loadDesmosSavedState — SAT math
// codes + ACT 'math'.
const DESMOS_DOMAINS = new Set(['H', 'P', 'Q', 'S', 'math']);

export type SessionMode = 'practice' | 'training' | 'review';
// 'answered' is the test-mode value (ACT practice tests): the student
// saved an answer but correctness is withheld until the set is
// submitted. Mirrors lib/types/practice.ts.
export type MapItemStatus = 'unanswered' | 'answered' | 'correct' | 'incorrect' | 'removed';

export interface MapItem {
  position: number;
  status: MapItemStatus;
  marked?: boolean;
  /** Domain code for the underlying questions_v2 row. Used by the
   *  navigator strip to tint cells by subject so the strip reads as
   *  a session map (RW orange / Math blue). Null on removed rows. */
  domainCode?: string | null;
}

export interface QuestionOption {
  id: string;
  ordinal: number;
  label: string;
  content_html: string;
}

export interface QuestionTaxonomy {
  domain_code: string | null;
  domain_name: string | null;
  skill_code: string | null;
  skill_name: string | null;
  difficulty: number | null;
  score_band: string | null;
}

export interface QuestionVM {
  questionId: string;
  externalId: string | null;
  questionType: string;
  stimulusHtml: string;
  stemHtml: string;
  options: QuestionOption[];
  layout: string;
  taxonomy: QuestionTaxonomy;
  /** ACT question-reference ordinal. The renderer highlights
   *  the matching `[data-q="N"]` span inside the stimulus when
   *  this is set — the marker is emitted by the import parser
   *  for English (underlined portions) and Reading (line-
   *  referenced spans). Null on questions without a marker. */
  qrefOrdinal: number | null;
  /** §3.2 progressive hints — ordered, gentlest first, watermarked
   *  like the other content fields. Served to the PRACTICE runner
   *  only: the test runner has its own loader that never selects
   *  the column (Bluebook parity). Empty on ACT questions. */
  hints: string[];
}

export interface InitialAttempt {
  /** Null in test mode (ACT practice tests): the answer is on file
   *  but the runner must not learn whether it was right. */
  isCorrect: boolean | null;
  selectedOptionId: string | null;
  responseText: string | null;
  submittedAt: string;
  correctOptionId: string | null;
  correctAnswerDisplay: string | null;
  rationaleHtml: string | null;
}

export interface DesmosPayload {
  savedState: unknown | null;
  canSave: boolean;
}

export type ConceptTagsPayload = Awaited<ReturnType<typeof loadConceptTags>>;
export type QuestionNotesPayload = Awaited<ReturnType<typeof loadQuestionNotes>>;

export interface LoadQuestionInput {
  sessionId: string;
  position: number;
  /** Pin the practice_sessions row to a particular mode. The student
   *  runner accepts any non-training mode; the tutor runner pins to
   *  'training'. Pass null to skip the filter. */
  expectedMode?: 'training' | null;
  /** Tutor runner adds concept-tag and question-note panels to the
   *  per-question payload. Off for the student runner — students
   *  never see those tools, and we don't want to pay the queries. */
  includeTutorTools?: boolean;
}

export interface AuthCtx {
  userId: string;
  role: UserRole;
  // Loose type: server-side Supabase client. Typed where it bites.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
}

export interface QuestionPayload {
  sessionId: string;
  position: number;
  total: number;
  sessionMode: SessionMode;
  planTaskId: string | null;
  question: QuestionVM;
  initialAttempt: InitialAttempt | null;
  desmos: DesmosPayload;
  mapItems: MapItem[];
  conceptTags: ConceptTagsPayload | null;
  questionNotes: QuestionNotesPayload | null;
  /** Student-private error-log note for the current question, if
   *  any. Surfaces in PracticeInteractive's Error Log toggle. */
  errorNote: { body: string; updatedAt: string } | null;
  /** Student-private rich-text note (TipTap doc) for this question.
   *  Powers the StudentQuestionNotes popover next to the Error Log
   *  button. At most one row per (user, question); see migration
   *  20240101000040_student_notes.sql. */
  studentNote: {
    id: string;
    title: string | null;
    bodyJson: unknown;
    bodyText: string;
    subjectCode: string | null;
    domainCode: string | null;
    domainName: string | null;
    skillCode: string | null;
    skillName: string | null;
    updatedAt: string;
  } | null;
  /** Whether the current position is marked-for-review on the
   *  session row. Drives the runner's toggle-button highlight. */
  marked: boolean;
  /** ACT practice-test session — null for everything else. When set,
   *  the runner is in test mode: it renders a SectionTimer pegged to
   *  deadlineIso (when the form is single-section), withholds per-
   *  question correctness (this payload's initialAttempt and mapItems
   *  are already stripped server-side), lets answers be changed until
   *  submit, and auto-submits the set on expiry; on Submit Set the
   *  action returns an act_practice_test_attempts id and the runner
   *  routes to the ACT results page. See docs/architecture-plan.md
   *  §3.4. */
  practiceTest: {
    deadlineIso: string | null;
    clockVersion: string;
    sectionLabel: string | null;
    sourceTest: string | null;
    attemptId: string | null;
    sectionIndex: number | null;
    sectionCount: number | null;
  } | null;
}

export type LoadQuestionResult =
  | { kind: 'ok'; payload: QuestionPayload }
  | { kind: 'removed'; mapItems: MapItem[]; total: number; sessionMode: SessionMode }
  | { kind: 'paused'; pausedAt: string; position: number; section: string | null; remainingMs: number | null }
  | { kind: 'expired'; redirectTo: string }
  | { kind: 'completed'; redirectTo: string }
  | { kind: 'abandoned'; redirectTo: string }
  | { kind: 'past_end'; redirectTo: string }
  | { kind: 'not_found' };

export async function loadQuestion(
  ctx: AuthCtx,
  input: LoadQuestionInput,
): Promise<LoadQuestionResult> {
  const {
    sessionId,
    position,
    expectedMode = null,
    includeTutorTools = false,
  } = input;
  const { userId, role, supabase } = ctx;

  if (!Number.isInteger(position) || position < 0) return { kind: 'not_found' };

  let q = supabase
    .from('practice_sessions')
    .select('id, user_id, question_ids, current_position, test_type, mode, expires_at, status, marked_positions, created_at, filter_criteria, plan_task_id')
    .eq('id', sessionId);
  if (expectedMode) q = q.eq('mode', expectedMode);
  const { data: session, error: sessionErr } = await q.maybeSingle();

  if (sessionErr || !session) return { kind: 'not_found' };
  if (session.user_id !== userId) return { kind: 'not_found' };

  const sessionMode: SessionMode = session.mode;

  const actClock = actSessionClock(session.test_type, session.filter_criteria);
  if (session.status === 'in_progress' && actClock?.pausedAt) {
    return {
      kind: 'paused',
      pausedAt: actClock.pausedAt,
      position: session.current_position ?? 0,
      section: actClock.sectionsOnly ?? null,
      remainingMs: remainingActTime(actClock, Date.now()),
    };
  }
  if (new Date(session.expires_at) < new Date()) {
    return {
      kind: 'expired',
      redirectTo: expectedMode === 'training'
        ? '/tutor/training/practice?expired=1'
        : '/practice/start?expired=1',
    };
  }
  // A finished section of a multi-section ACT test goes back to the
  // attempt page (next section / results), never to the review page,
  // which would show the key while the test is still running.
  const fcForRedirect = session.filter_criteria as Record<string, unknown> | null;
  const actAttemptId = typeof fcForRedirect?.attempt_id === 'string' ? fcForRedirect.attempt_id : null;

  if (session.status === 'completed') {
    return {
      kind: 'completed',
      redirectTo: completedRedirect(sessionMode, sessionId, expectedMode, actAttemptId),
    };
  }
  if (session.status === 'abandoned') {
    return {
      kind: 'abandoned',
      redirectTo: expectedMode === 'training'
        ? '/tutor/training/practice?abandoned=1'
        : '/practice/start?abandoned=1',
    };
  }

  const questionIds: string[] = Array.isArray(session.question_ids) ? session.question_ids : [];
  if (questionIds.length === 0) return { kind: 'not_found' };

  if (position >= questionIds.length) {
    // Idempotent close-out — guarded on status='in_progress' so a
    // racing reload doesn't double-flip.
    const close = supabase
      .from('practice_sessions')
      .update({
        status: 'completed',
        last_activity_at: new Date().toISOString(),
      })
      .eq('id', sessionId)
      .eq('status', 'in_progress');
    await (actClock ? close.eq('filter_criteria', JSON.stringify(actClock)) : close);
    return {
      kind: 'past_end',
      redirectTo: completedRedirect(sessionMode, sessionId, expectedMode, actAttemptId),
    };
  }

  const questionId = questionIds[position];

  // Cursor update is fire-and-forget here. The server pages used to
  // await it; for client-driven nav (where we may fire 100+ of these
  // per session) the latency cost matters more than guaranteeing
  // every cursor write lands. submitAnswer still updates last_activity_at
  // synchronously, so the cursor never drifts more than one click
  // behind a real interaction.
  // Plan sessions save the actual question on exit. A prefetched
  // neighbor must not overwrite that resume position.
  if (!session.plan_task_id && position !== session.current_position) {
    const cursor = supabase
      .from('practice_sessions')
      .update({
        current_position: position,
        last_activity_at: new Date().toISOString(),
      })
      .eq('id', sessionId);
    void (actClock ? cursor.eq('filter_criteria', JSON.stringify(actClock)) : cursor)
      .then(({ error }: { error: { message: string } | null }) => {
        if (error) {
          console.error(
            JSON.stringify({
              event: 'practice_cursor_update_failed',
              session_id: sessionId,
              position,
              message: error.message,
            }),
          );
        }
      });
  }

  // Every student session acts like a fresh attempt: historical
  // attempts on these question ids from other sessions don't pre-seed
  // the answer state and don't count toward this session's
  // "answered N of M" progress. Without this, a student who'd already
  // done one of the questions in a prior session would land on the
  // question pre-filled (with feedback / Reveal unlocked) and the
  // navigator would mark it complete before they'd touched it.
  //
  // This used to apply only to assignment sessions and review drills
  // (mode='review'); plain solo practice (mode='practice' without an
  // assignment_id) stayed "history-aware" so the runner could show
  // "you got this right last time". In practice that read as a bug:
  // a student who re-ran a filter they'd used before got every
  // question pre-answered with their old (often wrong) choice, the
  // rationale already revealed, and a session that counted itself
  // complete with nothing answered — see the 2026-09-05 reports.
  // The submit side records a new attempt per session window
  // (session-actions.ts: `sessionFloor`), the session review already
  // scopes to created_at (build-session-review.js), and the ACT path
  // has always used the session window for the pre-fill lookup, so
  // this brings the SAT load side into agreement with all of them.
  //
  // Tutor training (mode='training') keeps the all-time scope: the
  // training runner is a tutor-facing walkthrough, not a graded
  // re-attempt, and re-seeing prior answers there is the intent.
  const isFreshAttemptSession = sessionMode !== 'training';
  const sessionCreatedAt = session.created_at ?? '1970-01-01T00:00:00Z';

  // Fork on the session's test_type. SAT reads questions_v2 + attempts;
  // ACT reads act_questions + act_answer_options + act_attempts.
  // Same shape comes out the other side so the per-question side-fetches
  // below + the QuestionPayload return shape are unchanged.
  const isAct = session.test_type === 'act';
  // ACT practice tests carry kind='practice_test' on filter_criteria
  // (app/(student)/practice/tests/actions.ts). Test mode withholds
  // grading from the payload — see the ACT branch below.
  const fcAny = session.filter_criteria as Record<string, unknown> | null;
  const fcKind = typeof fcAny?.kind === 'string' ? fcAny.kind : null;
  const isPracticeTest = isAct && fcKind === 'practice_test';
  const since = isFreshAttemptSession ? sessionCreatedAt : null;
  // The pre-fill lookup is always scoped to the session window —
  // even in training, a runner should never open a question with a
  // prior-session answer already selected. Training keeps `since`
  // null only for the question-map data, so previously answered
  // questions still tint green / red on the tutor's map.
  const sinceForLastAttempt = sessionCreatedAt;
  const markedSet = new Set<number>(
    Array.isArray(session.marked_positions) ? session.marked_positions : [],
  );

  let questionVM: QuestionVM;
  let mapItems: MapItem[];
  let initialAttempt: InitialAttempt | null;
  let desmosEligible: boolean;

  if (isAct) {
    const [contentResult, lastAttempt, sessionAttempts, publishedById] = await Promise.all([
      loadActQuestionContent(supabase, questionId, userId),
      loadActLastAttempt(supabase, userId, questionId, sinceForLastAttempt),
      loadActSessionAttempts(supabase, userId, questionIds, since),
      loadActPublishedFlags(supabase, questionIds),
    ]);

    mapItems = buildActMapItems({ questionIds, publishedById, attempts: sessionAttempts, markedSet });
    // Test mode: the navigator shows answered vs not, never right
    // vs wrong — same contract as a real section.
    if (isPracticeTest) {
      mapItems = mapItems.map((it) =>
        it.status === 'correct' || it.status === 'incorrect'
          ? { ...it, status: 'answered' as const }
          : it,
      );
    }

    if (!contentResult || contentResult.isRemoved) {
      return { kind: 'removed', mapItems, total: questionIds.length, sessionMode };
    }

    questionVM = contentResult.vm;
    desmosEligible = isCalculatorEligible(questionVM.taxonomy.domain_code);

    // Test mode never ships the reveal payload (correct option +
    // rationale) to the client: only the student's own selection
    // comes back so the runner can pre-fill it.
    let reviewData: Awaited<ReturnType<typeof loadActReviewData>> = null;
    if (lastAttempt && !isPracticeTest) {
      reviewData = await loadActReviewData(supabase, userId, questionId);
    }

    initialAttempt = lastAttempt
      ? {
          isCorrect: isPracticeTest ? null : lastAttempt.is_correct,
          selectedOptionId: lastAttempt.selected_option_id,
          responseText: null, // ACT is MCQ-only — no typed response.
          submittedAt: lastAttempt.created_at,
          correctOptionId: reviewData?.correctOptionId ?? null,
          correctAnswerDisplay: reviewData?.correctAnswerDisplay ?? null,
          rationaleHtml: reviewData?.rationaleHtml ?? null,
        }
      : null;
  } else {
    const lastAttemptQuery = supabase
      .from('attempts')
      .select('id, is_correct, selected_option_id, response_text, created_at')
      .eq('user_id', userId)
      .eq('question_id', questionId);
    const sessionAttemptsQuery = supabase
      .from('attempts')
      .select('question_id, is_correct, created_at')
      .eq('user_id', userId)
      .in('question_id', questionIds);
    lastAttemptQuery.gte('created_at', sinceForLastAttempt);
    if (since) sessionAttemptsQuery.gte('created_at', since);

    const [
      { data: question },
      { data: lastAttempt },
      { data: sessionAttempts },
      { data: sessionPublished },
    ] = await Promise.all([
      supabase
        .from('questions_v2')
        .select(
          'id, question_type, stimulus_html, stem_html, options, stimulus_rendered, stem_rendered, options_rendered, domain_code, domain_name, skill_code, skill_name, difficulty, score_band, display_code, hints, is_broken, is_published, deleted_at',
        )
        .eq('id', questionId)
        .maybeSingle(),
      lastAttemptQuery
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      sessionAttemptsQuery
        .order('created_at', { ascending: false }),
      supabase
        .from('questions_v2')
        .select('id, is_published, deleted_at, domain_code')
        .in('id', questionIds),
    ]);

    mapItems = buildMapItems({
      questionIds,
      publishedRows: sessionPublished ?? [],
      attempts: sessionAttempts ?? [],
      markedSet,
    });

    const questionRemoved = !question || question.deleted_at || !question.is_published;
    if (questionRemoved) {
      return { kind: 'removed', mapItems, total: questionIds.length, sessionMode };
    }

    const stimulusHtml = applyWatermark(
      question.stimulus_rendered ?? question.stimulus_html,
      userId,
    );
    const stemHtml = applyWatermark(
      question.stem_rendered ?? question.stem_html,
      userId,
    );

    const optionsSource = Array.isArray(question.options_rendered)
      ? question.options_rendered
      : Array.isArray(question.options)
        ? question.options
        : [];
    const wmOptions: QuestionOption[] = optionsSource.map((opt: Record<string, unknown>, idx: number) => {
      const label = (opt.label as string | undefined) ?? (opt.id as string | undefined) ?? String.fromCharCode(65 + idx);
      const content =
        (opt.content_html_rendered as string | undefined)
        ?? (opt.content_html as string | undefined)
        ?? (opt.text as string | undefined)
        ?? '';
      return {
        id: label,
        ordinal: idx,
        label,
        content_html: applyWatermark(content, userId),
      };
    });

    questionVM = {
      questionId: question.id,
      externalId: question.display_code ?? null,
      questionType: question.question_type,
      stimulusHtml,
      stemHtml,
      options: wmOptions,
      layout: inferLayoutMode(question.domain_code),
      taxonomy: {
        domain_code: question.domain_code ?? null,
        domain_name: question.domain_name ?? null,
        skill_code: question.skill_code ?? null,
        skill_name: question.skill_name ?? null,
        difficulty: question.difficulty ?? null,
        score_band: question.score_band ?? null,
      },
      // SAT side has no qref markers — passages don't carry
      // ACT-style underlined-portion numerals or line references.
      qrefOrdinal: null,
      // Math-render on the fly: hints have no *_rendered companion
      // column (they're short), so LaTeX goes through the shared
      // MathJax pass here. safeRender degrades to the raw string.
      hints: ((Array.isArray(question.hints) ? question.hints : []) as unknown[])
        .filter((h): h is string => typeof h === 'string' && h.trim() !== '')
        .map((h) => applyWatermark(safeRender(h, `hint:${question.id}`), userId)),
    };

    let reviewData: Awaited<ReturnType<typeof loadReviewData>> | null = null;
    if (lastAttempt) {
      reviewData = await loadReviewData({ supabase, userId, questionId });
    }

    // v2 MCQ answers are persisted in attempts.response_text (the
    // option label); selected_option_id is a legacy v1 FK column that
    // stays null for v2. Derive the selected option from response_text
    // for MCQ so the previously chosen tile re-highlights on Continue.
    // SPR keeps selectedOptionId null and reads its typed answer from
    // responseText. Honor selected_option_id first in case it's ever set.
    const isSprQuestion = question.question_type === 'spr';
    initialAttempt = lastAttempt
      ? {
          isCorrect: lastAttempt.is_correct,
          selectedOptionId:
            lastAttempt.selected_option_id ??
            (isSprQuestion ? null : lastAttempt.response_text),
          responseText: lastAttempt.response_text,
          submittedAt: lastAttempt.created_at,
          correctOptionId: reviewData?.correctOptionId ?? null,
          correctAnswerDisplay: reviewData?.correctAnswerDisplay ?? null,
          rationaleHtml: reviewData?.rationaleHtml ?? null,
        }
      : null;

    desmosEligible = DESMOS_DOMAINS.has(question.domain_code ?? '');
  }

  // Side-fetches for the per-question payload. Run in parallel — the
  // tutor-tool branches are no-ops for student callers since
  // includeTutorTools is false. The error-note read is always on
  // since the Error Log is a student-private surface.
  const [desmos, conceptTags, questionNotes, errorNoteRow, studentNoteRow] = await Promise.all([
    desmosEligible
      ? loadDesmosSavedState({ questionId, role, testType: session.test_type })
      : Promise.resolve<DesmosPayload>({ savedState: null, canSave: false }),
    // Concept tags are an SAT-only feature today — the join table FKs
    // to v1 questions. Skip for ACT.
    includeTutorTools && !isAct
      ? loadConceptTags({ questionId, role })
      : Promise.resolve(null),
    includeTutorTools
      ? loadQuestionNotes({ questionId, role, userId, testType: session.test_type })
      : Promise.resolve(null),
    supabase
      .from('question_error_notes')
      .select('body, updated_at')
      .eq('user_id', userId)
      .eq('question_id', questionId)
      .eq('test_type', session.test_type)
      .maybeSingle(),
    supabase
      .from('student_notes')
      .select(
        'id, title, body_json, body_text, subject_code, domain_code, domain_name, skill_code, skill_name, updated_at',
      )
      .eq('user_id', userId)
      .eq('question_id', questionId)
      .eq('test_type', session.test_type)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const errorNote = errorNoteRow?.data
    ? {
        body: errorNoteRow.data.body as string,
        updatedAt: errorNoteRow.data.updated_at as string,
      }
    : null;

  const studentNote = studentNoteRow?.data
    ? {
        id: studentNoteRow.data.id as string,
        title: (studentNoteRow.data.title as string | null) ?? null,
        bodyJson: studentNoteRow.data.body_json,
        bodyText: studentNoteRow.data.body_text as string,
        subjectCode: (studentNoteRow.data.subject_code as string | null) ?? null,
        domainCode:  (studentNoteRow.data.domain_code as string | null) ?? null,
        domainName:  (studentNoteRow.data.domain_name as string | null) ?? null,
        skillCode:   (studentNoteRow.data.skill_code as string | null) ?? null,
        skillName:   (studentNoteRow.data.skill_name as string | null) ?? null,
        updatedAt: studentNoteRow.data.updated_at as string,
      }
    : null;

  // Practice-test payload off the session row's filter_criteria
  // (source_test + sectionsOnly + deadlineAt); the runner reads
  // these to render a SectionTimer and route Submit Set to the ACT
  // results page (PR 7). isPracticeTest is computed above, next to
  // the ACT branch that strips grading from the payload.
  const practiceTest = isPracticeTest
    ? {
        clockVersion: actClock?.clockVersion ?? '',
        deadlineIso: typeof fcAny?.deadlineAt === 'string' ? fcAny.deadlineAt : null,
        sectionLabel: typeof fcAny?.sectionsOnly === 'string' ? fcAny.sectionsOnly : null,
        sourceTest: typeof fcAny?.source_test === 'string' ? fcAny.source_test : null,
        // Phase 3 multi-section attempts: which section of how many
        // this session is, for the timer label.
        attemptId: typeof fcAny?.attempt_id === 'string' ? fcAny.attempt_id : null,
        sectionIndex: typeof fcAny?.section_index === 'number' ? fcAny.section_index : null,
        sectionCount: typeof fcAny?.section_count === 'number' ? fcAny.section_count : null,
      }
    : null;

  return {
    kind: 'ok',
    payload: {
      sessionId,
      position,
      total: questionIds.length,
      sessionMode,
      planTaskId: session.plan_task_id ?? null,
      question: questionVM,
      initialAttempt,
      desmos,
      mapItems,
      conceptTags,
      questionNotes,
      errorNote,
      studentNote,
      practiceTest,
      marked: markedSet.has(position),
    },
  };
}

function completedRedirect(
  mode: SessionMode,
  sessionId: string,
  expectedMode: 'training' | null,
  actAttemptId: string | null = null,
): string {
  if (expectedMode === 'training') {
    return `/tutor/training/practice/review/${sessionId}`;
  }
  if (actAttemptId) {
    return `/practice/test/act/attempt/${actAttemptId}`;
  }
  return mode === 'review'
    ? '/review?complete=1'
    : `/practice/review/${sessionId}`;
}

function buildMapItems({
  questionIds,
  publishedRows,
  attempts,
  markedSet,
}: {
  questionIds: string[];
  publishedRows: {
    id: string;
    is_published: boolean;
    deleted_at: string | null;
    domain_code: string | null;
  }[];
  attempts: { question_id: string; is_correct: boolean; created_at: string }[];
  markedSet?: Set<number>;
}): MapItem[] {
  const publishedById = new Map(publishedRows.map((r) => [r.id, r]));
  const latestByQid = new Map<string, { question_id: string; is_correct: boolean }>();
  for (const a of attempts) {
    if (!latestByQid.has(a.question_id)) latestByQid.set(a.question_id, a);
  }
  return questionIds.map((qid, i) => {
    const marked = markedSet?.has(i) ?? false;
    const pub = publishedById.get(qid);
    const isRemoved = !pub || pub.deleted_at || !pub.is_published;
    if (isRemoved) {
      return { position: i, status: 'removed' as const, marked, domainCode: null };
    }
    const domainCode = pub?.domain_code ?? null;
    const att = latestByQid.get(qid);
    if (!att) {
      return { position: i, status: 'unanswered' as const, marked, domainCode };
    }
    return {
      position: i,
      status: att.is_correct ? ('correct' as const) : ('incorrect' as const),
      marked,
      domainCode,
    };
  });
}
