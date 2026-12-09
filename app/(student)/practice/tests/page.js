import { resolveTestType } from '@/lib/practice/test-type-server';
import { assessActQuestions } from '@/lib/practice/act-format-detection';
import { loadActFormQuestions } from '@/lib/practice/load-act-form-questions';
// Student → practice-tests hub.
//
// Landing this page shows, at a glance:
//   - Header + page intro + SAT/ACT tabs
//   - At-a-glance stats strip (tests taken, latest composite,
//     best composite, trend since previous)
//   - Resume callout when a test is mid-flight
//   - Launcher panel (dropdown + accommodations + Launch button)
//     — extracted from the legacy /practice/start page
//   - Performance trend: recent composite scores as a mini chart
//   - Full history table at the bottom
//
// Test-type slice: ?test=act (or the sidebar switch's stored choice,
// lib/practice/test-type-server.ts) flips the page to the ACT hub. ACT practice tests are
// virtual constructs over act_questions sliced by source_test — no
// 7-table parallel family; the launcher writes a practice_sessions
// row with test_type='act' + filter_criteria.kind='practice_test'.

import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ActionLink, BackLink, actionLinkClass, ArrowIcon } from '@/lib/ui/ActionLink';
import { requireUser } from '@/lib/api/auth';
import { TestLauncher } from '@/lib/practice/TestLauncher';
import { ActTestsHub } from '@/lib/practice/ActTestsHub';
import { HelpButton } from '@/app/(student)/help/HelpButton';
import { PageHeader } from '@/lib/ui/PageHeader';
import s from './PracticeTestsPage.module.css';
import { ACT_SECTIONS, sectionLabel } from '@/lib/practice/act-taxonomy';
import { isActFormat, isActFormKind, isUntimedPlan, parsePlan, parseTimeMultiplier } from '@/lib/practice/act-test-plan';
import { loadTimeAccommodation } from '@/lib/practice/time-accommodation';
import { loadPlanTestTask, parsePlanTaskId } from '@/lib/plan/student-task';
import { actFormNamer, compareActForms } from '@/lib/practice/act-form-names';

export const dynamic = 'force-dynamic';

export default async function PracticeTestsPage({ searchParams }) {
  const { user, profile, supabase } = await requireUser();

  if (profile.role === 'admin') redirect('/admin');
  if (profile.role === 'teacher' || profile.role === 'manager') redirect('/tutor/dashboard');
  if (profile.role === 'practice') redirect('/subscribe');

  const sp = (await searchParams) ?? {};
  // ?test= wins; otherwise the sidebar SAT/ACT switch's stored choice.
  const planTaskId = parsePlanTaskId(sp.planTask);
  if (sp.planTask != null) {
    const task = planTaskId && await loadPlanTestTask(supabase, user.id, planTaskId);
    if (!task) redirect('/plan');
    if (task.practiceTestId) redirect(`/practice/test/${task.practiceTestId}?planTask=${planTaskId}`);
  }
  const testType = planTaskId ? 'sat' : await resolveTestType(sp.test);

  // Standing extended-time accommodation (Account page). Pre-selects
  // the SAT launcher's accommodation controls and the ACT hub's
  // timing select; either can still be changed for one test.
  const timeAccommodation = await loadTimeAccommodation(supabase, user.id);

  if (testType === 'act') {
    return <ActPracticeTestsPage user={user} supabase={supabase} timeAccommodation={timeAccommodation} />;
  }
  return <SatPracticeTestsPage user={user} supabase={supabase} timeAccommodation={timeAccommodation} planTaskId={planTaskId} />;
}

async function SatPracticeTestsPage({ user, supabase, timeAccommodation, planTaskId }) {

  const [
    { data: completedRows },
    { data: inProgress },
    { data: publishedTests },
  ] = await Promise.all([
    supabase
      .from('practice_test_attempts_v2')
      .select(`
        id, practice_test_id, status, started_at, finished_at,
        composite_score, rw_scaled, math_scaled, sections_only,
        time_multiplier, adaptive_version,
        practice_test:practice_tests_v2 (name, code, is_adaptive)
      `)
      .eq('user_id', user.id)
      .eq('status', 'completed')
      .order('finished_at', { ascending: false }),
    supabase
      .from('practice_test_attempts_v2')
      .select(`
        id, practice_test_id, started_at, plan_task_id,
        practice_test:practice_tests_v2 (name, code)
      `)
      .eq('user_id', user.id)
      .eq('status', 'in_progress')
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('practice_tests_v2')
      .select('id, code, name, is_adaptive')
      .eq('is_published', true)
      .is('deleted_at', null)
      .order('code', { ascending: true }),
  ]);

  if (planTaskId && inProgress?.plan_task_id === planTaskId) {
    redirect(`/practice/test/attempt/${inProgress.id}`);
  }

  const completedAttempts = completedRows ?? [];
  const completedTestIds = new Set(
    completedAttempts.map((a) => a.practice_test_id).filter(Boolean),
  );

  const testOptions = (publishedTests ?? []).map((t) => ({
    id: t.id,
    code: t.code,
    name: t.name,
    isAdaptive: t.is_adaptive,
    completed: completedTestIds.has(t.id),
  }));

  const stats = buildStats(completedAttempts);
  const recentForChart = completedAttempts
    .filter((a) => Number.isFinite(a.composite_score))
    .slice(0, 6)  // newest 6
    .reverse();   // chart reads left = oldest, right = newest

  return (
    <main className={s.container}>
      <PageHeader
        eyebrow="Practice · SAT"
        title="Practice tests"
        description="Full-length SAT simulations under timed conditions. Your progress and history are below the launcher."
        actions={<HelpButton slug="practice-tests" />}
      />

      {planTaskId && <BackLink href="/plan">Study Plan</BackLink>}
      <StatsStrip stats={stats} />

      {inProgress && (
        <div className={s.resumeCard} role="status">
          <div>
            <strong>You have a test in progress:</strong>{' '}
            {inProgress.practice_test?.name ?? 'Practice test'}
            {inProgress.practice_test?.code
              ? ` · ${inProgress.practice_test.code}`
              : ''}
          </div>
          <ActionLink href={`/practice/test/attempt/${inProgress.id}`}>Continue</ActionLink>
        </div>
      )}

      <section className={s.launcherCard}>
        <div className={s.cardHeader}>
          <div>
            <div className={s.h2}>Launch a test</div>
            <div className={s.cardHint}>
              {planTaskId ? 'Pick a full-length test for this Study Plan checkpoint. ' : 'Pick a test, choose your sections, and jump in. '}
              Your extended-time
              setting from the Account page is pre-selected; change it here for a
              single test. You&apos;ll see the module summary before the
              timer starts.
            </div>
          </div>
        </div>
        <TestLauncher tests={testOptions} basePath="/practice" defaultMultiplier={timeAccommodation} planTaskId={planTaskId} />
      </section>

      {recentForChart.length >= 2 && (
        <section className={s.card}>
          <div className={s.sectionLabel}>Recent composites</div>
          <TrendChart attempts={recentForChart} floor={400} ceil={1600} step={50} labelOf={(a) => a.practice_test?.code ?? '—'} />
        </section>
      )}

      <section className={s.card}>
        <div className={s.cardHeader}>
          <div className={s.h2}>History</div>
          <div className={s.cardHint}>
            {completedAttempts.length} completed test
            {completedAttempts.length === 1 ? '' : 's'}
          </div>
        </div>
        {completedAttempts.length === 0 ? (
          <div className={s.empty}>
            <div className={s.emptyTitle}>No tests completed yet.</div>
            <div className={s.emptyBody}>
              Launch one above and it&apos;ll appear here with scores
              and a link to its results.
            </div>
          </div>
        ) : (
          <HistoryTable attempts={completedAttempts} />
        )}
      </section>
    </main>
  );
}

// ──────────────────────────────────────────────────────────────
// Stats.
// ──────────────────────────────────────────────────────────────

function buildStats(completedAttempts) {
  const withScore = completedAttempts.filter(
    (a) => Number.isFinite(a.composite_score),
  );
  if (withScore.length === 0) {
    return {
      taken: completedAttempts.length,
      latestComposite: null,
      bestComposite: null,
      delta: null,
      bestSub: null,
    };
  }
  // completedAttempts is ordered finished_at desc, so [0] is latest.
  const latest = withScore[0];
  const previous = withScore[1] ?? null;
  const bestComposite = withScore.reduce(
    (m, a) => Math.max(m, a.composite_score),
    0,
  );
  const bestRw = withScore.reduce(
    (m, a) => Math.max(m, a.rw_scaled ?? 0),
    0,
  );
  const bestMath = withScore.reduce(
    (m, a) => Math.max(m, a.math_scaled ?? 0),
    0,
  );

  return {
    taken: completedAttempts.length,
    latestComposite: latest.composite_score,
    bestComposite,
    delta: previous && Number.isFinite(previous.composite_score)
      ? latest.composite_score - previous.composite_score
      : null,
    bestSub: bestRw > 0 && bestMath > 0 ? `Best RW ${bestRw} · Best Math ${bestMath}` : null,
  };
}

// ACT: composite on the 1–36 scale; best section scores in the sub line.
function buildActStats(completedAttempts) {
  const withScore = completedAttempts.filter((a) => Number.isFinite(a.composite_score));
  if (withScore.length === 0) {
    return { taken: completedAttempts.length, latestComposite: null, bestComposite: null, delta: null, bestSub: null };
  }
  const latest = withScore[0];
  const previous = withScore[1] ?? null;
  const best = (key) => completedAttempts.reduce((m, a) => (Number.isFinite(a[key]) ? Math.max(m, a[key]) : m), 0);
  const parts = [
    ['English', best('english_scaled')],
    ['Math', best('math_scaled')],
    ['Reading', best('reading_scaled')],
    ['Science', best('science_scaled')],
  ].filter(([, v]) => v > 0);
  return {
    taken: completedAttempts.length,
    latestComposite: latest.composite_score,
    bestComposite: withScore.reduce((m, a) => Math.max(m, a.composite_score), 0),
    delta: previous ? latest.composite_score - previous.composite_score : null,
    bestSub: parts.length > 0 ? `Best ${parts.map(([k, v]) => `${k} ${v}`).join(' · ')}` : null,
  };
}

function StatsStrip({ stats }) {
  const trendTone =
    stats.delta == null
      ? 'neutral'
      : stats.delta > 0
        ? 'good'
        : stats.delta < 0
          ? 'warn'
          : 'neutral';

  return (
    <div className={s.statsStrip}>
      <StatTile
        label="Tests taken"
        value={stats.taken}
        sub={stats.taken === 0
          ? 'First one is waiting for you'
          : stats.taken === 1
            ? 'Keep going'
            : 'Full-length practice'}
        tone="neutral"
      />
      <StatTile
        label="Latest composite"
        value={stats.latestComposite == null
          ? '—'
          : stats.latestComposite.toLocaleString()}
        sub={stats.delta == null
          ? 'Your most recent score'
          : stats.delta === 0
            ? 'Steady — no change from last test'
            : stats.delta > 0
              ? `↑ ${stats.delta} from previous`
              : `↓ ${Math.abs(stats.delta)} from previous`}
        tone={trendTone}
      />
      <StatTile
        label="Best composite"
        value={stats.bestComposite == null
          ? '—'
          : stats.bestComposite.toLocaleString()}
        sub={stats.bestSub ?? 'Your personal best'}
        tone="neutral"
      />
      <StatTile
        label="Trend"
        value={stats.delta == null
          ? '—'
          : stats.delta === 0
            ? '—'
            : stats.delta > 0
              ? `+${stats.delta}`
              : String(stats.delta)}
        sub={stats.delta == null
          ? 'Finish two tests to see a trend'
          : stats.delta > 0
            ? 'You are trending up'
            : stats.delta < 0
              ? 'Keep drilling — you have got this'
              : 'Flat — push for a new personal best'}
        tone={trendTone}
      />
    </div>
  );
}

function StatTile({ label, value, sub, tone }) {
  return (
    <div className={`${s.statTile} ${s[`statTile_${tone}`] ?? ''}`}>
      <div className={s.statLabel}>{label}</div>
      <div className={s.statValue}>{value}</div>
      {sub && <div className={s.statSub}>{sub}</div>}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────
// Trend chart — compact SVG bar chart of recent composite scores.
// Pure server-rendered SVG; no charting library.
// ──────────────────────────────────────────────────────────────

function TrendChart({ attempts, floor, ceil, step, labelOf }) {
  const W = 680;
  const H = 140;
  const PAD_X = 36;
  const PAD_Y = 24;
  const innerW = W - PAD_X * 2;
  const innerH = H - PAD_Y * 2;

  const scores = attempts.map((a) => a.composite_score);
  const minScore = Math.min(...scores);
  const maxScore = Math.max(...scores);
  const lo = Math.max(floor, Math.floor((minScore - step) / step) * step);
  const hi = Math.min(ceil, Math.ceil((maxScore + step) / step) * step);
  const range = Math.max(hi - lo, step);

  const bandW = innerW / attempts.length;
  const barW = Math.min(48, bandW * 0.55);

  return (
    <div className={s.chartWrap}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={s.chart}
        role="img"
        aria-label="Recent composite scores"
      >
        {/* reference line — gridline at midpoint */}
        {[lo, Math.round((lo + hi) / 2), hi].map((tick) => {
          const y = PAD_Y + innerH - ((tick - lo) / range) * innerH;
          return (
            <g key={tick}>
              <line
                x1={PAD_X}
                x2={W - PAD_X}
                y1={y}
                y2={y}
                stroke="currentColor"
                strokeOpacity="0.12"
                strokeDasharray="2 4"
              />
              <text
                x={PAD_X - 6}
                y={y + 4}
                textAnchor="end"
                fontSize="10"
                fill="currentColor"
                opacity="0.5"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {attempts.map((a, i) => {
          const cx = PAD_X + bandW * (i + 0.5);
          const barX = cx - barW / 2;
          const h = ((a.composite_score - lo) / range) * innerH;
          const y = PAD_Y + innerH - h;
          const label = labelOf(a);
          return (
            <g key={a.id}>
              <rect
                x={barX}
                y={y}
                width={barW}
                height={Math.max(h, 2)}
                fill="var(--color-app-accent)"
                opacity="0.85"
                rx="3"
              />
              <text
                x={cx}
                y={y - 6}
                textAnchor="middle"
                fontSize="11"
                fontWeight="700"
                fill="currentColor"
              >
                {a.composite_score}
              </text>
              <text
                x={cx}
                y={PAD_Y + innerH + 14}
                textAnchor="middle"
                fontSize="10"
                fill="currentColor"
                opacity="0.6"
              >
                {label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────
// History table.
// ──────────────────────────────────────────────────────────────

function HistoryTable({ attempts }) {
  return (
    <div className={s.tableWrap}>
      <table className={s.table}>
        <thead>
          <tr>
            <th className={s.th}>Test</th>
            <th className={s.th}>Finished</th>
            <th className={s.thNum}>RW</th>
            <th className={s.thNum}>Math</th>
            <th className={s.thNum}>Composite</th>
            <th className={s.th}></th>
          </tr>
        </thead>
        <tbody>
          {attempts.map((a) => (
            <tr key={a.id}>
              <td className={s.td}>
                <div className={s.testName}>
                  {a.practice_test?.name ?? 'Practice test'}
                  {a.sections_only && (
                    <span className={s.sectionsOnlyPill}>
                      {a.sections_only === 'RW' ? 'R&W only' : 'Math only'}
                    </span>
                  )}
                </div>
                <div className={s.testMeta}>
                  {a.practice_test?.code ?? ''}
                  {a.practice_test?.is_adaptive ? ' · Adaptive' : ''}
                  {a.time_multiplier && a.time_multiplier > 1
                    ? ` · ${a.time_multiplier}× time`
                    : ''}
                </div>
              </td>
              <td className={s.td}>{formatDate(a.finished_at)}</td>
              <td className={s.tdNum}>
                {Number.isFinite(a.rw_scaled) ? a.rw_scaled : '—'}
              </td>
              <td className={s.tdNum}>
                {Number.isFinite(a.math_scaled) ? a.math_scaled : '—'}
              </td>
              <td className={`${s.tdNum} ${s.tdComposite}`}>
                {Number.isFinite(a.composite_score)
                  ? a.composite_score
                  : '—'}
              </td>
              <td className={s.tdAction}>
                <Link
                  href={`/practice/test/attempt/${a.id}/results`}
                  className={actionLinkClass('outline')}
                >
                  View report<ArrowIcon />
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function shortMonth(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

// ──────────────────────────────────────────────────────────────
// ACT hub. Loads the distinct ACT forms (one card per source_test,
// with the form's format from act_forms), the student's completed
// attempts, and any attempt still in progress (Phase 3: the attempt
// row is the unit of work; its section plan says where the student
// is). Hands data to ActTestsHub.
// ──────────────────────────────────────────────────────────────

async function ActPracticeTestsPage({ user, supabase, timeAccommodation }) {
  // Pull every visible ACT question. Buckets by source_test ×
  // section so the hub can render per-section counts and timings on
  // each card. Page through every row so growing imports are not truncated.
  const [
    { data: questionRows },
    { data: attemptRows },
    { data: inProgress },
    { data: formRows, error: formError },
  ] = await Promise.all([
    loadActFormQuestions(supabase),
    supabase
      .from('act_practice_test_attempts')
      .select('id, source_test, status, started_at, finished_at, english_scaled, math_scaled, reading_scaled, science_scaled, composite_score, format, time_multiplier, sections')
      .eq('user_id', user.id)
      .eq('status', 'completed')
      .order('finished_at', { ascending: false }),
    supabase
      .from('act_practice_test_attempts')
      .select('id, source_test, sections, current_section_index, started_at, time_multiplier, practice_session_id')
      .eq('user_id', user.id)
      .eq('status', 'in_progress')
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('act_forms')
      .select('source_test, format, kind, display_name'),
  ]);

  if (formError) throw new Error('Could not load ACT form settings', { cause: formError });
  const formatByForm = new Map();
  const kindByForm = new Map();
  for (const r of formRows ?? []) {
    if (isActFormat(r.format)) formatByForm.set(r.source_test, r.format);
    if (isActFormKind(r.kind)) kindByForm.set(r.source_test, r.kind);
  }
  // Readable names: the admin's display_name or a default derived
  // from the key ("April 2026", "ACT Online Practice Test 1").
  const nameOf = actFormNamer(formRows);

  // Bucket per (source_test, section).
  const formAcc = new Map();
  for (const row of questionRows ?? []) {
    let f = formAcc.get(row.source_test);
    if (!f) {
      f = { source_test: row.source_test, sectionCounts: new Map(), total: 0 };
      formAcc.set(row.source_test, f);
    }
    f.total += 1;
    f.sectionCounts.set(row.section, (f.sectionCounts.get(row.section) ?? 0) + 1);
  }

  const forms = Array.from(formAcc.values())
    .map((f) => ({
      sourceTest: f.source_test,
      name: nameOf(f.source_test),
      ...assessActQuestions(questionRows.filter(q => q.source_test === f.source_test), {
        format: formatByForm.get(f.source_test), kind: kindByForm.get(f.source_test),
      }),
      total: f.total,
      sections: Array.from(f.sectionCounts.entries())
        .sort((a, b) => ACT_SECTIONS.indexOf(a[0]) - ACT_SECTIONS.indexOf(b[0]))
        .map(([section, count]) => ({ section, count })),
    }))
    .sort((a, b) => compareActForms(a.sourceTest, b.sourceTest));

  let resumeInfo = null;
  if (inProgress) {
    const plan = parsePlan(inProgress.sections);
    const idx = Math.min(inProgress.current_section_index ?? 0, Math.max(0, plan.length - 1));
    const cur = plan[idx] ?? null;
    const sessionId = cur?.session_id ?? inProgress.practice_session_id;
    const { data: session } = sessionId
      ? await supabase.from('practice_sessions')
          .select('pausedAt:filter_criteria->>pausedAt')
          .eq('id', sessionId).eq('user_id', user.id).eq('status', 'in_progress').maybeSingle()
      : { data: null };
    resumeInfo = {
      paused: Boolean(session?.pausedAt),
      attemptId: inProgress.id,
      sourceTest: inProgress.source_test,
      name: nameOf(inProgress.source_test),
      sectionIndex: idx,
      sectionCount: plan.length,
      plan,
      timeMultiplier: parseTimeMultiplier(inProgress.time_multiplier),
      sectionLabel: cur ? sectionLabel(cur.section) : null,
      sectionStatus: cur ? cur.status : null,
      startedAt: inProgress.started_at ?? null,
    };
  }

  const completed = attemptRows ?? [];
  const recentForChart = completed
    .filter((a) => Number.isFinite(a.composite_score))
    .slice(0, 6)
    .reverse();

  return (
    <ActTestsHub
      forms={forms}
      attempts={completed.map(({ sections, ...a }) => ({ ...a, name: nameOf(a.source_test), untimed: isUntimedPlan(sections) }))}
      resumeInfo={resumeInfo}
      defaultMultiplier={timeAccommodation}
      stats={<StatsStrip stats={buildActStats(completed)} />}
      chart={recentForChart.length >= 2 ? (
        <section className={s.card}>
          <div className={s.sectionLabel}>Recent composites</div>
          <TrendChart attempts={recentForChart} floor={1} ceil={36} step={2} labelOf={(a) => shortMonth(a.finished_at)} />
        </section>
      ) : null}
    />
  );
}
