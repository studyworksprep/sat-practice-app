// Overview tab, in the order tutors use it: the five snapshot tiles,
// then assignments (finished work to review, then open work), since
// most visits end in a click into one; then the score trend (every
// official and practice score, not just the latest). The side column
// holds skills at a glance (full breakdown behind a toggle) and
// Foundations. Everything links through to its full tab.

import { FoundationsCard } from '../FoundationsCard';
import type { OverviewData } from '../_load/overview';
import { profileHref } from '@/lib/tutor/student-page-paths';
import { splitForReview } from '@/lib/tutor/assignment-review';
import { isPastDueDate } from '@/lib/formatters';
import { AssignmentRow, CardHead } from './parts';
import { ScoreTrendCard } from './ScoreTrendCard';
import { SkillsGlance } from './SkillsGlance';
import { SnapshotTiles } from './SnapshotTiles';
import { ActionLink } from '@/lib/ui/ActionLink';
import o from './Overview.module.css';
import s from '../StudentDetail.module.css';

const OPEN_WORK_LIMIT = 5;

export function OverviewTab({ d }: { d: OverviewData }) {
  const { student } = d;
  const { toReview, open } = splitForReview(d.assignments);
  const overdue = open.filter((a) => a.due_date != null && isPastDueDate(a.due_date)).length;
  const row = (a: OverviewData['assignments'][number]) => (
    <AssignmentRow
      key={a.id}
      a={a}
      reportSessionId={d.reportSessionByAssignment.get(a.id) ?? null}
      studentId={student.id}
      viewerId={d.viewerId}
    />
  );

  return (
    <>
      <SnapshotTiles d={d} />
      <div className={s.contentGrid}>
        <div className={s.colMain}>
          {/* Every finished assignment stays here until a tutor ticks
              Reviewed; open work follows, capped, with the rest one click
              away at the top of the Assignments tab. */}
          <section className={s.card}>
            <CardHead title="Assignments">
              <ActionLink href={profileHref(student.id, 'assignments')}>All assignments</ActionLink>
            </CardHead>
            {toReview.length === 0 && open.length === 0 ? (
              <div className={s.emptyWithAction}>
                <p className={s.empty}>Every assignment is reviewed and nothing is open.</p>
                <ActionLink href={`/tutor/assignments/new?student=${student.id}`} variant="outline">Assign work</ActionLink>
              </div>
            ) : (
              <>
                {toReview.length > 0 && (
                  <div className={s.assignmentGroup}>
                    <h3 className={`${o.groupTitle} ${o.group_review}`}>
                      Ready to review <span className={o.groupCount}>{toReview.length}</span>
                    </h3>
                    <ul className={s.assignmentList}>{toReview.map(row)}</ul>
                  </div>
                )}
                {open.length > 0 && (
                  <div className={s.assignmentGroup}>
                    <h3 className={`${o.groupTitle} ${o.group_open}`}>
                      Open <span className={o.groupCount}>{open.length}</span>
                      {overdue > 0 && <span className={o.groupOverdue}>{overdue} overdue</span>}
                    </h3>
                    <ul className={s.assignmentList}>{open.slice(0, OPEN_WORK_LIMIT).map(row)}</ul>
                    {open.length > OPEN_WORK_LIMIT && (
                      <p className={s.cardFoot}>
                        {open.length - OPEN_WORK_LIMIT} more open.{' '}
                        <ActionLink href={profileHref(student.id, 'assignments')}>See all</ActionLink>
                      </p>
                    )}
                  </div>
                )}
              </>
            )}
          </section>

          <ScoreTrendCard d={d} />
        </div>

        <aside className={s.colSide}>
          <SkillsGlance d={d} />
          {d.foundations.enabled && (
            <FoundationsCard
              studentId={student.id}
              groups={d.foundations.groups}
              covered={d.foundations.covered}
              total={d.foundations.total}
            />
          )}
        </aside>
      </div>
    </>
  );
}
