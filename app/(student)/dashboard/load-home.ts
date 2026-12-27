// Dashboard · the reads the top of the page waits for.
//
// Everything here decides the primary action and the to-do list, so the
// page awaits it before it renders. The score card and recent results
// are read separately (load-sections.ts) and stream in behind it.
//
// Two waves under the caller's RLS: twelve identity-only reads, then the
// three that need their answers (plan tasks, their resume links, tutor
// names).

import type { AuthProfile } from '@/lib/api/auth';
import type { TypedSupabaseClient } from '@/lib/supabase/server';
import { fetchAll } from '@/lib/supabase/fetchAll';
import {
  assignmentStart,
  dashboardTasks,
  dashboardTutorNames,
  type DashboardAgenda,
  type DashboardTask,
  type InProgressTest,
} from '@/lib/plan/dashboard-tasks';
import { buildTodayView, type TodayWeek } from '@/lib/plan/today';
import type { PlanTaskType } from '@/lib/plan/generate-plan';
import { loadPlanTaskResumes, practiceResume } from '@/lib/plan/student-task';
import { defaultActFormName } from '@/lib/practice/act-form-names';
import { resolveTestDate } from '@/lib/practice/official-tests';
import { assignmentTitle } from './assignment-title';

const OPEN_TESTS_CAP = 3;
/** A finished assignment is acknowledged on the page for this long. */
const JUST_FINISHED_MS = 24 * 60 * 60 * 1000;

export interface DashboardHome {
  agenda: DashboardAgenda;
  today: string;
  /** Null without an active Study Plan. */
  plan: {
    week: TodayWeek | null;
    finished: boolean;
    /** "Week 4 of 14 · Focus · Target 1400". */
    context: string | null;
    autoRepaced: boolean;
  } | null;
  /** Linked to a tutor, or holding work from one. */
  tutored: boolean;
  /** The tutor to name when there is exactly one. */
  tutorName: string | null;
  justFinished: { title: string; tutorName: string | null; href: string } | null;
  /** An unfinished practice session of the student's own. */
  resume: { href: string; title: string; progress: string } | null;
  reviewDue: number;
  /** The date the countdown aims at (yyyy-mm-dd), if one is known. */
  testDate: string | null;
  /** Days practised in a row. */
  streak: number;
}

const ASSIGNMENT_FIELDS = `
  completed_at,
  assignment:assignments_v2!inner (
    id, teacher_id, assignment_type, title, description, due_date, created_at,
    test_type, act_source_test, question_ids, lesson_id, practice_test_id, filter_criteria,
    lesson:lessons (title), practice_test:practice_tests_v2 (name)
  )
`;

const PHASE_LABEL: Record<string, string> = {
  coverage: 'Coverage',
  focus: 'Focus',
  rehearsal: 'Rehearsal',
  targets: 'Your targets',
};

export async function loadDashboardHome({
  supabase,
  userId,
  testMode,
  isDemo,
  nowMs,
}: {
  supabase: TypedSupabaseClient;
  userId: string;
  testMode?: AuthProfile['testMode'];
  isDemo: boolean;
  nowMs: number;
}): Promise<DashboardHome> {
  // Simulate self-study without changing the student's assignments or roster.
  const selfStudy = testMode === 'self';
  const nowIso = new Date(nowMs).toISOString();
  const today = nowIso.slice(0, 10);

  const visibleAssignments = () => supabase
    .from('assignment_students_v2')
    .select(ASSIGNMENT_FIELDS)
    .eq('student_id', userId)
    .is('assignment.archived_at', null)
    .is('assignment.deleted_at', null);

  const [
    openRows,
    { data: finishedRows },
    assignmentSessions,
    { data: openSatTests },
    { data: openActTests },
    { data: tutorLinks },
    { data: planRow },
    { data: ownSession },
    { count: reviewDue },
    { data: profileDates },
    { data: nextRegistration },
    { data: streakRows },
  ] = await Promise.all([
    selfStudy ? [] : fetchAll(async (from, to) => visibleAssignments()
      .is('completed_at', null)
      .order('assignment_id')
      .range(from, to)),
    // The assignment finished most recently, to acknowledge it.
    selfStudy ? { data: [] } : visibleAssignments()
      .not('completed_at', 'is', null)
      .order('completed_at', { ascending: false })
      .limit(1),
    // Every unfinished session that belongs to an assignment, oldest
    // first: the Start action reopens the earliest one, so the earliest
    // is the one a Resume link has to point at. Lapsed sessions are
    // included; they are renewed by that action, not linked directly.
    selfStudy ? [] : fetchAll(async (from, to) => supabase
      .from('practice_sessions')
      .select('id, test_type, current_position, question_ids, last_activity_at, expires_at, filter_criteria')
      .eq('user_id', userId)
      .not('filter_criteria->>assignment_id', 'is', null)
      .eq('status', 'in_progress')
      .or('filter_criteria->>kind.is.null,filter_criteria->>kind.neq.practice_test')
      .order('created_at', { ascending: true })
      .order('id')
      .range(from, to)),
    // Practice tests left unfinished: offered ahead of new work while
    // they are recent.
    supabase
      .from('practice_test_attempts_v2')
      .select('id, started_at, practice_test:practice_tests_v2 (name)')
      .eq('user_id', userId)
      .eq('status', 'in_progress')
      .order('started_at', { ascending: false })
      .limit(OPEN_TESTS_CAP),
    supabase
      .from('act_practice_test_attempts')
      .select('id, source_test, started_at, updated_at')
      .eq('user_id', userId)
      .eq('status', 'in_progress')
      .order('updated_at', { ascending: false })
      .limit(OPEN_TESTS_CAP),
    selfStudy ? { data: [] } : supabase.from('teacher_student_assignments').select('teacher_id').eq('student_id', userId),
    // SAT first if a student somehow has both.
    supabase
      .from('study_plans')
      .select('id, goal_score, test_date, phases, created_by, created_at, config')
      .eq('student_id', userId)
      .eq('status', 'active')
      .order('test_type', { ascending: false }) // 'sat' > 'act'
      .limit(1)
      .maybeSingle(),
    // The student's own unfinished session. Sessions that belong to an
    // assignment, a plan task or a practice test resume from those.
    supabase
      .from('practice_sessions')
      .select('id, mode, test_type, current_position, question_ids')
      .eq('user_id', userId)
      .in('mode', ['practice', 'review'])
      .eq('status', 'in_progress')
      .is('plan_task_id', null)
      .is('filter_criteria->>assignment_id', null)
      .is('filter_criteria->>plan_task_id', null)
      .or('filter_criteria->>kind.is.null,filter_criteria->>kind.neq.practice_test')
      .gt('expires_at', nowIso)
      .order('last_activity_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    // Head-only count: no rows travel.
    supabase
      .from('review_queue')
      .select('id', { count: 'exact', head: true })
      .eq('student_id', userId)
      .lte('due_at', nowIso),
    // The greeting's countdown and streak. The plan's own date, read
    // above, comes first (resolveTestDate).
    supabase.from('profiles').select('sat_test_date').eq('id', userId).maybeSingle(),
    supabase
      .from('sat_test_registrations')
      .select('test_date')
      .eq('student_id', userId)
      .gte('test_date', today)
      .order('test_date', { ascending: true })
      .limit(1)
      .maybeSingle(),
    supabase.rpc('get_practice_streak', { p_user: userId }),
  ]);

  const lastFinished = finishedRows?.[0] ?? null;
  // The reads run side by side: an assignment finished between them is
  // finished, not open.
  const openAssignments = openRows
    .map((row) => row.assignment)
    .filter((a) => a.id !== lastFinished?.assignment.id);
  const tutorIds = [...new Set([
    ...(tutorLinks ?? []).map((link) => link.teacher_id),
    ...openAssignments.map((a) => a.teacher_id),
    lastFinished?.assignment.teacher_id,
  ].filter((id): id is string => Boolean(id)))];

  const [{ data: taskRows }, resumes, { data: tutorCards }] = await Promise.all([
    planRow
      ? supabase
          .from('plan_tasks')
          .select('id, week_index, scheduled_date, task_type, payload, status, completed_at, source')
          .eq('plan_id', planRow.id)
          .order('scheduled_date', { ascending: true, nullsFirst: true })
          .order('created_at', { ascending: true })
      : Promise.resolve({ data: [] }),
    planRow ? loadPlanTaskResumes(supabase, userId, nowIso) : new Map(),
    tutorIds.length
      ? supabase.from('profile_cards').select('id, first_name, last_name, tutor_name').in('id', tutorIds)
      : Promise.resolve({ data: [] }),
  ]);

  // ---------- Study Plan ----------
  // A tutor assignment can also appear as a mirrored Study Plan task.
  const visibleTasks = (taskRows ?? []).filter((t) =>
    !selfStudy || !(t.payload && typeof t.payload === 'object' && 'assignment_id' in t.payload));
  const tasks: DashboardTask[] = visibleTasks.map((t) => ({
    id: t.id,
    weekIndex: t.week_index,
    scheduledDate: t.scheduled_date,
    taskType: t.task_type as PlanTaskType,
    payload: (t.payload ?? {}) as Record<string, unknown>,
    status: (t.status ?? 'pending') as DashboardTask['status'],
    completedAt: t.completed_at,
    source: t.source ?? 'generated',
    resumeHref: resumes.get(t.id)?.href,
    resumeAt: resumes.get(t.id)?.at ?? null,
  }));
  let plan: DashboardHome['plan'] = null;
  if (planRow) {
    const config = planRow.config as { plan_start?: string | null } | null;
    const view = buildTodayView(tasks, today, planRow.test_date, config?.plan_start ?? null);
    // The weekly job applies a re-paced plan for self-serve students
    // (created_by is null). Say so for its first week rather than
    // reshuffle the list silently.
    const planAgeDays =
      (Date.parse(today) - Date.parse(String(planRow.created_at).slice(0, 10))) / 86_400_000;
    plan = {
      week: view.week,
      finished: view.planFinished,
      context: planContext(view.week, planRow.phases, planRow.goal_score),
      autoRepaced: planRow.created_by == null && planAgeDays <= 7,
    };
  }

  // ---------- Assignments ----------
  const tutorNames = dashboardTutorNames(tutorCards ?? []);
  // The session each assignment's Start action would reopen: the
  // earliest unfinished one in the assignment's own bank.
  const sessionByAssignment = new Map<string, (typeof assignmentSessions)[number]>();
  for (const session of assignmentSessions) {
    const criteria = session.filter_criteria as { assignment_id?: string } | null;
    const key = `${criteria?.assignment_id}:${session.test_type}`;
    if (!sessionByAssignment.has(key)) sessionByAssignment.set(key, session);
  }
  const tests: InProgressTest[] = [
    ...(openSatTests ?? []).map((t) => ({
      href: `/practice/test/attempt/${t.id}`,
      title: t.practice_test?.name ?? 'Practice test',
      label: 'Practice test',
      startedAt: t.started_at,
      lastActiveAt: t.started_at,
    })),
    ...(openActTests ?? []).map((t) => ({
      href: `/practice/test/act/attempt/${t.id}`,
      title: defaultActFormName(t.source_test),
      label: 'ACT practice test',
      startedAt: t.started_at,
      lastActiveAt: t.updated_at ?? t.started_at,
    })),
  ];
  const agendaAssignments = openAssignments.map((a) => {
    const session = sessionByAssignment.get(`${a.id}:${a.test_type === 'act' ? 'act' : 'sat'}`);
    // A live session is linked straight to; a lapsed one goes through
    // the Start action, which renews it.
    const live = session && Date.parse(session.expires_at) > nowMs ? practiceResume(session) : null;
    return {
      id: a.id,
      teacher_id: a.teacher_id,
      title: assignmentTitle(a),
      due_date: a.due_date,
      created_at: a.created_at,
      description: a.description,
      student_completed_at: null as string | null,
      resumeHref: live?.href,
      resumeProgress: live?.progress,
      resumeAt: live?.at,
      start: assignmentStart(a, { oneStep: !isDemo, begun: Boolean(session) }),
    };
  });
  // The assignment finished last is not open, but its plan task may sit
  // under "Completed today": passing it lets that row name the tutor.
  if (lastFinished) {
    const a = lastFinished.assignment;
    agendaAssignments.push({
      id: a.id,
      teacher_id: a.teacher_id,
      title: assignmentTitle(a),
      due_date: a.due_date,
      created_at: a.created_at,
      description: a.description,
      student_completed_at: lastFinished.completed_at,
      resumeHref: undefined,
      resumeProgress: undefined,
      resumeAt: undefined,
      start: assignmentStart(a, { oneStep: false, begun: false }),
    });
  }
  const agenda = dashboardTasks(tasks, agendaAssignments, tutorNames, today, tests);

  // ---------- The rest of the top of the page ----------
  const linkedTutors = (tutorLinks ?? []).map((link) => link.teacher_id);
  const finishedAt = lastFinished?.completed_at ? Date.parse(lastFinished.completed_at) : NaN;
  const ownTotal = Array.isArray(ownSession?.question_ids) ? ownSession.question_ids.length : 0;

  return {
    agenda,
    today,
    plan,
    tutored: testMode === 'tutor' || linkedTutors.length > 0 || openAssignments.length > 0 || Boolean(lastFinished),
    tutorName: linkedTutors.length === 1 ? tutorNames.get(linkedTutors[0])?.byline ?? null : null,
    justFinished: lastFinished && nowMs - finishedAt < JUST_FINISHED_MS
      ? {
          title: assignmentTitle(lastFinished.assignment),
          tutorName: tutorNames.get(lastFinished.assignment.teacher_id)?.byline ?? null,
          href: `/assignments/${lastFinished.assignment.id}`,
        }
      : null,
    resume: ownSession && ownTotal > 0
      ? {
          href: `/practice/s/${ownSession.id}/${ownSession.current_position}`,
          title: `${ownSession.test_type.toUpperCase()} ${ownSession.mode === 'review' ? 'review' : 'practice'}`,
          progress: `Question ${Math.min(ownSession.current_position + 1, ownTotal)} of ${ownTotal}`,
        }
      : null,
    reviewDue: reviewDue ?? 0,
    testDate: resolveTestDate({
      planDate: planRow?.test_date,
      profileDate: profileDates?.sat_test_date,
      nextRegistration: nextRegistration?.test_date,
      today,
    }),
    streak: streakRows?.[0]?.current_streak ?? 0,
  };
}

/** "Week 4 of 14 · Focus · Target 1400": the plan's current week
 *  (anchored like lib/plan/today.ts), the phase that week sits in, and
 *  the plan's goal. */
function planContext(week: TodayWeek | null, phases: unknown, goalScore: number | null): string | null {
  const bits: string[] = [];
  if (week) {
    const list = (Array.isArray(phases) ? phases : []) as Array<{
      type?: string; start_week?: number; end_week?: number;
    }>;
    const phase = list.find((p) =>
      typeof p?.start_week === 'number' && typeof p?.end_week === 'number'
      && week.index >= p.start_week && week.index <= p.end_week);
    bits.push(`Week ${week.index + 1} of ${week.total}`);
    if (phase?.type && PHASE_LABEL[phase.type]) bits.push(PHASE_LABEL[phase.type]);
  }
  if (goalScore) bits.push(`Target ${goalScore}`);
  return bits.length > 0 ? bits.join(' · ') : null;
}
