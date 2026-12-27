import Link from 'next/link';
import { ActionLink } from '@/lib/ui/ActionLink';
import { formatDate } from '@/lib/formatters';
import { LocalDate } from '@/lib/ui/LocalDate';
import { MANUAL_COMPLETE_TYPES, taskTitle, taskWhy, type TodayWeek } from '@/lib/plan/today';
import type { DashboardPrimary, DashboardTask, OpenAssignment } from '@/lib/plan/dashboard-tasks';
import { countdownLabel, streakLabel } from '@/lib/practice/study-status';
import { startAssignmentPractice } from '../assignments/[id]/actions';
import { markTaskDone, startPlanTask } from './task-actions';
import { PendingButton, StartAssignmentForm } from './StartButtons';
import s from './Dashboard.module.css';

export interface NextUpCardProps {
  firstName: string | null;
  primary: DashboardPrimary | null;
  today: string;
  /** Null without an active Study Plan. */
  plan: { week: TodayWeek | null; finished: boolean; context: string | null } | null;
  /** Linked to a tutor, or holding work from one. */
  tutored: boolean;
  /** The tutor to name when there is exactly one. */
  tutorName: string | null;
  /** An assignment finished in the last day. */
  justFinished: { title: string; tutorName: string | null; href: string } | null;
  reviewDue: number;
  /** What the countdown aims at (yyyy-mm-dd). */
  testDate: string | null;
  streak: number;
}

const WEEKDAY = { weekday: 'short' } as const;

export function TaskAction({
  task,
  early,
  primary = false,
}: {
  task: DashboardTask;
  early?: boolean;
  primary?: boolean;
}) {
  const actionClass = primary ? (early ? s.nextUpGhost : s.nextUpPrimary) : s.startBtn;
  if (task.resumeHref)
    return (
      <Link className={actionClass} href={task.resumeHref}>
        Resume {task.taskType === 'full_test' ? 'test' : 'practice'}
      </Link>
    );
  if (task.assignmentHref)
    return (
      <Link className={actionClass} href={task.assignmentHref}>
        Open assignment
      </Link>
    );
  const labels = {
    lesson: 'Start lesson',
    drill: 'Start drill',
    practice_set: 'Start practice',
    review: 'Start review',
    full_test: 'Start test',
    vocab: 'Start vocab',
    flashcards: 'Start flashcards',
  };
  return (
    <form action={startPlanTask}>
      <input type="hidden" name="task_id" value={task.id} />
      <PendingButton className={actionClass}>
        {early ? 'Start early' : labels[task.taskType]}
      </PendingButton>
    </form>
  );
}

export function TaskSource({ task }: { task: DashboardTask }) {
  return (
    <>
      {task.byline}
      {!task.outsidePlan && (
        <>
          {task.byline ? ' · ' : ''}Study Plan · Week {task.weekIndex + 1}
        </>
      )}
    </>
  );
}

export function MarkDone({ task, primary = false }: { task: DashboardTask; primary?: boolean }) {
  if (task.assignmentHref || !MANUAL_COMPLETE_TYPES.includes(task.taskType)) return null;
  return (
    <form action={markTaskDone}>
      <input type="hidden" name="task_id" value={task.id} />
      <PendingButton className={primary ? s.nextUpGhost : s.doneBtn} pendingLabel="Saving…">
        Mark done
      </PendingButton>
    </form>
  );
}

/** The button that gets a student into an assignment: straight back
 *  into a session they left, one step into a question set, or the page
 *  that launches a lesson or a test. */
export function AssignmentAction({
  assignment,
  primary = false,
}: {
  assignment: OpenAssignment;
  primary?: boolean;
}) {
  const className = primary ? s.nextUpPrimary : s.startBtn;
  // A row's button is short and names its assignment for screen
  // readers; the primary card's button says what it does in full.
  const rowLabel = (verb: string) => (primary ? undefined : `${verb} ${assignment.title}`);
  if (assignment.resumeHref) {
    return (
      <Link className={className} href={assignment.resumeHref} aria-label={rowLabel('Resume')}>
        {primary ? 'Resume assignment' : 'Resume'}
      </Link>
    );
  }
  const { start } = assignment;
  if (start.via === 'practice') {
    return (
      <StartAssignmentForm
        action={startAssignmentPractice}
        assignmentId={assignment.id}
        label={primary ? `${start.label} assignment` : start.label}
        buttonClassName={className}
        errorClassName={primary ? s.nextUpError : s.rowError}
        ariaLabel={rowLabel(start.label)}
      />
    );
  }
  return (
    <Link className={className} href={start.href} aria-label={rowLabel(start.label)}>
      {primary ? start.label : 'Open'}
    </Link>
  );
}

/** "From Dana · assigned Thu, Dec 3 · due Wed, Dec 9". A list row is
 *  `brief`: it keeps the due date and names the assigned date only when
 *  there is no due date. Dates are absolute: the page is rendered on a
 *  UTC clock, so "today" and "tomorrow" would be wrong for part of
 *  every evening. */
export function AssignmentSource({
  assignment,
  brief = false,
}: {
  assignment: OpenAssignment;
  brief?: boolean;
}) {
  return (
    <>
      {assignment.from}
      {assignment.assignedAt && !(brief && assignment.dueDate) && (
        <>
          {' · assigned '}
          <LocalDate iso={assignment.assignedAt} options={WEEKDAY} />
        </>
      )}
      {assignment.dueDate && (
        <>
          {' · due '}
          <time dateTime={assignment.dueDate}>{formatDate(assignment.dueDate, WEEKDAY)}</time>
        </>
      )}
    </>
  );
}

function AssignmentPrimary({ assignment, resuming }: { assignment: OpenAssignment; resuming: boolean }) {
  return (
    <>
      <p className={s.nextUpEyebrow}>{resuming ? 'Pick up where you left off' : 'Up next'}</p>
      <h2 className={s.nextUpTitle} id="dashboard-next-up">
        {assignment.title}
      </h2>
      <p className={s.nextUpMeta}>
        {resuming && assignment.resumeProgress && <>{assignment.resumeProgress} · </>}
        <AssignmentSource assignment={assignment} />
        {assignment.overdue && <span className={s.nextUpOverdue}>Overdue</span>}
      </p>
      {assignment.note && <p className={s.nextUpNote}>{assignment.note}</p>}
      <div className={s.nextUpActions}>
        <AssignmentAction assignment={assignment} primary />
        <Link className={s.nextUpGhost} href={assignment.assignmentHref}>
          Details
        </Link>
      </div>
    </>
  );
}

function PlanPrimary({
  task,
  ahead,
  today,
  caughtUpHeading,
}: {
  task: DashboardTask;
  ahead: boolean;
  today: string;
  caughtUpHeading: string;
}) {
  const date = task.scheduledDate && formatDate(task.scheduledDate);
  const why = !ahead && taskWhy(task);
  const resuming = !ahead && Boolean(task.resumeHref);
  return (
    <>
      <p className={s.nextUpEyebrow}>
        {ahead ? 'Today' : resuming ? 'Pick up where you left off' : 'Up next'}
      </p>
      <h2 className={s.nextUpTitle} id="dashboard-next-up">
        {ahead ? caughtUpHeading : taskTitle(task)}
      </h2>
      {ahead && (
        <p className={s.nextUpBody}>
          Next on your schedule · {date}
          <br />
          <strong>{taskTitle(task)}</strong>
        </p>
      )}
      <p className={s.nextUpMeta}>
        <TaskSource task={task} />
        {!ahead && date && (
          <>
            {' '}
            · {task.scheduledDate! < today ? 'Catch-up from' : 'Scheduled'} {date}
          </>
        )}
        {typeof task.payload.minutes === 'number' && <> · About {task.payload.minutes} min</>}
      </p>
      {why && <p className={s.nextUpBody}>{why}</p>}
      <div className={s.nextUpActions}>
        <TaskAction task={task} early={ahead} primary />
        {!ahead && <MarkDone task={task} primary />}
      </div>
    </>
  );
}

/** Nothing is waiting: say so in a way that fits the student, and
 *  offer the two things there are still to do. */
function CaughtUp({
  plan,
  tutored,
  tutorName,
  reviewDue,
  caughtUpHeading,
}: Pick<NextUpCardProps, 'plan' | 'tutored' | 'tutorName' | 'reviewDue'> & { caughtUpHeading: string }) {
  const selfStudy = !plan && !tutored;
  return (
    <>
      <p className={s.nextUpEyebrow}>Today</p>
      <h2 className={s.nextUpTitle} id="dashboard-next-up">
        {plan ? caughtUpHeading : tutored ? 'You’re all caught up' : 'What would you like to work on?'}
      </h2>
      {tutored && (
        <p className={s.nextUpBody}>Nothing new from {tutorName ?? 'your tutor'} yet.</p>
      )}
      {selfStudy && (
        <p className={s.nextUpBody}>
          Practice any topic you like, or set up a Study Plan and each day’s work will be waiting here.
        </p>
      )}
      <div className={s.nextUpActions}>
        {reviewDue > 0 ? (
          <>
            <Link className={s.nextUpPrimary} href="/review">
              Review {reviewDue} due
            </Link>
            <Link className={s.nextUpGhost} href="/practice/start">
              Practice questions
            </Link>
          </>
        ) : (
          <Link className={s.nextUpPrimary} href="/practice/start">
            Practice questions
          </Link>
        )}
        {selfStudy && (
          <Link className={s.nextUpGhost} href="/welcome">
            Set up a Study Plan
          </Link>
        )}
      </div>
    </>
  );
}

export function NextUpCard({
  firstName,
  primary,
  today,
  plan,
  tutored,
  tutorName,
  justFinished,
  reviewDue,
  testDate,
  streak,
}: NextUpCardProps) {
  const status = [countdownLabel(testDate, today), streakLabel(streak)].filter((x) => x !== null);
  const week = plan?.week ?? null;
  const weekDone = week && week.count > 0 && week.count === week.done + week.skipped;
  const caughtUpHeading = plan?.finished
    ? 'Study Plan complete'
    : weekDone
      ? `Week ${week.index + 1} ${week.skipped ? 'wrapped up' : 'complete'}`
      : 'You’re caught up for today';
  return (
    <section className={s.nextUp} aria-labelledby="dashboard-next-up" data-testid="dashboard-banner">
      <div className={s.nextUpMain}>
        {/* The page's h1 is the greeting, kept small: the card's title
            is what the student came for. */}
        <div className={s.greetingRow}>
          <h1 className={s.greeting}>{firstName ? `Welcome back, ${firstName}` : 'Welcome back'}</h1>
          {status.length > 0 && (
            <ul className={s.greetingStatus} aria-label="Test date and streak">
              {status.map((text) => <li key={text}>{text}</li>)}
            </ul>
          )}
        </div>
        {justFinished && (
          <p className={s.nextUpKudos}>
            Nice work on{' '}
            <Link className={s.nextUpKudosLink} href={justFinished.href}>
              {justFinished.title}
            </Link>
            . {justFinished.tutorName ?? 'Your tutor'} can see your results.
          </p>
        )}
        {primary?.kind === 'assignment' && (
          <AssignmentPrimary assignment={primary.assignment} resuming={primary.resuming} />
        )}
        {primary?.kind === 'plan' && (
          <PlanPrimary task={primary.task} ahead={primary.ahead} today={today} caughtUpHeading={caughtUpHeading} />
        )}
        {primary?.kind === 'test' && (
          <>
            <p className={s.nextUpEyebrow}>Pick up where you left off</p>
            <h2 className={s.nextUpTitle} id="dashboard-next-up">
              {primary.test.title}
            </h2>
            <p className={s.nextUpMeta}>
              {primary.test.label ?? 'Practice test'}
              {primary.test.startedAt && (
                <>
                  {' · started '}
                  <LocalDate iso={primary.test.startedAt} options={WEEKDAY} />
                </>
              )}
            </p>
            <div className={s.nextUpActions}>
              <Link className={s.nextUpPrimary} href={primary.test.href}>
                Resume test
              </Link>
            </div>
          </>
        )}
        {!primary && (
          <CaughtUp
            plan={plan}
            tutored={tutored}
            tutorName={tutorName}
            reviewDue={reviewDue}
            caughtUpHeading={caughtUpHeading}
          />
        )}
      </div>
      {plan && (
        <div className={s.nextUpSide}>
          <div className={s.weekBlock}>
            <div className={s.weekRow}>
              <strong>Your Study Plan</strong>
              <ActionLink href="/plan">Full plan</ActionLink>
            </div>
            {plan.context && <span className={s.weekMeta}>{plan.context}</span>}
            {week && (
              <>
                <div className={s.weekCount}>
                  {week.done} <span className={s.weekCountOf}>of {week.count} plan tasks completed this week{week.skipped > 0 && ` · ${week.skipped} skipped`}</span>
                </div>
                {week.count > 0 && (
                  <progress
                    className={s.planMeter}
                    aria-label="Weekly study plan progress"
                    max={week.count}
                    value={week.done}
                  />
                )}
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
