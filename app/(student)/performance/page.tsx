// Student → Performance: the full statistics. Thin auth wrapper around
// the shared StudentStatsView server component — the same view a tutor
// sees at /tutor/students/[id]/stats, bound to the authenticated
// student's own user.id and to the sidebar's SAT/ACT choice. The
// dashboard's Progress box is the reduced version and links here.
//
// The page describes results; it does not recommend what to do next
// (the study plan does that). `?range=` picks all time (default), the
// last 90 days or the last 30; `?sort=` orders the All skills table.
//
// The Overview opens with score progress (lib/practice/ScoreProgressCard):
// official scores and practice tests over time, against the goal score
// loaded here.
//
// On SAT, the page also loads the student's official test dates and
// scores for the student-only "Test dates & scores" tab (TestsPanel).
// On ACT the same tab, labeled "Official scores", lists their official
// ACT scores (ActScoresPanel); ACT test dates aren't stored yet.

import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import { hasAssignedTutor } from '@/lib/api/hasAssignedTutor';
import { StudentStatsView } from '@/lib/practice/StudentStatsView';
import { parseSkillSort, parseStatsRange, parseStatsTab } from '@/lib/practice/stats-view';
import { resolveTestType } from '@/lib/practice/test-type-server';
import {
  addDays,
  calendarDay,
  isSelfReported,
  parseTestType,
  resolveTestDate,
  SAT_DOMAIN_FIELDS,
  soonestUpcoming,
} from '@/lib/practice/official-tests';
import type { ActOfficialScoreRow } from '@/lib/practice/act-official-scores';
import type { AuthContext } from '@/lib/types';
import { ActScoresPanel, type ActScoresPanelProps } from './ActScoresPanel';
import { TestsPanel, type TestsPanelProps } from './TestsPanel';

export const dynamic = 'force-dynamic';

/** How far back a past test date still prompts "Got your scores?". */
const AWAITING_SCORES_DAYS = 120;

interface PageProps {
  searchParams: Promise<{
    tab?: string | string[];
    test?: string | string[];
    range?: string | string[];
    sort?: string | string[];
  }>;
}

export default async function StudentPerformancePage({ searchParams }: PageProps) {
  const ctx = await requireUser();
  const { user, profile } = ctx;

  // Role gate. The (student) layout enforces this too; the
  // belt-and-suspenders guard here keeps direct-URL hits safe
  // if the layout is ever bypassed.
  if (profile.role === 'admin') redirect('/admin');
  if (profile.role === 'teacher' || profile.role === 'manager') {
    redirect('/tutor/dashboard');
  }
  if (profile.role === 'practice') redirect('/subscribe');

  const sp = await searchParams;
  const testParam = Array.isArray(sp.test) ? sp.test[0] : sp.test;
  const testType = await resolveTestType(testParam);
  const [tests, actScores, scoreTarget] = await Promise.all([
    testType === 'sat' ? loadTestsPanel(ctx) : null,
    testType === 'act' ? loadActScoresPanel(ctx) : null,
    loadScoreTarget(ctx, testType),
  ]);

  return (
    <StudentStatsView
      userId={user.id}
      basePath="/performance"
      keepQuery={testParam === 'sat' || testParam === 'act' ? { test: testParam } : undefined}
      tab={parseStatsTab(sp.tab)}
      range={parseStatsRange(sp.range)}
      sort={parseSkillSort(sp.sort)}
      focus={testType}
      drill
      eyebrow={`Performance · ${testType.toUpperCase()}`}
      h1="How you're doing"
      subtitle="Every answer you've given, by skill, difficulty and week."
      testDate={tests?.countdownDate}
      scoreTarget={scoreTarget}
      testsPanel={
        tests ? <TestsPanel {...tests.props} />
          : actScores ? <ActScoresPanel {...actScores} />
            : undefined
      }
    />
  );
}

/** The goal score on the Overview's score progress card: the active
 *  plan's goal for the test, else (SAT) the profile's target — the same
 *  rule as the dashboard's score card. */
async function loadScoreTarget({ user, supabase }: AuthContext, test: 'sat' | 'act'): Promise<number | null> {
  const [{ data: plan }, { data: prof }] = await Promise.all([
    supabase
      .from('study_plans')
      .select('goal_score')
      .eq('student_id', user.id)
      .eq('status', 'active')
      .eq('test_type', test)
      .limit(1)
      .maybeSingle(),
    test === 'sat'
      ? supabase.from('profiles').select('target_sat_score').eq('id', user.id).maybeSingle()
      : Promise.resolve({ data: null as { target_sat_score: number | null } | null }),
  ]);
  return plan?.goal_score ?? prof?.target_sat_score ?? null;
}

async function loadTestsPanel(
  { user, supabase, profile }: AuthContext,
): Promise<{ props: TestsPanelProps; countdownDate: string | null }> {
  const today = new Date().toISOString().slice(0, 10);

  const [{ data: regRows }, { data: scoreRows }, { data: profileRow }, { data: plan }, hasTutor] =
    await Promise.all([
      supabase
        .from('sat_test_registrations')
        .select('id, student_id, test_date, created_by')
        .eq('student_id', user.id)
        .order('test_date', { ascending: true }),
      supabase
        .from('sat_official_scores')
        .select(`
          id, student_id, test_date, test_type, rw_score, math_score, composite_score, created_by,
          domain_ini, domain_cas, domain_eoi, domain_sec,
          domain_alg, domain_atm, domain_pam, domain_geo
        `)
        .eq('student_id', user.id)
        .order('test_date', { ascending: false }),
      supabase.from('profiles').select('sat_test_date').eq('id', user.id).maybeSingle(),
      supabase
        .from('study_plans')
        .select('test_date')
        .eq('student_id', user.id)
        .eq('test_type', 'sat')
        .eq('status', 'active')
        .limit(1)
        .maybeSingle(),
      hasAssignedTutor(supabase, user.id, profile.testMode) as Promise<boolean>,
    ]);

  const registrations = (regRows ?? []).map((r) => ({
    id: r.id,
    test_date: String(r.test_date),
    mine: isSelfReported(r),
  }));
  const scores = (scoreRows ?? []).map((r) => ({
    id: r.id,
    test_date: String(r.test_date),
    test_type: parseTestType(r.test_type),
    rw_score: r.rw_score,
    math_score: r.math_score,
    composite_score: r.composite_score,
    domains: SAT_DOMAIN_FIELDS.flatMap(([key, label]) => {
      const band = r[key];
      return band == null ? [] : [{ key, label, band }];
    }),
    mine: isSelfReported(r),
  }));

  // The date they chose: the plan's, else the profile's; upcoming only.
  const chosen = calendarDay(plan?.test_date) ?? calendarDay(profileRow?.sat_test_date);
  const studyingFor = chosen && chosen >= today ? chosen : null;

  const scoredDates = new Set(scores.map((sc) => sc.test_date));
  const cutoff = addDays(today, -AWAITING_SCORES_DAYS);
  const awaitingScores = registrations
    .map((r) => r.test_date)
    .filter((d) => d < today && d >= cutoff && !scoredDates.has(d))
    .reverse();

  return {
    props: {
      today,
      studyingFor,
      hasPlan: Boolean(plan),
      hasTutor,
      registrations,
      scores,
      awaitingScores,
    },
    countdownDate: resolveTestDate({
      planDate: plan?.test_date,
      profileDate: profileRow?.sat_test_date,
      nextRegistration: soonestUpcoming(registrations.map((r) => r.test_date), today),
      today,
    }),
  };
}

async function loadActScoresPanel({ user, supabase, profile }: AuthContext): Promise<ActScoresPanelProps> {
  const [{ data: rows }, hasTutor] = await Promise.all([
    supabase
      .from('act_official_scores')
      .select('id, student_id, test_date, english_score, math_score, reading_score, science_score, composite_score, created_by')
      .eq('student_id', user.id)
      .order('test_date', { ascending: false }),
    hasAssignedTutor(supabase, user.id, profile.testMode) as Promise<boolean>,
  ]);
  return {
    today: new Date().toISOString().slice(0, 10),
    hasTutor,
    scores: (rows ?? []).map((r: ActOfficialScoreRow) => ({
      ...r,
      test_date: String(r.test_date),
      mine: isSelfReported(r),
    })),
  };
}
