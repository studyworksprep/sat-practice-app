// /tutor/assignments/[id] for a group assignment. Each student's copy
// works exactly like a single-student assignment (their own report,
// Reviewed box, Submit for student); the group adds the cohort layer on
// top: the Group report button, cohort tiles, and per-question cohort
// accuracy.

import Link from 'next/link';
import { IconTile } from '@/lib/ui/IconTile';
import { StudentAvatar } from '@/lib/ui/StudentAvatar';
import { ActionLink, ArrowIcon } from '@/lib/ui/ActionLink';
import { ReviewedCheckbox } from '@/lib/tutor/ReviewedCheckbox';
import { reviewStateOf } from '@/lib/tutor/assignment-review-state';
import { formatDate } from '@/lib/formatters';
import { AccuracyIcon, ClipboardCheckIcon, ProgressIcon, ReviewIcon, RosterIcon } from '@/lib/ui/icons';
import { addAssignmentMembers, submitAssignmentOnBehalf } from './actions';
import { reassignAssignment } from './reassign-actions';
import { AddMembersPicker } from './AddMembersPicker';
import { ReassignPanel } from './ReassignPanel';
import { SubmitOnBehalfButton } from './SubmitOnBehalfButton';
import { DeleteStudentAssignmentButton } from './DeleteStudentAssignmentButton';
import { LessonChecksRollupSection } from './LessonProgressSections';
import { CardHead, DetailBack, DetailHero, ManageCard, QuestionsCard, StatTile } from './DetailParts';
import {
  accuracyPalette, isTrainee, isUntouched, pct, reportLabel, studentAccuracy, studentProgress,
  studentReportHref, studentState, type DetailModel, type DetailStudent,
} from './detail-model';
import s from './AssignmentViews.module.css';

export function GroupAssignmentView({ model, viewerId }: { model: DetailModel; viewerId: string }) {
  const a = model.assignment;
  const students = model.students;
  const n = students.length;
  const completed = students.filter((st) => st.completedAt).length;
  const reviewable = students.filter((st) => st.completedAt && !isTrainee(st));
  const reviewed = reviewable.filter((st) => st.reviewedAt).length;
  const notStarted = students.filter((st) => {
    const state = studentState(st, model);
    return state === 'not_started' || (state === 'overdue' && isUntouched(st));
  }).length;

  const mixedEditions = model.kind === 'lesson' && model.lessonEditionCount > 1;
  let accNum = 0;
  let accDen = 0;
  if (!mixedEditions) {
    for (const st of students) {
      const acc = studentAccuracy(st, model);
      accNum += acc.num;
      accDen += acc.den;
    }
  }
  const cohortPct = pct(accNum, accDen);
  // The cohort report aggregates SAT question content; ACT question
  // sets use the per-student reports.
  const hasGroupReport = model.kind === 'questions' && !model.isAct && n > 0;

  return (
    <main className={s.container}>
      <DetailBack />

      <DetailHero
        model={model}
        eyebrow={<>Group assignment · {n} {n === 1 ? 'student' : 'students'}</>}
        lead={<IconTile icon={RosterIcon} palette="navy" size="lg" />}
        actions={hasGroupReport ? (
          <Link
            href={`/tutor/assignments/${a.id}/report`}
            className={s.primaryBtn}
            title="Every student's performance in one view, for group review sessions"
          >
            Group report
            <ArrowIcon />
          </Link>
        ) : null}
      />

      <div className={s.statsStrip}>
        <StatTile
          icon={ClipboardCheckIcon}
          palette={completed < n && model.isOverdue ? 'danger' : 'success'}
          label="Completed"
          value={<>{completed}<span className={s.statOf}> / {n}</span></>}
          meter={pct(completed, n) ?? 0}
          sub={notStarted > 0 ? `${notStarted} not started` : completed === n ? 'Everyone is done' : 'Everyone has started'}
        />
        <StatTile
          icon={ReviewIcon}
          palette={reviewable.length > reviewed ? 'gold' : 'cyan'}
          label="Reviewed"
          value={<>{reviewed}<span className={s.statOf}> / {reviewable.length}</span></>}
          meter={pct(reviewed, reviewable.length) ?? 0}
          sub={reviewable.length === 0
            ? 'Nothing submitted yet'
            : reviewable.length > reviewed
              ? `${reviewable.length - reviewed} waiting for review`
              : 'All submitted work reviewed'}
        />
        {mixedEditions ? (
          <StatTile
            icon={ProgressIcon}
            palette="violet"
            label="Lesson versions"
            value={model.lessonEditionCount}
            sub="See individual reports"
          />
        ) : model.kind !== 'other' && (
          <StatTile
            icon={AccuracyIcon}
            palette={accuracyPalette(cohortPct)}
            label={model.kind === 'lesson' ? 'Group first-try accuracy' : 'Group accuracy'}
            value={cohortPct == null ? '—' : `${cohortPct}%`}
            sub={accDen === 0 ? 'No answers yet' : `${accNum.toLocaleString()} of ${accDen.toLocaleString()} first tries`}
            emphasis={cohortPct != null}
          />
        )}
        {!mixedEditions && model.kind !== 'other' && (
          <StatTile
            icon={ProgressIcon}
            palette="violet"
            label={model.kind === 'lesson' ? 'Lesson steps' : 'Questions'}
            value={model.kind === 'lesson' ? model.totalLessonBlocks : model.questions.length}
            sub={model.kind === 'lesson' ? 'per student' : 'in every student’s copy'}
          />
        )}
      </div>

      <section className={s.card}>
        <CardHead
          icon={RosterIcon}
          palette="navy"
          title="Students"
          count={n}
          hint={mixedEditions
            ? 'Students worked on different versions. Each report shows the steps and checks for that student’s version. Group accuracy is unavailable.'
            : n === 0 ? 'No one is on this assignment yet.' : 'Each student’s own copy: open it for their report.'}
        />
        {n === 0 ? (
          <div className={s.empty}>Add students below to hand this out.</div>
        ) : (
          <ul className={s.studentList}>
            {students.map((st) => (
              <StudentRow key={st.id} st={st} model={model} viewerId={viewerId} />
            ))}
          </ul>
        )}
      </section>

      {model.kind === 'questions' && <QuestionsCard model={model} mode="group" />}
      {model.kind === 'lesson' && n > 0 && !mixedEditions && (
        <LessonChecksRollupSection rollup={model.lessonRollup} studentCount={n} />
      )}

      {!a.archivedAt && (
        <ManageCard hint="Add students to this group, or hand the same work out again as a new assignment.">
          <AddMembersPicker
            assignmentId={a.id}
            eligible={model.eligible}
            addAction={addAssignmentMembers}
          />
          <ReassignPanel
            assignmentId={a.id}
            eligible={model.reassignEligible}
            reassignAction={reassignAssignment}
          />
        </ManageCard>
      )}
    </main>
  );
}

const STATE_CHIP = {
  completed: { label: 'Completed', cls: s.chipDone },
  in_progress: { label: 'In progress', cls: s.chipActive },
  not_started: { label: 'Not started', cls: s.chipIdle },
  overdue: { label: 'Overdue', cls: s.chipLate },
} as const;

function StudentRow({ st, model, viewerId }: { st: DetailStudent; model: DetailModel; viewerId: string }) {
  const state = studentState(st, model);
  const progress = studentProgress(st, model);
  const acc = studentAccuracy(st, model);
  const href = studentReportHref(st, model);
  const trainee = isTrainee(st);
  const accPal = accuracyPalette(acc.pct);
  const review = reviewStateOf({ reviewedAt: st.reviewedAt, reviewedBy: null, reviewedByName: null }, viewerId);
  const archived = Boolean(model.assignment.archivedAt);

  return (
    <li className={s.studentRow} id={`student-${st.id}`}>
      <div className={s.studentWho}>
        <StudentAvatar id={st.id} name={st.name} />
        <div className={s.studentText}>
          <Link href={st.profileHref} className={s.studentName}>{st.name}</Link>
          <span className={s.studentSub}>
            {st.lesson?.historical && 'Earlier version · '}
            {st.completedAt ? `Submitted ${formatDate(st.completedAt)}` : st.email ?? ''}
          </span>
        </div>
      </div>

      <div className={s.studentProgress}>
        {model.kind !== 'other' ? (
          <>
            <span className={s.bar} aria-hidden="true">
              <span
                className={`${s.barFill} ${st.completedAt ? s.barDone : ''}`}
                style={{ width: `${!progress.pct ? 0 : Math.max(progress.pct, 3)}%` }}
              />
            </span>
            <span className={s.barLabel}>{progress.done}/{progress.total}</span>
          </>
        ) : null}
      </div>

      <div className={s.studentChips}>
        <span className={`${s.stateChip} ${STATE_CHIP[state].cls}`}>{STATE_CHIP[state].label}</span>
        {model.kind !== 'other' && acc.pct != null && (
          <span className={`${s.accChip} ${s[`acc_${accPal}`] ?? ''}`} title={`${acc.num} of ${acc.den} first try`}>
            {acc.pct}%
          </span>
        )}
      </div>

      <div className={s.studentActions}>
        {(st.completedAt || st.reviewedAt) && !trainee && (
          <ReviewedCheckbox
            assignmentId={model.assignment.id}
            studentId={st.id}
            reviewed={review.reviewed}
            title={review.title}
          />
        )}
        {!st.completedAt && !archived && (
          <SubmitOnBehalfButton
            assignmentId={model.assignment.id}
            studentId={st.id}
            studentName={st.name}
            done={st.done}
            total={model.questions.length}
            action={submitAssignmentOnBehalf}
          />
        )}
        {href && (
          <ActionLink href={href} variant="outline">{reportLabel(st, model)}</ActionLink>
        )}
        {model.canDelete && isUntouched(st) && (
          <DeleteStudentAssignmentButton
            assignmentId={model.assignment.id}
            studentId={st.id}
            studentName={st.name}
          />
        )}
      </div>
    </li>
  );
}
