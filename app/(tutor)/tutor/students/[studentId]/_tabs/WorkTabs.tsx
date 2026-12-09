// Assignments and Practice tabs: the running record of assigned work,
// and the student's self-guided practice sessions. Assignments lead
// with what the tutor has not reviewed yet: finished work to go over,
// then open work, then everything already reviewed.

import Link from 'next/link';
import { formatReportTimestamp } from '@/lib/practice/report-dates';
import { splitForReview } from '@/lib/tutor/assignment-review';
import type { StudentAssignments } from '../_load/assignments';
import type { PracticeSessionRow } from '../_load/tabs';
import { profileHref } from '@/lib/tutor/student-page-paths';
import { AssignmentRow, CardHead } from './parts';
import { ActionLink, ArrowIcon, actionLinkClass } from '@/lib/ui/ActionLink';
import s from '../StudentDetail.module.css';

export function AssignmentsTab({ studentId: id, viewerId, work }: {
  studentId: string;
  viewerId: string;
  work: StudentAssignments;
}) {
  const { toReview, open, reviewed } = splitForReview(work.assignments);
  const row = (a: StudentAssignments['assignments'][number]) => (
    <AssignmentRow
      key={a.id}
      a={a}
      reportSessionId={work.reportSessionByAssignment.get(a.id) ?? null}
      studentId={id}
      viewerId={viewerId}
    />
  );
  const actions = (
    <>
      <Link
        href={`/tutor/assignments/new?student=${id}&from_student=${id}`}
        className={actionLinkClass()}
        title="Open the assignment form with this student's weakest recent skills already in the picker, weighted by how often they were missed"
      >
        Assign from weaknesses
        <ArrowIcon />
      </Link>
      <Link href={`/tutor/assignments/new?student=${id}`} className={actionLinkClass()}>+ New assignment</Link>
    </>
  );
  if (work.assignments.length === 0) {
    return (
      <section className={s.card}>
        <CardHead title="Assignments">{actions}</CardHead>
        <p className={s.empty}>This student has no assignments.</p>
      </section>
    );
  }
  return (
    <>
      <section className={s.card}>
        <CardHead title={`Ready to review · ${toReview.length}`}>{actions}</CardHead>
        {toReview.length === 0 ? (
          <p className={s.empty}>Nothing waiting. Finished work shows here until you tick Reviewed.</p>
        ) : (
          <ul className={s.assignmentList}>{toReview.map(row)}</ul>
        )}
      </section>
      <section className={s.card}>
        <CardHead title={`Open · ${open.length}`} />
        {open.length === 0 ? (
          <p className={s.empty}>Nothing open.</p>
        ) : (
          <ul className={s.assignmentList}>{open.map(row)}</ul>
        )}
      </section>
      {reviewed.length > 0 && (
        <section className={s.card}>
          <CardHead title={`Reviewed · ${reviewed.length}`} />
          <ul className={s.assignmentList}>{reviewed.map(row)}</ul>
        </section>
      )}
    </>
  );
}

export function PracticeTab({ studentId: id, sessions }: { studentId: string; sessions: PracticeSessionRow[] }) {
  return (
    <section className={s.card}>
      <CardHead title="Recent practice sessions">
        <ActionLink href={profileHref(id, 'stats')}>All statistics</ActionLink>
      </CardHead>
      <p className={s.cardSub}>
        Self-guided sets and drills. Work done for an assignment shows under Assignments.
      </p>
      {sessions.length === 0 ? (
        <p className={s.empty}>No practice sessions yet.</p>
      ) : (
        <ul className={s.sessionList}>
          {sessions.map((row) => (
            <li key={row.id}>
              <Link href={`/tutor/sessions/${row.id}`} className={s.sessionRow}>
                <div className={s.sessionRowLeft}>
                  <div className={s.sessionRowDate}>
                    {formatReportTimestamp(row.createdAt) || '—'}
                    {row.testType === 'act' && <span className={s.actPill}>ACT</span>}
                  </div>
                  <div className={s.sessionRowMeta}>
                    {row.total} question{row.total === 1 ? '' : 's'}
                    {!row.completed && <span className={s.sessionRowTag}> · In progress</span>}
                  </div>
                </div>
                <span className={s.reportPill}>{row.completed ? 'View report' : 'View progress'} →</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
