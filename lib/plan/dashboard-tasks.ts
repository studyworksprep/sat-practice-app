import { buildTodayView, type TodayTaskRow } from './today.ts';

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

type Assignment = {
  id: string;
  teacher_id: string;
  title: string;
  due_date: string | null;
  student_completed_at: string | null;
  resumeHref?: string;
};
export type DashboardTask = TodayTaskRow & {
  byline?: string;
  assignmentHref?: string;
  outsidePlan?: boolean;
};

export function dashboardTasks(
  plan: DashboardTask[],
  assignments: Assignment[],
  tutors: ReturnType<typeof dashboardTutorNames>,
  today: string,
) {
  const mirrors = new Map<string, DashboardTask>();
  for (const task of plan) {
    const id = task.payload.assignment_id;
    if (typeof id === 'string' && task.status === 'pending') mirrors.set(id, task);
  }
  // Enrollment determines whether work is open. A linked plan task can
  // supply a resume destination or schedule, but never a second list entry.
  const openAssignments = assignments.filter((a) => !a.student_completed_at).map((a) => ({
    id: a.id,
    title: a.title,
    dueDate: a.due_date?.slice(0, 10) ?? null,
    byline: tutorAssignmentLabel(tutors, a.teacher_id),
    assignmentHref: `/assignments/${a.id}`,
    resumeHref: a.resumeHref ?? mirrors.get(a.id)?.resumeHref,
  })).sort((a, b) => {
    if (a.dueDate !== b.dueDate) {
      if (!a.dueDate) return 1;
      if (!b.dueDate) return -1;
      return a.dueDate.localeCompare(b.dueDate);
    }
    return a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  });
  const assignedTasks: DashboardTask[] = openAssignments.map((assignment) => {
    const mirror = mirrors.get(assignment.id);
    return {
      ...(mirror ?? {
        id: `assignment-${assignment.id}`, weekIndex: 0, scheduledDate: assignment.dueDate,
        taskType: 'drill', source: 'assignment', status: 'pending', completedAt: null, outsidePlan: true,
      }),
      payload: { ...mirror?.payload, title: assignment.title, assignment_id: assignment.id },
      byline: assignment.byline,
      assignmentHref: assignment.assignmentHref,
      resumeHref: assignment.resumeHref,
    };
  });
  const byId = new Map(assignments.map((a) => [a.id, a]));
  const planRows = plan.flatMap((task) => {
    const id = task.payload.assignment_id;
    if (typeof id !== 'string') return [task];
    if (task.status !== 'completed') return [];
    return [{ ...task, byline: tutorAssignmentLabel(tutors, byId.get(id)?.teacher_id) }];
  });
  const planView = buildTodayView(planRows, today, null);
  const combined = buildTodayView([...planRows, ...assignedTasks], today, null);
  const due = [...combined.due, ...combined.remainingDue] as DashboardTask[];
  const urgentAssignment = due.find((t) => t.assignmentHref && t.scheduledDate && t.scheduledDate <= today);
  return {
    openAssignments,
    due: [...planView.due, ...planView.remainingDue] as DashboardTask[],
    ahead: planView.ahead as DashboardTask[],
    done: planView.doneToday as DashboardTask[],
    hero: urgentAssignment ?? due[0] ?? (combined.upNext as DashboardTask | null),
  };
}
