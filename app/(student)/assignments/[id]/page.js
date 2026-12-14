import { loadTimeAccommodation } from '@/lib/practice/time-accommodation';
import { satisfiesActAssignmentScope, actAssignmentScopeLabel } from '@/lib/practice/act-assignment-scope';
// Assignment detail (Server Component). Branches on assignment_type
// to render the appropriate UI. The product framing from the
// session handoff:
//
//   "The panel that says 'Assignments' on a student's dashboard
//    should feel consistent: that's where the assignment appears.
//    The panel just queries one table, identifies the type, and
//    renders whatever visual element belongs to that assignment type."
//
// Per-type rendering:
//
//   'questions'     — shows the question list with per-question done/
//                     correct state computed from attempts, plus a
//                     Start/Continue button that creates a session
//                     and redirects into /practice/s/<sid>/0.
//
//   'practice_test' — shows a launch link to the next-tree
//                     /practice/test/<testId> launch page, which
//                     handles attempt creation and routing into
//                     the runner. When filter_criteria.sections is
//                     'rw' or 'math' we append ?sections=<v>; the
//                     launch picker pre-fills from that but the
//                     student can still override. (Earlier revisions
//                     linked to the legacy /practice-test?test=<id>
//                     URL, retired with the v1 tree.)
//
//   'lesson'        — shows the lesson title + description. Lessons
//                     are not fully implemented yet; the row is
//                     included from day one so the teacher
//                     assignment-creation flow doesn't have to
//                     special-case its absence.

import { notFound, redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import { actAssignmentFilter, belongsToAssignment } from '@/lib/practice/assignment-attempt';
import { expandToAttemptIds } from '@/lib/practice/weak-queue';
import { formatDate, isPastDueDate, parseLocalOrIso } from '@/lib/formatters';
import { AssignmentTypeBadge } from '@/lib/ui/AssignmentTypeBadge';
import { BackLink } from '@/lib/ui/ActionLink';
import { IconTile } from '@/lib/ui/IconTile';
import { TintTile, TintTileRow, OfValue, accuracyPalette } from '@/lib/ui/TintTile';
import { AccuracyIcon, LayersIcon, ProgressIcon, QuestionBankIcon, ResourceIcon, TestIcon } from '@/lib/ui/icons';
import s from './StudentAssignment.module.css';
import { Button } from '@/lib/ui/Button';
import { sectionLabel } from '@/lib/practice/act-taxonomy';
import { startAssignmentActTest, startAssignmentPractice } from './actions';
import { StartAssignmentButton } from './AssignmentInteractive';
import { actTestAssignmentTitle, defaultActFormName } from '@/lib/practice/act-form-names';

export const dynamic = 'force-dynamic';

export default async function AssignmentDetailPage({ params }) {
  const resolvedParams = await params;
  const assignmentId = resolvedParams?.id;
  if (!assignmentId) notFound();

  const { user, profile, supabase } = await requireUser();
  if (profile.role === 'admin') redirect('/admin');
  if (profile.role === 'teacher' || profile.role === 'manager') redirect('/tutor/dashboard');
  if (profile.role === 'practice') redirect('/subscribe');

  // Parent row + the caller's junction row, in parallel. RLS on
  // assignments_v2 scopes the parent to rows the caller can see
  // (student via child, admin, or teacher via can_view). The
  // junction row narrows to "is the caller a student of this?",
  // which we need to require here — teachers/admins fall through
  // to notFound() because their view lives under /tutor/...
  const [parentRes, enrolledRes, latestSessionRes] = await Promise.all([
    supabase
      .from('assignments_v2')
      .select(`
        id,
        teacher_id,
        assignment_type,
        title,
        description,
        due_date,
        archived_at,
        deleted_at,
        created_at,
        question_ids,
        filter_criteria,
        lesson_id,
        practice_test_id,
        test_type,
        act_source_test,
        lesson:lessons (id, title, description),
        practice_test:practice_tests_v2 (id, code, name)
      `)
      .eq('id', assignmentId)
      .maybeSingle(),
    supabase
      .from('assignment_students_v2')
      .select('completed_at')
      .eq('assignment_id', assignmentId)
      .eq('student_id', user.id)
      .maybeSingle(),
    // Latest practice session this student has run for this
    // assignment, completed first so the Report link always
    // resolves to a finished session if one exists. Powers the
    // "View report" button when the student has already run the
    // set and the "Redo" path replaces "Start" but keeps the old
    // report reachable. The assignment_id match already pins the
    // bank (an ACT assignment's sessions are ACT sessions).
    supabase
      .from('practice_sessions')
      .select('id, status, created_at, filter_criteria')
      .eq('user_id', user.id)
      .eq('filter_criteria->>assignment_id', assignmentId)
      .order('status', { ascending: true })
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const assignment = parentRes.data;
  const enrolled = enrolledRes.data;
  const latestSession = latestSessionRes.data;

  if (!assignment || assignment.deleted_at) notFound();
  if (!enrolled) notFound();

  // Teacher name via profile_cards (students can't SELECT profiles
  // directly — the forward can_view policy is downward only).
  const { data: teacherCard } = await supabase
    .from('profile_cards')
    .select('first_name, last_name')
    .eq('id', assignment.teacher_id)
    .maybeSingle();
  assignment.teacher = teacherCard ?? null;

  // For 'questions' assignments, fetch taxonomy + the student's
  // attempt history for each question in parallel. Done here (not
  // in a sub-component) so the page matches the codebase convention
  // of fetching in the top-level async page function.
  //
  // We read per-question state from `attempts` directly rather than
  // `question_status` — the legacy RPC that maintains question_status
  // may not exist in every environment, and attempts is the
  // authoritative source. Client-side reduction picks the most
  // recent attempt per question for the ✓/✗ display.
  //
  // Count only answers linked to this assignment, after its issue date.

  let questionRows = null;
  // lesson_pack stores a materialized question_ids snapshot just
  // like a 'questions' assignment, so the data-loading and
  // rendering path is identical from here down.
  if (assignment.assignment_type === 'questions' || assignment.assignment_type === 'lesson_pack') {
    const questionIds = Array.isArray(assignment.question_ids) ? assignment.question_ids : [];
    if (questionIds.length > 0) {
      // ACT question sets (Phase 4B) read act_questions / act_attempts;
      // ACT has no legacy id era, so no expansion.
      const isAct = assignment.test_type === 'act';
      // Expand to include legacy v1 ids so attempts predating the
      // v2 copy still count toward this assignment's progress.
      const { allIds: attemptQuestionIds, v2ByLegacy } = isAct
        ? { allIds: questionIds, v2ByLegacy: new Map() }
        : await expandToAttemptIds(supabase, questionIds);
      const assignmentFloor = assignment.created_at ?? '1970-01-01T00:00:00Z';
      const simulatedSession = latestSession?.filter_criteria?.source === 'test_sim' ? latestSession.id : null;
      const attempts = supabase
        .from(isAct ? 'act_attempts' : 'attempts')
        .select('question_id, is_correct, created_at, source, context_type, context_id, practice_session_id')
        .eq('user_id', user.id)
        .in('question_id', attemptQuestionIds)
        .gte('created_at', assignmentFloor)
        .order('created_at', { ascending: false });
      const [qRes, aRes] = await Promise.all([
        isAct
          ? supabase
              .from('act_questions')
              .select('id, section, category, difficulty')
              .in('id', questionIds)
          : supabase
              .from('questions_v2')
              .select('id, domain_name, skill_name, difficulty')
              .in('id', questionIds),
        isAct ? attempts.or(actAssignmentFilter(assignment.id))
          : attempts.match({ context_type: 'assignment', context_id: assignment.id }),
      ]);
      const byId = new Map((qRes.data ?? []).map((q) => [q.id, q]));
      const latestByQ = new Map();
      for (const a of aRes.data ?? []) {
        if (!belongsToAssignment(a, assignment.id, isAct, simulatedSession)) continue;
        const key = v2ByLegacy.get(a.question_id) ?? a.question_id;
        if (!latestByQ.has(key)) latestByQ.set(key, a);
      }
      questionRows = questionIds.map((qid, i) => {
        const q = byId.get(qid) ?? { id: qid };
        const latest = latestByQ.get(qid) ?? null;
        return {
          ordinal: i + 1,
          question_id: qid,
          // ACT rows render section as the "domain" and category as
          // the "skill" so the list markup is shared.
          domain_name: isAct ? (q.section ? sectionLabel(q.section) : null) : (q.domain_name ?? null),
          skill_name: isAct ? (q.category ?? null) : (q.skill_name ?? null),
          difficulty: q.difficulty ?? null,
          is_done: latest != null,
          is_correct: latest?.is_correct ?? null,
        };
      });
    } else {
      questionRows = [];
    }
  }

  // ACT practice-test assignment (Phase 4B): the latest completed
  // attempt of the assigned form since the assignment was created
  // is the student's result for it.
  let actResultsHref = null;
  let defaultTimeMultiplier = 1;
  if (
    assignment.assignment_type === 'practice_test'
    && assignment.test_type === 'act'
    && assignment.act_source_test
  ) {
    defaultTimeMultiplier = await loadTimeAccommodation(supabase, user.id);
    const { data: actAttempts } = await supabase
      .from('act_practice_test_attempts')
      .select('id, sections, format')
      .eq('user_id', user.id)
      .eq('source_test', assignment.act_source_test)
      .eq('status', 'completed')
      .gte('started_at', assignment.created_at ?? '1970-01-01T00:00:00Z')
      .order('finished_at', { ascending: false });
    const actAttempt = actAttempts?.find(a => satisfiesActAssignmentScope(a.sections, a.format, assignment.filter_criteria?.sections));
    if (actAttempt?.id) actResultsHref = `/practice/test/act/attempt/${actAttempt.id}/results`;
  }

  const teacherName = assignment.teacher
    ? [assignment.teacher.first_name, assignment.teacher.last_name].filter(Boolean).join(' ')
    : null;
  const title = displayTitle(assignment);
  const isOverdue =
    assignment.due_date &&
    enrolled.completed_at == null &&
    isPastDueDate(assignment.due_date);

  const dueDays = assignment.due_date ? daysUntil(assignment.due_date) : null;
  const typeIcon = TYPE_ICON[assignment.assignment_type] ?? QuestionBankIcon;
  const typePalette = TYPE_PALETTE[assignment.assignment_type] ?? 'violet';

  return (
    <main className={s.container}>
      <BackLink href="/assignments">All assignments</BackLink>

      <header className={s.hero}>
        <IconTile icon={typeIcon} palette={typePalette} size="lg" />
        <div className={s.heroText}>
          <div className={s.eyebrow}>{teacherName ? `Assigned by ${teacherName}` : 'Assignment'}</div>
          <h1 className={s.h1}>{title}</h1>
          <div className={s.metaRow}>
            <AssignmentTypeBadge type={assignment.assignment_type} />
            {assignment.due_date && (
              <span className={`${s.duePill} ${enrolled.completed_at ? s.dueDone : isOverdue ? s.dueLate : dueDays != null && dueDays <= 2 ? s.dueSoon : ''}`}>
                {isOverdue ? 'Overdue' : 'Due'} {formatDate(assignment.due_date)}
                {!enrolled.completed_at && dueDays != null && <span className={s.dueWhen}> · {relativeDays(dueDays)}</span>}
              </span>
            )}
            {enrolled.completed_at && (
              <span className={s.donePill}>✓ Completed {formatDate(enrolled.completed_at)}</span>
            )}
          </div>
          {assignment.description && <p className={s.note}>{assignment.description}</p>}
        </div>
      </header>

      {(assignment.assignment_type === 'questions'
        || assignment.assignment_type === 'lesson_pack') && (
        <QuestionsView
          assignment={assignment}
          rows={questionRows ?? []}
          completed={enrolled.completed_at != null}
          latestSessionId={latestSession?.id ?? null}
          testType={assignment.test_type === 'act' ? 'act' : 'sat'}
        />
      )}
      {assignment.assignment_type === 'practice_test' && (
        <PracticeTestView assignment={assignment} actResultsHref={actResultsHref} defaultTimeMultiplier={defaultTimeMultiplier} />
      )}
      {assignment.assignment_type === 'lesson' && (
        <LessonView assignment={assignment} completed={Boolean(enrolled.completed_at)} />
      )}
    </main>
  );
}

const TYPE_ICON = {
  questions: QuestionBankIcon,
  lesson_pack: LayersIcon,
  lesson: ResourceIcon,
  practice_test: TestIcon,
};
const TYPE_PALETTE = { questions: 'violet', lesson_pack: 'success', lesson: 'success', practice_test: 'amber' };

function daysUntil(dateStr) {
  const due = parseLocalOrIso(dateStr);
  const now = new Date();
  const dueDay = Date.UTC(due.getFullYear(), due.getMonth(), due.getDate());
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((dueDay - today) / 86_400_000);
}

function relativeDays(days) {
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days > 1) return `in ${days} days`;
  if (days === -1) return '1 day ago';
  return `${-days} days ago`;
}

function QuestionsView({ assignment, rows, completed, latestSessionId, testType = 'sat' }) {
  if (rows.length === 0) {
    return <p className={s.empty}>This assignment has no questions.</p>;
  }

  const doneCount = rows.filter((r) => r.is_done).length;
  const correctCount = rows.filter((r) => r.is_done && r.is_correct).length;
  const total = rows.length;
  const accuracyPct = doneCount > 0 ? Math.round((correctCount / doneCount) * 100) : null;

  // Once the assignment has been submitted at least once, the
  // primary CTA flips to "View report" and "Redo" sits next to
  // it. Before then, "Start" / "Continue (N left)" are the only
  // affordances. The Start action is never disabled — re-doing
  // is allowed, and submitPracticeSession will refresh the
  // completion timestamp on each submit.
  const startLabel =
    completed
      ? 'Redo'
      : doneCount > 0
        ? `Continue (${total - doneCount} left)`
        : 'Start';

  return (
    <>
      <TintTileRow>
        <TintTile
          icon={ProgressIcon}
          palette={completed ? 'success' : 'navy'}
          label="Progress"
          value={<OfValue value={doneCount} of={total} />}
          meter={Math.round((doneCount / total) * 100)}
          sub={completed ? 'Submitted' : doneCount === 0 ? 'Not started yet' : `${total - doneCount} to go`}
        />
        <TintTile
          icon={AccuracyIcon}
          palette={accuracyPalette(accuracyPct)}
          label="Accuracy"
          value={accuracyPct == null ? '—' : `${accuracyPct}%`}
          sub={accuracyPct == null ? 'Answer a question to see it' : `${correctCount} of ${doneCount} correct`}
          emphasis={accuracyPct != null}
        />
      </TintTileRow>

      <div className={s.actions}>
        <StartAssignmentButton
          assignmentId={assignment.id}
          label={startLabel}
          disabled={false}
          startAction={startAssignmentPractice}
        />
        {completed && latestSessionId && (
          <Button href={`/practice/review/${latestSessionId}`} variant="secondary">
            View report
          </Button>
        )}
      </div>

      <section className={s.card}>
        <h2 className={s.cardTitle}>
          <IconTile icon={QuestionBankIcon} palette="violet" size="md" />
          Questions
          <span className={s.count}>{total}</span>
        </h2>
        <ol className={s.qList}>
          {rows.map((r) => {
            const tone = r.is_done ? (r.is_correct ? s.qCorrect : s.qWrong) : '';
            return (
              <li key={r.question_id} className={`${s.qRow} ${tone}`}>
                <span className={s.qMark}>
                  {r.is_done ? (r.is_correct ? '✓' : '✗') : r.ordinal}
                </span>
                <div className={s.qInfo}>
                  <span className={s.qDomain}>{r.domain_name ?? 'Question'}</span>
                  {r.skill_name && <span className={s.qSkill}>{r.skill_name}</span>}
                </div>
                {r.difficulty != null && (
                  <span className={s.qDiff} style={{ background: difficultyColor(r.difficulty, testType) }}>
                    {difficultyLabel(r.difficulty, testType)}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </section>
    </>
  );
}

function PracticeTestView({ assignment, actResultsHref = null, defaultTimeMultiplier = 1 }) {
  // ACT (Phase 4B): the form runs through the ACT test mode — one
  // attempt per form, sections timed one at a time with the format's
  // official limits. Start creates the attempt; results link to the
  // latest completed attempt of the form since the assignment.
  if (assignment.test_type === 'act') {
    return (
      <section className={`${s.card} ${s.launchCard}`}>
        <h2 className={s.cardTitle}>
          <IconTile icon={TestIcon} palette="amber" size="md" />
          {assignment.act_source_test ? actTestAssignmentTitle(assignment.act_source_test, assignment.title) : assignment.title ?? 'ACT practice test'}
        </h2>
        <p className={s.cardHint}>
          ACT practice test · {actAssignmentScopeLabel(assignment.filter_criteria?.sections)} · official time limits.
        </p>
        <div className={s.actions}>
          <StartAssignmentButton
            assignmentId={assignment.id}
            label={actResultsHref ? 'Take it again' : 'Start practice test'}
            disabled={false}
            defaultTimeMultiplier={defaultTimeMultiplier}
            startAction={startAssignmentActTest}
          />
          {actResultsHref && (
            <Button href={actResultsHref} variant="secondary">View results</Button>
          )}
        </div>
      </section>
    );
  }

  const pt = assignment.practice_test;
  const sections = assignment.filter_criteria?.sections;
  // Propagate the assignment's section preference to the launch
  // page as ?sections=rw|math. The picker on the launch screen
  // pre-fills from this but allows the student to override.
  const launchHref = sections && sections !== 'both'
    ? `/practice/test/${assignment.practice_test_id}?sections=${sections}`
    : `/practice/test/${assignment.practice_test_id}`;

  return (
    <section className={`${s.card} ${s.launchCard}`}>
      <h2 className={s.cardTitle}>
        <IconTile icon={TestIcon} palette="amber" size="md" />
        {pt?.name ?? 'Practice Test'}
      </h2>
      <p className={s.cardHint}>
        {[pt?.code ? `Code ${pt.code}` : null, sections && sections !== 'both' ? `${sections.toUpperCase()} section only` : 'Full test'].filter(Boolean).join(' · ')}
      </p>
      <div className={s.actions}>
        <Button href={launchHref}>Launch practice test</Button>
      </div>
    </section>
  );
}

function LessonView({ assignment, completed }) {
  const lesson = assignment.lesson;
  return (
    <section className={`${s.card} ${s.launchCard} ${s.lessonCard}`}>
      <h2 className={s.cardTitle}>
        <IconTile icon={ResourceIcon} palette="success" size="md" />
        {lesson?.title ?? 'Lesson'}
      </h2>
      {lesson?.description && <p className={s.cardHint}>{lesson.description}</p>}
      {assignment.lesson_id && (
        <div className={s.actions}>
          <Button href={`/learn/${assignment.lesson_id}`}>
            {completed ? 'Open lesson again' : 'Open lesson'}
          </Button>
          {completed && (
            <Button href={`/learn/${assignment.lesson_id}/report`} variant="secondary">View report</Button>
          )}
        </div>
      )}
    </section>
  );
}

function displayTitle(a) {
  if (a.assignment_type === 'practice_test' && a.act_source_test) {
    return actTestAssignmentTitle(a.act_source_test, a.title);
  }
  if (a.title) return a.title;
  if (a.assignment_type === 'lesson') return a.lesson?.title ?? 'Lesson';
  if (a.assignment_type === 'practice_test') {
    return a.practice_test?.name
      ?? (a.act_source_test ? defaultActFormName(a.act_source_test) : 'Practice Test');
  }
  return 'Assignment';
}

// SAT difficulty is 1–3; ACT is 1–5 (1–2 easy, 3 medium, 4–5 hard).
function difficultyLabel(d, testType = 'sat') {
  if (testType === 'act') return Number.isInteger(d) ? `Level ${d}` : '?';
  return { 1: 'Easy', 2: 'Medium', 3: 'Hard' }[d] ?? '?';
}

function difficultyColor(d, testType = 'sat') {
  if (testType === 'act') {
    if (d <= 2) return 'var(--color-emerald-600)';
    if (d === 3) return 'var(--color-amber-500)';
    return 'var(--color-red-500)';
  }
  return { 1: 'var(--color-emerald-500)', 2: 'var(--color-amber-500)', 3: 'var(--color-red-500)' }[d] ?? 'var(--color-gray-400)';
}
