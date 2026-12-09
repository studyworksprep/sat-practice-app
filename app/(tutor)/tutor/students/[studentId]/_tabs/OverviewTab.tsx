// Overview tab: the five snapshot tiles, skills (SAT, and ACT when there
// is ACT work), work not yet reviewed (finished homework to go over,
// then open work), Foundations and official tests at a glance.
// Everything here links through to its full tab.

import { formatCalendarDate } from '@/lib/formatters';
import { SkillBreakdownCard } from '@/lib/practice/SkillBreakdownCard';
import { FoundationsCard } from '../FoundationsCard';
import type { OverviewData } from '../_load/overview';
import { profileHref } from '@/lib/tutor/student-page-paths';
import { splitForReview } from '@/lib/tutor/assignment-review';
import { AssignmentRow, CardHead } from './parts';
import { SnapshotTiles } from './SnapshotTiles';
import { ActionLink } from '@/lib/ui/ActionLink';
import s from '../StudentDetail.module.css';

const OPEN_WORK_LIMIT = 5;

export function OverviewTab({ d }: { d: OverviewData }) {
  const { student, aggregate, aggregateAct } = d;
  const satHasData = aggregate.performance.math.domains.length > 0 || aggregate.performance.rw.domains.length > 0;
  const actHasData = Boolean(aggregateAct && aggregateAct.totalAttempts > 0 && aggregateAct.performance.sections.length > 0);
  const { toReview, open } = splitForReview(d.assignments);
  const row = (a: OverviewData['assignments'][number]) => (
    <AssignmentRow
      key={a.id}
      a={a}
      reportSessionId={d.reportSessionByAssignment.get(a.id) ?? null}
      studentId={student.id}
      viewerId={d.viewerId}
    />
  );
  const today = new Date().toISOString().slice(0, 10);
  const nextRegistration = d.registrations.find((r) => r.test_date >= today) ?? null;
  const latestOfficial = d.officialScores[0] ?? null;

  return (
    <>
      <SnapshotTiles d={d} />
      <div className={s.contentGrid}>
        <div className={s.colMain}>
          <section className={s.card}>
            <CardHead title="Skills · last 90 days">
              <ActionLink href={profileHref(student.id, 'stats')}>All statistics</ActionLink>
            </CardHead>
            {!satHasData && !actHasData ? (
              <p className={s.empty}>No practice in the last 90 days.</p>
            ) : (
              <div className={s.overviewSkills}>
                {satHasData && (
                  <div className={s.perfGrid}>
                    <SkillBreakdownCard title="Math" tone="math" domains={aggregate.performance.math.domains} />
                    <SkillBreakdownCard title="Reading & Writing" tone="rw" domains={aggregate.performance.rw.domains} />
                  </div>
                )}
                {actHasData && aggregateAct && (
                  <div className={s.perfGrid}>
                    <SkillBreakdownCard
                      title="ACT"
                      tone="math"
                      domains={aggregateAct.performance.sections.map((sec) => ({
                        name: sec.label,
                        correct: sec.correct,
                        total: sec.total,
                        skills: sec.categories.map((c) => ({ name: c.name, correct: c.correct, total: c.total })),
                      }))}
                    />
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Every finished assignment stays here until a tutor ticks
              Reviewed; open work follows, capped, with the rest one click
              away at the top of the Assignments tab. */}
          <section className={s.card}>
            <CardHead title="Not yet reviewed">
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
                    <h3 className={s.assignmentGroupTitle}>Ready to review · {toReview.length}</h3>
                    <ul className={s.assignmentList}>{toReview.map(row)}</ul>
                  </div>
                )}
                {open.length > 0 && (
                  <div className={s.assignmentGroup}>
                    <h3 className={s.assignmentGroupTitle}>Open · {open.length}</h3>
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
        </div>

        <aside className={s.colSide}>
          {d.foundations.enabled && (
            <FoundationsCard
              studentId={student.id}
              groups={d.foundations.groups}
              covered={d.foundations.covered}
              total={d.foundations.total}
            />
          )}

          <section className={s.card}>
            <CardHead title="Official tests">
              <ActionLink href={profileHref(student.id, 'tests')}>Tests &amp; scores</ActionLink>
            </CardHead>
            {!nextRegistration && !latestOfficial ? (
              <p className={s.empty}>No registrations or official scores yet.</p>
            ) : (
              <dl className={s.glanceList}>
                {nextRegistration && (
                  <div><dt>Registered</dt><dd>{formatCalendarDate(nextRegistration.test_date)}</dd></div>
                )}
                {latestOfficial && (
                  <div>
                    <dt>Latest official</dt>
                    <dd>
                      {latestOfficial.composite_score} <span className={s.muted}>· {formatCalendarDate(latestOfficial.test_date)}</span>
                      {latestOfficial.self_reported && <span className={s.selfReported}>Self-reported</span>}
                    </dd>
                  </div>
                )}
              </dl>
            )}
          </section>
        </aside>
      </div>
    </>
  );
}
