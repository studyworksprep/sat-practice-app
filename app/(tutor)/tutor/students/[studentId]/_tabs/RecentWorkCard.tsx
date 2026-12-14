// Overview → Recent work: everything the student has been doing, in two
// groups, newest first.
//
//   Ready to review  finished assignments not yet marked Reviewed, and
//                    practice sets and tests the student finished on
//                    their own in the last RECENT_WORK_DAYS days
//   Open             assignments not finished yet, and the student's own
//                    sets and tests still running (active in that window)
//
// Self-started work becomes reviewable only when the student finishes.
// Assignments use their row from
// ./parts.tsx; the student's own work is tagged Self-started and leaves
// the card once reviewed or once the window passes
// (../_load/recent-work.ts).

import Link from 'next/link';
import { formatDate, isPastDueDate } from '@/lib/formatters';
import { splitForReview } from '@/lib/tutor/assignment-review';
import { profileHref } from '@/lib/tutor/student-page-paths';
import { ActionLink } from '@/lib/ui/ActionLink';
import type { OverviewData } from '../_load/overview';
import { RECENT_WORK_DAYS, type OwnWork } from '../_load/recent-work';
import { ReviewedCheckbox } from '@/lib/tutor/ReviewedCheckbox';
import { reviewStateOf } from '@/lib/tutor/assignment-review-state';
import { AssignmentRow, CardHead } from './parts';
import o from './Overview.module.css';
import s from '../StudentDetail.module.css';

const OPEN_LIMIT = 6;

type Item =
  | { key: string; at: number; kind: 'assignment'; a: OverviewData['assignments'][number] }
  | { key: string; at: number; kind: 'own'; w: OwnWork };

const t = (iso: string | null | undefined) => (iso ? Date.parse(iso) || 0 : 0);

export function RecentWorkCard({ d }: { d: OverviewData }) {
  const { student } = d;
  const { toReview, open } = splitForReview(d.assignments);
  const overdue = open.filter((a) => a.due_date != null && isPastDueDate(a.due_date)).length;

  const ready: Item[] = [
    ...toReview.map((a) => ({ key: `a-${a.id}`, at: t(a.completed_at), kind: 'assignment' as const, a })),
    ...d.ownWork.filter((w) => w.done).map((w) => ({ key: `w-${w.id}`, at: t(w.at), kind: 'own' as const, w })),
  ].sort((x, y) => y.at - x.at);
  // Open assignments keep their order (newest assigned first) ahead of
  // the student's own running work, newest activity first.
  const running: Item[] = [
    ...open.map((a) => ({ key: `a-${a.id}`, at: t(a.created_at), kind: 'assignment' as const, a })),
    ...d.ownWork.filter((w) => !w.done).map((w) => ({ key: `w-${w.id}`, at: t(w.at), kind: 'own' as const, w })),
  ];

  const row = (item: Item) => item.kind === 'assignment' ? (
    <AssignmentRow
      key={item.key}
      a={item.a}
      reportSessionId={d.reportSessionByAssignment.get(item.a.id) ?? null}
      studentId={student.id}
      viewerId={d.viewerId}
    />
  ) : <OwnWorkRow key={item.key} w={item.w} studentId={student.id} viewerId={d.viewerId} />;

  return (
    <section className={s.card}>
      <CardHead
        title="Recent work"
        tip={<>
          Finished work stays under Ready to review until you tick Reviewed. Practice sets and tests the
          student started on their own are marked Self-started and show for up to {RECENT_WORK_DAYS} days;
          older ones are on the Practice and Tests &amp; scores tabs.
        </>}
      >
        <ActionLink href={profileHref(student.id, 'assignments')}>All assignments</ActionLink>
      </CardHead>
      {ready.length === 0 && running.length === 0 ? (
        <div className={s.emptyWithAction}>
          <p className={s.empty}>Nothing to review and nothing open.</p>
          <ActionLink href={`/tutor/assignments/new?student=${student.id}`} variant="outline">Assign work</ActionLink>
        </div>
      ) : (
        <>
          {ready.length > 0 && (
            <div className={s.assignmentGroup}>
              <h3 className={`${o.groupTitle} ${o.group_review}`}>
                Ready to review <span className={o.groupCount}>{ready.length}</span>
              </h3>
              <ul className={s.assignmentList}>{ready.map(row)}</ul>
            </div>
          )}
          {running.length > 0 && (
            <div className={s.assignmentGroup}>
              <h3 className={`${o.groupTitle} ${o.group_open}`}>
                Open <span className={o.groupCount}>{running.length}</span>
                {overdue > 0 && <span className={o.groupOverdue}>{overdue} overdue</span>}
              </h3>
              <ul className={s.assignmentList}>{running.slice(0, OPEN_LIMIT).map(row)}</ul>
              {running.length > OPEN_LIMIT && (
                <p className={s.cardFoot}>
                  {running.length - OPEN_LIMIT} more open.{' '}
                  <ActionLink href={profileHref(student.id, 'assignments')}>See all</ActionLink>
                </p>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** A set or test the student started on their own: the same row shape
 *  as an assignment, with a small Self-started tag by its type. */
function OwnWorkRow({ w, studentId, viewerId }: { w: OwnWork; studentId: string; viewerId: string }) {
  const review = reviewStateOf({ reviewedAt: w.reviewedAt, reviewedBy: w.reviewedBy, reviewedByName: null }, viewerId);
  const count = w.questionCount != null
    ? (w.done || w.answered == null
        ? `${w.questionCount} question${w.questionCount === 1 ? '' : 's'}`
        : `${w.answered} of ${w.questionCount} answered`)
    : null;
  const meta = [w.detail, count].filter(Boolean).join(' · ');
  return (
    <li className={`${s.assignmentItem} ${w.done ? s.assignmentItemDone : ''}`}>
      <Link href={w.href} className={s.assignmentRow}>
        <span className={s.assignmentType} data-type={w.kind === 'test' ? 'practice_test' : 'questions'}>
          {w.kind === 'test' ? 'Practice test' : 'Questions'}
        </span>
        {w.testType === 'act' && <span className={s.actPill}>ACT</span>}
        <span className={o.selfStarted}>Self-started</span>
        <span className={s.assignmentTitle}>
          {w.title}
          {meta && <span className={s.assignmentCount}> · {meta}</span>}
        </span>
        {w.score != null && <span className={o.ownScore}>{w.score}</span>}
        <span className={s.assignmentDates}>
          {w.startedAt && <span className={s.assignedDate}>Started {formatDate(w.startedAt)}</span>}
          {w.finishedAt
            ? <span className={s.due}>Finished {formatDate(w.finishedAt)}</span>
            : <span className={s.due}>Last active {formatDate(w.at)}</span>}
        </span>
        <span className={w.done ? s.reportPill : o.progressPill}>{w.done ? 'View report →' : 'View progress →'}</span>
      </Link>
      {(w.done || review.reviewed) && (
        <div className={s.assignmentReview}>
          <ReviewedCheckbox
            assignmentId=""
            practiceWork={{ kind: w.reviewKind, id: w.id }}
            studentId={studentId}
            reviewed={review.reviewed}
            checkedLabel="Clear earlier review"
            title={review.reviewed ? 'This review predates completion. Clear it to review the finished work.' : review.title}
          />
        </div>
      )}
    </li>
  );
}
