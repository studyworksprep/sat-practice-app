// ACT reads for the Tests & scores tab of the tutor student page:
// every ACT practice-test attempt (score trends, superscore), the
// question bank's form/section layout (form coverage), and the
// student's answers on their recent tests (category-by-test grid).
// Loaded only when that tab is open and the student has ACT tests —
// the rest of the page comes from ./load.ts.
//
// Access is RLS on the caller's client: act_practice_test_attempts and
// act_attempts are can_view(user_id); act_questions and act_forms are
// readable by every signed-in user.

import type { TypedSupabaseClient } from '@/lib/supabase/server';
import { fetchAll } from '@/lib/supabase/fetchAll';
import { ACT_SECTIONS } from '@/lib/practice/act-taxonomy';
import { isUntimedPlan, parsePlan } from '@/lib/practice/act-test-plan';
import { actFormNamer, type ActFormNameRow } from '@/lib/practice/act-form-names';
import { isActQuestionVisible } from '@/lib/practice/act-visibility';
import { ACT_ATTEMPT_COLUMNS, type ActAttemptRow } from '@/lib/practice-test/act-attempt';
import { matchesSessionAttempt } from '@/lib/practice/attempt-scope';
import { buildActSectionRows, type ActReportAnswer, type ActReportQuestion } from '@/lib/practice-test/act-report';
import {
  actSuperscore,
  buildCategoryGrids,
  buildFormCoverage,
  summarizeActScores,
  type ActAttemptSectionBreakdown,
  type ActStudentAttempt,
} from '@/lib/practice-test/act-student-history';

const ATTEMPT_LIMIT = 100;
/** Completed tests whose answers feed the category grid. */
const GRID_ATTEMPTS = 8;

type SectionAnswer = ActReportAnswer & {
  practice_session_id: string | null;
  context_type: string | null;
  context_id: string | null;
};

type QuestionRow = ActReportQuestion & {
  source_test: string | null;
  is_broken: boolean | null;
  deleted_at: string | null;
};

export async function loadStudentActTests(supabase: TypedSupabaseClient, studentId: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;
  const [{ data: attemptRows }, { data: formRows }, questions] = await Promise.all([
    db.from('act_practice_test_attempts')
      .select(ACT_ATTEMPT_COLUMNS)
      .eq('user_id', studentId)
      .eq('status', 'completed')
      .order('finished_at', { ascending: false })
      .limit(ATTEMPT_LIMIT),
    db.from('act_forms').select('source_test, kind, display_name'),
    fetchAll<QuestionRow>((from: number, to: number) => db.from('act_questions')
      .select('id, source_test, section, category, subcategory, is_modeling, is_broken, deleted_at')
      .not('source_test', 'is', null)
      .order('id')
      .range(from, to)),
  ]);
  const nameOf = actFormNamer((formRows ?? []) as ActFormNameRow[]);
  const completed = (attemptRows ?? []) as ActAttemptRow[];

  const attempts: ActStudentAttempt[] = completed.map((row) => ({
    id: row.id,
    sourceTest: row.source_test,
    formName: nameOf(row.source_test),
    finishedAt: row.finished_at,
    timeMultiplier: Number(row.time_multiplier ?? 1) || 1,
    untimed: isUntimedPlan(row.sections),
    scores: {
      composite: row.composite_score,
      ...Object.fromEntries(ACT_SECTIONS.map((section) => [section, row[`${section}_scaled`]])),
    },
  }));

  // Category grid: the latest tests that ran on a section plan (older
  // single-session attempts have no per-section question list).
  const recent = completed.filter((row) => parsePlan(row.sections).length > 0).slice(0, GRID_ATTEMPTS);
  const starts = recent.flatMap((row) => parsePlan(row.sections).map((sec) => sec.started_at ?? row.started_at));
  const earliest = starts.length ? starts.reduce((a, b) => (a < b ? a : b)) : null;
  const answers = earliest
    ? await fetchAll<SectionAnswer>((from: number, to: number) => db.from('act_attempts')
        .select('question_id, is_correct, created_at, time_spent_ms, source, practice_session_id, context_type, context_id')
        .eq('user_id', studentId)
        .gte('created_at', earliest)
        .order('created_at')
        .order('id')
        .range(from, to))
    : [];

  const questionById = new Map(questions.map((question) => [question.id, question]));
  const breakdowns: ActAttemptSectionBreakdown[] = [];
  for (const row of recent) {
    const attempt = attempts.find((entry) => entry.id === row.id);
    if (!attempt) continue;
    for (const section of parsePlan(row.sections)) {
      const start = Date.parse(section.started_at ?? row.started_at);
      const finishedAt = section.finished_at ?? row.finished_at;
      const sessionId = section.session_id;
      const inWindow = answers.filter((answer) => sessionId && answer.created_at && Date.parse(answer.created_at) >= start
        && matchesSessionAttempt(answer, sessionId, 'act', null, section.simulated));
      const sectionQuestions = section.question_ids
        .map((id) => questionById.get(id))
        .filter((question): question is QuestionRow => question != null);
      const built = buildActSectionRows(section.question_ids, sectionQuestions, inWindow, {}, finishedAt)
        .find((entry) => entry.section === section.section);
      if (!built) continue;
      breakdowns.push({
        attemptId: attempt.id,
        formName: attempt.formName,
        finishedAt: finishedAt ?? attempt.finishedAt,
        timeMultiplier: attempt.timeMultiplier,
        untimed: attempt.untimed,
        section: section.section,
        categories: built.categories,
        modeling: built.modeling,
      });
    }
  }

  return {
    attempts,
    ...summarizeActScores(attempts),
    superscore: actSuperscore(attempts),
    grids: buildCategoryGrids(breakdowns),
    coverage: buildFormCoverage(
      questions.filter(isActQuestionVisible),
      (formRows ?? []) as Array<{ source_test: string; kind: string | null }>,
      attempts,
      nameOf,
    ),
  };
}

export type StudentActTests = Awaited<ReturnType<typeof loadStudentActTests>>;
