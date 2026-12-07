// Tutor → per-student assignment report. Renders the
// AssignmentReport for one student/trainee on one assignment,
// regardless of whether the work went through a v2
// practice_session row.
//
// Resolution order:
//   1. Latest completed v2 session for (student, assignment).
//      That's the canonical case and the report stays identical
//      to /tutor/sessions/[sessionId].
//   2. Synthetic session built from assignment.question_ids and
//      assignment.created_at. Used when the student worked the
//      questions outside the v2 runner (multiple sessions,
//      pre-cutover imports, manual "Submit for student" without
//      a recorded session), so report stats line up with the
//      cohort table. attempts is exclusively v2-keyed — the old
//      v1-expansion step is retired.
//   3. With no attempts, the read-only question view supports live teaching.
//
// Auth: tutor / manager / admin. RLS does the real authorization.
//
// For a student (not a trainee), every report variant carries the
// Reviewed checkbox for this student's copy of the assignment.

import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/api/auth';
import { QUESTION_STATS_ROLES } from '@/lib/practice/question-stats';
import { buildSessionReview } from '@/lib/practice/build-session-review';
import { expandToAttemptIds } from '@/lib/practice/weak-queue';
import { AssignmentReport } from '@/lib/practice/AssignmentReport';
import { actTestAssignmentTitle } from '@/lib/practice/act-form-names';
import { ReviewedCheckbox } from '@/lib/tutor/ReviewedCheckbox';
import { loadReviewState } from '@/lib/tutor/assignment-review-state';
import { buildCheckReview } from '@/lib/lesson/check-review.mjs';
import { resolveLessonProgress } from '@/lib/lesson/progress-report.mjs';
import { LessonStudentReport } from '../../LessonProgressSections';

export const dynamic = 'force-dynamic';

export default async function TutorAssignmentStudentReportPage({ params, searchParams }) {
  const { id: assignmentId, studentId } = await params;
  const sp = (await searchParams) ?? {};
  // ?rebuild=1 forces the synthetic-session path: skip the
  // latest-completed-session lookup and rebuild the report from
  // every attempt the student has on the assignment's question
  // pool. Useful when the canonical session is missing data —
  // e.g. multiple sessions, legacy imports, manual override side
  // effects.
  const forceRebuild = sp.rebuild === '1' || sp.rebuild === 'true';
  const { user, profile, supabase } = await requireRole(['teacher', 'manager', 'admin']);

  // Parent assignment, junction confirming the pair, owner
  // profile (drives the back-link target), any latest completed v2
  // session, and the review state — all in parallel.
  const [
    { data: assignment },
    { data: junction },
    { data: ownerProfile },
    { data: realSessionOrNull },
    review,
  ] = await Promise.all([
    supabase
      .from('assignments_v2')
      .select('id, title, description, assignment_type, test_type, act_source_test, question_ids, lesson_id, due_date, created_at, deleted_at, lesson:lessons (id, title)')
      .eq('id', assignmentId)
      .maybeSingle(),
    supabase
      .from('assignment_students_v2')
      .select('student_id, completed_at, created_at')
      .eq('assignment_id', assignmentId)
      .eq('student_id', studentId)
      .maybeSingle(),
    supabase
      .from('profiles')
      .select('id, role, first_name, last_name, email')
      .eq('id', studentId)
      .maybeSingle(),
    supabase
      .from('practice_sessions')
      // test_type included so buildSessionReview can branch its
      // question-joining reads (loader-fork pattern, §3.4).
      .select('id, user_id, question_ids, created_at, mode, filter_criteria, status, marked_positions, test_type')
      .eq('user_id', studentId)
      .in('test_type', ['sat', 'act'])
      .eq('filter_criteria->>assignment_id', assignmentId)
      .eq('status', 'completed')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    loadReviewState(supabase, assignmentId, studentId, user.id),
  ]);

  if (!assignment || assignment.deleted_at) notFound();
  if (!junction) notFound();
  const assignmentTitle = assignment.assignment_type === 'practice_test' && assignment.act_source_test
    ? actTestAssignmentTitle(assignment.act_source_test, assignment.title)
    : assignment.title ?? 'Assignment';

  const ownerRole = ownerProfile?.role ?? null;
  const ownerName =
    [ownerProfile?.first_name, ownerProfile?.last_name].filter(Boolean).join(' ')
    || ownerProfile?.email
    || null;
  const ownerHomeHref =
    ownerRole === 'teacher' || ownerRole === 'manager'
      ? `/tutor/teachers/${studentId}`
      : `/tutor/students/${studentId}`;

  // Trainees' training work isn't homework; only students get the box.
  const reviewControl = review && !['teacher', 'manager', 'admin'].includes(ownerRole ?? '') ? (
    <ReviewedCheckbox
      assignmentId={assignmentId}
      studentId={studentId}
      reviewed={review.reviewed}
      title={review.title}
      checkedLabel={review.label}
    />
  ) : null;

  // Lesson assignment: the report is the per-check attempt table from
  // lesson_progress (which RLS lets the tutor read via can_view), not a
  // question-session review. Rendered whether or not the student has
  // started — an all-"Not answered" table tells the tutor exactly that.
  if (assignment.assignment_type === 'lesson' && assignment.lesson_id) {
    const [{ data: lessonBlocks }, { data: lessonProgress }] = await Promise.all([
      supabase
        .from('lesson_blocks')
        .select('id, sort_order, block_type, content')
        .eq('lesson_id', assignment.lesson_id)
        .order('sort_order'),
      supabase
        .from('lesson_progress')
        .select('completed_blocks, check_answers, completed_at')
        .eq('lesson_id', assignment.lesson_id)
        .eq('student_id', studentId)
        .maybeSingle(),
    ]);
    const blocks = lessonBlocks ?? [];
    // Progress is keyed on block ids; entries pointing at blocks the
    // lesson no longer has (a re-save before 2026-09-06 replaced every
    // id) are excluded from the numbers and reported as stale.
    const resolved = resolveLessonProgress(blocks, lessonProgress);
    return (
      <LessonStudentReport
        title={assignment.title ?? assignment.lesson?.title ?? 'Lesson'}
        studentName={ownerName}
        studentHref={ownerHomeHref}
        backHref={`/tutor/assignments/${assignmentId}`}
        review={buildCheckReview(blocks, lessonProgress?.check_answers ?? {})}
        totalBlocks={blocks.length}
        completedBlocksCount={resolved.completedBlockIds.length}
        completedAt={resolved.completedAt ?? junction.completed_at ?? null}
        staleProgress={resolved.hasStale ? resolved.stale : null}
        headerExtra={reviewControl}
      />
    );
  }

  const questionIds = Array.isArray(assignment.question_ids)
    ? assignment.question_ids.filter(Boolean)
    : [];

  // No questions on the assignment (practice-test type, or a
  // malformed pool). Nothing to report on.
  if (questionIds.length === 0) {
    return (
      <EmptyReport
        ownerName={ownerName}
        title={assignmentTitle}
        backHref={`/tutor/assignments/${assignmentId}`}
        body="This assignment has no question pool, so there's no report to render."
      />
    );
  }

  const isAct = assignment.test_type === 'act';
  const { allIds } = await expandToAttemptIds(supabase, questionIds);
  const assignmentFloor = assignment.created_at ?? '1970-01-01T00:00:00Z';
  // Match the roster's progress query: SAT has assignment context;
  // ACT currently uses the question pool and assignment time window.
  const attemptTable = isAct ? 'act_attempts' : 'attempts';
  const attemptScope = isAct ? {} : { context_type: 'assignment', context_id: assignmentId };
  // Rebuild if the latest completed session covers only part of the pool.
  const sessionQids = realSessionOrNull?.question_ids ?? [];
  const [{ count: rebuildCountRaw }, { count: canonicalCountRaw }] = await Promise.all([
    supabase
      .from(attemptTable)
      .select('id', { count: 'exact', head: true })
      .eq('user_id', studentId)
      .in('question_id', allIds)
      .match(attemptScope)
      .gte('created_at', assignmentFloor),
    realSessionOrNull && sessionQids.length > 0
      ? supabase
          .from(attemptTable)
          .select('id', { count: 'exact', head: true })
          .eq('user_id', studentId)
          .in('question_id', sessionQids)
          .match(attemptScope)
          .gte('created_at', assignmentFloor)
      : Promise.resolve({ count: 0 }),
  ]);
  const rebuildCount = rebuildCountRaw ?? 0;
  const canonicalCount = canonicalCountRaw ?? 0;
  const autoRebuild = realSessionOrNull != null && rebuildCount > canonicalCount;

  // forceRebuild (URL flag) and autoRebuild (incompleteness
  // detected above) both collapse path 1 into path 2 so the
  // tutor always sees the most complete view of the work.
  // Generated ACT sessions have an exact answer set, even across repeat forms.
  const simulatedAct = isAct && realSessionOrNull?.filter_criteria?.source === 'test_sim';
  const realSession = !simulatedAct && (forceRebuild || autoRebuild) ? null : realSessionOrNull;

  // Path 1 — real v2 session. Same render as /tutor/sessions/[id].
  if (realSession) {
    const view = await buildSessionReview({
      supabase,
      user,
      target: { id: studentId },
      role: profile.role,
      session: realSession,
    });
    return (
      <AssignmentReport
        sessionMeta={view.sessionMeta}
        items={view.items}
        metrics={view.metrics}
        timing={view.timing}
        assignment={view.assignment ?? {
          id: assignmentId,
          title: assignmentTitle,
          assignedAt: assignment.created_at,
          startedAt: view.items.find((item) => item.studentAnswer)?.studentAnswer?.submittedAt ?? null,
          completedAt: junction.completed_at,
        }}
        studentName={ownerName}
        studentHref={ownerHomeHref}
        backHref={`/tutor/assignments/${assignmentId}`}
        backLabel="← Back to assignment"
        desmosCanSave={view.desmosCanSave}
        conceptTagsCatalog={view.conceptTagsCatalog}
        techniqueCatalog={view.techniqueCatalog}
        techniquesCanTag={view.techniquesCanTag}
        conceptTagsCanTag={view.conceptTagsCanTag}
        conceptTagsCanDelete={view.conceptTagsCanDelete}
        questionNotesCanView={view.questionNotesCanView}
        questionNotesIsAdmin={view.questionNotesIsAdmin}
        currentUserId={view.currentUserId}
        canFlagBroken={['manager', 'admin'].includes(profile.role)}
        canViewStats={QUESTION_STATS_ROLES.includes(profile.role)}
        rebuildHref={simulatedAct ? undefined : `/tutor/assignments/${assignmentId}/students/${studentId}?rebuild=1`}
        headerExtra={reviewControl}
      />
    );
  }

  // An in-memory session loads the questions even before the first answer.
  // This GET never creates a session or changes the student's progress.

  const syntheticSession = {
    id: `synthetic:${assignmentId}:${studentId}`,
    user_id: studentId,
    question_ids: questionIds,
    created_at: assignment.created_at ?? '1970-01-01T00:00:00Z',
    mode: 'practice',
    test_type: assignment.test_type ?? 'sat',
    filter_criteria: { assignment_id: assignmentId },
  };

  const view = await buildSessionReview({
    supabase,
    user,
    target: { id: studentId },
    role: profile.role,
    session: syntheticSession,
    expandLegacyIds: true,
  });

  return (
    <AssignmentReport
      sessionMeta={view.sessionMeta}
      items={view.items}
      metrics={view.metrics}
      timing={view.timing}
      assignment={view.assignment ?? {
          id: assignmentId,
          title: assignmentTitle,
          assignedAt: assignment.created_at,
          startedAt: view.items.find((item) => item.studentAnswer)?.studentAnswer?.submittedAt ?? null,
          completedAt: junction.completed_at,
        }}
      studentName={ownerName}
      studentHref={ownerHomeHref}
      backHref={`/tutor/assignments/${assignmentId}`}
      backLabel="← Back to assignment"
      desmosCanSave={view.desmosCanSave}
      conceptTagsCatalog={view.conceptTagsCatalog}
      techniqueCatalog={view.techniqueCatalog}
      techniquesCanTag={view.techniquesCanTag}
      conceptTagsCanTag={view.conceptTagsCanTag}
      conceptTagsCanDelete={view.conceptTagsCanDelete}
      questionNotesCanView={view.questionNotesCanView}
      questionNotesIsAdmin={view.questionNotesIsAdmin}
      currentUserId={view.currentUserId}
      canFlagBroken={['manager', 'admin'].includes(profile.role)}
      canViewStats={QUESTION_STATS_ROLES.includes(profile.role)}
      headerExtra={reviewControl}
    />
  );
}

// ──────────────────────────────────────────────────────────────

function EmptyReport({ ownerName, title, backHref, body }) {
  return (
    <main style={{
      maxWidth: 720, margin: '2rem auto', padding: '0 1.5rem',
      fontFamily: 'var(--font-sans)',
    }}>
      <a href={backHref} style={{
        display: 'inline-block', marginBottom: '1rem',
        color: 'var(--fg3)', fontSize: 13, textDecoration: 'none',
      }}>← Back to assignment</a>
      <h1 style={{
        fontFamily: 'var(--font-serif)',
        fontSize: 'var(--app-title-1)',
        fontWeight: 700,
        color: 'var(--fg1)',
        margin: 0,
      }}>{title}</h1>
      {ownerName && (
        <p style={{ color: 'var(--fg3)', marginTop: 4 }}>{ownerName}</p>
      )}
      <div style={{
        marginTop: '1.5rem',
        padding: '1.5rem',
        background: 'var(--card)',
        border: '1px dashed var(--border)',
        borderRadius: 12,
        color: 'var(--fg2)',
        fontSize: 14,
      }}>{body}</div>
    </main>
  );
}
