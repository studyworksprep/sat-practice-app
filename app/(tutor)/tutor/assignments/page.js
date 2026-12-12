import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import { AssignmentTypeBadge } from '@/lib/ui/AssignmentTypeBadge';
import { ArrowIcon } from '@/lib/ui/ActionLink';
import { ClipboardCheckIcon, CorrectIcon, InboxIcon, LayersIcon, RosterIcon } from '@/lib/ui/icons';
import { IconTile } from '@/lib/ui/IconTile';
import { StudentAvatar } from '@/lib/ui/StudentAvatar';
import { formatShortDate } from '@/lib/formatters';
import { AssignmentsToolbar, Pager } from './AssignmentsToolbar';
import { AssignmentListShell, RowControls } from './ListControls';
import { assignmentArchiveCopy } from './helpers';
import { loadAssignmentList } from './load-assignment-list';
import { PageHeader } from '@/lib/ui/PageHeader';
import s from './AssignmentsList.module.css';
import { actTestAssignmentTitle, defaultActFormName } from '@/lib/practice/act-form-names';

export const dynamic = 'force-dynamic';

const sections = {
  active: { label: 'Active', prefix: '', description: 'Work still awaiting review with one or more students, plus reviewed work a student never finished. Archiving hides the assignment for everyone it was assigned to.' },
  reviewed: { label: 'Reviewed', prefix: 'r', description: 'Finished and marked reviewed for every assigned student. Students can still find the work on their Assignments page.' },
  archived: { label: 'Archived', prefix: 'a', description: 'Hidden from student assignment lists. Restore an assignment to show it again.' },
};

export default async function TutorAssignmentsPage({ searchParams }) {
  const sp = (await searchParams) ?? {};
  // Older bookmarks to the archived search and its pages used only the a-prefixed keys.
  const section = typeof sp.section === 'string' && Object.hasOwn(sections, sp.section)
    ? sp.section
    : sp.aq || sp.asort || sp.apage ? 'archived' : 'active';
  const { label, prefix, description } = sections[section];
  const qKey = prefix + 'q';
  const sortKey = prefix + 'sort';
  const pageKey = prefix + 'page';
  const q = typeof sp[qKey] === 'string' ? sp[qKey] : '';
  const sort = typeof sp[sortKey] === 'string' ? sp[sortKey] : 'newest';
  const page = Number(sp[pageKey]) || 1;
  const params = new URLSearchParams(Object.entries(sp).filter(([, value]) => typeof value === 'string'));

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
    view, counts, totalAssignments, totalCompletions, overdueCount,
  } = await loadAssignmentList(supabase, user.id, { section, q, sort, page, nowMs });

  return (
    <main className={s.container}>
      <PageHeader
        eyebrow="Assign · Assignments"
        title="Your assignments"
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
          icon={InboxIcon}
          palette="navy"
          label="Active assignments"
          value={counts.active}
          sub="Awaiting tutor review"
        />
        <StatTile
          icon={RosterIcon}
          palette="violet"
          label="Student assignments"
          value={totalAssignments}
          sub={
            totalAssignments === 0
              ? 'No active assignments'
              : `Across ${counts.active} active assignment${counts.active === 1 ? '' : 's'}`
          }
        />
        <StatTile
          icon={CorrectIcon}
          palette="success"
          label="Completed"
          value={totalCompletions}
          meter={totalAssignments > 0 ? Math.round((totalCompletions / totalAssignments) * 100) : null}
          sub={
            totalAssignments === 0
              ? 'No active student assignments'
              : `${Math.round((totalCompletions / totalAssignments) * 100)}% of active student assignments`
          }
        />
        <StatTile
          icon={ClipboardCheckIcon}
          palette={overdueCount > 0 ? 'danger' : 'slate'}
          label="Overdue"
          value={overdueCount}
          alert={overdueCount > 0}
          sub={overdueCount === 0 ? 'Cohort is on schedule' : 'Unfinished work past its due date'}
          href={overdueCount > 0 ? '/tutor/assignments?section=active&sort=due-soonest' : null}
          action="Due soonest"
        />
      </div>

      <nav className={s.sectionNav} aria-label="Assignment lists">
        {Object.entries(sections).map(([key, item]) => {
          const target = new URLSearchParams(params);
          target.set('section', key);
          return (
            <Link key={key} href={`/tutor/assignments?${target}`} prefetch={false} scroll={false}
              aria-current={section === key ? 'page' : undefined}>
              {item.label} <span className={s.navCount}>{counts[key]}</span>
            </Link>
          );
        })}
      </nav>
      <section className={s.section} id={`${section}-section`}>
        <div className={s.sectionHead}>
          <h2 className={s.sectionTitle}>
            <IconTile
              icon={section === 'active' ? InboxIcon : section === 'reviewed' ? CorrectIcon : LayersIcon}
              palette={section === 'active' ? 'navy' : section === 'reviewed' ? 'success' : 'slate'}
              size="md"
            />
            {label}
          </h2>
        </div>
        <p className={s.sectionDescription}>{description}</p>
        {counts[section] === 0 ? (
          <EmptyCard title={`No ${label.toLowerCase()} assignments.`} />
        ) : (
          <AssignmentListShell key={section} section={section} page={view.page} pageIds={view.items.map((a) => a.id)}>
            <AssignmentsToolbar
              section={section}
              qKey={qKey}
              sortKey={sortKey}
              pageKey={pageKey}
              initialQ={q}
              initialSort={sort}
              page={view.page}
              totalPages={view.totalPages}
              totalCount={view.totalCount}
              visibleCount={view.items.length}
            />
            {view.items.length === 0 ? (
              <EmptyCard title="No matches." body="Try a different student name or clear the search." />
            ) : (
              <ul className={s.cardList}>
                {view.items.map((a) => (
                  <li key={a.id} className={s.cardRow}>
                    <AssignmentRow row={a} archived={section === 'archived'} />
                    <RowControls
                      assignmentId={a.id}
                      studentCount={a.studentCount}
                      completedCount={a.completedCount}
                      studentId={a.single?.studentId}
                      reviewedCount={a.reviewedCount}
                      title={a.title ?? 'assignment'}
                    />
                  </li>
                ))}
              </ul>
            )}
            {view.items.length > 0 && (
              <Pager
                section={section}
                pageKey={pageKey}
                page={view.page}
                totalPages={view.totalPages}
                totalCount={view.totalCount}
                visibleCount={view.items.length}
              />
            )}
          </AssignmentListShell>
        )}
      </section>
    </main>
  );
}

// ──────────────────────────────────────────────────────────────

// Tinted tile with an icon, as on the tutor dashboard. With href the
// tile is a link and wears a small button naming where it goes.
function StatTile({ icon, palette, label, value, sub, alert = false, meter = null, href = null, action = null }) {
  const body = (
    <>
      <span className={s.statHead}>
        <IconTile icon={icon} palette={palette} size="sm" />
        <span className={s.statLabel}>{label}</span>
      </span>
      <span className={`${s.statValue} ${alert ? s.statValueAlert : ''}`}>{value}</span>
      {meter != null && (
        <span className={s.statMeter} aria-hidden="true">
          <span className={s.statMeterFill} style={{ width: `${meter}%` }} />
        </span>
      )}
      <span className={s.statFoot}>
        {sub && <span className={s.statSub}>{sub}</span>}
        {href && action && <span className={s.statGo}>{action}<ArrowIcon /></span>}
      </span>
    </>
  );
  const cls = `${s.statTile} ${s[`tint_${palette}`] ?? ''} ${href ? s.statTileLink : ''}`;
  return href
    ? <Link href={href} prefetch={false} className={cls}>{body}</Link>
    : <div className={cls}>{body}</div>;
}

function EmptyCard({ title, body }) {
  return (
    <div className={s.emptyCard}>
      <div className={s.emptyTitle}>{title}</div>
      {body && <div className={s.emptyBody}>{body}</div>}
    </div>
  );
}

function AssignmentRow({ row, archived }) {
  const archiveCopy = assignmentArchiveCopy(row.studentCount, archived);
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
  const isSingle = row.studentCount === 1;
  const single = row.single;

  // Keep the detail page for groups and copies without a matching report.
  const detailHref = `/tutor/assignments/${row.id}`;
  let href = detailHref;
  if (isSingle && single?.completedAt) {
    if (single.test?.reportHref) {
      href = single.test.reportHref;
    } else if (single.reportSessionId) {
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
      progressText = single.completedAt ? 'Completed'
        : single.test?.started ? 'In progress'
        : row.assignment_type === 'lesson' ? 'Pending' : 'Not started';
    }
  } else if (row.studentCount > 0) {
    progressPct = Math.round((row.completedCount / row.studentCount) * 100);
    progressText = `${row.completedCount} of ${row.studentCount} students completed · ${row.reviewedCount} reviewed`;
  }

  // Where the row stands, for the colored status and the row's button.
  const allDone = isSingle ? Boolean(single?.completedAt) : row.studentCount > 0 && row.completedCount === row.studentCount;
  const started = isSingle ? Boolean(single?.completedAt || single?.test?.started) || (single?.done ?? 0) > 0 : row.completedCount > 0;
  const state = allDone ? 'done' : started ? 'progress' : 'new';
  const actionLabel = isSingle && single?.completedAt
    ? (href === detailHref ? 'View details' : 'View report')
    : isSingle ? 'View progress' : 'Open';

  return (
    <Link
      href={href}
      className={`${s.assignCard} ${archived ? s.assignCardArchived : ''}`}
      data-type={row.assignment_type}
    >
      <div className={s.assignTop}>
        <AssignmentTypeBadge type={row.assignment_type} />
        <div className={s.assignTitle}>{title}</div>
      </div>
      <div className={s.assignMeta}>
        {isSingle && single ? (
          <span className={s.assignStudent}>
            <StudentAvatar id={single.studentId} name={single.studentName} size="sm" />
            {single.studentName}
          </span>
        ) : (
          row.studentCount > 1 && (
            <span className={s.assignGroupTag}>
              <RosterIcon size={14} aria-hidden="true" />
              {row.studentCount} students
            </span>
          )
        )}
        {row.due_date && (
          <span className={row.overdue ? s.dueOverdue : s.dueOn}>
            {row.overdue ? 'Overdue' : 'Due'} · {formatShortDate(row.due_date)}
          </span>
        )}
        {subtitle && <span className={s.assignSub}>{subtitle}</span>}
      </div>
      {row.reviewedUnfinished && !archived && (
        <div className={s.reviewedUnfinished}>
          {row.studentCount > 1
            ? 'Reviewed but unfinished for one or more students.'
            : 'Reviewed but unfinished. Still open for this student until you archive it.'}
        </div>
      )}
      {archiveCopy.notice && <div className={s.assignNotice}>{archiveCopy.notice}</div>}
      <div className={s.assignFooter}>
        {progressText && <span className={`${s.completionText} ${s[`state_${state}`]}`}>{progressText}</span>}
        {progressPct != null ? (
          <div className={s.completionBar}>
            <div
              className={`${s.completionBarFill} ${allDone ? s.completionBarFillDone : ''}`}
              style={{ width: `${progressPct > 0 ? Math.max(progressPct, 3) : 0}%` }}
            />
          </div>
        ) : <span className={s.footerSpacer} />}
        <span className={`${s.rowAction} ${s[`rowAction_${state}`]}`}>
          {actionLabel}<ArrowIcon />
        </span>
      </div>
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
