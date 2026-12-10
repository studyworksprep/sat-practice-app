// Overview tab data: the five tiles, recent work (assignments plus the
// student's own practice sets and tests), the score trend (every
// official and practice score) and skills over the last 90 days. One
// round of reads, then reviewer names and the student's own work.

import type { TypedSupabaseClient } from '@/lib/supabase/server';
import { loadStudentPlanState } from '@/lib/plan/load-plan-state';
import { loadDashboardAggregate } from '@/lib/practice/load-dashboard-aggregate';
import { loadDashboardAggregateAct } from '@/lib/practice/load-dashboard-aggregate-act';
import { loadSatActScores } from '@/lib/practice/load-sat-act-scores';
import { applyReviewerNames, loadAssignmentRows, loadStaffNames } from './assignments';
import { loadOwnWork } from './recent-work';
import { loadAnswerProbes, loadScoreRecords, resolveTestFocus } from './scores';
import type { StudentProfile } from './student';

export async function loadOverview(supabase: TypedSupabaseClient, student: StudentProfile, viewerId: string) {
  const studentId = student.id;
  const today = new Date().toISOString().slice(0, 10);
  const [
    { data: statsRows, error: statsErr },
    scores,
    answers,
    work,
    aggregate,
    aggregateAct,
    planState,
    { data: coverageRows },
    scoreRecords,
  ] = await Promise.all([
    // Answer totals and last activity, SAT and ACT together.
    supabase.from('student_practice_stats')
      .select('total_attempts, correct_attempts, week_attempts, last_activity_at')
      .eq('user_id', studentId),
    loadScoreRecords(supabase, student),
    loadAnswerProbes(supabase, studentId),
    loadAssignmentRows(supabase, studentId),
    loadDashboardAggregate(studentId),
    loadDashboardAggregateAct(studentId),
    loadStudentPlanState(supabase, studentId, today),
    supabase.rpc('get_student_coverage', { p_student: studentId }),
    // Every official score and completed practice test, SAT and ACT,
    // for the score trend card (lib/practice/score-progress.ts).
    loadSatActScores(supabase, studentId),
  ]);
  if (statsErr) throw new Error(`Failed to load student: ${statsErr.message}`);

  const stats = statsRows?.[0];
  const total = Number(stats?.total_attempts ?? 0);
  const correct = Number(stats?.correct_attempts ?? 0);
  const activity = {
    totalAttempts: total,
    correctAttempts: correct,
    weekAttempts: Number(stats?.week_attempts ?? 0),
    accuracy: total > 0 ? Math.round((correct / total) * 100) : null,
    lastActivityAt: stats?.last_activity_at ?? null,
  };

  const coverage = { total: 0, started: 0, mastered: 0, decayed: 0 };
  for (const c of coverageRows ?? []) {
    coverage.total++;
    if (c.status !== 'not_started') coverage.started++;
    if (c.status === 'mastered') coverage.mastered++;
    if (c.status === 'decayed') coverage.decayed++;
  }

  // Who marked an assignment reviewed, and the student's own recent
  // practice (it needs the assignments to leave out assignment work).
  const [staffNames, ownWork] = await Promise.all([
    loadStaffNames(supabase, work.assignments.map((a) => a.reviewed_by)),
    loadOwnWork(supabase, studentId, work.assignments),
  ]);
  applyReviewerNames(work.assignments, staffNames);

  const focus = resolveTestFocus({
    student,
    scores,
    answers,
    assignmentTestTypes: work.assignments.map((a) => a.test_type),
  });

  return {
    viewerId,
    student,
    activity,
    actOnly: focus.actOnly,
    scoreSummary: scores.scoreSummary,
    latestAct: scores.latestAct,
    registrations: scores.registrations,
    officialScores: scores.officialScores,
    scoreRecords,
    actOfficialScores: scores.actOfficialScores,
    assignments: work.assignments,
    reportSessionByAssignment: work.reportSessionByAssignment,
    ownWork,
    aggregate,
    aggregateAct,
    planState,
    coverage,
  };
}

export type OverviewData = Awaited<ReturnType<typeof loadOverview>>;
