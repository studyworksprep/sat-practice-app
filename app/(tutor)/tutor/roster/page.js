// Tutor → Roster. Management surface for the tutor's student
// cohort. Distinct from /tutor/dashboard, which is a "find a
// student" landing surface; this page is "manage them" — search,
// filter (active / inactive), sort, quick-edit profile fields,
// archive / unarchive without leaving the list.
//
// Server Component for the data load (RLS-scoped profiles read +
// per-student score lookups for the archived view); the search,
// filter, sort, modal, and archive button live in RosterInteractive
// (client island). Per-student detail link goes to
// /tutor/students/[id].
//
// Archived students get a richer payload: starting score, final
// score, impact, and target reach %. Computed on the fly from
// their official scores + practice-test attempts so a recent
// addition surfaces without any "snapshot at archive time" step.
// See lib/practice/superscore.js for the math.

import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import { adherenceSummaryLine, ADHERENCE_LABELS, computeAdherence } from '@/lib/plan/adherence';
import { buildArchiveSummary } from '@/lib/practice/superscore';
import {
  loadFoundationLessons,
  loadFoundationProgress,
  summarizeFoundations,
} from '@/lib/lesson/foundations';
import { loadStudentSignals } from '@/lib/practice/load-tutor-dashboard';
import { buildAttention } from '@/lib/tutor/dashboard-attention';
import { RosterInteractive } from './RosterInteractive';
import { FOCUS_KEYS } from './roster-focus';
import { InviteStudents } from './InviteStudents';
import { rosterAccessBadge } from '@/lib/tutor/roster-access';
import { PageHeader } from '@/lib/ui/PageHeader';
import s from './Roster.module.css';

export const dynamic = 'force-dynamic';

export default async function TutorRosterPage(props) {
  const searchParams = (await props.searchParams) ?? {};
  const { user, profile, supabase } = await requireUser();

  if (profile.role === 'student' || profile.role === 'practice') redirect('/dashboard');
  if (!['teacher', 'manager', 'admin'].includes(profile.role)) redirect('/');

  // Profiles read is RLS-scoped via can_view, so we get exactly
  // the tutor's roster without any extra filter here. created_at
  // is the signup timestamp — used as the start-date fallback for
  // students whose start_date hasn't been set explicitly.
  // These reads are independent. Only foundation progress needs the
  // syllabus ids; chain that read without delaying profiles or plan adherence.
  //
  // The access badges, archived-score lookups and student signals need
  // only the student list, so they start the moment it arrives and run
  // alongside the rest (two rounds of queries, where there were four in
  // a row). `.then()` is what sends a Supabase query: called once here,
  // so the list is read once.
  const profilesRead = supabase.from('profiles')
    .select('id, email, first_name, last_name, high_school, graduation_year, target_sat_score, sat_test_date, start_date, is_active, created_at')
    .eq('role', 'student')
    .order('last_name', { ascending: true, nullsFirst: false })
    .order('first_name', { ascending: true, nullsFirst: false })
    .throwOnError().then((result) => result);
  const followUpsRead = profilesRead.then(({ data }) => loadFollowUps(supabase, user.id, data ?? []));

  const [
    { data: rows },
    followUps,
    { data: planRows, error: planError },
    { lessons: foundationLessons, progress: foundationRows },
    { data: inviteRows },
    { data: me },
    { data: myLinks },
  ] =
    await Promise.all([
      profilesRead,
      followUpsRead,
      supabase.from('study_plans')
        .select('student_id, status, plan_tasks(status, scheduled_date)')
        .in('status', ['active', 'draft']).eq('test_type', 'sat'),
      loadFoundationLessons(supabase, 'sat').then(async (lessons) => ({
        lessons,
        progress: await loadFoundationProgress(supabase, lessons.map((f) => f.lessonId)),
      })),
      // This tutor's own unclaimed invitations (RLS:
      // student_invite_codes_issuer_select).
      supabase.from('student_invite_codes')
        .select('id, code, email, created_at')
        .eq('created_by', user.id)
        .is('used_by', null)
        .order('created_at', { ascending: false })
        .limit(100),
      // Studyworks tutors get one extra line of copy (sponsorship is
      // an admin decision); requireUser's profile doesn't carry it.
      supabase.from('profiles').select('subscription_exempt').eq('id', user.id).maybeSingle(),
      // The caller's own links: an unsponsored one can be removed from
      // the roster (tsa_delete_own_tutor). A manager's roster also shows
      // their teachers' students, which aren't theirs to remove.
      supabase.from('teacher_student_assignments')
        .select('student_id, sponsored')
        .eq('teacher_id', user.id),
    ]);
  const removableIds = new Set(
    (myLinks ?? []).filter((l) => !l.sponsored).map((l) => l.student_id),
  );
  const pendingInvitations = (inviteRows ?? []).map((r) => ({
    id: r.id,
    code: r.code,
    email: r.email,
    createdAt: r.created_at,
  }));
  const foundationRowsByStudent = new Map();
  for (const r of foundationRows) {
    const arr = foundationRowsByStudent.get(r.student_id) ?? [];
    arr.push(r);
    foundationRowsByStudent.set(r.student_id, arr);
  }

  const today = new Date().toISOString().slice(0, 10);
  const adherenceByStudent = new Map();
  const draftStudents = new Set();
  for (const plan of planRows ?? []) {
    if (plan.status === 'draft') {
      draftStudents.add(plan.student_id);
      continue;
    }
    const summary = computeAdherence(
      (plan.plan_tasks ?? []).map((t) => ({
        scheduledDate: t.scheduled_date,
        status: t.status,
      })),
      today,
    );
    adherenceByStudent.set(plan.student_id, {
      status: summary.status,
      label: ADHERENCE_LABELS[summary.status],
      line: adherenceSummaryLine(summary),
      overdueCount: summary.overdueCount,
    });
  }

  const baseStudents = (rows ?? []).map((p) => {
    const startDate = p.start_date ?? null;
    return {
      id: p.id,
      email: p.email,
      firstName: p.first_name,
      lastName: p.last_name,
      highSchool: p.high_school,
      graduationYear: p.graduation_year,
      targetScore: p.target_sat_score,
      satTestDate: p.sat_test_date ?? null,
      startDate,
      effectiveStartDate: startDate ?? p.created_at ?? null,
      isActive: p.is_active !== false, // null → treat as active
      plan: adherenceByStudent.get(p.id) ?? null,
      hasPlanDraft: draftStudents.has(p.id),
      foundations:
        foundationLessons.length > 0
          ? summarizeFoundations(foundationLessons, foundationRowsByStudent.get(p.id) ?? [])
          : null,
    };
  });

  // How each active student has access. Best-effort: a failed read
  // shows no badges.
  const { accessRows, accessErr, officialRows, practiceRows, signals, unavailable } = followUps;
  const accessById = new Map();
  if (accessErr) console.error('Roster access status load failed', accessErr.message);
  for (const row of accessRows ?? []) {
    const badge = rosterAccessBadge(row);
    if (badge) accessById.set(row.student_id, badge);
  }

  const officialByStudent = new Map();
  const practiceByStudent = new Map();
  for (const r of officialRows ?? []) {
    const arr = officialByStudent.get(r.student_id) ?? [];
    arr.push(r);
    officialByStudent.set(r.student_id, arr);
  }
  for (const r of practiceRows ?? []) {
    const arr = practiceByStudent.get(r.user_id) ?? [];
    arr.push({
      finished_at: r.finished_at,
      started_at: r.started_at,
      // For the practice-test fallback we use composite directly
      // (not superscored) — practice tests don't follow the
      // multi-sitting superscore convention.
      composite_score: r.composite_score,
      // RW + Math are passed too in case the superscore helper
      // ever wants them; today it only consumes them on official
      // rows.
      rw_score: r.rw_scaled,
      math_score: r.math_scaled,
    });
    practiceByStudent.set(r.user_id, arr);
  }

  const activeBase = baseStudents.filter((st) => st.isActive);
  const signalsById = new Map(signals.map((sig) => [sig.id, sig]));
  // eslint-disable-next-line react-hooks/purity -- request-time snapshot
  const nowMs = Date.now();
  const weightById = new Map(buildAttention(signals, nowMs, unavailable).map((r) => [r.student.id, r.weight]));

  const needsPlanCount = [...accessById.values()].filter((b) => b.tone === 'warn').length;

  const students = baseStudents.map((st) => {
    if (st.isActive) {
      return {
        ...st,
        signals: signalsById.get(st.id) ?? null,
        attentionWeight: weightById.get(st.id) ?? 0,
        access: accessById.get(st.id) ?? null,
        removable: removableIds.has(st.id),
      };
    }
    const summary = buildArchiveSummary({
      officialScores: officialByStudent.get(st.id) ?? [],
      practiceTests: practiceByStudent.get(st.id) ?? [],
      startDate: st.effectiveStartDate,
      targetScore: st.targetScore,
    });
    return { ...st, archive: summary, removable: removableIds.has(st.id) };
  });

  return (
    <main className={s.container}>
      <PageHeader
        eyebrow="Teach · Roster"
        title="Roster"
        description={rosterDescription(activeBase.length, needsPlanCount)}
      />
      <InviteStudents
        pending={pendingInvitations}
        isStudyworksTutor={me?.subscription_exempt === true}
        defaultOpen={
          searchParams.invite === '1' || baseStudents.length === 0 || pendingInvitations.length > 0
        }
      />
      <RosterInteractive
        students={students}
        unavailable={{ ...unavailable, planDetails: Boolean(planError), access: Boolean(accessErr) }}
        canEdit={['teacher', 'manager', 'admin'].includes(profile.role)}
        showFoundations={foundationLessons.length > 0}
        nowMs={nowMs}
        initialFocus={FOCUS_KEYS.includes(searchParams.focus) ? searchParams.focus : null}
      />
    </main>
  );
}

// The reads that need only the student list, in one round.
async function loadFollowUps(supabase, tutorId, profileRows) {
  const isActive = (p) => p.is_active !== false; // null → treat as active
  const active = profileRows.filter(isActive);
  const activeIds = active.map((p) => p.id);
  const inactiveIds = profileRows.filter((p) => !isActive(p)).map((p) => p.id);
  const none = { data: [], error: null };

  const [access, official, practice, { signals, unavailable }] = await Promise.all([
    // How each active student has access (roster_plan_status, migration
    // 20261114115405). Invited students subscribe themselves, and until
    // they do they can't open practice, lessons or assignments, so the
    // tutor sees a badge.
    activeIds.length > 0
      ? supabase.rpc('roster_plan_status', { p_student_ids: activeIds })
      : none,
    // Score lookups for inactive students only — keep the active
    // path's row count unchanged. RLS still applies as the calling
    // user, so we only see what we're allowed to see.
    inactiveIds.length > 0
      ? supabase
        .from('sat_official_scores')
        // created_by lets buildArchiveSummary drop self-reported scores.
        .select('student_id, test_date, rw_score, math_score, composite_score, created_by')
        .in('student_id', inactiveIds)
      : none,
    inactiveIds.length > 0
      ? supabase
        .from('practice_test_attempts_v2')
        .select('user_id, finished_at, started_at, composite_score, rw_scaled, math_scaled, status')
        .in('user_id', inactiveIds)
        .eq('status', 'completed')
      : none,
    // Last active, this tutor's open / overdue work, test date and latest
    // practice score for the active rows — the same signals (and the same
    // "needs attention" ranking) as the dashboard. Best-effort: a failed
    // read leaves those columns blank rather than failing the roster.
    loadStudentSignals(supabase, tutorId, active.map((p) => ({
      id: p.id,
      name: [p.first_name, p.last_name].filter(Boolean).join(' ') || p.email || '—',
      targetScore: p.target_sat_score,
      satTestDate: p.sat_test_date ?? null,
    }))).catch((error) => {
      console.error('Roster signals load failed', error);
      return { signals: [], unavailable: { activity: true, scores: true, plans: true, assignments: true } };
    }),
  ]);
  return {
    accessRows: access.data,
    accessErr: access.error,
    officialRows: official.data,
    practiceRows: practice.data,
    signals, unavailable,
  };
}

function rosterDescription(activeCount, needsPlanCount) {
  const active = `${activeCount} active student${activeCount === 1 ? '' : 's'}.`;
  const needs = needsPlanCount > 0
    ? ` ${needsPlanCount} ${needsPlanCount === 1 ? 'needs' : 'need'} a subscription before they can practice.`
    : '';
  return `${active}${needs} Archived students keep their score summary under Past.`;
}
