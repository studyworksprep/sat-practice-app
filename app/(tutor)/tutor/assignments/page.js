import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import { AssignmentTypeBadge } from '@/lib/ui/AssignmentTypeBadge';
import { ClipboardCheckIcon, InboxIcon } from '@/lib/ui/icons';
import { IconTile } from '@/lib/ui/IconTile';
import { formatShortDate, isPastDueDate } from '@/lib/formatters';
import { ArchiveButton } from './ArchiveButton';
import { AssignmentsToolbar } from './AssignmentsToolbar';
import { loadAssignmentList } from './load-assignment-list';
import { PageHeader } from '@/lib/ui/PageHeader';
import s from './AssignmentsList.module.css';
import { actTestAssignmentTitle, defaultActFormName } from '@/lib/practice/act-form-names';

export const dynamic = 'force-dynamic';

export default async function TutorAssignmentsPage({ searchParams }) {
  const sp = (await searchParams) ?? {};
  const activeQ      = typeof sp.q     === 'string' ? sp.q     : '';
  const activeSort   = typeof sp.sort  === 'string' ? sp.sort  : 'newest';
  const activePage   = Number(sp.page) || 1;
  const archivedQ    = typeof sp.aq    === 'string' ? sp.aq    : '';
  const archivedSort = typeof sp.asort === 'string' ? sp.asort : 'newest';
  const archivedPage = Number(sp.apage) || 1;

  const { user, profile, supabase } = await requireUser();

  if (profile.role === 'student' || profile.role === 'practice') {
    redirect('/dashboard');
  }
  if (!['teacher', 'manager', 'admin'].includes(profile.role)) {
    redirect('/');
  }

  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();
  const {
    activeView, archivedView, activeCount, archivedCount,
    totalAssignments, totalCompletions, overdueCount,
  } = await loadAssignmentList(supabase, user.id, {
    active: { q: activeQ, sort: activeSort, page: activePage },
    archived: { q: archivedQ, sort: archivedSort, page: archivedPage },
    nowMs,
  });

  return (
    <main className={s.container}>
      <PageHeader
        eyebrow="Assign · Assignments"
        title="Your assignments"
        description="Single-student assignments show that student's name and progress; group assignments roll up the cohort."
        actions={
          <>
            <Link href="/tutor/lesson-packs" className={s.secondaryBtn}>
              Lesson packs
            </Link>
            <Link href="/tutor/assignments/new" className={s.newBtn}>
              + New assignment
            </Link>
          </>
        }
      />

      <div className={s.statsStrip}>
        <StatTile
          label="Active assignments"
          value={activeCount}
          sub={
            archivedCount > 0
              ? `${archivedCount} archived`
              : 'Nothing archived'
          }
        />
        <StatTile
          label="Student assignments"
          value={totalAssignments}
          sub={
            totalAssignments === 0
              ? 'No active assignments yet'
              : `Across ${activeCount} active assignment${activeCount === 1 ? '' : 's'}`
          }
        />
        <StatTile
          label="Completed"
          value={totalCompletions}
          sub={
            totalAssignments === 0
              ? 'Waiting on first completion'
              : `${Math.round((totalCompletions / totalAssignments) * 100)}% of assigned`
          }
          tone="good"
        />
        <StatTile
          label="Overdue"
          value={overdueCount}
          sub={overdueCount === 0 ? 'Cohort is on schedule' : 'Past due, not yet finished'}
          tone={overdueCount > 0 ? 'warn' : 'neutral'}
        />
      </div>

      <section className={s.section} id="active-section">
        <div className={s.sectionHead}>
          <h2 className={s.sectionTitle}>
            <IconTile icon={InboxIcon} palette="navy" size="md" />
            Active
          </h2>
          <span className={s.sectionCount}>
            {activeCount} open
            {activeQ && ` · ${activeView.totalCount} match search`}
          </span>
        </div>
        {activeCount === 0 ? (
          <EmptyCard
            title="Nothing active right now."
            body="Click + New assignment to send your first one."
          />
        ) : (
          <>
            <AssignmentsToolbar
              qKey="q"
              sortKey="sort"
              pageKey="page"
              initialQ={activeQ}
              initialSort={activeSort}
              page={activeView.page}
              totalPages={activeView.totalPages}
              totalCount={activeView.totalCount}
              visibleCount={activeView.items.length}
              anchorId="active-section"
            />
            {activeView.items.length === 0 ? (
              <EmptyCard
                title="No matches."
                body="Try a different search term or clear the filter."
              />
            ) : (
              <ul className={s.cardList}>
                {activeView.items.map((a) => (
                  <li key={a.id} className={s.cardRow}>
                    <AssignmentRow row={a} nowMs={nowMs} />
                    <ArchiveButton assignmentId={a.id} archived={false} />
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      {archivedCount > 0 && (
        <section className={s.section} id="archived-section">
          <div className={s.sectionHead}>
            <h2 className={s.sectionTitle}>
              <IconTile icon={ClipboardCheckIcon} palette="slate" size="md" />
              Archived
            </h2>
            <span className={s.sectionCount}>
              {archivedCount} stored
              {archivedQ && ` · ${archivedView.totalCount} match search`}
            </span>
          </div>
          <AssignmentsToolbar
            qKey="aq"
            sortKey="asort"
            pageKey="apage"
            initialQ={archivedQ}
            initialSort={archivedSort}
            page={archivedView.page}
            totalPages={archivedView.totalPages}
            totalCount={archivedView.totalCount}
            visibleCount={archivedView.items.length}
            anchorId="archived-section"
          />
          {archivedView.items.length === 0 ? (
            <EmptyCard
              title="No matches."
              body="Try a different search term or clear the filter."
            />
          ) : (
            <ul className={s.cardList}>
              {archivedView.items.map((a) => (
                <li key={a.id} className={s.cardRow}>
                  <AssignmentRow row={a} nowMs={nowMs} archived />
                  <ArchiveButton assignmentId={a.id} archived />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  );
}

// ──────────────────────────────────────────────────────────────

function StatTile({ label, value, sub, tone = 'neutral' }) {
  return (
    <div className={`${s.statTile} ${s[`statTile_${tone}`] ?? ''}`}>
      <div className={s.statLabel}>{label}</div>
      <div className={s.statValue}>{value}</div>
      {sub && <div className={s.statSub}>{sub}</div>}
    </div>
  );
}

function EmptyCard({ title, body }) {
  return (
    <div className={s.emptyCard}>
      <div className={s.emptyTitle}>{title}</div>
      {body && <div className={s.emptyBody}>{body}</div>}
    </div>
  );
}

function AssignmentRow({ row, nowMs, archived = false }) {
  const title = (row.assignment_type === 'practice_test' && row.act_source_test
    ? actTestAssignmentTitle(row.act_source_test, row.title)
    : row.title)
    ?? (row.assignment_type === 'lesson' ? row.lesson?.title : null)
    ?? (row.assignment_type === 'practice_test' ? row.practice_test?.name : null)
    ?? (row.assignment_type === 'practice_test' && row.act_source_test
      ? defaultActFormName(row.act_source_test)
      : null)
    ?? 'Assignment';
  const subtitle = displaySubtitle(row);
  const isOverdue =
    !archived && row.due_date && isPastDueDate(row.due_date, nowMs)
    && row.completedCount < row.studentCount;
  const isSingle = row.studentCount === 1;
  const single = row.single;

  // Click target picks up the report when we have one: the session
  // report for practice types, the per-student lesson report (the
  // per-check table) for a finished lesson. Group rows and incomplete
  // single-student rows fall back to the detail page (which carries
  // the per-student progress + question set).
  let href = `/tutor/assignments/${row.id}`;
  if (isSingle && single?.completedAt) {
    if (single.reportSessionId) {
      href = `/tutor/sessions/${single.reportSessionId}`;
    } else if (row.assignment_type === 'lesson') {
      href = `/tutor/assignments/${row.id}/students/${single.studentId}`;
    }
  }

  // Progress percent: for single-student questions-type, base on
  // attempted-vs-total. For everything else, base on the cohort
  // completion ratio.
  let progressPct = null;
  let progressText = null;
  if (isSingle && single) {
    if ((row.assignment_type === 'questions' || row.assignment_type === 'lesson_pack') && single.total > 0) {
      progressPct = Math.round((single.done / single.total) * 100);
      const accuracyPct =
        single.done > 0 ? Math.round((single.correct / single.done) * 100) : null;
      progressText = single.completedAt
        ? `Completed · ${single.correct} of ${single.total} correct${
            accuracyPct != null ? ` · ${accuracyPct}%` : ''
          }`
        : single.done === 0
          ? `Not started · ${single.total} question${single.total === 1 ? '' : 's'}`
          : `${single.done} of ${single.total} attempted${
              accuracyPct != null ? ` · ${accuracyPct}% so far` : ''
            }`;
    } else {
      progressText = single.completedAt ? 'Completed' : 'Not started';
    }
  } else if (row.studentCount > 0) {
    progressPct = Math.round((row.completedCount / row.studentCount) * 100);
    progressText = `${row.completedCount} of ${row.studentCount} students completed · ${progressPct}%`;
  }

  return (
    <Link
      href={href}
      className={`${s.assignCard} ${archived ? s.assignCardArchived : ''}`}
    >
      <div className={s.assignTop}>
        <AssignmentTypeBadge type={row.assignment_type} />
        <div className={s.assignTitle}>{title}</div>
        {isSingle && single ? (
          <span className={s.assignStudent}>
            <span className={s.assignStudentDot} aria-hidden="true">·</span>
            {single.studentName}
          </span>
        ) : (
          row.studentCount > 1 && (
            <span className={s.assignGroupTag}>
              {row.studentCount} students
            </span>
          )
        )}
        {row.due_date && (
          <span className={isOverdue ? s.dueOverdue : s.dueOn}>
            {isOverdue ? 'Overdue' : 'Due'} · {formatShortDate(row.due_date)}
          </span>
        )}
      </div>
      {subtitle && <div className={s.assignSub}>{subtitle}</div>}
      {progressText && (
        <div className={s.assignFooter}>
          <span className={s.completionText}>{progressText}</span>
          {progressPct != null && (
            <div className={s.completionBar}>
              <div
                className={`${s.completionBarFill} ${
                  isSingle && single?.completedAt ? s.completionBarFillDone : ''
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
          )}
        </div>
      )}
    </Link>
  );
}

function displaySubtitle(row) {
  if (row.description) return row.description;
  if ((row.assignment_type === 'questions' || row.assignment_type === 'lesson_pack')) {
    const n = Array.isArray(row.question_ids) ? row.question_ids.length : 0;
    return n === 0 ? null : `${n} question${n === 1 ? '' : 's'}`;
  }
  return null;
}
