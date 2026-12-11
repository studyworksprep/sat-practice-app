// /tutor/assignments/[id] for an assignment with one student — the
// common case. The page is about that student's copy: who it is for,
// where the work stands, the Reviewed box, and one big button into the
// report. Secondary actions sit in the Manage card below.

import Link from 'next/link';
import { StudentAvatar } from '@/lib/ui/StudentAvatar';
import { ArrowIcon } from '@/lib/ui/ActionLink';
import { ReviewedCheckbox } from '@/lib/tutor/ReviewedCheckbox';
import { formatDate } from '@/lib/formatters';
import { AccuracyIcon, ClipboardCheckIcon, ProgressIcon } from '@/lib/ui/icons';
import { addAssignmentMembers, submitAssignmentOnBehalf } from './actions';
import { reassignAssignment } from './reassign-actions';
import { AddMembersPicker } from './AddMembersPicker';
import { ReassignPanel } from './ReassignPanel';
import { SubmitOnBehalfButton } from './SubmitOnBehalfButton';
import { DeleteStudentAssignmentButton } from './DeleteStudentAssignmentButton';
import { LessonChecksRollupSection } from './LessonProgressSections';
import { DetailBack, DetailHero, ManageCard, QuestionsCard, StatTile } from './DetailParts';
import {
  accuracyPalette, isTrainee, isUntouched, reportLabel, studentAccuracy, studentProgress,
  studentReportHref, studentState, type DetailModel, type DetailStudent, type Palette,
} from './detail-model';
import s from './AssignmentViews.module.css';

const STATE_TILE: Record<ReturnType<typeof studentState>, { label: string; palette: Palette }> = {
  completed: { label: 'Completed', palette: 'success' },
  in_progress: { label: 'In progress', palette: 'navy' },
  not_started: { label: 'Not started', palette: 'slate' },
  overdue: { label: 'Overdue', palette: 'danger' },
};

export function SingleAssignmentView({ model, student }: { model: DetailModel; student: DetailStudent }) {
  const a = model.assignment;
  const state = studentState(student, model);
  const progress = studentProgress(student, model);
  const accuracy = studentAccuracy(student, model);
  const reportHref = studentReportHref(student, model);
  const trainee = isTrainee(student);
  const firstName = student.name.split(' ')[0] || student.name;
  const reviewed = Boolean(student.reviewedAt);

  let stateSub: string;
  if (state === 'completed') {
    stateSub = trainee || reviewed
      ? `Submitted ${formatDate(student.completedAt)}`
      : `Submitted ${formatDate(student.completedAt)} · ready to review`;
  } else if (state === 'overdue') {
    stateSub = `Was due ${formatDate(a.dueDate)}`;
  } else if (state === 'in_progress') {
    stateSub = `${firstName} has started`;
  } else {
    stateSub = `${firstName} hasn't started yet`;
  }

  const workNoun = model.kind === 'lesson' ? 'lesson steps' : 'questions answered';

  return (
    <main className={s.container}>
      <DetailBack />

      <DetailHero
        model={model}
        eyebrow={trainee ? 'Training assignment' : 'Assignment'}
        lead={<StudentAvatar id={student.id} name={student.name} size="lg" />}
        actions={
          <>
            {!trainee && model.singleReview && (
              <ReviewedCheckbox
                assignmentId={a.id}
                studentId={student.id}
                reviewed={model.singleReview.reviewed}
                title={model.singleReview.title}
                checkedLabel={model.singleReview.label}
              />
            )}
            {reportHref && (
              <Link href={reportHref} className={s.primaryBtn}>
                {reportLabel(student, model)}
                <ArrowIcon />
              </Link>
            )}
          </>
        }
      >
        <div className={s.forLine}>
          for{' '}
          <Link href={student.profileHref} className={s.studentLink}>{student.name}</Link>
          {student.email && <span className={s.muted}> · {student.email}</span>}
        </div>
      </DetailHero>

      <div className={s.statsStrip}>
        <StatTile
          icon={ClipboardCheckIcon}
          palette={STATE_TILE[state].palette}
          label="Status"
          value={STATE_TILE[state].label}
          sub={stateSub}
          emphasis
        />
        {model.kind !== 'other' && (
          <StatTile
            icon={ProgressIcon}
            palette="navy"
            label="Progress"
            value={<>{progress.done}<span className={s.statOf}> / {progress.total}</span></>}
            meter={progress.pct ?? 0}
            sub={progress.pct == null ? 'Nothing to count yet' : `${progress.pct}% of ${workNoun}`}
          />
        )}
        {model.kind !== 'other' && (
          <StatTile
            icon={AccuracyIcon}
            palette={accuracyPalette(accuracy.pct)}
            label={model.kind === 'lesson' ? 'First-try accuracy' : 'Accuracy'}
            value={accuracy.pct == null ? '—' : `${accuracy.pct}%`}
            sub={accuracy.den === 0
              ? 'No answers yet'
              : `${accuracy.num} of ${accuracy.den} ${model.kind === 'lesson' ? 'checks' : 'correct'}, first try`}
            emphasis={accuracy.pct != null}
          />
        )}
      </div>

      {model.kind === 'questions' && <QuestionsCard model={model} mode="single" />}
      {model.kind === 'lesson' && (
        <LessonChecksRollupSection rollup={model.lessonRollup} studentCount={1} />
      )}

      {!a.archivedAt && (
        <ManageCard hint={`Changes to ${firstName}'s copy, or the same work for more students.`}>
          {!student.completedAt && (
            <SubmitOnBehalfButton
              assignmentId={a.id}
              studentId={student.id}
              studentName={student.name}
              done={student.done}
              total={model.questions.length}
              action={submitAssignmentOnBehalf}
            />
          )}
          <AddMembersPicker
            assignmentId={a.id}
            eligible={model.eligible}
            addAction={addAssignmentMembers}
            label="+ Assign to more students"
          />
          <ReassignPanel
            assignmentId={a.id}
            eligible={model.reassignEligible}
            reassignAction={reassignAssignment}
          />
          {model.canDelete && isUntouched(student) && (
            <DeleteStudentAssignmentButton
              assignmentId={a.id}
              studentId={student.id}
              studentName={student.name}
            />
          )}
        </ManageCard>
      )}
    </main>
  );
}
