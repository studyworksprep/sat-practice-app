// Small pieces shared by the student page's tabs.

import Link from 'next/link';
import { formatDate, isPastDueDate } from '@/lib/formatters';
import type { SubjectCode } from '@/lib/types';
import type { StudentAssignment } from '../_load/assignments';
import { ReviewedCheckbox } from '@/lib/tutor/ReviewedCheckbox';
import { reviewStateOf } from '@/lib/tutor/assignment-review-state';
import { InfoTip } from '@/lib/ui/InfoTip';
import s from '../StudentDetail.module.css';

// Readable names for assignments_v2.assignment_type (the pill is
// uppercased by CSS).
export const ASSIGNMENT_TYPE_LABEL: Record<string, string> = {
  questions: 'Questions',
  practice_test: 'Practice test',
  lesson: 'Lesson',
  lesson_pack: 'Lesson pack',
};

export function assignmentTitle(a: StudentAssignment): string {
  return a.title
    ?? (a.assignment_type === 'lesson' ? a.lesson?.title : null)
    ?? (a.assignment_type === 'practice_test' ? a.practice_test?.name : null)
    ?? 'Assignment';
}

/** One assignment: the row links to its report (or, while open, the
 *  assignment), and the Reviewed checkbox sits beside the link, not
 *  inside it. A finished row without a known session goes through
 *  /tutor/dashboard/review, which redirects to the right report for
 *  any type: a practice test's results, a lesson's per-student report,
 *  or a question set rebuilt from attempts. */
export function AssignmentRow({ a, reportSessionId, studentId, viewerId }: {
  a: StudentAssignment;
  reportSessionId: string | null;
  studentId: string;
  viewerId: string;
}) {
  const n = Array.isArray(a.question_ids) ? (a.question_ids as unknown[]).length : null;
  const href = reportSessionId
    ? `/tutor/sessions/${reportSessionId}`
    : a.completed_at
      ? `/tutor/dashboard/review/${a.id}/${studentId}`
      : `/tutor/assignments/${a.id}`;
  const overdue = a.due_date != null && !a.completed_at && !a.reviewed_at && !a.archived_at && isPastDueDate(a.due_date);
  const review = reviewStateOf(
    { reviewedAt: a.reviewed_at, reviewedBy: a.reviewed_by, reviewedByName: a.reviewed_by_name },
    viewerId,
  );
  const itemCls = [s.assignmentItem, a.completed_at ? s.assignmentItemDone : null, a.reviewed_at ? s.assignmentItemReviewed : null]
    .filter(Boolean).join(' ');
  return (
    <li className={itemCls}>
      <Link href={href} className={s.assignmentRow}>
        <span className={s.assignmentType} data-type={a.assignment_type}>{ASSIGNMENT_TYPE_LABEL[a.assignment_type] ?? 'Assignment'}</span>
        {a.test_type === 'act' && <span className={s.actPill}>ACT</span>}
        <span className={s.assignmentTitle}>
          {assignmentTitle(a)}
          {n != null && <span className={s.assignmentCount}> · {n} question{n === 1 ? '' : 's'}</span>}
        </span>
        <span className={s.assignmentDates}>
          {a.created_at && <span className={s.assignedDate}>Assigned {formatDate(a.created_at)}</span>}
          {a.completed_at ? (
            <span className={s.due}>Finished {formatDate(a.completed_at)}</span>
          ) : a.due_date && (
            <span className={overdue ? s.dueOverdue : s.due}>
              {overdue ? 'Overdue · was due' : 'Due'} {formatDate(a.due_date)}
            </span>
          )}
          {review.label && <span className={s.reviewedLine}>{review.label}</span>}
        </span>
        {a.completed_at && <span className={s.reportPill}>View report →</span>}
      </Link>
      <div className={s.assignmentReview}>
        {reportSessionId && !a.completed_at && (
          <Link href={`/tutor/assignments/${a.id}#student-${studentId}`} className={s.cardHeaderLink}>
            Manage assignment
          </Link>
        )}
        <ReviewedCheckbox assignmentId={a.id} studentId={studentId} reviewed={review.reviewed} title={review.title} />
      </div>
    </li>
  );
}

export function ProfileRow({ label, value, sub, tone }: {
  label: string; value: number | string; sub?: string; tone?: 'good' | 'ok' | 'bad';
}) {
  const valueCls = [
    s.snapshotRowValueMain,
    tone === 'good' ? s.snapshotRowGood : null,
    tone === 'ok' ? s.snapshotRowOk : null,
    tone === 'bad' ? s.snapshotRowBad : null,
  ].filter(Boolean).join(' ');
  return (
    <div className={s.snapshotRow}>
      <dt className={s.snapshotRowLabel}>{label}</dt>
      <dd className={s.snapshotRowValue}>
        <div className={valueCls}>{value}</div>
        {sub && <div className={s.snapshotRowSub}>{sub}</div>}
      </dd>
    </div>
  );
}

export function ScorePill({ label, value, subject }: { label: string; value: number | null; subject?: SubjectCode }) {
  if (value == null) return null;
  const cls = [s.scorePill, subject === 'RW' ? s.scorePillRw : null, subject === 'MATH' ? s.scorePillMath : null]
    .filter(Boolean).join(' ');
  return (
    <div className={cls}>
      <div className={s.scorePillValue}>{value}</div>
      <div className={s.scorePillLabel}>{label}</div>
    </div>
  );
}

export function CardHead({
  title,
  tip,
  children,
}: {
  title: string;
  /** Optional "how to read this card" text, shown behind a ? icon. */
  tip?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className={s.cardHeader}>
      {/* The tip sits beside the h2, not in it, so the heading's
          accessible name stays the title alone. */}
      <div className={s.cardTitleRow}>
        <h2 className={s.cardTitle}>{title}</h2>
        {tip && <InfoTip label={title}>{tip}</InfoTip>}
      </div>
      {children && <div className={s.snapshotHeadActions}>{children}</div>}
    </div>
  );
}
