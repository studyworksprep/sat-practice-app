import { actAssignmentScopeLabel } from '@/lib/practice/act-assignment-scope';
// Tutor → assignment detail. Shows the assignment's metadata,
// the list of enrolled students, and each student's progress
// (attempts done, accuracy, completion state).
//
// Same design-kit vocabulary as the rest of the new tree:
// breadcrumb + eyebrow + serif H1, stats strip, content card.
// Per-student progress is computed from the v2 attempts table
// (latest attempt per question wins) — we do not read v1
// question_status here, since the new submit path doesn't
// maintain it.

import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import { expandToAttemptIds } from '@/lib/practice/weak-queue';
import { belongsToActSession } from '@/lib/practice-test/act-report';
import { sectionLabel } from '@/lib/practice/act-taxonomy';
import { AssignmentTypeBadge } from '@/lib/ui/AssignmentTypeBadge';
import { formatDate, isPastDueDate } from '@/lib/formatters';
import { buildLessonCheckRollup, resolveLessonProgress, tallyFirstTry } from '@/lib/lesson/progress-report.mjs';
import { addAssignmentMembers, submitAssignmentOnBehalf } from './actions';
import { reassignAssignment } from './reassign-actions';
import { AddMembersPicker } from './AddMembersPicker';
import { DeleteStudentAssignmentButton } from './DeleteStudentAssignmentButton';
import { LessonChecksRollupSection } from './LessonProgressSections';
import { ReassignPanel } from './ReassignPanel';
import { SubmitOnBehalfButton } from './SubmitOnBehalfButton';
import s from './AssignmentDetail.module.css';
import { actFormNamer, actTestAssignmentTitle, defaultActFormName } from '@/lib/practice/act-form-names';

export const dynamic = 'force-dynamic';

export default async function TutorAssignmentDetailPage({ params }) {
  const { id: assignmentId } = await params;
  const { user, profile, supabase } = await requireUser();

  if (profile.role === 'student' || profile.role === 'practice') {
    redirect('/dashboard');
  }
  if (!['teacher', 'manager', 'admin'].includes(profile.role)) {
    redirect('/');
  }

  const [{ data: assignment }, { data: junctionRows }] = await Promise.all([
    supabase
      .from('assignments_v2')
      .select(`
        id, teacher_id, assignment_type, title, description, due_date, archived_at, deleted_at,
        created_at, question_ids, filter_criteria, lesson_id, practice_test_id,
        test_type, act_source_test,
        teacher:profiles!assignments_v2_teacher_id_fkey (id, first_name, last_name),
        lesson:lessons (id, title),
        practice_test:practice_tests_v2 (id, code, name)
      `)
      .eq('id', assignmentId)
      .maybeSingle(),
    supabase
      .from('assignment_students_v2')
      .select(`
        student_id, completed_at, created_at,
        student:profiles!assignment_students_v2_student_id_fkey (id, first_name, last_name, email, role)
      `)
      .eq('assignment_id', assignmentId),
  ]);

  if (!assignment || assignment.deleted_at) notFound();

  // For 'questions' assignments, compute per-student progress from
  // the v2 attempts table directly (not question_status, which the
  // new tree doesn't maintain). Latest attempt per (user, question)
  // wins for the correctness flag — matches the runner's review
  // behavior. Also feed the cohort-wide accuracy stat at the top.
  // lesson_pack carries the same question_ids snapshot as
  // 'questions', so every per-question section on this page treats
  // them the same. One predicate, used everywhere below.
  const isQuestionLike =
    assignment.assignment_type === 'questions'
    || assignment.assignment_type === 'lesson_pack';
  // Lesson assignments get their own progress surface: per-student
  // block/check progress from lesson_progress (RLS can_view lets the
  // tutor read student rows) plus the struggled-blocks rollup below.
  const isLesson =
    assignment.assignment_type === 'lesson' && Boolean(assignment.lesson_id);
  const questionIds =
    isQuestionLike && Array.isArray(assignment.question_ids)
      ? assignment.question_ids
      : [];
  const studentIds = (junctionRows ?? []).map((r) => r.student_id);
  // ACT assignments (Phase 4B) read act_questions / act_attempts and
  // have no legacy id era.
  const isAct = assignment.test_type === 'act';

  // Expand the v2 question_ids to also cover legacy v1 ids so
  // students' pre-cutover attempts on these questions count toward
  // the cohort stats below.
  const { allIds: attemptQuestionIds, v2ByLegacy } = isAct
    ? { allIds: questionIds, v2ByLegacy: new Map() }
    : await expandToAttemptIds(supabase, questionIds);

  // Only answers linked to this assignment count, after its issue date.
  const assignmentFloor = assignment.created_at ?? '1970-01-01T00:00:00Z';

  // Two parallel reads: per-student attempts (latest wins for the
  // correctness flag) and the question metadata so the Questions
  // section below can show display_code + skill + per-question
  // cohort accuracy. Skipped when the assignment has no question
  // pool (lesson / practice-test types).
  const [attemptRowsRes, questionMetaRes, sessionRowsRes, lessonBlocksRes, lessonProgressRes, actFormRowsRes] = await Promise.all([
    attemptQuestionIds.length > 0 && studentIds.length > 0
      ? supabase
          .from(isAct ? 'act_attempts' : 'attempts')
          .select('user_id, question_id, is_correct, created_at, source')
          .in('user_id', studentIds)
          .in('question_id', attemptQuestionIds)
          .match(isAct ? {} : { context_type: 'assignment', context_id: assignmentId })
          .gte('created_at', assignmentFloor)
          .order('created_at', { ascending: false })
      : Promise.resolve({ data: [] }),
    questionIds.length > 0
      ? (isAct
          ? supabase
              .from('act_questions')
              .select('id, section, category, source_test, source_ordinal')
              .in('id', questionIds)
          : supabase
              .from('questions_v2')
              .select('id, display_code, domain_name, skill_name, score_band')
              .in('id', questionIds))
      : Promise.resolve({ data: [] }),
    // Latest practice session per student for this assignment.
    // Powers the per-row "Report" link: when a student has at
    // least one session that was launched from this assignment,
    // the row gets a direct link to the latest one's review.
    studentIds.length > 0
      ? supabase
          .from('practice_sessions')
          .select('id, user_id, status, created_at, filter_criteria')
          .in('user_id', studentIds)
          .eq('test_type', assignment.test_type ?? 'sat')
          .eq('filter_criteria->>assignment_id', assignmentId)
          .order('created_at', { ascending: false })
      : Promise.resolve({ data: [] }),
    // Lesson assignments: the lesson's blocks (to know the checks and
    // the step count) and every enrolled student's progress row.
    isLesson
      ? supabase
          .from('lesson_blocks')
          .select('id, sort_order, block_type, content')
          .eq('lesson_id', assignment.lesson_id)
          .order('sort_order')
      : Promise.resolve({ data: [] }),
    isLesson && studentIds.length > 0
      ? supabase
          .from('lesson_progress')
          .select('student_id, completed_blocks, check_answers, completed_at')
          .eq('lesson_id', assignment.lesson_id)
          .in('student_id', studentIds)
      : Promise.resolve({ data: [] }),
    // ACT: readable form names for the question codes below.
    isAct
      ? supabase.from('act_forms').select('source_test, display_name')
      : Promise.resolve({ data: [] }),
  ]);
  const attemptRows = attemptRowsRes.data ?? [];
  const nameActForm = actFormNamer(actFormRowsRes.data ?? []);
  // ACT rows are shaped like the SAT meta (code / "domain" / "skill")
  // so the Questions section below renders both the same way.
  const questionMeta = new Map(
    (questionMetaRes.data ?? []).map((q) => [
      q.id,
      isAct
        ? {
            id: q.id,
            display_code: q.source_test
              ? `${nameActForm(q.source_test)} · Q${q.source_ordinal ?? '?'}`
              : q.id.slice(0, 8),
            domain_name: sectionLabel(q.section),
            skill_name: q.category ?? null,
            score_band: null,
          }
        : q,
    ]),
  );
  // Drives the per-row "Report" link. Prefers a completed session
  // if any exist, otherwise falls back to the most recent in-progress
  // one so the tutor can at least click through to see in-flight
  // work. sessionRowsRes is ordered by created_at desc, so the first
  // occurrence per user is the latest. Generated ACT answers also
  // use this session ID to distinguish overlapping practice tests.
  const reportSessionByUser = new Map();
  for (const r of sessionRowsRes.data ?? []) {
    const existing = reportSessionByUser.get(r.user_id);
    if (!existing) {
      reportSessionByUser.set(r.user_id, r);
    } else if (existing.status !== 'completed' && r.status === 'completed') {
      reportSessionByUser.set(r.user_id, r);
    }
  }

  // The attempts query is already filtered to created_at >=
  // assignmentFloor, so every row here is in-window. Pick the
  // earliest attempt per (student, question) — matches the
  // first-attempt-wins gate the runner enforces inside a session,
  // applied across the whole assignment window. attempts came back
  // desc; flipping to asc lets the first write into the per-pair
  // map win.
  const firstAttemptByPair = new Map();
  for (let i = attemptRows.length - 1; i >= 0; i -= 1) {
    const r = attemptRows[i];
    if (isAct) {
      const session = reportSessionByUser.get(r.user_id);
      if (!belongsToActSession(r.source, session?.id, session?.filter_criteria?.source === 'test_sim')) continue;
    }
    const qKey = v2ByLegacy.get(r.question_id) ?? r.question_id;
    const key = `${r.user_id}::${qKey}`;
    if (!firstAttemptByPair.has(key)) firstAttemptByPair.set(key, r);
  }

  const statusByStudent = new Map();
  const statusByQuestion = new Map();  // qid (v2) → { done, correct }
  let cohortDone = 0;
  let cohortCorrect = 0;
  for (const studentId of studentIds) {
    for (const qid of questionIds) {
      const qKey = v2ByLegacy.get(qid) ?? qid;
      const att = firstAttemptByPair.get(`${studentId}::${qKey}`);
      if (!att) continue;
      const t = statusByStudent.get(studentId) ?? { done: 0, correct: 0 };
      t.done += 1;
      if (att.is_correct) t.correct += 1;
      statusByStudent.set(studentId, t);
      const q = statusByQuestion.get(qKey) ?? { done: 0, correct: 0 };
      q.done += 1;
      if (att.is_correct) q.correct += 1;
      statusByQuestion.set(qKey, q);
      cohortDone += 1;
      if (att.is_correct) cohortCorrect += 1;
    }
  }

  // Lesson-progress derivations. lessonCheckRollup drives the
  // struggled-blocks section; lessonStatsByStudent the roster columns.
  const lessonBlocks = lessonBlocksRes.data ?? [];
  const lessonProgressRows = lessonProgressRes.data ?? [];
  const lessonCheckRollup = isLesson
    ? buildLessonCheckRollup(lessonBlocks, lessonProgressRows)
    : [];
  // Resolved against the current blocks so progress recorded on an
  // earlier version of the lesson (stale block ids) is not counted.
  const lessonStatsByStudent = new Map(
    lessonProgressRows.map((row) => {
      const resolved = resolveLessonProgress(lessonBlocks, row);
      return [
        row.student_id,
        {
          completedBlocks: resolved.completedBlockIds.length,
          completedAt: row.completed_at,
          hasStaleProgress: resolved.hasStale,
          ...tallyFirstTry(lessonBlocks, resolved.checkAnswers),
        },
      ];
    }),
  );
  const totalLessonBlocks = lessonBlocks.length;

  const students = (junctionRows ?? []).map((r) => {
    const stats = statusByStudent.get(r.student_id) ?? { done: 0, correct: 0 };
    const name =
      [r.student?.first_name, r.student?.last_name].filter(Boolean).join(' ')
      || r.student?.email || 'Student';
    const reportSession = reportSessionByUser.get(r.student_id) ?? null;
    // The "student" on an assignment is just any user_id at the
    // schema level — could be a real student or a teacher being
    // trained. Route to the right profile page based on their
    // role; default to /tutor/students/[id] for unknown / null.
    const role = r.student?.role ?? null;
    const profileHref =
      role === 'teacher' || role === 'manager'
        ? `/tutor/teachers/${r.student_id}`
        : `/tutor/students/${r.student_id}`;
    return {
      id: r.student_id,
      name,
      email: r.student?.email ?? null,
      role,
      profileHref,
      completed_at: r.completed_at,
      done: stats.done,
      correct: stats.correct,
      lesson: lessonStatsByStudent.get(r.student_id) ?? null,
      reportSessionId:
        reportSession && reportSession.status === 'completed'
          ? reportSession.id
          : null,
    };
  });
  students.sort((a, b) => a.name.localeCompare(b.name));

  // Eligible-to-add pool for the AddMembersPicker. Pulls every
  // student the caller can see (RLS on student_practice_stats
  // already scopes this) plus the manager's teachers if the
  // caller is a manager / admin. Anyone already enrolled is
  // filtered out so the picker shows only people who can
  // actually be added. The action does its own role check + RLS
  // gate on insert; this list just drives the UI.
  const enrolledIds = new Set((junctionRows ?? []).map((r) => r.student_id));
  const isManagerScope = profile.role === 'manager' || profile.role === 'admin';

  const [{ data: eligibleStudents }, { data: teacherJuncs }] = await Promise.all([
    supabase
      .from('student_practice_stats')
      .select('user_id, first_name, last_name, email')
      .order('last_name', { ascending: true, nullsFirst: false }),
    isManagerScope
      ? supabase
          .from('manager_teacher_assignments')
          .select('teacher_id')
          .eq('manager_id', user.id)
      : Promise.resolve({ data: [] }),
  ]);

  let eligibleTeachers = [];
  const teacherIds = (teacherJuncs ?? []).map((r) => r.teacher_id).filter(Boolean);
  const canDelete = !profile.is_demo && (
    user.id === assignment.teacher_id || profile.role === 'admin'
    || (profile.role === 'manager' && teacherIds.includes(assignment.teacher_id))
  );
  if (teacherIds.length > 0) {
    const { data: teacherRows } = await supabase
      .from('profiles')
      .select('id, first_name, last_name, email')
      .in('id', teacherIds);
    eligibleTeachers = (teacherRows ?? []).map((t) => ({
      id: t.id,
      role: 'trainee',
      name:
        [t.first_name, t.last_name].filter(Boolean).join(' ')
        || t.email || 'Teacher',
      email: t.email,
    }));
  }

  const eligible = [
    ...(eligibleStudents ?? []).map((row) => ({
      id: row.user_id,
      role: 'student',
      name:
        [row.first_name, row.last_name].filter(Boolean).join(' ')
        || row.email || 'Student',
      email: row.email,
    })),
    ...eligibleTeachers,
  ]
    .filter((p) => p.id && !enrolledIds.has(p.id))
    .sort((a, b) => a.name.localeCompare(b.name));

  // The reassign pool (§4.3) includes everyone visible — enrolled
  // students too, since a copy with a fresh due date is a
  // legitimate re-issue of the same worksheet.
  const reassignEligible = [
    ...(eligibleStudents ?? []).map((row) => ({
      id: row.user_id,
      role: 'student',
      name:
        [row.first_name, row.last_name].filter(Boolean).join(' ')
        || row.email || 'Student',
      email: row.email,
    })),
    ...eligibleTeachers,
  ]
    .filter((p) => p.id)
    .sort((a, b) => a.name.localeCompare(b.name));

  const title = (assignment.assignment_type === 'practice_test' && assignment.act_source_test
    ? actTestAssignmentTitle(assignment.act_source_test, assignment.title)
    : assignment.title)
    ?? (assignment.assignment_type === 'lesson' ? assignment.lesson?.title : null)
    ?? (assignment.assignment_type === 'practice_test' ? assignment.practice_test?.name : null)
    ?? (assignment.assignment_type === 'practice_test' && assignment.act_source_test
      ? defaultActFormName(assignment.act_source_test)
      : null)
    ?? 'Assignment';

  const totalQuestions = questionIds.length;
  // Cohort-wide first-try accuracy across every submitted lesson check.
  let lessonAnswered = 0;
  let lessonFirstTry = 0;
  for (const stats of lessonStatsByStudent.values()) {
    lessonAnswered += stats.tracked;
    lessonFirstTry += stats.firstTryCorrect;
  }
  const lessonFirstTryPctCohort =
    lessonAnswered > 0 ? Math.round((lessonFirstTry / lessonAnswered) * 100) : null;
  const completedCount = students.filter((s) => s.completed_at).length;
  const cohortAccuracyPct =
    cohortDone > 0 ? Math.round((cohortCorrect / cohortDone) * 100) : null;
  const completionPct =
    students.length > 0
      ? Math.round((completedCount / students.length) * 100)
      : null;
  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();
  const isOverdue =
    assignment.due_date && isPastDueDate(assignment.due_date, nowMs);

  return (
    <main className={s.container}>
      <Link href="/tutor/assignments" className={s.breadcrumb}>
        ← Your assignments
      </Link>

      <header className={s.header}>
        <div className={s.eyebrow}>Assignment</div>
        <h1 className={s.h1}>{title}</h1>
        <div className={s.metaRow}>
          <AssignmentTypeBadge type={assignment.assignment_type} />
          {assignment.assignment_type === 'practice_test' && assignment.test_type === 'act' && (
            <span>{actAssignmentScopeLabel(assignment.filter_criteria?.sections)}</span>
          )}
          {assignment.due_date && (
            <span className={isOverdue ? s.metaOverdue : s.metaItem}>
              {isOverdue ? 'Overdue' : 'Due'} · {formatDate(assignment.due_date)}
            </span>
          )}
          {assignment.archived_at && (
            <span className={s.metaArchived}>Archived</span>
          )}
        </div>
        {assignment.description && (
          <p className={s.description}>{assignment.description}</p>
        )}
        {/* The cohort report aggregates SAT question content; ACT
            question sets use the per-student reports below. */}
        {isQuestionLike && !isAct && students.length > 0 && (
          <div className={s.headerActions}>
            <Link
              href={`/tutor/assignments/${assignment.id}/report`}
              className={s.groupReportBtn}
              title="Open the cohort-wide report — one view of every student's performance, ideal for group review sessions"
            >
              Group report →
            </Link>
          </div>
        )}
      </header>

      <div className={s.statsStrip}>
        <StatTile label="Students" value={students.length} />
        <StatTile
          label="Completed"
          value={`${completedCount} / ${students.length}`}
          sub={completionPct == null ? 'No students assigned' : `${completionPct}%`}
          tone="good"
        />
        {isQuestionLike && (
          <StatTile
            label="Questions"
            value={totalQuestions}
            sub={
              cohortDone > 0
                ? `${cohortDone.toLocaleString()} attempts across cohort`
                : 'No attempts yet'
            }
          />
        )}
        {isQuestionLike && cohortAccuracyPct != null && (
          <StatTile
            label="Cohort accuracy"
            value={`${cohortAccuracyPct}%`}
            sub={`${cohortCorrect.toLocaleString()} correct / ${cohortDone.toLocaleString()}`}
            tone={accTone(cohortAccuracyPct)}
          />
        )}
        {isLesson && lessonFirstTryPctCohort != null && (
          <StatTile
            label="First-try accuracy"
            value={`${lessonFirstTryPctCohort}%`}
            sub={`${lessonFirstTry.toLocaleString()} of ${lessonAnswered.toLocaleString()} checks`}
            tone={accTone(lessonFirstTryPctCohort)}
          />
        )}
      </div>

      <section className={s.card}>
        <div className={s.cardHeader}>
          <div>
            <div className={s.h2}>Enrolled students</div>
            <div className={s.cardHint}>
              {students.length === 0
                ? 'No students assigned yet.'
                : `Click a row for the per-student detail view.`}
            </div>
          </div>
        </div>

        {!assignment.archived_at && (
          <AddMembersPicker
            assignmentId={assignment.id}
            eligible={eligible}
            addAction={addAssignmentMembers}
          />
        )}

        {!assignment.archived_at && (
          <ReassignPanel
            assignmentId={assignment.id}
            eligible={reassignEligible}
            reassignAction={reassignAssignment}
          />
        )}

        {students.length === 0 ? (
          <div className={s.empty}>
            <div className={s.emptyTitle}>No students.</div>
            <div className={s.emptyBody}>
              This assignment has no students enrolled.
            </div>
          </div>
        ) : (
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead>
                <tr>
                  <th className={s.th}>Student</th>
                  {isQuestionLike && (
                    <>
                      <th className={s.thNum}>Done</th>
                      <th className={s.thProgress}>Progress</th>
                      <th className={s.thNum}>Accuracy</th>
                    </>
                  )}
                  {isLesson && (
                    <>
                      <th className={s.thProgress}>Progress</th>
                      <th className={s.thNum}>First try</th>
                    </>
                  )}
                  <th className={s.th}>Completed</th>
                  {(isQuestionLike || isLesson) && (
                    <th className={s.th}>Questions / report</th>
                  )}
                  {canDelete && <th className={s.th}>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {students.map((stu) => {
                  const donePct =
                    totalQuestions > 0
                      ? Math.round((stu.done / totalQuestions) * 100)
                      : null;
                  const accPct =
                    stu.done > 0
                      ? Math.round((stu.correct / stu.done) * 100)
                      : null;
                  const reportHref =
                    isQuestionLike || isLesson
                      ? `/tutor/assignments/${assignment.id}/students/${stu.id}`
                      : null;
                  const questionPreview = isQuestionLike && !stu.completed_at && stu.done === 0;
                  // Lesson progress: blocks completed over the lesson's
                  // step count, and first-try accuracy over the checks
                  // this student actually submitted.
                  const lessonDonePct =
                    isLesson && totalLessonBlocks > 0
                      ? Math.round(
                          ((stu.lesson?.completedBlocks ?? 0) / totalLessonBlocks) * 100,
                        )
                      : null;
                  const lessonFirstTryPct =
                    isLesson && (stu.lesson?.tracked ?? 0) > 0
                      ? Math.round(
                          (stu.lesson.firstTryCorrect / stu.lesson.tracked) * 100,
                        )
                      : null;
                  return (
                    <tr key={stu.id} id={`student-${stu.id}`} className={s.row}>
                      <td className={s.td}>
                        {reportHref && (
                          <Link
                            href={reportHref}
                            className={s.rowLink}
                            aria-label={`Open ${stu.name}'s assignment ${questionPreview ? 'questions' : 'report'}`}
                            tabIndex={-1}
                          >
                            Open {stu.name}'s assignment {questionPreview ? 'questions' : 'report'}
                          </Link>
                        )}
                        <Link
                          href={stu.profileHref}
                          className={s.nameLink}
                        >
                          {stu.name}
                        </Link>
                        {stu.email && <div className={s.email}>{stu.email}</div>}
                      </td>
                      {isQuestionLike && (
                        <>
                          <td className={s.tdNum}>
                            {stu.done}
                            <span className={s.muted}> / {totalQuestions}</span>
                          </td>
                          <td className={s.tdProgress}>
                            {totalQuestions > 0 && (
                              <div className={s.progress}>
                                <div
                                  className={s.progressBar}
                                  style={{ width: `${donePct ?? 0}%` }}
                                />
                              </div>
                            )}
                          </td>
                          <td className={s.tdNum}>
                            {accPct == null ? (
                              <span className={s.muted}>—</span>
                            ) : (
                              <span className={`${s.accBadge} ${accBadgeTone(accPct, s)}`}>
                                {accPct}%
                              </span>
                            )}
                          </td>
                        </>
                      )}
                      {isLesson && (
                        <>
                          <td className={s.tdProgress}>
                            <div className={s.progress}>
                              <div
                                className={s.progressBar}
                                style={{ width: `${lessonDonePct ?? 0}%` }}
                              />
                            </div>
                          </td>
                          <td className={s.tdNum}>
                            {lessonFirstTryPct == null ? (
                              <span className={s.muted}>—</span>
                            ) : (
                              <span
                                className={`${s.accBadge} ${accBadgeTone(lessonFirstTryPct, s)}`}
                              >
                                {lessonFirstTryPct}%
                              </span>
                            )}
                          </td>
                        </>
                      )}
                      <td className={s.td}>
                        {stu.completed_at ? (
                          <span className={s.completedTag}>
                            ✓ {formatDate(stu.completed_at)}
                          </span>
                        ) : !assignment.archived_at ? (
                          <SubmitOnBehalfButton
                            assignmentId={assignment.id}
                            studentId={stu.id}
                            studentName={stu.name}
                            done={stu.done}
                            total={totalQuestions}
                            action={submitAssignmentOnBehalf}
                          />
                        ) : (
                          <span className={s.muted}>—</span>
                        )}
                      </td>
                      {(isQuestionLike || isLesson) && (
                        <td className={s.td}>
                          <Link
                            href={reportHref}
                            className={`${s.reportLink} ${s.rowLinkLabel}`}
                          >
                            {questionPreview ? 'View questions →' : 'View report →'}
                          </Link>
                        </td>
                      )}
                      {canDelete && (
                        <td className={s.td}>
                          {!stu.completed_at && stu.done === 0
                            && !stu.reportSessionId && !stu.lesson?.completedBlocks
                            && !stu.lesson?.answered && !stu.lesson?.completedAt ? (
                              <DeleteStudentAssignmentButton
                                assignmentId={assignment.id}
                                studentId={stu.id}
                                studentName={stu.name}
                              />
                            ) : <span className={s.muted}>—</span>}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {isLesson && students.length > 0 && (
        <LessonChecksRollupSection
          rollup={lessonCheckRollup}
          studentCount={students.length}
        />
      )}

      {isQuestionLike && questionIds.length > 0 && (
        <section className={s.card}>
          <div className={s.cardHeader}>
            <div>
              <div className={s.h2}>Questions</div>
              <div className={s.cardHint}>
                {students.length === 1
                  ? "What's been assigned and how this student has done so far."
                  : "What's been assigned and the cohort's accuracy on each question."}
              </div>
            </div>
            <span className={s.cardTag}>{questionIds.length} total</span>
          </div>
          <ul className={s.questionList}>
            {questionIds.map((qid, i) => {
              const meta = questionMeta.get(qid) ?? null;
              const stat = statusByQuestion.get(qid) ?? { done: 0, correct: 0 };
              const isSingleStudent = students.length === 1;
              const studentTotal = students.length;
              const accuracyPct =
                stat.done > 0 ? Math.round((stat.correct / stat.done) * 100) : null;

              let statusText;
              let statusClass;
              if (isSingleStudent) {
                if (stat.done === 0) {
                  statusText = 'Unanswered';
                  statusClass = s.qStatusPending;
                } else if (stat.correct > 0) {
                  statusText = 'Correct';
                  statusClass = s.qStatusCorrect;
                } else {
                  statusText = 'Wrong';
                  statusClass = s.qStatusWrong;
                }
              } else {
                statusText =
                  stat.done === 0
                    ? `0 of ${studentTotal} attempted`
                    : `${stat.correct} of ${stat.done} correct${
                        accuracyPct != null ? ` · ${accuracyPct}%` : ''
                      }`;
                statusClass =
                  accuracyPct == null
                    ? s.qStatusPending
                    : accuracyPct >= 80
                      ? s.qStatusCorrect
                      : accuracyPct >= 50
                        ? s.qStatusOk
                        : s.qStatusWrong;
              }

              return (
                <li key={qid} className={s.qRow}>
                  <span className={s.qIndex}>{i + 1}</span>
                  <div className={s.qInfo}>
                    <div className={s.qCode}>
                      {meta?.display_code ?? qid.slice(0, 8)}
                    </div>
                    <div className={s.qMeta}>
                      {meta?.domain_name && (
                        <span>{meta.domain_name}</span>
                      )}
                      {meta?.skill_name && (
                        <>
                          {meta.domain_name && <span className={s.muted}> · </span>}
                          <span>{meta.skill_name}</span>
                        </>
                      )}
                      {meta?.score_band != null && (
                        <>
                          <span className={s.muted}> · </span>
                          <span>Band {meta.score_band}</span>
                        </>
                      )}
                    </div>
                  </div>
                  <span className={`${s.qStatus} ${statusClass}`}>
                    {statusText}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </main>
  );
}

// ──────────────────────────────────────────────────────────────

function StatTile({ label, value, sub, tone = 'neutral' }) {
  return (
    <div className={`${s.statTile} ${s[`statTile_${tone}`] ?? ''}`}>
      <div className={s.statLabel}>{label}</div>
      <div className={s.statValue}>{value}</div>
      {sub && <div className={s.statSub}>{sub}</div>}
    </div>
  );
}

function accTone(pct) {
  if (pct == null) return 'neutral';
  if (pct >= 80) return 'good';
  if (pct >= 50) return 'ok';
  return 'warn';
}

function accBadgeTone(pct, styles) {
  if (pct >= 80) return styles.accGood;
  if (pct >= 50) return styles.accOk;
  return styles.accBad;
}
