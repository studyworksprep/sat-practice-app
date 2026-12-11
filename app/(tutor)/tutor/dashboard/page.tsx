// Tutor dashboard — the tutor's week at a glance.
//
//   PageHeader — greeting, "N students · M need you this week", and
//     New assignment.
//   Four tinted count tiles — practiced this week, behind on their plan,
//     overdue assignments (the sidebar's "late" count), tests in the
//     next 30 days ("Tests coming up").
//   Left: Recent work (the activity feed grouped by day) above Needs
//     your attention — a summary of how many students have each
//     problem (lib/tutor/dashboard-attention: plan behind, overdue
//     work, a week without practice), linking to the roster, which
//     lists those students first.
//   Right: Your students — the student finder (searches the whole
//     roster), then last active, test date, latest practice test score
//     against the goal.

import { redirect } from 'next/navigation';
import Link from 'next/link';
import { requireUser } from '@/lib/api/auth';
import { loadTutorDashboard } from '@/lib/practice/load-tutor-dashboard';
import { loadTutorNotifications } from '@/lib/tutor/dashboard-notifications';
import { buildAttention, buildDashboardTiles, dashboardSummary, summarizeAttention } from '@/lib/tutor/dashboard-attention';
import { IconTile } from '@/lib/ui/IconTile';
import { RosterIcon } from '@/lib/ui/icons';
import { PageHeader } from '@/lib/ui/PageHeader';
import { RosterFinder } from './RosterFinder';
import { ActivityFeed } from './ActivityFeed';
import { NotificationBar } from './NotificationBar';
import { AttentionSummaryCard, CountTiles, StudentsPanel } from './DashboardSections';
import s from './Dashboard.module.css';

export const dynamic = 'force-dynamic';

export default async function TutorDashboardPage() {
  const { user, profile, supabase } = await requireUser();

  // Role gate. The (tutor) layout already enforces this, but
  // belt-and-suspenders keeps this page correct if the layout
  // ever goes missing.
  if (profile.role === 'student' || profile.role === 'practice') redirect('/dashboard');
  if (!['teacher', 'manager', 'admin'].includes(profile.role)) redirect('/');

  const greeting = profile.first_name ? `Welcome back, ${profile.first_name}` : 'Welcome back';

  const [dashboard, notifications] = await Promise.allSettled([
    loadTutorDashboard(user.id),
    profile.is_demo ? Promise.resolve([]) : loadTutorNotifications(supabase),
  ]);
  const notificationBar = notifications.status === 'fulfilled'
    ? <NotificationBar notifications={notifications.value} />
    : null;

  if (dashboard.status === 'rejected') {
    const err: unknown = dashboard.reason;
    return (
      <main className={s.container}>
        {notificationBar}
        <PageHeader eyebrow="Teach · Dashboard" title={greeting} />
        <div className={s.errorCard} role="alert">
          Failed to load students: {err instanceof Error ? err.message : String(err)}
        </div>
      </main>
    );
  }

  const { rawStudents, activities, activityUnavailable, signals, lateAssignments, signalsUnavailable } = dashboard.value;
  const students = rawStudents.map((row) => ({
    id: row.user_id,
    name: [row.first_name, row.last_name].filter(Boolean).join(' ') || row.email || '—',
    email: row.email,
    highSchool: row.high_school,
  }));

  // eslint-disable-next-line react-hooks/purity -- a request-time snapshot, not render state
  const nowMs = Date.now();
  const attention = buildAttention(signals, nowMs);
  const tiles = buildDashboardTiles(signals, lateAssignments, nowMs);

  const newAssignment = <Link href="/tutor/assignments/new" className={s.btnPrimary}>New assignment</Link>;
  const finder = students.length > 0 ? <RosterFinder students={students} /> : null;

  if (students.length === 0) {
    return (
      <main className={s.container}>
        {notificationBar}
        <PageHeader eyebrow="Teach · Dashboard" title={greeting} description={dashboardSummary(0, 0)} actions={newAssignment} />
        <section className={`${s.card} ${s.emptyHero}`}>
          <IconTile icon={RosterIcon} palette="navy" size="lg" />
          <div>
            <h2 className={s.cardTitle}>No students yet</h2>
            <p className={s.empty}>
              Invite a student from your roster, and they&apos;ll show up here once they join.
            </p>
          </div>
          <Link href="/tutor/roster?invite=1#invite" className={s.btnPrimary}>Invite a student</Link>
        </section>
      </main>
    );
  }

  return (
    <main className={s.container}>
      {notificationBar}
      <PageHeader
        eyebrow="Teach · Dashboard"
        title={greeting}
        description={dashboardSummary(students.length, signalsUnavailable ? null : attention.length)}
        actions={newAssignment}
      />

      {signalsUnavailable ? (
        <>
          <p role="alert" className={s.errorNote}>
            This week&apos;s student signals couldn&apos;t be loaded. Refresh to try again.
          </p>
          {/* Without signals there is no student panel, so the finder
              stands on its own above the feed. */}
          {finder && <div className={s.panelFinder}>{finder}</div>}
        </>
      ) : (
        <CountTiles tiles={tiles} />
      )}

      <div className={s.layout}>
        <div className={s.mainCol}>
          <ActivityFeed activities={activities} students={students} unavailable={activityUnavailable} />
          {!signalsUnavailable && <AttentionSummaryCard summary={summarizeAttention(attention)} />}
        </div>
        {!signalsUnavailable && <StudentsPanel students={signals} nowMs={nowMs} finder={finder} />}
      </div>
    </main>
  );
}
