// Dashboard · the reads the page does not wait for.
//
// The score card and recent results sit below the primary action. The
// page starts these promises before it awaits the agenda, renders
// without them, and each card streams in behind its own Suspense
// boundary. Both fail soft: a card that cannot load renders nothing
// rather than taking the whole dashboard down.

import type { AuthProfile } from '@/lib/api/auth';
import type { TypedSupabaseClient } from '@/lib/supabase/server';
import { logger } from '@/lib/api/logger';
import { dashboardTutorNames } from '@/lib/plan/dashboard-tasks';
import { planTaskTitle } from '@/lib/plan/task-labels';
import { defaultActFormName } from '@/lib/practice/act-form-names';
import { dashboardScore, scoreParts, type DashboardScore, type ScoreEntry } from '@/lib/practice/dashboard-score';
import { accuracyKey, dashboardAccuracyMetric } from '@/lib/practice/dashboard-summary';
import { loadDashboardRecentAccuracy } from '@/lib/practice/load-dashboard-recent-accuracy';
import { parseTestType } from '@/lib/practice/official-tests';
import type { TestType } from '@/lib/practice/test-type-preference';
import { assignmentTitle } from './assignment-title';
import type { FinishedEntry } from './RecentResults';

/** Results shown on the dashboard; the rest are in practice history. */
const RECENT_RESULTS_CAP = 3;

interface SectionContext {
  supabase: TypedSupabaseClient;
  userId: string;
  testMode?: AuthProfile['testMode'];
}

/** Run a section's read so that a failure costs only that section. */
export function failSoft<T>(section: string, read: Promise<T>): Promise<T | null> {
  return read.catch((err: unknown) => {
    logger.error({ err, section }, 'Dashboard section failed to load');
    return null;
  });
}

// ──────────────────────────────────────────────────────────────
// Score
// ──────────────────────────────────────────────────────────────

export async function loadDashboardScore(
  { supabase, userId }: SectionContext,
  test: TestType,
): Promise<DashboardScore> {
  // The plan's goal wins over the profile's target, as on the plan hub.
  const planGoal = supabase
    .from('study_plans')
    .select('goal_score')
    .eq('student_id', userId)
    .eq('status', 'active')
    .eq('test_type', test)
    .limit(1)
    .maybeSingle();

  // Every official sitting (they are few) for the superscore, and
  // enough practice tests to find the best one as well as the latest.
  if (test === 'act') {
    const [{ data: practice }, { data: official }, { data: plan }] = await Promise.all([
      supabase
        .from('act_practice_test_attempts')
        .select('id, source_test, finished_at, composite_score, english_scaled, math_scaled, reading_scaled, science_scaled')
        .eq('user_id', userId)
        .eq('status', 'completed')
        .not('composite_score', 'is', null)
        .order('finished_at', { ascending: false })
        .limit(PRACTICE_LIMIT),
      supabase
        .from('act_official_scores')
        .select('test_date, composite_score, english_score, math_score, reading_score, science_score')
        .eq('student_id', userId)
        .order('test_date', { ascending: false })
        .limit(OFFICIAL_LIMIT),
      planGoal,
    ]);
    const entries: ScoreEntry[] = [
      ...(practice ?? []).flatMap((r) => r.finished_at && r.composite_score != null ? [scoreEntry({
        kind: 'practice',
        at: r.finished_at,
        total: r.composite_score,
        label: defaultActFormName(r.source_test),
        sections: [
          ['English', r.english_scaled], ['Math', r.math_scaled],
          ['Reading', r.reading_scaled], ['Science', r.science_scaled],
        ],
        href: `/practice/test/act/attempt/${r.id}/results`,
      })] : []),
      ...(official ?? []).map((r) => scoreEntry({
        kind: 'official',
        at: r.test_date,
        total: r.composite_score,
        label: 'Official ACT',
        sections: [
          ['English', r.english_score], ['Math', r.math_score],
          ['Reading', r.reading_score], ['Science', r.science_score],
        ],
        href: null,
      })),
    ];
    return dashboardScore('act', entries, plan?.goal_score);
  }

  const [{ data: practice }, { data: official }, { data: plan }, { data: profile }] = await Promise.all([
    // Full tests only: a single-section attempt has no total.
    supabase
      .from('practice_test_attempts_v2')
      .select('id, finished_at, composite_score, rw_scaled, math_scaled, practice_test:practice_tests_v2 (name)')
      .eq('user_id', userId)
      .eq('status', 'completed')
      .is('sections_only', null)
      .not('composite_score', 'is', null)
      .order('finished_at', { ascending: false })
      .limit(PRACTICE_LIMIT),
    // PSAT rows share the table and are skipped below.
    supabase
      .from('sat_official_scores')
      .select('test_date, test_type, composite_score, rw_score, math_score')
      .eq('student_id', userId)
      .order('test_date', { ascending: false })
      .limit(OFFICIAL_LIMIT),
    planGoal,
    supabase.from('profiles').select('target_sat_score').eq('id', userId).maybeSingle(),
  ]);
  const entries: ScoreEntry[] = [
    ...(practice ?? []).flatMap((r) => r.finished_at && r.composite_score != null ? [scoreEntry({
      kind: 'practice',
      at: r.finished_at,
      total: r.composite_score,
      label: r.practice_test?.name ?? 'Practice test',
      sections: [['RW', r.rw_scaled], ['Math', r.math_scaled]],
      href: `/practice/test/attempt/${r.id}/results`,
    })] : []),
    ...(official ?? []).filter((r) => parseTestType(r.test_type) === 'SAT').map((r) => scoreEntry({
      kind: 'official',
      at: r.test_date,
      total: r.composite_score,
      label: 'Official SAT',
      sections: [['RW', r.rw_score], ['Math', r.math_score]],
      href: null,
    })),
  ];
  return dashboardScore('sat', entries, plan?.goal_score ?? profile?.target_sat_score);
}

/** Official sittings read for the superscore: more than any student sits. */
const OFFICIAL_LIMIT = 40;
/** Practice tests read to find the best one beside the latest. */
const PRACTICE_LIMIT = 60;

function scoreEntry(e: Omit<ScoreEntry, 'parts'>): ScoreEntry {
  return { ...e, parts: scoreParts(e.sections) };
}

// ──────────────────────────────────────────────────────────────
// Recent results
// ──────────────────────────────────────────────────────────────

// `group` is the discriminant (one literal per shape); `kind` is the
// badge the row carries.
type SessionCandidate = {
  group: 'session'; kind: 'session' | 'act_session'; id: string; finishedAt: string;
  questions: number; planTaskId: string | null;
};
type AssignmentCandidate = {
  group: 'assignment'; kind: 'assignment'; id: string; finishedAt: string;
  questions: number | null; title: string; teacherId: string;
};
type TestCandidate = {
  group: 'test'; kind: 'test' | 'act_test'; id: string; finishedAt: string;
  title: string; subtitle: string | null; metric: string; href: string;
};
type Candidate = SessionCandidate | AssignmentCandidate | TestCandidate;

/** The student's last few finished pieces of work, newest first, each
 *  with a link to its report. Reads the newest few of each kind, keeps
 *  the newest overall, then loads accuracy and titles for only those. */
export async function loadRecentResults({ supabase, userId, testMode }: SectionContext): Promise<FinishedEntry[]> {
  const [{ data: sessions }, { data: satTests }, { data: actTests }, { data: assignments }] = await Promise.all([
    // The student's own sessions in either bank. A session that belongs
    // to an assignment shows as that assignment; an ACT practice-test
    // section shows as its test.
    supabase
      .from('practice_sessions')
      .select('id, test_type, created_at, last_activity_at, plan_task_id, question_ids')
      .eq('user_id', userId)
      .in('mode', ['practice', 'review'])
      .eq('status', 'completed')
      .is('filter_criteria->>assignment_id', null)
      .or('filter_criteria->>kind.is.null,filter_criteria->>kind.neq.practice_test')
      .order('last_activity_at', { ascending: false })
      .limit(RECENT_RESULTS_CAP),
    supabase
      .from('practice_test_attempts_v2')
      .select('id, finished_at, composite_score, rw_scaled, math_scaled, sections_only, practice_test:practice_tests_v2 (name, code)')
      .eq('user_id', userId)
      .eq('status', 'completed')
      .order('finished_at', { ascending: false })
      .limit(RECENT_RESULTS_CAP),
    supabase
      .from('act_practice_test_attempts')
      .select('id, source_test, finished_at, composite_score')
      .eq('user_id', userId)
      .eq('status', 'completed')
      .order('finished_at', { ascending: false })
      .limit(RECENT_RESULTS_CAP),
    testMode === 'self' ? { data: [] } : supabase
      .from('assignment_students_v2')
      .select(`
        completed_at,
        assignment:assignments_v2!inner (
          id, teacher_id, assignment_type, title, act_source_test, question_ids,
          lesson:lessons (title), practice_test:practice_tests_v2 (name)
        )
      `)
      .eq('student_id', userId)
      .is('assignment.archived_at', null)
      .is('assignment.deleted_at', null)
      .not('completed_at', 'is', null)
      .order('completed_at', { ascending: false })
      .limit(RECENT_RESULTS_CAP),
  ]);

  const candidates: Candidate[] = [];
  for (const s of sessions ?? []) {
    const questions = Array.isArray(s.question_ids) ? s.question_ids.length : 0;
    const finishedAt = s.last_activity_at ?? s.created_at;
    if (!questions || !finishedAt) continue;
    candidates.push({
      group: 'session',
      kind: s.test_type === 'act' ? 'act_session' : 'session',
      id: s.id, finishedAt, questions, planTaskId: s.plan_task_id,
    });
  }
  for (const t of satTests ?? []) {
    if (!t.finished_at) continue;
    candidates.push({
      group: 'test', kind: 'test', id: t.id, finishedAt: t.finished_at,
      title: t.practice_test?.name ?? 'Practice test',
      subtitle: t.practice_test?.code ?? null,
      metric: satTestMetric(t),
      href: `/practice/test/attempt/${t.id}/results`,
    });
  }
  for (const t of actTests ?? []) {
    if (!t.finished_at) continue;
    candidates.push({
      group: 'test', kind: 'act_test', id: t.id, finishedAt: t.finished_at,
      title: defaultActFormName(t.source_test),
      subtitle: null,
      metric: t.composite_score != null ? `${t.composite_score} composite` : 'Completed',
      href: `/practice/test/act/attempt/${t.id}/results`,
    });
  }
  for (const row of assignments ?? []) {
    if (!row.completed_at) continue;
    const a = row.assignment;
    const isSet = a.assignment_type === 'questions' || a.assignment_type === 'lesson_pack';
    candidates.push({
      group: 'assignment', kind: 'assignment', id: a.id, finishedAt: row.completed_at,
      questions: isSet && Array.isArray(a.question_ids) ? a.question_ids.length : null,
      title: assignmentTitle(a), teacherId: a.teacher_id,
    });
  }

  const shown = candidates
    .sort((a, b) => Date.parse(b.finishedAt) - Date.parse(a.finishedAt))
    .slice(0, RECENT_RESULTS_CAP);
  if (shown.length === 0) return [];

  const shownSessions = shown.filter((c): c is SessionCandidate => c.group === 'session');
  const shownAssignments = shown.filter((c): c is AssignmentCandidate => c.group === 'assignment');
  const planTaskIds = shownSessions.flatMap((c) => c.planTaskId ? [c.planTaskId] : []);
  const assignmentIds = shownAssignments.map((c) => c.id);
  const teacherIds = [...new Set(shownAssignments.map((c) => c.teacherId))];

  const [accuracy, { data: planTasks }, { data: reportSessions }, { data: tutorCards }] = await Promise.all([
    loadDashboardRecentAccuracy(
      supabase, userId,
      shownSessions.map((c) => c.id),
      shownAssignments.filter((c) => c.questions != null).map((c) => c.id),
    ),
    planTaskIds.length
      ? supabase.from('plan_tasks').select('id, task_type, payload').in('id', planTaskIds)
      : Promise.resolve({ data: [] }),
    // The newest session per finished assignment: its report is where
    // the row links.
    assignmentIds.length
      ? supabase
          .from('practice_sessions')
          .select('id, assignmentId:filter_criteria->>assignment_id')
          .eq('user_id', userId)
          .in('filter_criteria->>assignment_id', assignmentIds)
          .order('created_at', { ascending: false })
          .limit(30)
      : Promise.resolve({ data: [] }),
    teacherIds.length
      ? supabase.from('profile_cards').select('id, first_name, last_name, tutor_name').in('id', teacherIds)
      : Promise.resolve({ data: [] }),
  ]);

  const taskTitles = new Map((planTasks ?? []).map((t) => [t.id, planTaskTitle(t.task_type, t.payload)]));
  const reportByAssignment = new Map<string, string>();
  for (const row of reportSessions ?? []) {
    const aid = row.assignmentId as string | null;
    if (aid && !reportByAssignment.has(aid)) reportByAssignment.set(aid, row.id);
  }
  const tutorNames = dashboardTutorNames(tutorCards ?? []);

  return shown.map((c): FinishedEntry => {
    if (c.group === 'test') {
      return { kind: c.kind, id: c.id, title: c.title, subtitle: c.subtitle, finishedAt: c.finishedAt, metric: c.metric, tone: 'neutral', href: c.href };
    }
    if (c.group === 'assignment') {
      const tutor = tutorNames.get(c.teacherId)?.byline;
      const report = reportByAssignment.get(c.id);
      return {
        kind: 'assignment', id: c.id, title: c.title,
        subtitle: tutor ? `From ${tutor}` : null,
        finishedAt: c.finishedAt,
        metric: c.questions != null
          ? dashboardAccuracyMetric(accuracy.get(accuracyKey('assignment', c.id)), c.questions)
          : 'Completed',
        tone: 'neutral',
        href: report ? `/practice/review/${report}` : `/assignments/${c.id}`,
      };
    }
    const counts = accuracy.get(accuracyKey(c.kind, c.id));
    const pct = counts && counts.attempted > 0 ? Math.round(counts.correct / counts.attempted * 100) : null;
    const prefix = c.kind === 'act_session' ? 'ACT practice' : 'Practice';
    return {
      kind: c.kind, id: c.id,
      title: (c.planTaskId && taskTitles.get(c.planTaskId))
        || `${prefix} · ${c.questions} question${c.questions === 1 ? '' : 's'}`,
      finishedAt: c.finishedAt,
      metric: dashboardAccuracyMetric(counts, c.questions),
      tone: pct == null ? 'neutral' : pct >= 80 ? 'good' : pct >= 50 ? 'ok' : 'warn',
      href: `/practice/review/${c.id}`,
    };
  });
}

/** A single-section attempt carries no composite by design: show the
 *  section's scaled score on its own. */
function satTestMetric(t: {
  sections_only: string | null;
  composite_score: number | null;
  rw_scaled: number | null;
  math_scaled: number | null;
}): string {
  if (t.sections_only === 'RW' && t.rw_scaled != null) return `${t.rw_scaled} RW · R&W only`;
  if (t.sections_only === 'MATH' && t.math_scaled != null) return `${t.math_scaled} Math · Math only`;
  if (t.composite_score != null) {
    return t.rw_scaled != null && t.math_scaled != null
      ? `${t.composite_score} composite · RW ${t.rw_scaled} · Math ${t.math_scaled}`
      : `${t.composite_score} composite`;
  }
  return 'Completed';
}
