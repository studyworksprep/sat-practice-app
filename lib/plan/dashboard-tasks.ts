// The student dashboard's agenda: which open work to show, in what
// order, and which single item gets the primary action.
//
// PURE (no I/O; `today` is an input), so the ordering policy is unit
// tested in dashboard-tasks.test.mjs. The policy follows what students
// do (production read, 2026-12): they start an assignment a median of
// one day after it is assigned, and none were started more than two
// weeks past due. So:
//
//   - The primary action resumes committed work the student touched in
//     the last week (an assignment session, a plan task, a practice
//     test) before it offers anything new.
//   - Otherwise it is the most current assignment, then the plan's next
//     due task, then older open work, then a plan task from a later day.
//   - Assignments more than two weeks past due are "older": still
//     listed, never ahead of current work.

import { buildTodayView, type TodayTaskRow } from './today.ts';
import { daysBetween } from './generate-plan.ts';

/** An assignment this many days past due no longer leads the page. */
export const STALE_AFTER_DAYS = 14;
/** In-progress work touched within this many days is offered first. */
export const RESUME_WINDOW_DAYS = 7;

type TutorCard = {
  id: string | null;
  first_name: string | null;
  last_name: string | null;
  tutor_name: string | null;
};

export function dashboardTutorNames(cards: TutorCard[]) {
  const tutors = cards.flatMap((card) => {
    const full = [card.first_name?.trim(), card.last_name?.trim()].filter(Boolean).join(' ');
    const display = card.tutor_name?.trim() || full;
    if (!card.id || !display) return [];
    const short = display === full ? card.first_name?.trim() || display : display;
    return [{ id: card.id, display, short, full }];
  });
  return new Map(
    tutors.map((tutor) => {
      const duplicate = tutors.some(
        (other) => other.id !== tutor.id && other.short.toLowerCase() === tutor.short.toLowerCase(),
      );
      return [
        tutor.id,
        { display: tutor.display, byline: duplicate ? tutor.full || tutor.display : tutor.short },
      ];
    }),
  );
}

export function tutorAssignmentLabel(tutors: ReturnType<typeof dashboardTutorNames>, teacherId?: string | null) {
  const name = teacherId && tutors.get(teacherId)?.byline;
  return name ? `Assigned by ${name}` : 'Tutor assignment';
}

/** How an assignment's button starts the work. A question set starts
 *  (or continues) its session in one step; everything else opens the
 *  page that launches it. */
export type AssignmentStart =
  | { via: 'practice'; label: string }
  | { via: 'link'; href: string; label: string };

type AssignmentLaunch = {
  id: string;
  assignment_type: string;
  question_ids?: unknown;
  lesson_id?: string | null;
  practice_test_id?: string | null;
  act_source_test?: string | null;
  filter_criteria?: unknown;
};

/** Where an open assignment's button goes, type for type the same
 *  destination as the assignment page's own button.
 *
 *  `oneStep` is false for accounts that cannot create a session (demo
 *  logins are read-only); `begun` says the student already has a session
 *  for it, lapsed or not, so the button reads Continue. An ACT form is
 *  left on its assignment page: starting one asks for the student's
 *  time accommodation first. */
export function assignmentStart(
  a: AssignmentLaunch,
  { oneStep, begun }: { oneStep: boolean; begun: boolean },
): AssignmentStart {
  const page: AssignmentStart = { via: 'link', href: `/assignments/${a.id}`, label: 'Open assignment' };
  if (a.assignment_type === 'questions' || a.assignment_type === 'lesson_pack') {
    const hasQuestions = Array.isArray(a.question_ids) && a.question_ids.some(Boolean);
    return hasQuestions && oneStep ? { via: 'practice', label: begun ? 'Continue' : 'Start' } : page;
  }
  if (a.assignment_type === 'lesson' && a.lesson_id) {
    return { via: 'link', href: `/learn/${a.lesson_id}`, label: 'Open lesson' };
  }
  if (a.assignment_type === 'practice_test' && a.practice_test_id && !a.act_source_test) {
    const sections = (a.filter_criteria as { sections?: unknown } | null)?.sections;
    const query = typeof sections === 'string' && sections && sections !== 'both'
      ? `?sections=${encodeURIComponent(sections)}`
      : '';
    return { via: 'link', href: `/practice/test/${a.practice_test_id}${query}`, label: 'Open practice test' };
  }
  return page;
}

type Assignment = {
  id: string;
  teacher_id: string;
  title: string;
  due_date: string | null;
  created_at?: string | null;
  student_completed_at: string | null;
  description?: string | null;
  /** The in-progress session the Start action would reopen. */
  resumeHref?: string;
  resumeProgress?: string;
  /** When that session was last touched (ISO timestamp). */
  resumeAt?: string | null;
  start?: AssignmentStart;
};

/** Where an open assignment sits in the list:
 *    upcoming — due today or later
 *    overdue  — past due by no more than STALE_AFTER_DAYS
 *    open     — no due date, assigned recently (or on an unknown date)
 *    older    — further past due, or undated and assigned long ago */
export type AssignmentTier = 'upcoming' | 'overdue' | 'open' | 'older';

export interface OpenAssignment {
  id: string;
  title: string;
  dueDate: string | null;
  assignedDate: string | null;
  /** When it was assigned, as the full timestamp (for display in the
   *  viewer's own time zone). */
  assignedAt: string | null;
  tier: AssignmentTier;
  /** Past due beyond doubt. `today` is the server's UTC date, which
   *  turns over on the evening of the due date for a student in the
   *  US, so a due date only counts as missed once it is more than a
   *  day behind: the label can run a day late, never early. */
  overdue: boolean;
  /** "Assigned by Dana" (the plan hub's wording). */
  byline: string;
  /** "From Dana". */
  from: string;
  tutorName: string | null;
  /** First line of the tutor's own note on the assignment. */
  note: string | null;
  assignmentHref: string;
  resumeHref?: string;
  resumeProgress?: string;
  resumeAt?: string | null;
  start: AssignmentStart;
}

export type DashboardTask = TodayTaskRow & {
  byline?: string;
  assignmentHref?: string;
  outsidePlan?: boolean;
  resumeAt?: string | null;
};

/** A practice test the student left unfinished. */
export interface InProgressTest {
  href: string;
  title: string;
  /** "Practice test" / "ACT practice test". */
  label?: string;
  startedAt?: string | null;
  /** ISO timestamp of the last activity on it (or when it started). */
  lastActiveAt: string;
}

export type DashboardPrimary =
  | { kind: 'assignment'; assignment: OpenAssignment; resuming: boolean }
  | { kind: 'plan'; task: DashboardTask; ahead: boolean }
  | { kind: 'test'; test: InProgressTest };

const TIER_RANK: Record<AssignmentTier, number> = { upcoming: 0, overdue: 1, open: 2, older: 3 };
const NOTE_MAX = 160;

function day(value: string | null | undefined): string | null {
  return value ? value.slice(0, 10) : null;
}

function firstLine(text: string | null | undefined): string | null {
  const line = (text ?? '').split(/\r?\n/).map((l) => l.trim()).find(Boolean);
  if (!line) return null;
  return line.length > NOTE_MAX ? `${line.slice(0, NOTE_MAX - 1).trimEnd()}…` : line;
}

function tierOf(dueDate: string | null, assignedDate: string | null, today: string): AssignmentTier {
  if (dueDate) {
    if (dueDate >= today) return 'upcoming';
    return daysBetween(dueDate, today) > STALE_AFTER_DAYS ? 'older' : 'overdue';
  }
  if (assignedDate && daysBetween(assignedDate, today) > STALE_AFTER_DAYS) return 'older';
  return 'open';
}

/** Later dates first; a missing date sorts last. */
function newestFirst(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  return a < b ? 1 : -1;
}

function assignmentOrder(a: OpenAssignment, b: OpenAssignment): number {
  if (a.tier !== b.tier) return TIER_RANK[a.tier] - TIER_RANK[b.tier];
  let byDate = 0;
  if (a.tier === 'upcoming') {
    // Soonest deadline first; of two due the same day, the newer one.
    byDate = (a.dueDate ?? '').localeCompare(b.dueDate ?? '') || newestFirst(a.assignedDate, b.assignedDate);
  } else if (a.tier === 'overdue') {
    byDate = newestFirst(a.dueDate, b.dueDate);
  } else if (a.tier === 'open') {
    byDate = newestFirst(a.assignedDate, b.assignedDate);
  } else {
    byDate = newestFirst(a.dueDate ?? a.assignedDate, b.dueDate ?? b.assignedDate);
  }
  return byDate || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
}

function touchedRecently(at: string | null | undefined, today: string): at is string {
  const d = day(at);
  return Boolean(d) && daysBetween(d as string, today) <= RESUME_WINDOW_DAYS;
}

export function dashboardTasks(
  plan: DashboardTask[],
  assignments: Assignment[],
  tutors: ReturnType<typeof dashboardTutorNames>,
  today: string,
  tests: readonly InProgressTest[] = [],
) {
  const mirrors = new Map<string, DashboardTask>();
  for (const task of plan) {
    const id = task.payload.assignment_id;
    if (typeof id === 'string' && task.status === 'pending') mirrors.set(id, task);
  }
  // Enrollment determines whether work is open. A linked plan task can
  // supply a resume destination, but never a second list entry.
  const openAssignments: OpenAssignment[] = assignments
    .filter((a) => !a.student_completed_at)
    .map((a) => {
      const dueDate = day(a.due_date);
      const assignedDate = day(a.created_at);
      const tutorName = tutors.get(a.teacher_id)?.byline ?? null;
      const mirror = mirrors.get(a.id);
      const assignmentHref = `/assignments/${a.id}`;
      return {
        id: a.id,
        title: a.title,
        dueDate,
        assignedDate,
        assignedAt: a.created_at ?? null,
        tier: tierOf(dueDate, assignedDate, today),
        overdue: Boolean(dueDate && daysBetween(dueDate, today) > 1),
        byline: tutorAssignmentLabel(tutors, a.teacher_id),
        from: tutorName ? `From ${tutorName}` : 'From your tutor',
        tutorName,
        note: firstLine(a.description),
        assignmentHref,
        resumeHref: a.resumeHref ?? mirror?.resumeHref,
        resumeProgress: a.resumeProgress,
        resumeAt: a.resumeAt ?? mirror?.resumeAt ?? null,
        start: a.start ?? { via: 'link', href: assignmentHref, label: 'Open assignment' },
      };
    })
    .sort(assignmentOrder);
  const current = openAssignments.filter((a) => a.tier !== 'older');
  const older = openAssignments.filter((a) => a.tier === 'older');

  const byId = new Map(assignments.map((a) => [a.id, a]));
  const planRows = plan.flatMap((task) => {
    const id = task.payload.assignment_id;
    if (typeof id !== 'string') return [task];
    if (task.status !== 'completed') return [];
    return [{ ...task, byline: tutorAssignmentLabel(tutors, byId.get(id)?.teacher_id) }];
  });
  const planView = buildTodayView(planRows, today, null);
  const due = [...planView.due, ...planView.remainingDue] as DashboardTask[];

  // Committed work the student touched lately, most recent first.
  const resumable: Array<{ at: string; primary: DashboardPrimary }> = [];
  for (const assignment of openAssignments) {
    if (assignment.resumeHref && touchedRecently(assignment.resumeAt, today)) {
      resumable.push({ at: assignment.resumeAt, primary: { kind: 'assignment', assignment, resuming: true } });
    }
  }
  const planResumeHrefs = new Set<string>();
  for (const task of planRows as DashboardTask[]) {
    if (task.status !== 'pending' || !task.resumeHref) continue;
    planResumeHrefs.add(task.resumeHref);
    if (touchedRecently(task.resumeAt, today)) {
      resumable.push({ at: task.resumeAt, primary: { kind: 'plan', task, ahead: false } });
    }
  }
  for (const test of tests) {
    // A test opened from a plan task is already offered as that task.
    if (planResumeHrefs.has(test.href)) continue;
    if (touchedRecently(test.lastActiveAt, today)) {
      resumable.push({ at: test.lastActiveAt, primary: { kind: 'test', test } });
    }
  }
  resumable.sort((a, b) => b.at.localeCompare(a.at));

  const firstAssignment = current[0] ?? null;
  const upNext = planView.upNext as DashboardTask | null;
  const primary: DashboardPrimary | null =
    resumable[0]?.primary
    ?? (firstAssignment
      ? { kind: 'assignment', assignment: firstAssignment, resuming: Boolean(firstAssignment.resumeHref) }
      : null)
    ?? (due[0] ? { kind: 'plan', task: due[0], ahead: false } : null)
    ?? (older[0] ? { kind: 'assignment', assignment: older[0], resuming: Boolean(older[0].resumeHref) } : null)
    ?? (upNext ? { kind: 'plan', task: upNext, ahead: true } : null);

  return {
    openAssignments,
    current,
    older,
    due,
    ahead: planView.ahead as DashboardTask[],
    done: planView.doneToday as DashboardTask[],
    primary,
  };
}

export type DashboardAgenda = ReturnType<typeof dashboardTasks>;
