import Link from 'next/link';
import { formatDate } from '@/lib/formatters';
import type { dashboardTasks } from '@/lib/plan/dashboard-tasks';
import s from './Dashboard.module.css';

export function AssignmentsCard({ assignments }: {
  assignments: ReturnType<typeof dashboardTasks>['openAssignments'];
}) {
  return (
    <section className={`${s.card} ${s.tasksCard}`} aria-labelledby="dashboard-assignments">
      <div className={s.cardHeader}>
        <h2 className={s.sectionLabel} id="dashboard-assignments">
          Your assignments · {assignments.length} open
        </h2>
        <Link className={s.cardHeaderLink} href="/assignments" aria-label="View all assignments">View all</Link>
      </div>
      {assignments.length > 0 && (
        <ul className={s.taskList}>
          {assignments.map((a) => (
            <li key={a.id} className={`${s.taskRow} ${s.taskRowAssigned} ${s.assignmentRow}`}>
              <div className={s.taskBody}>
                <strong className={s.taskTitle}>{a.title}</strong>
                <div className={s.taskMeta}>
                  <span>{a.byline}</span>
                  {a.dueDate && <span>Due <time dateTime={a.dueDate}>{formatDate(a.dueDate)}</time></span>}
                </div>
              </div>
              <Link
                className={s.startBtn}
                href={a.resumeHref ?? a.assignmentHref}
                aria-label={`${a.resumeHref ? 'Resume' : 'Open'} ${a.title}`}
              >
                {a.resumeHref ? 'Resume' : 'Open'}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
