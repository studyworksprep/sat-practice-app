// A student's tests and scores: recent SAT and ACT practice tests,
// official scores and registrations, and the starting / latest / impact
// summary. Read by the Overview (score tile, official-tests card) and
// the Tests & scores tab.
//
// Also here: which test the student works on. The SAT/ACT switch is a
// per-device cookie, so there is no stored choice to read — it is
// worked out from what the student has done (resolveTestFocus).

import type { TypedSupabaseClient } from '@/lib/supabase/server';
import { buildArchiveSummary } from '@/lib/practice/superscore';
import { isSelfReported } from '@/lib/practice/official-tests';
import { loadActFormNamer } from '@/lib/practice/act-form-names';
import { ACT_SECTIONS, sectionLabel } from '@/lib/practice/act-taxonomy';
import { isUntimedPlan, parsePlan } from '@/lib/practice/act-test-plan';
import { timingLabel } from '@/lib/practice-test/act-report-insights';
import type { ActOfficialScoreRow } from '@/lib/practice/act-official-scores';
import type { StudentProfile } from './student';

const RECENT_TESTS_LIMIT = 10;

export type TestRow =
  | {
      kind: 'sat'; id: string; status: string; timestamp: string | null; composite: number | null;
      rwScaled: number | null; mathScaled: number | null; sectionsOnly: string | null;
      testName: string; testCode: string;
    }
  | {
      kind: 'act'; id: string; status: string; timestamp: string | null; composite: number | null;
      sections: Array<[string, number | null]>; sectionsOnly: null; testName: string; testCode: string;
      /** "Math only", "English + Math"; null for a full test. */
      scope: string | null;
      /** "1.5× time", "Untimed"; null at standard time. */
      timing: string | null;
    };

export type OfficialScore = {
  id: string; test_date: string; rw_score: number; math_score: number;
  composite_score: number; test_type: string | null;
  /** The student entered it (lib/practice/official-tests.ts): shown with
   *  a badge, left out of the impact numbers. */
  self_reported: boolean;
  domain_ini: number | null; domain_cas: number | null;
  domain_eoi: number | null; domain_sec: number | null;
  domain_alg: number | null; domain_atm: number | null;
  domain_pam: number | null; domain_geo: number | null;
};

export type ScoreSummary = {
  startingScore: number | null; finalScore: number | null; impact: number | null; targetReachPct: number | null;
};

export async function loadScoreRecords(supabase: TypedSupabaseClient, student: StudentProfile) {
  const studentId = student.id;
  const [
    { data: testAttemptRows },
    { data: completedTestRows },
    { data: actTestAttemptRows },
    { data: registrations },
    { data: officialRows },
    { data: actOfficialRows },
    actFormNameOf,
  ] = await Promise.all([
    supabase.from('practice_test_attempts_v2')
      .select(`
        id, status, started_at, finished_at,
        composite_score, rw_scaled, math_scaled, sections_only,
        practice_test:practice_tests_v2(name, code)
      `)
      .eq('user_id', studentId)
      .order('started_at', { ascending: false })
      .limit(RECENT_TESTS_LIMIT),
    // Every completed SAT practice test (no limit) for the starting /
    // final score math; the list above is capped for display.
    supabase.from('practice_test_attempts_v2')
      .select('started_at, finished_at, composite_score, rw_scaled, math_scaled')
      .eq('user_id', studentId).eq('status', 'completed'),
    // Every status, so a test left running shows in the list like SAT's.
    supabase.from('act_practice_test_attempts')
      .select(`
        id, status, source_test, started_at, finished_at, time_multiplier, sections,
        english_scaled, math_scaled, reading_scaled, science_scaled, composite_score
      `)
      .eq('user_id', studentId)
      .order('started_at', { ascending: false })
      .limit(RECENT_TESTS_LIMIT),
    supabase.from('sat_test_registrations')
      .select('id, student_id, test_date, created_at, created_by')
      .eq('student_id', studentId)
      .order('test_date', { ascending: true }),
    supabase.from('sat_official_scores')
      .select(`
        id, student_id, test_date, rw_score, math_score, composite_score, created_at, created_by, test_type,
        domain_ini, domain_cas, domain_eoi, domain_sec,
        domain_alg, domain_atm, domain_pam, domain_geo
      `)
      .eq('student_id', studentId)
      .order('test_date', { ascending: false }),
    supabase.from('act_official_scores')
      .select('id, student_id, test_date, english_score, math_score, reading_score, science_score, composite_score, created_by')
      .eq('student_id', studentId)
      .order('test_date', { ascending: false }),
    // ACT form names: the admin's display_name, else the derived default.
    loadActFormNamer(supabase),
  ]);

  // Starting / final / impact / reach — the roster's past-students
  // math, computed live. superscore.js is untyped at the seam.
  type CompletedTestRow = {
    started_at: string | null; finished_at: string | null; composite_score: number | null;
    rw_scaled: number | null; math_scaled: number | null;
  };
  const scoreSummary: ScoreSummary = buildArchiveSummary({
    officialScores: officialRows ?? [],
    practiceTests: ((completedTestRows ?? []) as CompletedTestRow[]).map((r) => ({
      finished_at: r.finished_at, started_at: r.started_at, composite_score: r.composite_score,
      rw_score: r.rw_scaled, math_score: r.math_scaled,
    })),
    startDate: student.effectiveStartDate,
    targetScore: student.targetScore,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);

  const satTests: TestRow[] = (testAttemptRows ?? []).map((r) => ({
    kind: 'sat' as const,
    id: r.id,
    status: r.status,
    timestamp: r.finished_at ?? r.started_at,
    composite: r.composite_score,
    rwScaled: r.rw_scaled,
    mathScaled: r.math_scaled,
    sectionsOnly: r.sections_only ?? null,
    testName: (r.practice_test as { name?: string } | null)?.name ?? 'Practice test',
    testCode: (r.practice_test as { code?: string } | null)?.code ?? '',
  }));
  const actTests: TestRow[] = (actTestAttemptRows ?? []).map((r) => ({
    kind: 'act' as const,
    id: r.id,
    status: r.status,
    timestamp: r.finished_at ?? r.started_at,
    composite: r.composite_score,
    sections: [
      ['English', r.english_scaled], ['Math', r.math_scaled],
      ['Reading', r.reading_scaled], ['Science', r.science_scaled],
    ] as Array<[string, number | null]>,
    sectionsOnly: null,
    testName: actFormNameOf(r.source_test),
    testCode: 'ACT',
    scope: actScopeLabel(r.sections),
    timing: timingLabel({
      timeMultiplier: Number(r.time_multiplier ?? 1) || 1,
      untimed: isUntimedPlan(r.sections),
    }),
  }));
  const testRows = [...satTests, ...actTests]
    .sort((a, b) => (b.timestamp ?? '').localeCompare(a.timestamp ?? ''))
    .slice(0, RECENT_TESTS_LIMIT);

  const latestActRow = (actTestAttemptRows ?? []).find((r) => r.status === 'completed') ?? null;
  const latestAct = latestActRow ? {
    composite: latestActRow.composite_score,
    sections: ACT_SECTIONS
      .map((section) => [sectionLabel(section), latestActRow[`${section}_scaled`]] as const)
      .filter((entry): entry is readonly [string, number] => typeof entry[1] === 'number'),
    finishedAt: latestActRow.finished_at,
    formName: actFormNameOf(latestActRow.source_test),
  } : null;

  return {
    scoreSummary,
    testRows,
    hasSatTests: (testAttemptRows ?? []).length > 0,
    hasActTests: (actTestAttemptRows ?? []).length > 0,
    latestAct,
    registrations: (registrations ?? []).map((r) => ({
      id: r.id as string,
      test_date: r.test_date as string,
      self_reported: isSelfReported(r),
    })),
    officialScores: (officialRows ?? []).map((r) => ({
      ...r,
      self_reported: isSelfReported(r),
    })) as unknown as OfficialScore[],
    actOfficialScores: ((actOfficialRows ?? []) as ActOfficialScoreRow[])
      .map((r) => ({ ...r, self_reported: isSelfReported(r) })),
  };
}

export type ScoreRecords = Awaited<ReturnType<typeof loadScoreRecords>>;

/** Whether the student has ever answered an SAT question, and an ACT
 *  one. One row of each is enough. */
export async function loadAnswerProbes(supabase: TypedSupabaseClient, studentId: string) {
  const [{ data: sat }, { data: act }] = await Promise.all([
    supabase.from('attempts').select('id').eq('user_id', studentId).limit(1),
    supabase.from('act_attempts').select('id').eq('user_id', studentId).limit(1),
  ]);
  return { satAnswers: (sat ?? []).length > 0, actAnswers: (act ?? []).length > 0 };
}

/** Which test the student works on, from what they have done. An
 *  ACT-only student gets ACT score tiles and loses the SAT-only cards;
 *  an SAT goal or test date counts as SAT work. */
export function resolveTestFocus({ student, scores, answers, assignmentTestTypes }: {
  student: Pick<StudentProfile, 'targetScore' | 'satTestDate'>;
  scores: Pick<ScoreRecords, 'hasSatTests' | 'hasActTests' | 'officialScores' | 'actOfficialScores' | 'registrations'>;
  answers: { satAnswers: boolean; actAnswers: boolean };
  /** test_type of each live (not deleted, not archived) assignment. */
  assignmentTestTypes: Array<string | null>;
}) {
  const hasActActivity = scores.hasActTests
    || scores.actOfficialScores.length > 0
    || answers.actAnswers
    || assignmentTestTypes.includes('act');
  const hasSatActivity = answers.satAnswers
    || scores.hasSatTests
    || scores.officialScores.length > 0
    || scores.registrations.length > 0
    || student.targetScore != null
    || student.satTestDate != null
    || assignmentTestTypes.includes('sat');
  return { hasActActivity, actOnly: hasActActivity && !hasSatActivity };
}

/** "Math only" / "English + Math" for a test that ran some sections;
 *  null for a full test or an attempt without a section plan. */
function actScopeLabel(sections: unknown): string | null {
  const plan = parsePlan(sections);
  if (plan.length === 0) return null;
  const run = ACT_SECTIONS.filter((section) => plan.some((entry) => entry.section === section));
  if (run.length >= 3) return null;
  return run.length === 1 ? `${sectionLabel(run[0])} only` : run.map(sectionLabel).join(' + ');
}
