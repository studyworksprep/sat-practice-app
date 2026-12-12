import { fetchAll } from '../../../../lib/api/paginate.ts';
import { loadTestProgress, type TestProgress } from '../../../../lib/tutor/assignment-tests.ts';
import { isLateAssignment } from '../../../../lib/tutor/nav-badges.ts';
import type { TypedSupabaseClient } from '@/lib/supabase/server';
import type { Tables } from '@/lib/types/database';
import { filterAndSort, paginate, type AssignmentSummary, type SectionOptions } from './helpers.ts';

const chronological = [{ column: 'created_at' }, { column: 'id' }];
const ACT_QUESTION_BATCH_SIZE = 64;

function hasQuestions(row: AssignmentSummary) {
  return row.assignment_type === 'questions' || row.assignment_type === 'lesson_pack';
}

export async function loadAssignmentList(supabase: TypedSupabaseClient, teacherId: string, { section, q, sort, page, nowMs }: SectionOptions & {
  section: 'active' | 'reviewed' | 'archived';
  nowMs: number;
}) {
  // Names and completion counts are needed for whole-list search, sorting
  // and totals. Question lists, attempts and report links are page-local.
  //
  // Recipients ride on the assignment rows. Read on their own (filtered
  // through an inner join back to the assignment) they cost one access
  // check per recipient row on the whole platform, about 850 ms in
  // 2026-12 whatever the size of the tutor's own list: Postgres has to
  // clear each row's access policy before it may look at the join. Read
  // under the tutor's assignments, only the tutor's rows are checked.
  const assignments = await fetchAll(() => supabase.from('assignments_v2')
    .select(`id, title, created_at, archived_at, due_date, assignment_type, test_type,
      recipients:assignment_students_v2(student_id, created_at, completed_at, reviewed_at,
        student:profiles!assignment_students_v2_student_id_fkey(first_name, last_name, email))`)
    .eq('teacher_id', teacherId).is('deleted_at', null),
  { order: [{ column: 'created_at', ascending: false }, { column: 'id' }] });

  const summaries = assignments.map(({ recipients, ...row }) => {
    const students = [...(recipients ?? [])].sort((a, b) => a.student_id.localeCompare(b.student_id));
    const names = students.map(({ student }) =>
      [student?.first_name, student?.last_name].filter(Boolean).join(' ') || student?.email || '');
    return {
      ...row,
      studentNames: names,
      studentCount: students.length,
      completedCount: students.filter((student) => student.completed_at).length,
      reviewedCount: students.filter((student) => student.reviewed_at).length,
      reviewedUnfinished: students.some((student) => student.reviewed_at && !student.completed_at),
      overdue: isLateAssignment({ ...row, assignment_students_v2: students }, nowMs),
      single: students.length === 1 ? {
        studentId: students[0].student_id,
        studentName: names[0] || 'Student',
        assignedAt: students[0].created_at ?? row.created_at,
        completedAt: students[0].completed_at,
      } : null,
    };
  });

  const sections: Record<typeof section, AssignmentSummary[]> = { active: [], reviewed: [], archived: [] };
  for (const row of summaries) {
    if (row.archived_at) sections.archived.push(row);
    // Reviewed only once every student finished and was reviewed. Work a
    // student never finished stays Active (flagged) even when reviewed:
    // it is still open on their dashboard until the tutor archives it.
    else if (row.studentCount > 0 && row.reviewedCount === row.studentCount
      && !row.reviewedUnfinished) sections.reviewed.push(row);
    else sections.active.push(row);
  }
  const view = paginate(filterAndSort(sections[section], { q, sort }), page);
  const cards = await loadVisibleCards(supabase, teacherId, view.items);

  return {
    view: { ...view, items: view.items.flatMap((row) => cards.get(row.id) ?? []) },
    counts: { active: sections.active.length, reviewed: sections.reviewed.length, archived: sections.archived.length },
    totalAssignments: sections.active.reduce((sum, row) => sum + row.studentCount, 0),
    totalCompletions: sections.active.reduce((sum, row) => sum + row.completedCount, 0),
    overdueCount: sections.active.filter((row) => row.overdue).length,
  };
}

function earliestCreatedAt(rows: AssignmentSummary[]) {
  return rows.reduce((min, row) => (row.created_at < min ? row.created_at : min), rows[0].created_at);
}

async function loadVisibleCards(supabase: TypedSupabaseClient, teacherId: string, rows: AssignmentSummary[]) {
  const singles = rows.filter((row): row is AssignmentSummary & { single: NonNullable<AssignmentSummary['single']> } => row.single !== null);
  const satIds = singles.filter((row) => hasQuestions(row) && row.test_type !== 'act').map((row) => row.id);
  // Completed question sets link to a session report. In-progress ACT rows also
  // need the latest session's start time to distinguish earlier practice.
  const sessionRows = singles.filter((row) => hasQuestions(row) && (row.single.completedAt || row.test_type === 'act'));
  const [details, satAttempts, sessions] = await Promise.all([
    rows.length ? supabase.from('assignments_v2')
      .select('id, description, question_ids, act_source_test, practice_test_id, filter_criteria, lesson:lessons(title), practice_test:practice_tests_v2(name)')
      .eq('teacher_id', teacherId).is('deleted_at', null)
      .in('id', rows.map((row) => row.id)).throwOnError() : { data: [] },
    satIds.length ? fetchAll(() => supabase.from('attempts')
      .select('context_id, user_id, question_id, is_correct, created_at')
      .eq('context_type', 'assignment').in('context_id', satIds),
    { order: chronological }) : [],
    sessionRows.length ? fetchAll(() => supabase.from('practice_sessions')
      .select('id, created_at, user_id, assignment_id:filter_criteria->>assignment_id')
      .in('user_id', [...new Set(sessionRows.map((row) => row.single.studentId))])
      .in('filter_criteria->>assignment_id', sessionRows.map((row) => row.id))
      // A session for an assignment cannot predate it. The date bound is
      // applied before the row access check (the JSON filter above is
      // not), so the check runs on these students' sessions since then
      // and not on every session they ever started.
      .gte('created_at', earliestCreatedAt(sessionRows)),
    { order: [{ column: 'created_at', ascending: false }, { column: 'id' }] }) : [],
  ]);

  const detailById = new Map(details.data.map((detail) => [detail.id, detail]));
  const sessionByPair = new Map<string, (typeof sessions)[number]>();
  for (const session of sessions) {
    const key = `${session.assignment_id}:${session.user_id}`;
    if (!sessionByPair.has(key)) sessionByPair.set(key, session);
  }
  const actQuestionsByStudent = new Map<string, Set<string>>();
  for (const row of singles) {
    if (row.test_type !== 'act' || !hasQuestions(row)) continue;
    const uid = row.single.studentId;
    const ids = actQuestionsByStudent.get(uid) ?? new Set<string>();
    for (const id of detailById.get(row.id)?.question_ids ?? []) ids.add(id);
    actQuestionsByStudent.set(uid, ids);
  }
  const testCopies = singles.flatMap(row => {
    const detail = detailById.get(row.id);
    return detail && row.assignment_type === 'practice_test'
      ? [{ ...detail, test_type: row.test_type, ...row.single }] : [];
  });
  const [testFor, actAttempts] = await Promise.all([
    loadTestProgress(supabase, testCopies),
    Promise.all([...actQuestionsByStudent].map(async ([uid, questions]) => {
      const ids = [...questions];
      const attempts = [];
      for (let start = 0; start < ids.length; start += ACT_QUESTION_BATCH_SIZE) {
        const batch = ids.slice(start, start + ACT_QUESTION_BATCH_SIZE);
        const found = await fetchAll(() => supabase.from('act_attempts')
          .select('user_id, question_id, is_correct, created_at')
          .eq('user_id', uid).in('question_id', batch), { order: chronological });
        for (const attempt of found) attempts.push(attempt);
      }
      return attempts;
    })),
  ]);

  // Each question occurs in exactly one batch per student, so each
  // key's attempts are chronological even when ACT batches run apart.
  type Attempt = Pick<Tables<'attempts'>, 'user_id' | 'question_id' | 'created_at' | 'is_correct'> & { context_id?: string | null };
  const attemptsByQuestion = new Map<string, Attempt[]>();
  const allAttempts: Attempt[] = [...satAttempts, ...actAttempts.flat()];
  for (const attempt of allAttempts) {
    const key = `${attempt.context_id ?? 'act'}:${attempt.user_id}:${attempt.question_id}`;
    const attempts = attemptsByQuestion.get(key);
    if (attempts) attempts.push(attempt);
    else attemptsByQuestion.set(key, [attempt]);
  }

  type Card = AssignmentSummary & (typeof details.data)[number] & {
    single: (NonNullable<AssignmentSummary['single']> & { total: number; done: number; correct: number; reportSessionId: string | null; test: TestProgress | null }) | null;
  };
  const cards = new Map<string, Card>();
  for (const row of rows) {
    const detail = detailById.get(row.id);
    if (!detail) continue; // Deleted between the summary and card reads.
    const card: Card = { ...row, ...detail, single: null };
    if (row.single) {
      const uid = row.single.studentId;
      const session = sessionByPair.get(`${row.id}:${uid}`);
      const isAct = row.test_type === 'act';
      const since = isAct ? session?.created_at : row.created_at;
      const questions = hasQuestions(row) ? detail.question_ids ?? [] : [];
      let done = 0;
      let correct = 0;
      for (const id of questions) {
        const attempts = attemptsByQuestion.get(`${isAct ? 'act' : row.id}:${uid}:${id}`);
        const first = attempts?.find((attempt) => !since || attempt.created_at >= since);
        if (first) {
          done += 1;
          if (first.is_correct) correct += 1;
        }
      }
      card.single = { ...row.single, total: questions.length, done, correct, reportSessionId: session?.id ?? null, test: testFor(row.id, uid) };
    }
    cards.set(row.id, card);
  }
  return cards;
}
