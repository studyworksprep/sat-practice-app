import Link from 'next/link';
import type { DashboardAgenda, OpenAssignment } from '@/lib/plan/dashboard-tasks';
import { AssignmentAction, AssignmentSource } from './NextUpCard';
import s from './Dashboard.module.css';

export function AssignmentRows({ assignments }: { assignments: OpenAssignment[] }) {
  return (
    <ul className={s.taskList}>
      {assignments.map((a) => (
        <li key={a.id} className={`${s.taskRow} ${s.taskRowAssigned} ${s.assignmentRow}`}>
          <div className={s.taskBody}>
            <div className={s.taskTitleRow}>
              <Link className={s.taskTitleLink} href={a.assignmentHref}>
                {a.title}
              </Link>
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
      ))}
    </ul>
  );
}

export function AssignmentsCard({ agenda }: { agenda: DashboardAgenda }) {
  // The assignment on the primary card is not listed a second time.
  const leading = agenda.primary?.kind === 'assignment' ? agenda.primary.assignment.id : null;
  const current = agenda.current.filter((a) => a.id !== leading);
  const older = agenda.older.filter((a) => a.id !== leading);
  return (
    <section className={`${s.card} ${s.tasksCard}`} aria-labelledby="dashboard-assignments">
      <div className={s.cardHeader}>
        <h2 className={s.sectionLabel} id="dashboard-assignments">
          Your assignments · {agenda.openAssignments.length} open
        </h2>
        <Link className={s.cardHeaderLink} href="/assignments" aria-label="View all assignments">View all</Link>
      </div>
      {current.length > 0 && <AssignmentRows assignments={current} />}
      {older.length > 0 && (
        <details className={s.remainingDue}>
          <summary>
            {older.length} older assignment{older.length === 1 ? '' : 's'}
          </summary>
          <AssignmentRows assignments={older} />
        </details>
      )}
    </section>
  );
}
