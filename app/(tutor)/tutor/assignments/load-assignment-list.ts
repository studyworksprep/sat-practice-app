import type { AttemptIdentity } from '../../../../lib/practice/attempt-scope.ts';
import { belongsToAssignment } from '../../../../lib/practice/assignment-attempt.ts';
import { isUuid } from '../../../../lib/act-as/core.ts';
import { fetchAllCounted } from '../../../../lib/api/paginate.ts';
import { loadTestProgress, type TestProgress } from '../../../../lib/tutor/assignment-tests.ts';
import { loadAssignmentPage } from './assignment-page.ts';
import type { TypedSupabaseClient } from '@/lib/supabase/server';
import type { Tables } from '@/lib/types/database';
import type { AssignmentSummary, SectionOptions } from './helpers.ts';

const chronological = [{ column: 'created_at' }, { column: 'id' }];
// ~39 URL characters per UUID with separator, plus room for filters,
// ordering and paging in a 3.5 KB URL. At most 12 students per page.
const ACT_FILTER_BUDGET = 76;

function hasQuestions(row: AssignmentSummary) {
  return row.assignment_type === 'questions' || row.assignment_type === 'lesson_pack';
}

export async function loadAssignmentList(supabase: TypedSupabaseClient, teacherId: string, { section, q, sort, page, nowMs }: SectionOptions & {
  section: 'active' | 'reviewed' | 'archived';
  nowMs: number;
}) {
  const { view, ...totals } = await loadAssignmentPage(supabase, teacherId, { section, q, sort, page, nowMs });
  const cards = await loadVisibleCards(supabase, teacherId, view.items);
  return { ...totals, view: { ...view, items: view.items.flatMap((row) => cards.get(row.id) ?? []) } };
}

function earliestCreatedAt(rows: AssignmentSummary[]) {
  return rows.reduce((min, row) => (row.created_at < min ? row.created_at : min), rows[0].created_at);
}

// Keep each student's questions together in the database filter. Two
// independent IN clauses would read unrelated attempts across recipients.
// Identical sets (the same homework sent to many students) share a clause.
function actFilters(questionsByStudent: Map<string, Set<string>>) {
  const groups = new Map<string, { users: string[]; questions: string[] }>();
  for (const [uid, ids] of questionsByStudent) {
    if (!ids.size) continue;
    const questions = [...ids].sort();
    // PostgREST .or() takes raw filter syntax. Only interpolate UUIDs.
    if (!isUuid(uid) || !questions.every(isUuid)) throw new Error('Invalid ACT assignment IDs');
    const key = questions.join(',');
    const group = groups.get(key);
    if (group) group.users.push(uid);
    else groups.set(key, { users: [uid], questions });
  }

  const batches: string[][] = [];
  let remaining = 0;
  for (const { users, questions } of groups.values()) {
    const overhead = users.length + 2; // user IDs and the AND/IN syntax
    if (overhead >= ACT_FILTER_BUDGET) throw new Error('Too many ACT recipients on one page');
    for (let start = 0; start < questions.length;) {
      if (remaining <= overhead) {
        batches.push([]);
        remaining = ACT_FILTER_BUDGET;
      }
      const ids = questions.slice(start, start + remaining - overhead);
      batches[batches.length - 1].push(
        `and(user_id.in.(${users.join(',')}),question_id.in.(${ids.join(',')}))`,
      );
      remaining -= overhead + ids.length;
      start += ids.length;
    }
  }
  return batches.map(batch => batch.join(','));
}

async function loadActAttempts(supabase: TypedSupabaseClient, questionsByStudent: Map<string, Set<string>>) {
  const filters = actFilters(questionsByStudent);
  const attempts = [];
  // Keep very large assignments from starting an unbounded request burst.
  const concurrency = 4;
  for (let i = 0; i < filters.length; i += concurrency) {
    const results = await Promise.all(filters.slice(i, i + concurrency).map(filter =>
      fetchAllCounted(selectOptions => supabase.from('act_attempts')
        .select('user_id, question_id, is_correct, created_at, source, context_type, context_id, practice_session_id', selectOptions)
        .or(filter), { order: chronological })));
    for (const batch of results) for (const attempt of batch) attempts.push(attempt);
  }
  return attempts;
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
    satIds.length ? fetchAllCounted(selectOptions => supabase.from('attempts')
      .select('context_id, context_type, user_id, question_id, is_correct, created_at, source', selectOptions)
      .eq('context_type', 'assignment').in('context_id', satIds),
    { order: chronological }) : [],
    sessionRows.length ? fetchAllCounted(selectOptions => supabase.from('practice_sessions')
      .select('id, created_at, user_id, assignment_id:filter_criteria->>assignment_id, source:filter_criteria->>source', selectOptions)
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
    loadActAttempts(supabase, actQuestionsByStudent),
  ]);

  // Keep the banks separate. ACT's legacy window and simulation source
  // are checked alongside explicit assignment context at the card below.
  // Each question occurs in one batch per student, in chronological order.
  type Attempt = Pick<Tables<'attempts'>, 'user_id' | 'question_id' | 'created_at' | 'is_correct'> & AttemptIdentity;
  const attemptsByQuestion = new Map<string, Attempt[]>();
  for (const [bank, rows] of [['sat', satAttempts], ['act', actAttempts]] as const) {
    for (const attempt of rows) {
      const key = `${bank}:${attempt.user_id}:${attempt.question_id}`;
      const attempts = attemptsByQuestion.get(key);
      if (attempts) attempts.push(attempt);
      else attemptsByQuestion.set(key, [attempt]);
    }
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
      const simulation = session?.source === 'test_sim' ? session.id : null;
      const questions = hasQuestions(row) ? detail.question_ids ?? [] : [];
      let done = 0;
      let correct = 0;
      for (const id of questions) {
        const attempts = attemptsByQuestion.get(`${isAct ? 'act' : 'sat'}:${uid}:${id}`);
        const first = attempts?.find((attempt) => {
          if (!belongsToAssignment(attempt, row.id, isAct, simulation)) return false;
          const since = isAct && attempt.context_type == null ? session?.created_at : row.created_at;
          return !since || attempt.created_at >= since;
        });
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
