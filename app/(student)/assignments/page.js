// Student assignments hub. See docs/architecture-plan.md §3.4.
//
// Two sections (pending up top, completed below) with a stats strip
// above both — completion rate + overall accuracy + week's activity.
// Only the most recent completed assignments get full tiles; the rest
// fold into a collapsed, month-grouped list so a long history doesn't
// bury the page.
//
// For completed questions-type assignments, the tile carries an
// accuracy breakdown by difficulty (Easy / Medium / Hard) computed
// from attempts the student made on the assignment's question_ids.
// Clicking a completed tile goes to that assignment's report — the
// existing session-review page, which detects the assignment via
// session.filter_criteria.assignment_id and re-frames itself as an
// Assignment Report.
//
// Server-rendered end-to-end: one data pass in loadAssignmentsData,
// all downstream shapes are flat view-models.

import { ToneTile } from '@/lib/ui/TintTile';
import { AccuracyIcon, CalendarIcon, ClipboardCheckIcon, CorrectIcon, InboxIcon, StreakIcon } from '@/lib/ui/icons';
import { IconTile } from '@/lib/ui/IconTile';
import { ArrowIcon } from '@/lib/ui/ActionLink';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { requireUser } from '@/lib/api/auth';
import { PageHeader } from '@/lib/ui/PageHeader';
import { AssignmentTypeBadge } from '@/lib/ui/AssignmentTypeBadge';
import { belongsToAssignment } from '@/lib/practice/assignment-attempt';
import { expandToAttemptIds } from '@/lib/practice/weak-queue';
import { loadResumableAssignments } from '@/lib/practice/assignment-resume';
import { formatDate, isPastDueDate } from '@/lib/formatters';
import s from './AssignmentsPage.module.css';
import { actTestAssignmentTitle, defaultActFormName } from '@/lib/practice/act-form-names';

export const dynamic = 'force-dynamic';

// Completed assignments shown as full tiles; older ones fold into
// the compact "earlier" list.
const RECENT_COMPLETED = 3;

export default async function StudentAssignmentsPage() {
  const { user, profile, supabase } = await requireUser();

  if (profile.role === 'admin') redirect('/admin');
  if (profile.role === 'teacher' || profile.role === 'manager') redirect('/tutor/dashboard');
  if (profile.role === 'practice') redirect('/subscribe');

  if (profile.testMode === 'self') redirect('/dashboard');

  const { pending, completed, stats } = await loadAssignmentsData(supabase, user.id);

  return (
    <main className={s.container}>
      <PageHeader
        eyebrow="Practice"
        title="Your assignments"
        description="Everything your tutor has assigned you. Pending work at the top, your latest finished work below, and older work tucked away at the bottom."
      />

      <StatsStrip stats={stats} />

      <section className={s.section}>
        <div className={s.sectionHead}>
          <h2 className={s.sectionTitle}><IconTile icon={InboxIcon} palette="navy" size="md" />Pending</h2>
          <span className={s.sectionCount}>
            {pending.length} open
          </span>
        </div>
        {pending.length === 0 ? (
          <EmptyCard
            title="Nothing pending — nice work."
            body="Your tutor may add more; come back later."
          />
        ) : (
          <ul className={s.cardList}>
            {pending.map((row) => (
              <li key={row.id}>
                <PendingCard row={row} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={s.section}>
        <div className={s.sectionHead}>
          <h2 className={s.sectionTitle}><IconTile icon={CorrectIcon} palette="success" size="md" />Completed</h2>
          <span className={s.sectionCount}>
            {completed.length} finished
          </span>
        </div>
        {completed.length === 0 ? (
          <EmptyCard
            title="No finished assignments yet."
            body="Finish one above and it'll show up here with your stats."
          />
        ) : (
          <>
            <ul className={s.completedGrid}>
              {completed.slice(0, RECENT_COMPLETED).map((row) => (
                <li key={row.id}>
                  <CompletedCard row={row} />
                </li>
              ))}
            </ul>
            {completed.length > RECENT_COMPLETED && (
              <EarlierCompleted rows={completed.slice(RECENT_COMPLETED)} />
            )}
          </>
        )}
      </section>
    </main>
  );
}

// ──────────────────────────────────────────────────────────────
// Stats strip.
// ──────────────────────────────────────────────────────────────

function StatsStrip({ stats }) {
  return (
    <div className={s.statsStrip}>
      <ToneTile icon={ClipboardCheckIcon}
        label="Completion rate"
        value={stats.completionRate == null
          ? '—'
          : `${Math.round(stats.completionRate * 100)}%`}
        sub={`${stats.completed} of ${stats.total} assigned`}
        tone="neutral"
      />
      <ToneTile icon={AccuracyIcon}
        label="Accuracy"
        value={stats.accuracy == null
          ? '—'
          : `${Math.round(stats.accuracy * 100)}%`}
        sub={stats.accuracy == null
          ? 'No answered questions yet'
          : `Across ${stats.attempted.toLocaleString()} attempts`}
        tone={toneFromPct(stats.accuracy)}
      />
      <ToneTile icon={StreakIcon}
        label="This week"
        value={stats.finishedThisWeek}
        sub={stats.finishedThisWeek === 0
          ? 'Pick one and knock it out'
          : encouragement(stats.finishedThisWeek)}
        tone={stats.finishedThisWeek >= 3 ? 'good' : 'neutral'}
      />
      <ToneTile icon={CalendarIcon}
        label="Overdue"
        value={stats.overdue}
        sub={stats.overdue === 0
          ? "You're caught up"
          : stats.overdue === 1
            ? '1 past its due date'
            : `${stats.overdue} past their due date`}
        tone={stats.overdue > 0 ? 'warn' : 'neutral'}
      />
    </div>
  );
}

function toneFromPct(pct) {
  if (pct == null) return 'neutral';
  if (pct >= 0.8) return 'good';
  if (pct >= 0.5) return 'ok';
  return 'warn';
}

function encouragement(n) {
  if (n >= 5) return 'On a roll this week!';
  if (n >= 3) return 'Keep it going!';
  return `Finished ${n} this week`;
}

// ──────────────────────────────────────────────────────────────
// Pending card — compact row with progress + due date.
// ──────────────────────────────────────────────────────────────

function PendingCard({ row }) {
  const title = displayTitle(row);
  const subtitle = displaySubtitle(row);
  const dueLabel = row.due_date ? formatDate(row.due_date) : null;
  const teacher = teacherName(row.teacher);
  const pct =
    isQuestionLikeRow(row) && row.total_count > 0 && !row.progressUnavailable
      ? row.done_count / row.total_count
      : null;

  return (
    <Link href={`/assignments/${row.id}`} className={`${s.pendingCard} ${row.isOverdue ? s.pendingLate : ''}`} data-type={row.assignment_type}>
      <div className={s.cardTop}>
        <AssignmentTypeBadge type={row.assignment_type} />
        <div className={s.cardTitle}>{title}</div>
        {dueLabel && (
          <span className={row.isOverdue ? s.dueOverdue : s.dueOn}>
            {row.isOverdue ? 'Overdue' : 'Due'} · {dueLabel}
          </span>
        )}
      </div>
      {subtitle && <div className={s.cardSub}>{subtitle}</div>}
      <div className={s.cardMetaRow}>
        {teacher && <span className={s.cardMeta}>Assigned by {teacher}</span>}
        {pct != null && (
          <span className={s.cardMeta}>
            {row.done_count} of {row.total_count} attempted
          </span>
        )}
      </div>
      {pct != null && (
        <div className={s.progress}>
          <div
            className={s.progressBar}
            style={{ width: `${Math.round(pct * 100)}%` }}
          />
        </div>
      )}
      <span className={s.startPill}>
        {row.resumable || (pct != null && row.done_count > 0) ? 'Continue' : pct == null ? 'Open' : 'Start'}
        <ArrowIcon />
      </span>
    </Link>
  );
}

// ──────────────────────────────────────────────────────────────
// Completed card — tile with accuracy-by-difficulty for
// questions-type, or a simple completion note for the other types.
// The click destination is the assignment report (review page with
// filter_criteria.assignment_id attached), if a session exists.
// Falls back to the assignment detail page otherwise.
// ──────────────────────────────────────────────────────────────

// lesson_pack carries the same question_ids shape as 'questions',
// so per-question progress + accuracy treat them the same.
function isQuestionLikeRow(row) {
  return row.assignment_type === 'questions' || row.assignment_type === 'lesson_pack';
}

function CompletedCard({ row }) {
  const title = displayTitle(row);
  const teacher = teacherName(row.teacher);
  const finishedLabel = row.student_completed_at
    ? formatDate(row.student_completed_at)
    : null;
  const { href, isReport } = completedLink(row);

  return (
    <Link href={href} className={s.completedCard}>
      <div className={s.completedTop}>
        <AssignmentTypeBadge type={row.assignment_type} />
        <span className={s.completedTag}>✓ Completed</span>
      </div>
      <div className={s.cardTitle}>{title}</div>
      <div className={s.completedMeta}>
        {teacher && <span>by {teacher}</span>}
        {finishedLabel && (
          <>
            {teacher && <span className={s.metaDot}>·</span>}
            <span>Finished {finishedLabel}</span>
          </>
        )}
      </div>
      {isQuestionLikeRow(row) && row.difficultyAccuracy && (
        <DifficultyBreakdown buckets={row.difficultyAccuracy} />
      )}
      {row.assignment_type === 'practice_test' && (
        <div className={s.completedNote}>Full-length practice test</div>
      )}
      {row.assignment_type === 'lesson' && (
        <div className={s.completedNote}>Lesson completed</div>
      )}
      <div className={s.completedFooter}>
        {isReport ? 'View report' : 'View assignment'}
        <ArrowIcon />
      </div>
    </Link>
  );
}

// ──────────────────────────────────────────────────────────────
// Earlier completed — collapsed by default, grouped by the month
// the student finished, one compact line per assignment. Native
// <details> so it stays a server component.
// ──────────────────────────────────────────────────────────────

function EarlierCompleted({ rows }) {
  const groups = [];
  for (const row of rows) {
    const label = row.student_completed_at ? monthLabel(row.student_completed_at) : 'Earlier';
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.rows.push(row);
    else groups.push({ label, rows: [row] });
  }
  return (
    <details className={s.earlier}>
      <summary className={s.earlierSummary}>
        Show {rows.length} earlier completed assignment{rows.length === 1 ? '' : 's'}
      </summary>
      <div className={s.earlierBody}>
        {groups.map((g) => (
          <div key={g.label} className={s.monthGroup}>
            <h3 className={s.monthLabel}>{g.label}</h3>
            <ul className={s.compactList}>
              {g.rows.map((row) => (
                <li key={row.id}>
                  <CompactCompletedRow row={row} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </details>
  );
}

function CompactCompletedRow({ row }) {
  const { href } = completedLink(row);
  const pct = overallAccuracy(row);
  return (
    <Link href={href} className={s.compactRow}>
      <AssignmentTypeBadge type={row.assignment_type} variant="compact" />
      <span className={s.compactTitle}>{displayTitle(row)}</span>
      {pct != null && (
        <span className={`${s.compactPct} ${pctTextClass(pct, s)}`}>{pct}%</span>
      )}
      {row.student_completed_at && (
        <span className={s.compactDate}>{formatDate(row.student_completed_at)}</span>
      )}
    </Link>
  );
}

function completedLink(row) {
  const lessonReport = row.assignment_type === 'lesson' && row.lesson_id ? `/learn/${row.lesson_id}/report` : null;
  if (row.reportSessionId) return { href: `/practice/review/${row.reportSessionId}`, isReport: true };
  if (lessonReport) return { href: lessonReport, isReport: true };
  return { href: `/assignments/${row.id}`, isReport: false };
}

function overallAccuracy(row) {
  if (!isQuestionLikeRow(row) || !row.difficultyAccuracy) return null;
  let correct = 0;
  let total = 0;
  for (const b of Object.values(row.difficultyAccuracy)) {
    correct += b.correct;
    total += b.total;
  }
  return total > 0 ? Math.round((correct / total) * 100) : null;
}

function pctTextClass(pct, styles) {
  if (pct >= 80) return styles.pctGood;
  if (pct >= 50) return styles.pctOk;
  return styles.pctBad;
}

function monthLabel(iso) {
  // Same clock as the per-row dates, so a row never sits under a
  // month its own date contradicts.
  return formatDate(iso, { month: 'long', year: 'numeric', day: undefined });
}

const DIFF_LABELS = { 1: 'Easy', 2: 'Medium', 3: 'Hard' };

function DifficultyBreakdown({ buckets }) {
  return (
    <div className={s.diffRow}>
      {[1, 2, 3].map((d) => {
        const b = buckets[d] ?? { correct: 0, total: 0 };
        const pct = b.total > 0 ? Math.round((b.correct / b.total) * 100) : null;
        return (
          <div key={d} className={s.diffTile}>
            <div className={s.diffLabel}>{DIFF_LABELS[d]}</div>
            <div className={s.diffValue}>
              {pct == null ? '—' : `${pct}%`}
            </div>
            <div className={s.diffSub}>
              {b.total === 0 ? 'none' : `${b.correct} / ${b.total}`}
            </div>
            <div className={s.diffBar}>
              <div
                className={`${s.diffBarFill} ${pctBarClass(pct, s)}`}
                style={{ width: `${pct ?? 0}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function pctBarClass(pct, styles) {
  if (pct == null) return '';
  if (pct >= 80) return styles.diffBarGood;
  if (pct >= 50) return styles.diffBarOk;
  return styles.diffBarBad;
}

// ──────────────────────────────────────────────────────────────

function EmptyCard({ title, body }) {
  return (
    <div className={s.emptyCard}>
      <div className={s.emptyTitle}>{title}</div>
      {body && <div className={s.emptyBody}>{body}</div>}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────
// Data loader.
// ──────────────────────────────────────────────────────────────

async function loadAssignmentsData(supabase, userId) {
  const { data: junctionRows } = await supabase
    .from('assignment_students_v2')
    .select(`
      completed_at,
      assignment:assignments_v2 (
        id,
        teacher_id,
        assignment_type,
        title,
        description,
        due_date,
        created_at,
        archived_at,
        deleted_at,
        question_ids,
        lesson_id,
        practice_test_id,
        test_type,
        act_source_test,
        filter_criteria,
        lesson:lessons (title),
        practice_test:practice_tests_v2 (name, code)
      )
    `)
    .eq('student_id', userId);

  const rows = (junctionRows ?? [])
    .map((r) => ({ ...r.assignment, student_completed_at: r.completed_at }))
    .filter((a) => a && a.id && !a.deleted_at && !a.archived_at);

  const teacherIds = Array.from(
    new Set(rows.map((r) => r.teacher_id).filter(Boolean)),
  );
  // lesson_pack materializes question_ids the same way 'questions'
  // does, so both go through the per-question aggregation below.
  const questionRows = rows.filter(
    (r) => r.assignment_type === 'questions' || r.assignment_type === 'lesson_pack',
  );
  // SAT and ACT question sets read different tables (Phase 4B); the
  // id spaces never collide, so the per-qid maps below can be shared.
  const idsOf = (list) => Array.from(new Set(
    list.flatMap((r) => (Array.isArray(r.question_ids) ? r.question_ids : [])),
  ));
  const allQuestionIds = idsOf(questionRows.filter((r) => r.test_type !== 'act'));
  const actQuestionIds = idsOf(questionRows.filter((r) => r.test_type === 'act'));
  const assignmentIds = rows.map((r) => r.id);

  // Expand the v2 question_ids to include any legacy v1 ids that
  // map to them — so a student's legacy-era attempts on these
  // questions count toward the assignment's progress / accuracy.
  const { allIds: attemptQuestionIds, v2ByLegacy } = await expandToAttemptIds(
    supabase,
    allQuestionIds,
  );

  // Parallel follow-up queries:
  //  (1) teacher cards,
  //  (2) attempts on every assignment question (to compute
  //      per-question first-attempt correctness + done counts),
  //  (3) question difficulty lookup (for the difficulty breakdown
  //      on completed tiles),
  //  (4) practice sessions that carry filter_criteria.assignment_id
  //      for any of this student's assignments (to resolve the
  //      "View report" link per completed tile).
  const [teachersRes, attemptsRes, questionsRes, sessionsRes, actAttemptsRes, actQuestionsRes, resumable] = await Promise.all([
    teacherIds.length
      ? supabase
          .from('profile_cards')
          .select('id, first_name, last_name')
          .in('id', teacherIds)
      : Promise.resolve({ data: [] }),
    attemptQuestionIds.length
      ? supabase
          .from('attempts')
          .select('question_id, is_correct, created_at, source, context_type, context_id')
          .eq('user_id', userId)
          .eq('context_type', 'assignment')
          .in('question_id', attemptQuestionIds)
          .order('created_at', { ascending: true })
      : Promise.resolve({ data: [] }),
    allQuestionIds.length
      ? supabase
          .from('questions_v2')
          .select('id, difficulty')
          .in('id', allQuestionIds)
      : Promise.resolve({ data: [] }),
    assignmentIds.length
      ? supabase
          .from('practice_sessions')
          // Per-assignment "View report" lookup. The assignment_id
          // match pins the bank, so SAT and ACT sessions both resolve.
          .select('id, created_at, filter_criteria, status')
          .eq('user_id', userId)
          .in(
            'filter_criteria->>assignment_id',
            assignmentIds,
          )
          .order('created_at', { ascending: false })
      : Promise.resolve({ data: [] }),
    // ACT question sets (Phase 4B): same two reads against the ACT
    // tables. ACT has no legacy id era, so no expansion.
    actQuestionIds.length
      ? supabase
          .from('act_attempts')
          .select('question_id, is_correct, created_at, source, context_type, context_id, practice_session_id')
          .eq('user_id', userId)
          .in('question_id', actQuestionIds)
          .order('created_at', { ascending: true })
      : Promise.resolve({ data: [] }),
    actQuestionIds.length
      ? supabase
          .from('act_questions')
          .select('id, difficulty')
          .in('id', actQuestionIds)
      : Promise.resolve({ data: [] }),
    loadResumableAssignments(supabase, userId, rows),
  ]);

  const teacherById = new Map((teachersRes.data ?? []).map((t) => [t.id, t]));
  const difficultyById = new Map(
    [...(questionsRes.data ?? []), ...(actQuestionsRes.data ?? [])].map((q) => [q.id, q.difficulty]),
  );

  // Bucket attempts by qid (re-keying any legacy v1 ids to the v2
  // id they map to). Each bucket stays in chronological order
  // because the attempts query is `.order('created_at', asc)`. We
  // keep every attempt — not just the first — because the
  // per-assignment loop below applies a per-row created_at floor
  // and picks the first attempt at-or-after that floor. Counting
  // every all-time attempt as "done" would credit attempts from
  // before the assignment existed (the bug this scoping fixes;
  // matches the floor the detail page already uses, e3115ef).
  const attemptsByQid = new Map();
  for (const [bank, result] of [['sat', attemptsRes], ['act', actAttemptsRes]]) {
    for (const a of result.data ?? []) {
      const qid = bank === 'sat' ? v2ByLegacy.get(a.question_id) ?? a.question_id : a.question_id;
      const key = `${bank}:${qid}`;
      if (!attemptsByQid.has(key)) attemptsByQid.set(key, []);
      attemptsByQid.get(key).push(a);
    }
  }

  // Latest session per assignment (sessions are ordered desc, so
  // the first one we see for an assignment_id is the latest).
  const latestSessionByAssignment = new Map();
  for (const sess of sessionsRes.data ?? []) {
    const aid = sess.filter_criteria?.assignment_id;
    if (!aid) continue;
    if (!latestSessionByAssignment.has(aid)) {
      latestSessionByAssignment.set(aid, sess);
    }
  }

  // Enrich each row with derived fields and the difficulty
  // breakdown (questions-type only). We compute "done_count"
  // consistently as "questions with at least one attempt".
  // `now` is captured once here so downstream components are
  // pure w.r.t. time (React 19 / compiler).
  const now = Date.now();
  let totalAttempted = 0;
  let totalCorrect = 0;

  for (const r of rows) {
    r.isOverdue = Boolean(
      r.due_date && !r.student_completed_at && isPastDueDate(r.due_date, now),
    );
    r.teacher = teacherById.get(r.teacher_id) ?? null;

    const session = latestSessionByAssignment.get(r.id);
    r.resumable = resumable.has(r.id) || session?.status === 'in_progress';
    r.progressUnavailable = Boolean(sessionsRes.error || (r.test_type === 'act' ? actAttemptsRes.error : attemptsRes.error));
    const simulated = session?.filter_criteria?.source === 'test_sim';
    if (r.assignment_type === 'questions' || r.assignment_type === 'lesson_pack') {
      const qs = Array.isArray(r.question_ids) ? r.question_ids : [];
      r.total_count = qs.length;

      // Per-assignment floor: an attempt counts only if it landed
      // at-or-after the assignment was created. Same rule the
      // detail page uses (e3115ef). Without this floor, prior
      // history on the same question_id would credit progress
      // toward an assignment that didn't exist yet.
      const floor = r.created_at ? Date.parse(r.created_at) : 0;
      let done = 0;
      const buckets = { 1: { correct: 0, total: 0 }, 2: { correct: 0, total: 0 }, 3: { correct: 0, total: 0 } };
      for (const qid of qs) {
        const attempts = attemptsByQid.get(`${r.test_type ?? 'sat'}:${qid}`);
        if (!attempts) continue;
        const attempt = attempts.find((x) => {
          if (Date.parse(x.created_at) < floor) return false;
          return belongsToAssignment(x, r.id, r.test_type === 'act', simulated ? session.id : null);
        });
        if (!attempt) continue;
        done += 1;
        const d = difficultyById.get(qid);
        const key = d === 1 || d === 2 || d === 3 ? d : 3;  // treat 4/5 as Hard
        buckets[key].total += 1;
        if (attempt.is_correct) buckets[key].correct += 1;
        totalAttempted += 1;
        if (attempt.is_correct) totalCorrect += 1;
      }
      r.done_count = done;
      r.difficultyAccuracy = buckets;
    }

    r.reportSessionId = session?.id ?? null;
  }

  // Split into pending / completed and sort.
  const pending = rows.filter((r) => !r.student_completed_at);
  const completed = rows.filter((r) => r.student_completed_at);

  pending.sort((a, b) => {
    // Newest first — most recently assigned at the top. Matches the
    // dashboard's Pending Assignments panel so a student clicking
    // "See all" lands on the same order they were just looking at.
    const ac = a.created_at ? Date.parse(a.created_at) : 0;
    const bc = b.created_at ? Date.parse(b.created_at) : 0;
    return bc - ac;
  });
  completed.sort((a, b) => {
    const at = Date.parse(a.student_completed_at ?? 0);
    const bt = Date.parse(b.student_completed_at ?? 0);
    return bt - at;  // most recently finished first
  });

  // Stats strip. Reuses the single `now` snapshot captured above.
  const oneWeekAgo = now - 7 * 24 * 60 * 60 * 1000;
  const overdue = pending.filter((r) => r.isOverdue).length;
  const finishedThisWeek = completed.filter(
    (r) =>
      r.student_completed_at &&
      Date.parse(r.student_completed_at) >= oneWeekAgo,
  ).length;

  const stats = {
    total: rows.length,
    completed: completed.length,
    pending: pending.length,
    overdue,
    finishedThisWeek,
    completionRate: rows.length > 0 ? completed.length / rows.length : null,
    attempted: totalAttempted,
    accuracy: totalAttempted > 0 ? totalCorrect / totalAttempted : null,
  };

  return { pending, completed, stats };
}

// ──────────────────────────────────────────────────────────────
// Display helpers.
// ──────────────────────────────────────────────────────────────

function displayTitle(row) {
  if (row.assignment_type === 'practice_test' && row.act_source_test) {
    return actTestAssignmentTitle(row.act_source_test, row.title);
  }
  if (row.title) return row.title;
  if (row.assignment_type === 'lesson') return row.lesson?.title ?? 'Lesson';
  if (row.assignment_type === 'practice_test') {
    return row.practice_test?.name
      ?? (row.act_source_test ? defaultActFormName(row.act_source_test) : 'Practice Test');
  }
  return 'Assignment';
}

function displaySubtitle(row) {
  if (row.description) return row.description;
  if (row.assignment_type === 'questions' || row.assignment_type === 'lesson_pack') {
    const n = Array.isArray(row.question_ids) ? row.question_ids.length : 0;
    return n === 0 ? null : `${n} question${n === 1 ? '' : 's'}`;
  }
  if (row.assignment_type === 'practice_test') {
    if (row.test_type === 'act') return 'ACT · timed, section by section';
    const sections = row.filter_criteria?.sections;
    if (sections && sections !== 'both') return `${sections.toUpperCase()} only`;
    return null;
  }
  return null;
}

function teacherName(teacher) {
  if (!teacher) return null;
  return [teacher.first_name, teacher.last_name].filter(Boolean).join(' ') || null;
}
