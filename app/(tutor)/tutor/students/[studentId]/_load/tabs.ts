// Data for the smaller tabs of the tutor's student page: Tests & scores,
// Practice, Coverage and Settings. Each tab reads only what it shows.

import type { TypedSupabaseClient } from '@/lib/supabase/server';
import { loadDashboardAggregateAct } from '@/lib/practice/load-dashboard-aggregate-act';
import { loadSatActScores } from '@/lib/practice/load-sat-act-scores';
import { resolveDetoursEnabled } from '@/lib/practice/detour-preference.mjs';
import { getDueReviewItems, summarizeDue } from '@/lib/review/queue';
import { loadStudentActTests } from '../load-act-tests';
import { loadAnswerProbes, loadScoreRecords, resolveTestFocus } from './scores';
import type { StudentProfile } from './student';

const RECENT_SESSIONS_LIMIT = 10;

// ── Tests & scores ────────────────────────────────────────────────

export async function loadTestsTab(supabase: TypedSupabaseClient, student: StudentProfile) {
  const studentId = student.id;
  const [scores, answers, { data: publishedTests }, { data: assignmentRows }] = await Promise.all([
    loadScoreRecords(supabase, student),
    loadAnswerProbes(supabase, studentId),
    supabase.from('practice_tests_v2')
      .select('id, name, code')
      .eq('is_published', true).is('deleted_at', null)
      .order('code', { ascending: true }),
    // Only which tests the student has live assignments for.
    supabase.from('assignment_students_v2')
      .select('assignment:assignments_v2 (test_type, archived_at, deleted_at)')
      .eq('student_id', studentId)
      .in('test_type', ['sat', 'act']),
  ]);

  type AssignmentStub = { test_type: string | null; archived_at: string | null; deleted_at: string | null } | null;
  const assignmentTestTypes = (assignmentRows ?? [])
    .map((r) => r.assignment as unknown as AssignmentStub)
    .filter((a) => a && !a.deleted_at && !a.archived_at)
    .map((a) => a!.test_type);
  const focus = resolveTestFocus({ student, scores, answers, assignmentTestTypes });

  // The ACT history is the heaviest read here; only students with ACT
  // tests pay for it. The SAT vs ACT card is for students with both.
  const [act, satActScores] = await Promise.all([
    scores.hasActTests ? loadStudentActTests(supabase, studentId) : null,
    focus.hasActActivity && !focus.actOnly ? loadSatActScores(supabase, studentId) : null,
  ]);

  return {
    student,
    actOnly: focus.actOnly,
    hasActActivity: focus.hasActActivity,
    scoreSummary: scores.scoreSummary,
    testRows: scores.testRows,
    registrations: scores.registrations,
    officialScores: scores.officialScores,
    actOfficialScores: scores.actOfficialScores,
    publishedTests: (publishedTests ?? []) as Array<{ id: string; name: string; code: string | null }>,
    act,
    satActScores,
  };
}

export type TestsData = Awaited<ReturnType<typeof loadTestsTab>>;

// ── Practice ──────────────────────────────────────────────────────

export interface PracticeSessionRow {
  id: string;
  createdAt: string | null;
  total: number;
  completed: boolean;
  testType: string;
}

/** Self-guided sessions (drills included). Assignment-linked sessions
 *  are left out: they surface through their assignment. */
export async function loadPracticeSessions(
  supabase: TypedSupabaseClient,
  studentId: string,
): Promise<PracticeSessionRow[]> {
  const { data: sessionRows } = await supabase.from('practice_sessions')
    .select('id, created_at, question_ids, current_position, status, test_type')
    .eq('user_id', studentId)
    .in('mode', ['practice', 'review'])
    .in('test_type', ['sat', 'act'])
    .neq('status', 'abandoned')
    .is('filter_criteria->>assignment_id', null)
    .order('created_at', { ascending: false })
    .limit(RECENT_SESSIONS_LIMIT);
  return (sessionRows ?? [])
    .filter((r) => Array.isArray(r.question_ids) && (r.question_ids as unknown[]).length > 0)
    .map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      total: (r.question_ids as unknown[]).length,
      completed: r.status === 'completed',
      testType: (r.test_type ?? 'sat') as string,
    }));
}

// ── Coverage ──────────────────────────────────────────────────────

export async function loadCoverageTab(supabase: TypedSupabaseClient, studentId: string) {
  const [{ data: coverageRows, error }, dueItems, aggregateAct] = await Promise.all([
    // SAT curriculum units; the curriculum has no ACT units yet.
    supabase.rpc('get_student_coverage', { p_student: studentId }),
    getDueReviewItems(supabase, studentId, new Date().toISOString()).catch(() => []),
    loadDashboardAggregateAct(studentId),
  ]);
  if (error) throw new Error(`Failed to load coverage: ${error.message}`);
  const units = [...(coverageRows ?? [])].sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
  return { units, due: summarizeDue(dueItems), aggregateAct };
}

export type CoverageData = Awaited<ReturnType<typeof loadCoverageTab>>;
export type CoverageUnit = CoverageData['units'][number];

// ── Settings ──────────────────────────────────────────────────────

export async function loadSettingsTab(supabase: TypedSupabaseClient, student: StudentProfile) {
  // Whether the student has a tutor at all decides the unset default of
  // the step-back switch (managers and admins reach this page for
  // unassigned students too).
  const { data: tutorLinks } = await supabase
    .from('teacher_student_assignments').select('teacher_id').eq('student_id', student.id).limit(1);
  const hasAssignedTutor = (tutorLinks ?? []).length > 0;
  return {
    detoursEnabled: resolveDetoursEnabled({ preference: student.detourPreference, hasAssignedTutor }),
    detourIsExplicit: typeof student.detourPreference === 'boolean',
    hasAssignedTutor,
    timeAccommodation: student.timeAccommodation,
  };
}

export type SettingsData = Awaited<ReturnType<typeof loadSettingsTab>>;
