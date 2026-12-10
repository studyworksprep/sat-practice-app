// Overview tab data: the five tiles, work not yet reviewed, the score
// trend (every official and practice score), skills over the last 90
// days and Foundations. One
// round of reads, then the names of whoever marked a foundation lesson
// covered or an assignment reviewed.

import type { TypedSupabaseClient } from '@/lib/supabase/server';
import { loadStudentPlanState } from '@/lib/plan/load-plan-state';
import { loadDashboardAggregate } from '@/lib/practice/load-dashboard-aggregate';
import { loadDashboardAggregateAct } from '@/lib/practice/load-dashboard-aggregate-act';
import { loadSatActScores } from '@/lib/practice/load-sat-act-scores';
import {
  buildFoundationRows,
  foundationSyllabusTitle,
  loadFoundationLessons,
  summarizeFoundations,
} from '@/lib/lesson/foundations';
import type { FoundationCardGroup } from '../FoundationsCard';
import { applyReviewerNames, loadAssignmentRows, loadStaffNames } from './assignments';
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
    foundationLessons,
    { data: foundationProgressRows },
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
    loadFoundationLessons(supabase, 'sat'),
    supabase.from('lesson_progress')
      .select('lesson_id, completed_at, covered_by, covered_at')
      .eq('student_id', studentId),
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

  // Who marked a foundation lesson covered or an assignment reviewed.
  const foundationRows = buildFoundationRows(foundationLessons, foundationProgressRows ?? []);
  const foundationSummary = summarizeFoundations(foundationLessons, foundationProgressRows ?? []);
  const staffNames = await loadStaffNames(supabase, [
    ...foundationRows.map((r) => r.coveredBy),
    ...work.assignments.map((a) => a.reviewed_by),
  ]);
  applyReviewerNames(work.assignments, staffNames);
  const foundationGroups: FoundationCardGroup[] = (['math', 'reading_writing'] as const)
    .map((section) => ({
      section,
      title: foundationSyllabusTitle(section),
      rows: foundationRows
        .filter((r) => r.section === section)
        .map((r) => ({
          lessonId: r.lessonId,
          title: r.title,
          status: r.status,
          completedAt: r.completedAt,
          coveredAt: r.coveredAt,
          coveredByName: r.coveredBy ? (staffNames.get(r.coveredBy) ?? null) : null,
          coveredByMe: r.coveredBy === viewerId,
        })),
    }))
    .filter((g) => g.rows.length > 0);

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
    aggregate,
    aggregateAct,
    planState,
    coverage,
    foundations: {
      enabled: foundationLessons.length > 0,
      groups: foundationGroups,
      covered: foundationSummary.covered,
      total: foundationSummary.total,
    },
  };
}

export type OverviewData = Awaited<ReturnType<typeof loadOverview>>;
