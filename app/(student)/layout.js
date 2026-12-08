// Student-tree shared shell. Mounts the app chrome at the top of
// every student-facing page in the new tree (dashboard, practice
// runner, review, history, assignments). See
// docs/architecture-plan.md §3.6 — the new tree owns its own layouts
// independently of the legacy tree.
//
// Chrome: the sidebar_shell feature flag decides between the legacy
// top AppNav and the Phase 6.1 AppShell sidebar (lib/flags-server).
// Live runner surfaces (the session runner and the practice-test
// module runner) render bare under the sidebar — the suppression
// check lives INSIDE AppShell (client-side pathname), because
// layouts don't re-render on soft navigation.
//
// requireUser() runs once per request to populate the nav. It also
// double-gates role: an admin or teacher who somehow lands on a
// /next/(student) URL gets redirected to their own tree before
// the nav even renders.

import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { headers } from 'next/headers';
import { requireUserPage } from '@/lib/api/auth';
import { hasAssignedTutor } from '@/lib/api/hasAssignedTutor';
import { hasPracticeHistory } from '@/lib/api/hasPracticeHistory';
import { maybeSendWelcomeEmail } from '@/lib/email/maybeSendWelcomeEmail';
import { sidebarEnabledFor } from '@/lib/flags-server';
import { parseIntakeRow, shouldRouteToWelcome } from '@/lib/plan/intake';
import { AppNav } from '@/lib/ui/AppNav';
import { ActAsBanner } from '@/lib/act-as/ActAsBanner';
import { AppShell } from '@/lib/ui/AppSidebar';
import { SidebarFooterStrip } from '@/lib/ui/SidebarFooterStrip';
import { SidebarTestSwitch, SidebarTestSwitchFallback } from '@/lib/ui/SidebarTestSwitch';
import { storedTestType } from '@/lib/practice/test-type-server';
import { resolveTestDate } from '@/lib/practice/official-tests';
import {
  STUDENT_LINKS,
  studentSections,
  studentTabs,
  tutorLinksForRole,
  tutorSectionsForRole,
} from '@/lib/ui/nav-links';

// Shared-infra surfaces: students use them, but so do teachers /
// managers / admins (e.g. tutors taking a practice test from
// /tutor/training/tests, or managing their own flashcard library).
// The layout's role-redirect would otherwise bounce non-students
// back to /tutor/dashboard the moment they navigated in, and the
// AppNav links would point at student-only surfaces.
//
//  /practice/test/  — per-test instruction + runner + results
//  /flashcards      — flashcard library (per-user, role-agnostic)
const SHARED_INFRA_PREFIXES = ['/practice/test/', '/flashcards'];

function isSharedInfraPath(pathname) {
  if (!pathname) return false;
  return SHARED_INFRA_PREFIXES.some((p) => pathname.startsWith(p));
}

export default async function StudentTreeLayout({ children }) {
  const { user, profile, supabase, actingAs } = await requireUserPage();
  const pathname = (await headers()).get('x-pathname') ?? '';
  const sharedInfra = isSharedInfraPath(pathname);

  // Bounce non-students out of this tree. Same gates the individual
  // page.js files apply, but lifted here so the nav doesn't
  // momentarily flash as a student before we redirect. Skip for
  // shared-infra paths so tutors taking a practice test from their
  // own training tree aren't bounced mid-launch.
  if (!sharedInfra) {
    if (profile.role === 'admin') redirect('/admin');
    if (profile.role === 'teacher' || profile.role === 'manager') redirect('/tutor/dashboard');
  }
  if (profile.role === 'practice') redirect('/subscribe');

  const navUser = {
    email: user.email,
    role: profile.role ?? 'student',
    firstName: profile.first_name ?? null,
    isDemo: profile.is_demo,
    actingAs: Boolean(actingAs),
  };

  // On shared-infra paths, render the nav appropriate for the user's
  // role — a tutor taking a test through this layout shouldn't see
  // student tabs (Dashboard / Review / Assignments) that point at
  // surfaces they can't use.
  const isTutor = sharedInfra
    && (profile.role === 'teacher' || profile.role === 'manager' || profile.role === 'admin');
  const tutorNavOpts = { studyworks: profile.subscription_exempt === true };
  let links = isTutor ? tutorLinksForRole(profile.role, tutorNavOpts) : STUDENT_LINKS;

  const isStudent = !isTutor && profile.role === 'student';

  // Welcome-email delivery uses its own service client and idempotent stamp.
  // It must not hold up the shell, even when the mail provider is slow.
  // Not during "Sign in as": the email marks the student's own first
  // sign-in, and a tutor looking at the account is not that.
  if (profile.role === 'student' && !profile.is_demo && !actingAs) {
    after(() => maybeSendWelcomeEmail({ userId: user.id, email: user.email }));
  }

  // All shell reads depend only on identity. Start them together rather than
  // making every page wait for tutor → email → plan/intake → flag → footer.
  const sidebarPromise = sidebarEnabledFor(navUser.role);
  const [hasTutor, sidebarEnabled, { data: activePlans }, { data: intakeRow }, footerData] =
    await Promise.all([
      isStudent ? hasAssignedTutor(supabase, user.id, profile.testMode) : true,
      sidebarPromise,
      isStudent
        ? supabase.from('study_plans').select('id, test_date')
            .eq('student_id', user.id).eq('status', 'active').limit(1)
        : { data: [] },
      isStudent
        ? supabase.from('student_intake')
            .select('prep_level, intent, targets, weekly_hours, study_days, self_rating, full_tests, completed_at, skipped_at')
            .eq('student_id', user.id).maybeSingle()
        : { data: null },
      sidebarPromise.then((enabled) => enabled && !isTutor
        ? Promise.all([
            supabase.from('profiles').select('sat_test_date').eq('id', user.id).maybeSingle(),
            supabase.rpc('get_practice_streak', { p_user: user.id }),
            // Nav counts: review items due now, and open assignments
            // past their due date. Head-only counts — no rows travel.
            supabase.from('review_queue')
              .select('id', { count: 'exact', head: true })
              .eq('student_id', user.id)
              .lte('due_at', new Date().toISOString()),
            supabase.from('assignment_students_v2')
              .select('assignment:assignments_v2!inner(id)', { count: 'exact', head: true })
              .eq('student_id', user.id)
              .is('completed_at', null)
              .lt('assignment.due_date', new Date().toISOString().slice(0, 10))
              .is('assignment.archived_at', null)
              .is('assignment.deleted_at', null),
            storedTestType(),
            // Soonest upcoming registration, for the countdown when the
            // student hasn't chosen a date (same order as the dashboard).
            supabase.from('sat_test_registrations').select('test_date')
              .eq('student_id', user.id)
              .gte('test_date', new Date().toISOString().slice(0, 10))
              .order('test_date', { ascending: true })
              .limit(1)
              .maybeSingle(),
          ])
        : [{ data: null }, { data: [] }, { count: 0 }, { count: 0 }, 'sat', { data: null }]),
    ]);
  if (!hasTutor) links = links.filter((l) => l.href !== '/assignments');
  const activePlan = (activePlans ?? [])[0] ?? null;
  const intake = parseIntakeRow(intakeRow);

  if (isStudent) {
    // A new student's first stop is the intake, not the dashboard
    // (docs/student-onboarding-and-plan-redesign-2026-09.md §3.1).
    // Only the dashboard bounces — every other surface stays reachable
    // — and "I'll do this later" (intake.skipped_at) ends it. Only a
    // NEW SELF-STUDY student is routed: no practice history (a student
    // who has already answered questions here is an existing user) and
    // no tutor (a tutor directs that student's work). The attempts
    // probe runs only once the cheaper checks say the student would
    // otherwise be routed.
    if (
      pathname === '/dashboard' &&
      shouldRouteToWelcome({ hasActivePlan: Boolean(activePlan), hasPracticeHistory: false, hasTutor, intake }) &&
      !(await hasPracticeHistory(supabase, user.id))
    ) {
      redirect('/welcome');
    }
  }

  if (sidebarEnabled) {
    let sections;
    let footer = null;
    let headerSlot = null;
    let badges;
    let tabs;
    if (isTutor) {
      sections = tutorSectionsForRole(profile.role, tutorNavOpts);
    } else {
      // Plan joins the sidebar anchor only when the student has an
      // active plan — without one the link would open an empty hub.
      // The plan read also feeds the footer strip (§6.1): plan test
      // date wins over the profile date, same precedence as the
      // dashboard; the streak comes from one aggregate RPC.
      const [
        { data: profileDates },
        { data: streakRows },
        { count: reviewDue },
        { count: lateAssignments },
        testType,
        { data: nextRegistration },
      ] = footerData;
      sections = studentSections({ hasTutor, hasPlan: Boolean(activePlan) });
      // Phone bottom tabs (<768px); "More" opens the drawer for the rest.
      tabs = studentTabs({ hasPlan: Boolean(activePlan) });

      const testDateIso = resolveTestDate({
        planDate: activePlan?.test_date,
        profileDate: profileDates?.sat_test_date,
        nextRegistration: nextRegistration?.test_date ?? null,
        today: new Date().toISOString().slice(0, 10),
      });
      let daysToTest = null;
      let testDateLabel = null;
      if (testDateIso) {
        const target = new Date(`${String(testDateIso).slice(0, 10)}T00:00:00Z`);
        if (!Number.isNaN(target.getTime())) {
          const todayUtc = new Date();
          const todayMidnight = Date.UTC(
            todayUtc.getUTCFullYear(), todayUtc.getUTCMonth(), todayUtc.getUTCDate(),
          );
          daysToTest = Math.round((target.getTime() - todayMidnight) / 86_400_000);
          testDateLabel = target.toLocaleDateString('en-US', {
            month: 'short', day: 'numeric', timeZone: 'UTC',
          });
        }
      }
      const streak = (streakRows ?? [])[0] ?? null;
      badges = {};
      if (reviewDue > 0) badges['/review'] = { label: `${reviewDue} due`, tone: 'neutral' };
      if (hasTutor && lateAssignments > 0) {
        badges['/assignments'] = { label: `${lateAssignments} late`, tone: 'alert' };
      }
      // useSearchParams inside the switch needs a Suspense boundary;
      // the fallback is the same control showing the stored choice.
      headerSlot = (
        <Suspense fallback={<SidebarTestSwitchFallback stored={testType} />}>
          <SidebarTestSwitch stored={testType} />
        </Suspense>
      );
      footer = (
        <SidebarFooterStrip
          daysToTest={daysToTest}
          testDateLabel={testDateLabel}
          currentStreak={streak?.current_streak ?? 0}
          practicedToday={streak?.practiced_today ?? false}
        />
      );
    }
    return (
      <>
        <ActAsBanner />
        <AppShell user={navUser} sections={sections} headerSlot={headerSlot} badges={badges} footer={footer} tabs={tabs}>
          {children}
        </AppShell>
      </>
    );
  }

  return (
    <>
      <ActAsBanner />
      <AppNav user={navUser} links={links} />
      {children}
    </>
  );
}
