// Tutor → assignment detail. This file loads and derives the data
// (detail-model.ts describes it); the layout is
//   SingleAssignmentView — one student, the common case: their copy,
//     its status, the Reviewed box and the way into their report;
//   GroupAssignmentView  — the same per-student copies as rows, plus
//     the cohort layer (Group report, group tiles, cohort accuracy).
//
// Per-student progress is computed from the v2 attempts table
// (latest attempt per question wins) — we do not read v1
// question_status here, since the new submit path doesn't
// maintain it.

import { notFound, redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import { expandToAttemptIds } from '@/lib/practice/weak-queue';
import { actAssignmentFilter, belongsToAssignment } from '@/lib/practice/assignment-attempt';
import { sectionLabel } from '@/lib/practice/act-taxonomy';
import { actDisplayCode } from '@/lib/content/act-display-code';
import { actAssignmentScopeLabel } from '@/lib/practice/act-assignment-scope';
import { isLateAssignment } from '@/lib/tutor/nav-badges';
import { loadTestProgress } from '@/lib/tutor/assignment-tests';
import { parseLocalOrIso } from '@/lib/formatters';
import { loadLessonEditions } from '@/lib/lesson/editions.server';
import { buildLessonRoster } from '@/lib/lesson/roster-progress.mjs';
import { loadReviewState } from '@/lib/tutor/assignment-review-state';
import { SingleAssignmentView } from './SingleAssignmentView';
import { GroupAssignmentView } from './GroupAssignmentView';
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

  const [{ data: assignment, error: assignmentError }, { data: junctionRows, error: rosterError }] = await Promise.all([
    supabase
      .from('assignments_v2')
      .select(`
        id, teacher_id, assignment_type, title, description, due_date, archived_at, deleted_at,
        created_at, question_ids, filter_criteria, lesson_id, practice_test_id,
        test_type, act_source_test,
        teacher:profiles!assignments_v2_teacher_id_fkey (id, first_name, last_name),
        lesson:lessons (id, title, status, visibility),
        practice_test:practice_tests_v2 (id, code, name)
      `)
      .eq('id', assignmentId)
      .maybeSingle(),
    supabase
      .from('assignment_students_v2')
      .select(`
        student_id, completed_at, created_at, reviewed_at,
        student:profiles!assignment_students_v2_student_id_fkey (id, first_name, last_name, email, role)
      `)
      .eq('assignment_id', assignmentId),
  ]);

  if (assignmentError || rosterError) throw new Error('Unable to load the assignment roster.');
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

  // Load a single set of candidates for the roster. Legacy ACT and
  // simulation rows are resolved against the student's own session below.
  const attempts = attemptQuestionIds.length && studentIds.length
    ? supabase.from(isAct ? 'act_attempts' : 'attempts')
        .select('user_id, question_id, is_correct, created_at, source, context_type, context_id, practice_session_id')
        .in('user_id', studentIds)
        .in('question_id', attemptQuestionIds)
        .gte('created_at', assignmentFloor)
        .order('created_at', { ascending: false })
    : null;
  const [attemptRowsRes, questionMetaRes, sessionRowsRes, lessonBlocksRes, lessonProgressRes, actFormRowsRes, testFor] = await Promise.all([
    attempts
      ? isAct ? attempts.or(actAssignmentFilter(assignment.id))
        : attempts.match({ context_type: 'assignment', context_id: assignment.id })
      : Promise.resolve({ data: [] }),
    questionIds.length > 0
      ? (isAct
          ? supabase
              .from('act_questions')
              .select('id, display_code, external_id, section, category, source_test, source_ordinal')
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
    isQuestionLike && studentIds.length > 0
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
          .select('id, lesson_id, sort_order, block_type, content')
          .eq('lesson_id', assignment.lesson_id)
          .order('sort_order')
      : Promise.resolve({ data: [] }),
    isLesson && studentIds.length > 0
      ? supabase
          .from('lesson_progress')
          .select('student_id, lesson_id, started_at, completed_blocks, check_answers, completed_at')
          .eq('lesson_id', assignment.lesson_id)
          .in('student_id', studentIds)
      : Promise.resolve({ data: [] }),
    // ACT: readable form names for the question codes below.
    isAct
      ? supabase.from('act_forms').select('source_test, display_name')
      : Promise.resolve({ data: [] }),
    loadTestProgress(supabase, assignment.assignment_type === 'practice_test'
      ? (junctionRows ?? []).map(r => ({
          ...assignment,
          studentId: r.student_id,
          assignedAt: r.created_at ?? assignment.created_at,
          completedAt: r.completed_at,
        })) : []),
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
            display_code: [
              actDisplayCode(q),
              q.source_test ? `${nameActForm(q.source_test)} · Q${q.source_ordinal ?? '?'}` : null,
            ].filter(Boolean).join(' · ') || q.id.slice(0, 8),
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
    const session = reportSessionByUser.get(r.user_id);
    const simulatedSession = session?.filter_criteria?.source === 'test_sim' ? session.id : null;
    if (!belongsToAssignment(r, assignment.id, isAct, simulatedSession)) continue;
    const qKey = v2ByLegacy.get(r.question_id) ?? r.question_id;
    const key = `${r.user_id}::${qKey}`;
    if (!firstAttemptByPair.has(key)) firstAttemptByPair.set(key, r);
  }

  const statusByStudent = new Map();
  const statusByQuestion = new Map();  // qid (v2) → { done, correct }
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
    }
  }

  let lessonRoster = null;
  if (isLesson) {
    if (lessonBlocksRes.error || lessonProgressRes.error) throw new Error('Unable to load lesson progress.');
    if (!assignment.lesson) notFound();
    const blocks = lessonBlocksRes.data ?? [];
    const progressRows = lessonProgressRes.data ?? [];
    const editionFor = await loadLessonEditions({ lesson: assignment.lesson, blocks, progressRows, profile });
    lessonRoster = buildLessonRoster(blocks, progressRows, studentIds.length, editionFor);
  }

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
      completedAt: r.completed_at ?? null,
      reviewedAt: r.reviewed_at ?? null,
      test: testFor(assignment.id, r.student_id),
      done: stats.done,
      correct: stats.correct,
      lesson: lessonRoster?.byStudent.get(r.student_id) ?? null,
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

  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();
  const isOverdue = isLateAssignment({
    ...assignment, assignment_students_v2: junctionRows ?? [],
  }, nowMs);
  let dueInDays = null;
  if (assignment.due_date) {
    const due = parseLocalOrIso(assignment.due_date);
    const today = new Date(nowMs);
    const dueDay = Date.UTC(due.getFullYear(), due.getMonth(), due.getDate());
    const todayDay = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    dueInDays = Math.round((dueDay - todayDay) / 86_400_000);
  }

  // One student: the page is about their copy, so the Reviewed box
  // shows who reviewed it and when (needs the reviewer's name).
  const singleReview = students.length === 1
    ? await loadReviewState(supabase, assignment.id, students[0].id, user.id)
    : null;

  const teacherName =
    [assignment.teacher?.first_name, assignment.teacher?.last_name].filter(Boolean).join(' ')
    || null;

  /** @type {import('./detail-model').DetailModel} */
  const model = {
    assignment: {
      id: assignment.id,
      title,
      type: assignment.assignment_type,
      description: assignment.description ?? null,
      dueDate: assignment.due_date ?? null,
      archivedAt: assignment.archived_at ?? null,
      createdAt: assignment.created_at ?? null,
      // Only worth saying when someone else assigned it.
      teacherName: assignment.teacher_id !== user.id ? teacherName : null,
      scopeLabel:
        assignment.assignment_type === 'practice_test' && isAct
          ? actAssignmentScopeLabel(assignment.filter_criteria?.sections)
          : null,
    },
    kind: isQuestionLike ? 'questions' : isLesson ? 'lesson' : 'other',
    isAct,
    isOverdue,
    dueInDays,
    students,
    questions: questionIds.map((qid) => {
      const meta = questionMeta.get(qid) ?? null;
      const stat = statusByQuestion.get(qid) ?? { done: 0, correct: 0 };
      return {
        id: qid,
        code: meta?.display_code ?? qid.slice(0, 8),
        domain: meta?.domain_name ?? null,
        skill: meta?.skill_name ?? null,
        band: meta?.score_band ?? null,
        done: stat.done,
        correct: stat.correct,
      };
    }),
    totalLessonBlocks: lessonRoster?.totalBlocks ?? 0,
    lessonEditionCount: lessonRoster?.editionCount ?? 0,
    lessonRollup: lessonRoster?.rollup ?? [],
    canDelete,
    eligible,
    reassignEligible,
    singleReview,
  };

  // Built around the single-student assignment; a group adds the
  // cohort layer (Group report, cohort tiles) on top of the same
  // per-student copies.
  return students.length === 1
    ? <SingleAssignmentView model={model} student={students[0]} />
    : <GroupAssignmentView model={model} viewerId={user.id} />;
}
