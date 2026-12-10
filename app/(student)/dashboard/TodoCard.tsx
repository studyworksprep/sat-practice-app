// Dashboard · the to-do list: everything open besides the item on the
// primary card, in one place. Tutor assignments and Study Plan tasks
// used to sit in two cards; a student with both had to read two lists
// to find what was next.
//
// A handful of rows are visible. The rest stay one tap away in labelled
// groups, so a long backlog never pushes the page's other cards out of
// reach.

import Link from 'next/link';
import { ActionLink } from '@/lib/ui/ActionLink';
import { formatDate } from '@/lib/formatters';
import { taskTitle } from '@/lib/plan/today';
import type { DashboardAgenda, DashboardTask, OpenAssignment } from '@/lib/plan/dashboard-tasks';
import { AssignmentAction, AssignmentSource, MarkDone, TaskAction, TaskSource } from './NextUpCard';
import s from './Dashboard.module.css';

/** Rows shown before the list folds. */
const VISIBLE_ROWS = 4;

export interface TodoCardProps {
  agenda: DashboardAgenda;
  today: string;
  hasPlan: boolean;
  /** Linked to a tutor, or holding work from one. */
  tutored: boolean;
  wasAutoRepaced: boolean;
}

function AssignmentRow({ assignment: a, upNext }: { assignment: OpenAssignment; upNext: boolean }) {
  return (
    <li className={`${s.taskRow} ${s.taskRowAssigned} ${s.assignmentRow}`}>
      <div className={s.taskBody}>
        <div className={s.taskTitleRow}>
          <Link className={s.taskTitleLink} href={a.assignmentHref}>
            {a.title}
          </Link>
          {upNext && <span className={s.upNextPill}>Up next</span>}
          {a.overdue && <span className={s.overduePill}>Overdue</span>}
        </div>
        <div className={s.taskMeta}>
          <span>
            <AssignmentSource assignment={a} brief />
          </span>
          {a.resumeProgress && <span>{a.resumeProgress}</span>}
        </div>
      </div>
      <div className={s.taskActions}>
        <AssignmentAction assignment={a} />
      </div>
    </li>
  );
}

function TaskRow({ task, today }: { task: DashboardTask; today: string }) {
  return (
    <li className={s.taskRow}>
      <div className={s.taskBody}>
        <strong className={s.taskTitle}>{taskTitle(task)}</strong>
        <div className={s.taskMeta}>
          <span>
            <TaskSource task={task} />
          </span>
          {task.scheduledDate && (
            <span>
              {task.scheduledDate < today ? 'Catch-up from' : 'Scheduled'} {formatDate(task.scheduledDate)}
              {typeof task.payload.minutes === 'number' && <> · {task.payload.minutes} min</>}
            </span>
          )}
        </div>
      </div>
      <div className={s.taskActions}>
        <TaskAction task={task} early={task.scheduledDate != null && task.scheduledDate > today} />
        <MarkDone task={task} />
      </div>
    </li>
  );
}

function Rows({
  assignments,
  tasks,
  today,
  upNextId = null,
}: {
  assignments: OpenAssignment[];
  tasks: DashboardTask[];
  today: string;
  /** The assignment on the primary card, marked rather than hidden. */
  upNextId?: string | null;
}) {
  return (
    <ul className={s.taskList}>
      {assignments.map((a) => (
        <AssignmentRow key={a.id} assignment={a} upNext={a.id === upNextId} />
      ))}
      {tasks.map((t) => (
        <TaskRow key={t.id} task={t} today={today} />
      ))}
    </ul>
  );
}

export function TodoCard({ agenda, today, hasPlan, tutored, wasAutoRepaced }: TodoCardProps) {
  // Every open assignment is listed, the one on the primary card
  // included (marked "Up next"): a header that counts N open over a
  // list missing one read as broken. A plan task on the primary card
  // is not listed a second time.
  const { primary } = agenda;
  const leadingAssignment = primary?.kind === 'assignment' ? primary.assignment.id : null;
  const leadingTask = primary?.kind === 'plan' ? primary.task.id : null;
  const current = agenda.current;
  const older = agenda.older;
  const due = agenda.due.filter((t) => t.id !== leadingTask);
  const ahead = agenda.ahead.filter((t) => t.id !== leadingTask);

  // Assignments lead, as they do on the primary card, but a plan task
  // that is due always keeps one of the visible rows.
  const shownAssignments = current.slice(0, due.length > 0 ? VISIBLE_ROWS - 1 : VISIBLE_ROWS);
  const shownTasks = due.slice(0, VISIBLE_ROWS - shownAssignments.length);
  const moreAssignments = current.slice(shownAssignments.length);
  const moreTasks = due.slice(shownTasks.length);
  const more = moreAssignments.length + moreTasks.length;
  const visible = shownAssignments.length + shownTasks.length;
  const nothingListed = visible === 0 && ahead.length === 0 && older.length === 0 && agenda.done.length === 0;

  return (
    <section className={`${s.card} ${s.tasksCard}`} aria-labelledby="dashboard-tasks">
      <div className={s.cardHeader}>
        <h2 id="dashboard-tasks" className={s.sectionLabel}>
          {hasPlan ? 'Your tasks' : `Your assignments · ${agenda.openAssignments.length} open`}
        </h2>
        {tutored && (
          <ActionLink href="/assignments">All assignments</ActionLink>
        )}
      </div>
      {wasAutoRepaced && (
        <p className={s.repaceNote}>Your Study Plan was updated this week to match your progress.</p>
      )}
      {visible > 0 && <Rows assignments={shownAssignments} tasks={shownTasks} today={today} upNextId={leadingAssignment} />}
      {more > 0 && (
        <details className={s.fold}>
          <summary>{more} more</summary>
          <Rows assignments={moreAssignments} tasks={moreTasks} today={today} upNextId={leadingAssignment} />
        </details>
      )}
      {ahead.length > 0 && (
        // With nothing due, what is coming up is the list.
        <details className={s.fold} open={visible === 0}>
          <summary>Coming up ({ahead.length})</summary>
          <Rows assignments={[]} tasks={ahead} today={today} />
        </details>
      )}
      {older.length > 0 && (
        <details className={s.fold}>
          <summary>
            {older.length} older assignment{older.length === 1 ? '' : 's'}
          </summary>
          <Rows assignments={older} tasks={[]} today={today} upNextId={leadingAssignment} />
        </details>
      )}
      {agenda.done.length > 0 && (
        <details className={s.fold}>
          <summary>Completed today ({agenda.done.length})</summary>
          <ul className={s.doneList}>
            {agenda.done.map((t) => (
              <li key={t.id} className={s.doneRow}>
                ✓ {taskTitle(t)}{' '}
                <span className={s.taskMinutes}>
                  <TaskSource task={t} />
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {nothingListed && (
        <p className={s.empty}>
          {primary ? 'Nothing else is open right now.' : 'Nothing is open right now.'}
        </p>
      )}
    </section>
  );
}
