// Shared statistics view, rendered for the student (their own
// /performance) and the tutor (/tutor/students/[id]/stats). One
// server component does the data load and renders the page; the two
// routes are thin auth wrappers that pass the right userId, URL
// state, and presentation copy.
//
// The page is descriptive: it shows what the student has answered and
// how it went. It does not say what to do next — that is the study
// plan's job (the dashboard's Tasks box and /plan). Tutors, and
// students who steer their own preparation, read the numbers and
// decide for themselves.
//
// Layout: PageHeader (with the date-range switch), a stat strip, then
// one tab at a time (links, `?tab=`, so each tab is a plain server
// render). With `embedded` (the tutor's student page, which has its own
// header and tab bar) there is no page header: the views and the date
// range sit in one row of switches above the stat strip.
//
//   - Overview     — score progress (student view: official scores and
//                    practice tests over time, ScoreProgressCard), then
//                    SAT accuracy by domain and difficulty, and the
//                    same split for practice vs practice tests
//   - All skills   — every SAT skill split by difficulty, grouped by
//                    domain or lowest accuracy first (`?sort=`), with
//                    Drill links for the student
//   - Weekly trend — accuracy vs volume by week
//   - Daily activity — one bar per day, the last 90 days at most
//   - By difficulty — difficulty + score-band tiles
//   - Test dates & scores — student only, when the page passes
//                    `testsPanel` (app/(student)/performance)
//
// `?range=` picks what the numbers cover: all time (the default), the
// last 90 days or the last 30 (lib/practice/stats-view.ts). The stat
// strip and every tab follow it.
//
// Accuracy is always shown next to the number of answers behind it,
// and split by difficulty wherever the data allows: a student who
// moves on to harder questions keeps a flat overall accuracy while
// getting better, and the split is what shows it.
//
// With a single focus (the student's SAT or ACT view), the Overview
// ends with the SAT vs ACT card for a student who has a score on both
// tests, drawn on the focused test's scale (SatActComparisonCard).
//
// `focus` picks the test: the student page follows the sidebar
// SAT/ACT switch; the tutor sees both.
//
// Loads run in parallel — get_student_skill_breakdown gives the SAT
// skill × difficulty counts, get_student_extended_stats the day /
// difficulty / score-band rollups, get_act_student_stats the ACT
// breakdown; the weekly trend (get_roster_weekly_trend) loads only on
// its own tab. RLS uses can_view() on attempts so a tutor only sees
// their own students' rows.

import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { createClient } from '@/lib/supabase/server';
import { formatCalendarDate } from '@/lib/formatters';
import { sectionLabel } from '@/lib/practice/act-taxonomy';
import { PageHeader } from '@/lib/ui/PageHeader';
import { BackLink } from '@/lib/ui/ActionLink';
import { IconTile } from '@/lib/ui/IconTile';
import { ToneTile } from '@/lib/ui/TintTile';
import {
  AccuracyIcon, CalendarIcon, LayersIcon, ProgressIcon, QuestionBankIcon, ScoreIcon,
  StreakIcon, TestIcon, TrendIcon,
} from '@/lib/ui/icons';
import { DifficultyBreakdownTable } from './DifficultyBreakdownTable';
import type { BreakdownLine } from './DifficultyBreakdownTable';
import { loadSatActScores } from './load-sat-act-scores';
import { SatActComparisonCard } from './SatActComparisonCard';
import { ScoreProgressCard } from './ScoreProgressCard';
import { WeeklyTrendChart } from './WeeklyTrendChart';
import { ReviewDailyMap } from './ReviewDailyMap';
import { MIN_SAMPLE, buildSatBreakdown, skillsByAccuracy } from './stats-breakdown';
import type { SkillLine } from './stats-breakdown';
import {
  ACTIVITY_MAX_DAYS,
  SKILL_SORTS,
  STATS_RANGES,
  STATS_TABS,
  TESTS_TAB,
  activityStartDay,
  rangeDays,
  rangeLabel,
  rangeStartIso,
  trendWeeks,
} from './stats-view';
import type { SkillSort, StatsRange, StatsTab } from './stats-view';
import s from './StudentStatsView.module.css';

import type { ViewRow } from '@/lib/types';

/** "All time" for the RPCs that take a required start timestamp. */
const EPOCH_ISO = '1970-01-01T00:00:00.000Z';

export type StatsFocus = 'sat' | 'act' | 'both';

interface Props {
  /** The student to render stats for. Tutor passes the route
   *  param; the student passes their own auth user.id. */
  userId: string;
  /** The route the tab links point at. */
  basePath: string;
  /** Query kept on every link (the student page's `?test=`). */
  keepQuery?: Record<string, string>;
  tab?: StatsTab;
  /** What the numbers cover. Defaults to all time. */
  range?: StatsRange;
  /** Order of the All skills table. Defaults to grouped by domain. */
  sort?: SkillSort;
  focus?: StatsFocus;
  /** Student only: show Drill links into the practice builder. */
  drill?: boolean;
  /** h1 text. Falls back to the student's name. */
  h1?: string;
  /** Breadcrumb label. Falls back to the student's name. */
  backLabel?: string;
  /** Breadcrumb href. Omit to hide the breadcrumb. */
  backHref?: string;
  /** Eyebrow line above the h1. Falls back to the range. */
  eyebrow?: string;
  /** Optional intro line beneath the h1. */
  subtitle?: string;
  /** Student only: content of the "Test dates & scores" tab (labeled
   *  "Official scores" in the ACT view). Without it the tab is hidden
   *  and `?tab=tests` shows the overview. */
  testsPanel?: ReactNode;
  /** Overrides the Test date tile (the student page passes the date
   *  their countdown uses; the tutor view shows the profile date). */
  testDate?: string | null;
  /** Single focus only: the goal score drawn on the score progress
   *  card (the active plan's goal, else the profile's SAT target). */
  scoreTarget?: number | null;
  /** Rendered inside another page's shell: no <main>, breadcrumb or
   *  page header (h1, eyebrow, subtitle and back link are not shown). */
  embedded?: boolean;
}

export async function StudentStatsView({
  userId,
  basePath,
  keepQuery = {},
  tab: requestedTab = 'overview',
  range = 'all',
  sort = 'domain',
  focus = 'both',
  drill = false,
  h1,
  backLabel,
  backHref,
  eyebrow,
  subtitle,
  testsPanel,
  testDate,
  scoreTarget,
  embedded = false,
}: Props) {
  const tab: StatsTab = requestedTab === TESTS_TAB.id && !testsPanel ? 'overview' : requestedTab;
  const tabs = testsPanel ? [...STATS_TABS, TESTS_TAB] : STATS_TABS;
  const supabase = await createClient();

  const nowMs = Date.now();
  const days = rangeDays(range);
  const rangeStart = rangeStartIso(range, nowMs);
  const sevenDaysAgo = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();

  const [
    { data: studentRows },
    { data: breakdownRows, error: breakdownError },
    { data: extendedRows },
    { data: actRows },
    satActScores,
  ] = await Promise.all([
    supabase
      .from('student_practice_stats')
      .select('user_id, first_name, last_name, email, week_attempts, target_sat_score, sat_test_date')
      .eq('user_id', userId),
    // SAT answers by skill × difficulty × source, in the range.
    supabase.rpc('get_student_skill_breakdown', {
      p_user_id: userId,
      ...(rangeStart ? { p_range_start: rangeStart } : {}),
    }),
    supabase.rpc('get_student_extended_stats', {
      p_user_id: userId,
      p_lookback_start: rangeStart ?? EPOCH_ISO,
    }),
    // ACT counterpart (Phase 4): per-section → per-category accuracy
    // and the 1–5 difficulty split, both inside the range.
    supabase.rpc('get_act_student_stats', {
      p_user_id: userId,
      p_week_ago: sevenDaysAgo,
      p_lookback_start: rangeStart ?? EPOCH_ISO,
    }),
    // Every SAT and ACT score, for the score progress and SAT vs ACT cards.
    focus === 'both' ? Promise.resolve([]) : loadSatActScores(supabase, userId),
  ]);

  if (!studentRows || studentRows.length === 0) notFound();
  if (breakdownError) throw breakdownError;

  const row = studentRows[0] as Pick<
    ViewRow<'student_practice_stats'>,
    'first_name' | 'last_name' | 'email' | 'week_attempts' | 'target_sat_score' | 'sat_test_date'
  >;
  const studentName =
    [row.first_name, row.last_name].filter(Boolean).join(' ') ||
    row.email ||
    'Student';
  const displayH1 = h1 ?? studentName;
  const displayBackLabel = backLabel ?? studentName;
  const displayEyebrow = eyebrow ?? `Statistics · ${rangeLabel(range).toLowerCase()}`;

  const weekAttempts = Number(row.week_attempts ?? 0);

  const breakdown = buildSatBreakdown(breakdownRows ?? []);

  const ext = (extendedRows as Array<{
    by_day:         Array<{ date: string; attempts: number | string; correct: number | string }> | null;
    by_difficulty:  Array<{ difficulty: number; attempts: number | string; correct: number | string }> | null;
    by_score_band:  Array<{ score_band: number; attempts: number | string; correct: number | string }> | null;
  }> | null)?.[0];

  // Days with answers inside the range, oldest first (SAT and ACT).
  const byDay = ext?.by_day ?? [];
  const firstDay = byDay[0]?.date ?? null;
  const daysPracticed = countDaysPracticed(byDay);
  // The daily chart draws one bar per day, so it stops at 90 days back.
  const activityStart = activityStartDay(range, nowMs);
  const dailyMap = buildDailyMapFromAgg(byDay.filter((d) => d.date >= activityStart));
  const byDifficulty = (ext?.by_difficulty ?? []).map((r) => ({
    difficulty: r.difficulty,
    attempts:   Number(r.attempts ?? 0),
    correct:    Number(r.correct  ?? 0),
  }));
  const byScoreBand = (ext?.by_score_band ?? []).map((r) => ({
    scoreBand: r.score_band,
    attempts:  Number(r.attempts ?? 0),
    correct:   Number(r.correct  ?? 0),
  }));

  // The weekly trend loads only on its own tab: for all time its
  // length depends on the first answer, which the batch above returns.
  const weeks = trendWeeks(range, firstDay, nowMs);
  const { data: trendRows } = tab === 'trend'
    ? await supabase.rpc('get_roster_weekly_trend', { p_roster: [userId], p_num_weeks: weeks })
    : { data: null };
  const weeklyTrend = (trendRows ?? []).map(
    (r: { start_iso: string; end_iso: string; attempts: number | string; correct: number | string; accuracy: number | string | null }) => ({
      startIso: r.start_iso,
      endIso:   r.end_iso,
      attempts: Number(r.attempts ?? 0),
      correct:  Number(r.correct ?? 0),
      accuracy: r.accuracy == null ? null : Number(r.accuracy),
    }),
  );

  // ACT breakdown — sections and categories, not domains and skills —
  // plus the ACT 1–5 difficulty split, all inside the range. (The
  // function's own totals are all-time, so the range totals are summed
  // from its sections.)
  const act = (actRows as Array<{
    week_attempts: number | string;
    per_section: Array<{
      section: string;
      correct: number | string;
      total: number | string;
      categories: Array<{ category: string; correct: number | string; total: number | string }> | null;
    }> | null;
    by_difficulty: Array<{ difficulty: number; attempts: number | string; correct: number | string }> | null;
  }> | null)?.[0];
  const actWeek = Number(act?.week_attempts ?? 0);
  const actSections = (act?.per_section ?? []).map((sec) => ({
    section: sec.section,
    label: sectionLabel(sec.section),
    correct: Number(sec.correct ?? 0),
    total: Number(sec.total ?? 0),
    categories: (sec.categories ?? [])
      .map((c) => ({
        name: c.category,
        correct: Number(c.correct ?? 0),
        total: Number(c.total ?? 0),
      }))
      // Lowest accuracy first inside the section.
      .sort((a, b) => a.correct / a.total - b.correct / b.total),
  }));
  const actTotal   = actSections.reduce((n, sec) => n + sec.total, 0);
  const actCorrect = actSections.reduce((n, sec) => n + sec.correct, 0);
  const actByDifficulty = (act?.by_difficulty ?? []).map((r) => ({
    difficulty: r.difficulty,
    attempts:   Number(r.attempts ?? 0),
    correct:    Number(r.correct  ?? 0),
  }));

  const showSat = focus !== 'act';
  const showAct = focus !== 'sat';

  // Stat-strip numbers for the focused test, inside the range. "This
  // week" is always the last 7 days (the view counts SAT and ACT, so
  // SAT = all − ACT).
  const sat = breakdown.total.all;
  const totals =
    focus === 'act'
      ? { total: actTotal, correct: actCorrect, week: actWeek }
      : focus === 'sat'
        ? { total: sat.total, correct: sat.correct, week: Math.max(0, weekAttempts - actWeek) }
        : { total: sat.total + actTotal, correct: sat.correct + actCorrect, week: weekAttempts };
  const accuracy = totals.total > 0 ? Math.round((totals.correct / totals.total) * 100) : null;

  const hasSatData = sat.total > 0;
  const sectionTone = (section: 'math' | 'rw') => (section === 'math' ? s.toneMath : s.toneRw);

  // Overview: one line per section and domain.
  const domainLines: BreakdownLine[] = breakdown.sections.flatMap((sec) => [
    {
      key: `section-${sec.section}`,
      label: <span className={sectionTone(sec.section)}>{sec.label}</span>,
      split: sec,
      group: true,
    },
    ...sec.domains.map((d) => ({
      key: `domain-${sec.section}-${d.code ?? d.name}`,
      label: d.name,
      split: d,
    })),
  ]);
  const sourceLines: BreakdownLine[] = [
    { key: 'practice', label: 'Practice', sub: 'Practice sets, assignments and review', split: breakdown.practice },
    { key: 'tests', label: 'Practice tests', sub: 'Timed full-length tests and sections', split: breakdown.tests },
  ];

  // All skills: grouped by domain, or one flat list by accuracy.
  const drillHref = (skill: string) =>
    `/practice/start?test=sat&skill=${encodeURIComponent(skill)}`;
  const drillLink = (sk: SkillLine) =>
    drill && sk.inTaxonomy ? (
      <Link href={drillHref(sk.name)} className={s.drillBtn} aria-label={`Drill ${sk.name}`}>
        Drill
      </Link>
    ) : null;
  const skillLines: BreakdownLine[] = sort === 'accuracy'
    ? skillsByAccuracy(breakdown).map((sk) => ({
        key: `skill-${sk.section}-${sk.domainName}-${sk.code ?? sk.name}`,
        label: sk.name,
        sub: (
          <>
            <span className={sectionTone(sk.section)}>{sk.section === 'math' ? 'Math' : 'RW'}</span>
            {' · '}
            {sk.domainName}
          </>
        ),
        split: sk,
        action: drillLink(sk),
      }))
    : breakdown.sections.flatMap((sec) =>
        sec.domains.flatMap((d) => [
          {
            key: `domain-${sec.section}-${d.code ?? d.name}`,
            label: d.name,
            sub: <span className={sectionTone(sec.section)}>{sec.label}</span>,
            split: d,
            group: true,
          },
          ...d.skills.map((sk) => ({
            key: `skill-${sec.section}-${d.code ?? d.name}-${sk.code ?? sk.name}`,
            label: sk.name,
            split: sk,
            action: drillLink(sk),
          })),
        ]),
      );

  // Every link keeps the rest of the URL state.
  const hrefFor = (next: { tab?: StatsTab; range?: StatsRange; sort?: SkillSort }) => {
    const t = next.tab ?? tab;
    const r = next.range ?? range;
    const o = next.sort ?? sort;
    const qs = new URLSearchParams(keepQuery);
    if (t !== 'overview') qs.set('tab', t);
    if (r !== 'all') qs.set('range', r);
    if (t === 'skills' && o !== 'domain') qs.set('sort', o);
    const q = qs.toString();
    return q ? `${basePath}?${q}` : basePath;
  };
  const tabHref = (id: StatsTab) => hrefFor({ tab: id });

  // "… in the last 90 days" / "… so far", for hints and empty states.
  const rangePhrase = days == null ? 'so far' : `in the last ${days} days`;
  const noPractice = (kind: string) =>
    days == null ? `No ${kind}practice yet.` : `No ${kind}practice in the last ${days} days.`;

  const tabLabel = (t: (typeof tabs)[number]) =>
    focus === 'act' && t.id === 'skills' ? 'All categories'
      : focus === 'act' && t.id === TESTS_TAB.id ? 'Official scores'
        : t.label;
  const rangeSwitch = (
    <nav className={s.switch} aria-label="Date range">
      {STATS_RANGES.map((r) => (
        <Link
          key={r.id}
          href={hrefFor({ range: r.id })}
          className={r.id === range ? `${s.switchItem} ${s.switchOn}` : s.switchItem}
          aria-current={r.id === range ? 'true' : undefined}
          scroll={false}
        >
          {r.label}
        </Link>
      ))}
    </nav>
  );
  const Shell = embedded ? 'div' : 'main';

  return (
    <Shell className={embedded ? s.embedded : s.container}>
      {!embedded && backHref && (
        <BackLink href={backHref}>{displayBackLabel}</BackLink>
      )}

      {embedded ? (
        <div className={s.toolbar}>
          <nav className={s.switch} aria-label="Statistics views">
            {tabs.map((t) => (
              <Link
                key={t.id}
                href={tabHref(t.id)}
                className={t.id === tab ? `${s.switchItem} ${s.switchOn}` : s.switchItem}
                aria-current={t.id === tab ? 'page' : undefined}
                scroll={false}
              >
                {tabLabel(t)}
              </Link>
            ))}
          </nav>
          {rangeSwitch}
        </div>
      ) : (
        <PageHeader
          eyebrow={displayEyebrow}
          title={displayH1}
          description={subtitle}
          actions={rangeSwitch}
        />
      )}

      {/* ---------- Stat strip ---------- */}
      <section className={s.statsRow} aria-label="Summary">
        <ToneTile icon={QuestionBankIcon}
          label="Questions answered"
          value={totals.total.toLocaleString()}
          sub={`${totals.week.toLocaleString()} this week`}
        />
        <ToneTile icon={AccuracyIcon}
          label="Accuracy"
          value={accuracy == null ? '—' : `${accuracy}%`}
          sub={accuracy == null ? 'No answers yet' : `${totals.correct.toLocaleString()} of ${totals.total.toLocaleString()} correct`}
          tone={accuracyTone(accuracy)}
        />
        <ToneTile icon={StreakIcon} neutralPalette="cyan"
          label="Days practiced"
          value={days == null ? daysPracticed.toLocaleString() : `${daysPracticed} of ${days}`}
          sub={days == null
            ? (firstDay ? `Since ${formatCalendarDate(firstDay)}` : 'No practice yet')
            : `Last ${days} days`}
        />
        {showSat && (
          <ToneTile icon={CalendarIcon} neutralPalette="violet"
            label="Test date"
            value={formatCalendarDate(testDate === undefined ? row.sat_test_date : testDate) || '—'}
            sub={row.target_sat_score ? `Target ${row.target_sat_score.toLocaleString()}` : 'No target set'}
            href={testsPanel ? tabHref(TESTS_TAB.id) : undefined}
          />
        )}
      </section>

      {/* ---------- Tabs (embedded: the switch row above) ---------- */}
      {!embedded && (
        <nav className={s.tabs} aria-label="Statistics views">
          {tabs.map((t) => (
            <Link
              key={t.id}
              href={tabHref(t.id)}
              className={t.id === tab ? `${s.tab} ${s.tabOn}` : s.tab}
              aria-current={t.id === tab ? 'page' : undefined}
              scroll={false}
            >
              {tabLabel(t)}
            </Link>
          ))}
        </nav>
      )}

      {tab === TESTS_TAB.id && testsPanel}

      {tab === 'overview' && (
        <>
          {/* Scores are all time whatever the range: a score history is
              short and reads best whole (the card says so). */}
          {focus !== 'both' && (
            <ScoreProgressCard
              records={satActScores}
              test={focus}
              target={scoreTarget ?? (focus === 'sat' ? row.target_sat_score : null)}
              scoresHref={testsPanel ? tabHref(TESTS_TAB.id) : undefined}
            />
          )}
          {showSat && (hasSatData ? (
            <>
              <section className={s.card}>
                <div className={s.cardHead}>
                  <h2 className={s.h2}>
                    <IconTile icon={AccuracyIcon} palette="navy" size="sm" />
                    {focus === 'both' ? 'SAT · accuracy by domain and difficulty' : 'Accuracy by domain and difficulty'}
                  </h2>
                  <p className={s.cardHint}>
                    Every SAT answer {rangePhrase}. Each cell shows accuracy
                    and the answers behind it; with fewer than {MIN_SAMPLE} answers
                    you see the count alone.
                  </p>
                </div>
                <DifficultyBreakdownTable firstColumn="Section · domain" lines={domainLines} />
                <p className={s.coverage}>
                  {breakdown.skillCounts.measured} of {breakdown.skillCounts.total} skills
                  have {MIN_SAMPLE} or more answers
                  {' · '}{breakdown.skillCounts.thin} have fewer
                  {' · '}{breakdown.skillCounts.untried} not tried yet.{' '}
                  <Link href={tabHref('skills')} className={s.inlineLink} scroll={false}>
                    See every skill →
                  </Link>
                </p>
              </section>

              <section className={s.card}>
                <div className={s.cardHead}>
                  <h2 className={s.h2}>
                    <IconTile icon={TestIcon} palette="amber" size="sm" />
                    {focus === 'both' ? 'SAT · practice and practice tests' : 'Practice and practice tests'}
                  </h2>
                  <p className={s.cardHint}>
                    The same answers, split by where they were given.
                  </p>
                </div>
                <DifficultyBreakdownTable firstColumn="Answered in" lines={sourceLines} />
              </section>
            </>
          ) : (
            focus === 'sat' && (
              <EmptyCard>
                {noPractice('SAT ')}
                {drill && <> <Link href="/practice/start?test=sat">Build a practice set</Link> and your numbers start here.</>}
              </EmptyCard>
            )
          ))}

          {showAct && (actTotal > 0 ? (
            <DomainSummary
              title="ACT sections"
              tone="act"
              rows={actSections.map((sec) => ({ name: sec.label, correct: sec.correct, total: sec.total }))}
            />
          ) : (
            focus === 'act' && (
              <EmptyCard>
                {noPractice('ACT ')}
                {drill && <> <Link href="/practice/start?test=act">Start an ACT set</Link> and your numbers start here.</>}
              </EmptyCard>
            )
          ))}

          {focus !== 'both' && <SatActComparisonCard records={satActScores} scale={focus} />}
        </>
      )}

      {tab === 'skills' && (
        <>
          {showSat && (
            <section className={s.card}>
              <div className={`${s.cardHead} ${s.cardHeadSplit}`}>
                <div className={s.cardHeadText}>
                  <h2 className={s.h2}><IconTile icon={LayersIcon} palette="violet" size="sm" />{focus === 'both' ? 'SAT skills' : 'Every skill'}</h2>
                  <p className={s.cardHint}>
                    {sort === 'accuracy'
                      ? <>Skills with answers {rangePhrase}, lowest accuracy first.</>
                      : <>Every SAT skill, answered or not, {rangePhrase}.</>}
                    {' '}Each cell shows accuracy and the answers behind it;
                    with fewer than {MIN_SAMPLE} answers you see the count alone.
                  </p>
                </div>
                <nav className={s.switch} aria-label="Skill order">
                  {SKILL_SORTS.map((o) => (
                    <Link
                      key={o.id}
                      href={hrefFor({ sort: o.id })}
                      className={o.id === sort ? `${s.switchItem} ${s.switchOn}` : s.switchItem}
                      aria-current={o.id === sort ? 'true' : undefined}
                      scroll={false}
                    >
                      {o.label}
                    </Link>
                  ))}
                </nav>
              </div>
              {skillLines.length > 0 && (
                <DifficultyBreakdownTable
                  firstColumn={sort === 'accuracy' ? 'Skill' : 'Domain · skill'}
                  lines={skillLines}
                  withActions={drill}
                  actionLabel="Drill"
                />
              )}
              {sort === 'accuracy' && breakdown.skillCounts.untried > 0 && (
                <p className={s.coverage}>
                  {skillLines.length === 0
                    ? <>No SAT answers {rangePhrase}, so there is nothing to rank yet.</>
                    : <>
                        {breakdown.skillCounts.untried}{' '}
                        {breakdown.skillCounts.untried === 1 ? 'skill has' : 'skills have'} no
                        answers {rangePhrase} and {breakdown.skillCounts.untried === 1 ? 'is' : 'are'} not
                        ranked here.
                      </>}
                  {' '}
                  <Link href={hrefFor({ sort: 'domain' })} className={s.inlineLink} scroll={false}>
                    See every skill by domain →
                  </Link>
                </p>
              )}
            </section>
          )}

          {showAct && (actSections.length > 0 ? (
            <section className={s.card}>
              <div className={s.cardHead}>
                <h2 className={s.h2}><IconTile icon={LayersIcon} palette="violet" size="sm" />ACT sections and categories</h2>
                <p className={s.cardHint}>
                  Every ACT answer {rangePhrase}, by section and category.
                  Categories are listed lowest accuracy first.
                </p>
              </div>
              <table className={s.skillTable}>
                <thead>
                  <tr>
                    <th className={s.skillTh}>Section · category</th>
                    <th className={s.skillThR}>Attempts</th>
                    <th className={s.skillThR}>Correct</th>
                    <th className={s.skillThR}>Accuracy</th>
                  </tr>
                </thead>
                <tbody>
                  {actSections.map((sec) => {
                    const secPct = sec.total > 0 ? Math.round((sec.correct / sec.total) * 100) : 0;
                    return [
                      <tr key={sec.section}>
                        <td><div className={s.skillName}>{sec.label}</div></td>
                        <td className={s.skillTd}>{sec.total}</td>
                        <td className={s.skillTd}>{sec.correct}</td>
                        <td className={`${s.skillTd} ${pctToneClass(secPct)}`}>{secPct}%</td>
                      </tr>,
                      ...sec.categories.map((cat) => {
                        const pct = cat.total > 0 ? Math.round((cat.correct / cat.total) * 100) : 0;
                        return (
                          <tr key={`${sec.section}-${cat.name}`}>
                            <td>
                              <div className={s.skillSub}>
                                <span className={s.subjectAct}>{sec.label}</span>
                                {' · '}
                                {cat.name}
                              </div>
                            </td>
                            <td className={s.skillTd}>{cat.total}</td>
                            <td className={s.skillTd}>{cat.correct}</td>
                            <td className={`${s.skillTd} ${pctToneClass(pct)}`}>{pct}%</td>
                          </tr>
                        );
                      }),
                    ];
                  })}
                </tbody>
              </table>
            </section>
          ) : (
            focus === 'act' && <EmptyCard>{noPractice('ACT ')}</EmptyCard>
          ))}
        </>
      )}

      {tab === 'trend' && (weeklyTrend.length > 0 ? (
        <section className={s.card}>
          <div className={s.cardHead}>
            <h2 className={s.h2}><IconTile icon={TrendIcon} palette="success" size="sm" />Weekly progress</h2>
            <p className={s.cardHint}>
              Weekly accuracy (gold line) against question volume (cyan
              bars) over the last {weeks} weeks, SAT and ACT together.
              Empty weeks are left as gaps, not drawn as 0%.
            </p>
          </div>
          <WeeklyTrendChart
            trend={weeklyTrend}
            labels={{
              latest: 'This week',
              average: `${weeks}-week avg`,
              delta: 'Δ vs prior',
              latestSubEmpty: 'No practice this week',
              deltaSub: 'This week vs prior weeks',
              chart: `Accuracy and question volume by week, last ${weeks} weeks`,
            }}
          />
        </section>
      ) : (
        <EmptyCard>No practice in the last {weeks} weeks.</EmptyCard>
      ))}

      {tab === 'activity' && (dailyMap.days.length > 0 ? (
        <section className={s.card}>
          <div className={s.cardHead}>
            <h2 className={s.h2}><IconTile icon={CalendarIcon} palette="cyan" size="sm" />Daily activity</h2>
            <p className={s.cardHint}>
              One bar per calendar day, SAT and ACT together
              {days != null && days <= ACTIVITY_MAX_DAYS
                ? ` — the last ${days} days`
                : ` — the last ${ACTIVITY_MAX_DAYS} days, whatever range is selected`}.
              Bar height shows question volume; color
              shows accuracy — green ≥80%, amber 50–79%, red &lt;50%. Slate
              marks days with no practice.
            </p>
          </div>
          <ReviewDailyMap dailyMap={dailyMap} />
        </section>
      ) : (
        <EmptyCard>No practice in the last {Math.min(days ?? ACTIVITY_MAX_DAYS, ACTIVITY_MAX_DAYS)} days.</EmptyCard>
      ))}

      {tab === 'difficulty' && (
        <>
          {showSat && (byDifficulty.length > 0 || byScoreBand.length > 0) && (
            <section className={s.cardRow}>
              {byDifficulty.length > 0 && (
                <div className={s.card}>
                  <div className={s.cardHead}>
                    <h2 className={s.h2}><IconTile icon={ProgressIcon} palette="amber" size="sm" />{focus === 'both' ? 'SAT by difficulty' : 'By difficulty'}</h2>
                    <p className={s.cardHint}>
                      How accuracy holds up as questions get harder. A steep
                      drop from medium to hard is the classic &quot;solid
                      fundamentals, struggles when stretched&quot; signal.
                    </p>
                  </div>
                  <DiffTiles
                    tiles={byDifficulty.map((d) => ({
                      key: d.difficulty,
                      label: difficultyLabel(d.difficulty),
                      className: diffClass(d.difficulty),
                      correct: d.correct,
                      attempts: d.attempts,
                    }))}
                  />
                </div>
              )}
              {byScoreBand.length > 0 && (
                <div className={s.card}>
                  <div className={s.cardHead}>
                    <h2 className={s.h2}><IconTile icon={ScoreIcon} palette="violet" size="sm" />By score band</h2>
                    <p className={s.cardHint}>
                      College Board score bands 1–7. Finer-grained than the
                      three difficulty buckets — useful for spotting a plateau
                      inside one difficulty.
                    </p>
                  </div>
                  <DiffTiles
                    tiles={byScoreBand.map((d) => ({
                      key: d.scoreBand,
                      label: `Band ${d.scoreBand}`,
                      className: `sw-band-${d.scoreBand}`,
                      correct: d.correct,
                      attempts: d.attempts,
                    }))}
                  />
                </div>
              )}
            </section>
          )}
          {showAct && actByDifficulty.length > 0 && (
            <section className={s.card}>
              <div className={s.cardHead}>
                <h2 className={s.h2}><IconTile icon={ProgressIcon} palette="amber" size="sm" />{focus === 'both' ? 'ACT by difficulty' : 'By difficulty'}</h2>
                <p className={s.cardHint}>ACT questions are rated 1 (easiest) to 5 (hardest).</p>
              </div>
              <DiffTiles
                tiles={actByDifficulty.map((d) => ({
                  key: d.difficulty,
                  label: `Difficulty ${d.difficulty}`,
                  className: actDiffClass(d.difficulty),
                  correct: d.correct,
                  attempts: d.attempts,
                }))}
              />
            </section>
          )}
          {!(showSat && (byDifficulty.length > 0 || byScoreBand.length > 0)) &&
            !(showAct && actByDifficulty.length > 0) && (
              <EmptyCard>{noPractice('')}</EmptyCard>
            )}
        </>
      )}
    </Shell>
  );
}

// ──────────────────────────────────────────────────────────────

function DomainSummary({
  title,
  tone,
  rows,
}: {
  title: string;
  tone: 'math' | 'rw' | 'act';
  rows: Array<{ name: string; correct: number; total: number }>;
}) {
  const correct = rows.reduce((n, r) => n + r.correct, 0);
  const total = rows.reduce((n, r) => n + r.total, 0);
  const toneClass = tone === 'math' ? s.toneMath : tone === 'rw' ? s.toneRw : s.toneAct;
  return (
    <section className={`${s.card} ${s.domainCard}`}>
      <div className={s.domainHead}>
        <h2 className={`${s.domainTitle} ${toneClass}`}>{title}</h2>
        <span className={s.domainTotal}>{correct} of {total} correct</span>
      </div>
      <ul className={s.domainList}>
        {rows.map((r) => {
          const enough = r.total >= MIN_SAMPLE;
          const pct = r.total > 0 ? Math.round((r.correct / r.total) * 100) : 0;
          return (
            <li key={r.name} className={s.domainRow}>
              <span className={s.domainName}>{r.name}</span>
              <span className={s.domainNums}>
                {r.total === 0
                  ? '0 answered · not enough yet'
                  : enough
                    ? <>{r.correct} / {r.total} · <span className={pctToneClass(pct)}>{pct}%</span></>
                    : `${r.correct} / ${r.total} · not enough yet`}
              </span>
              <span className={s.domainBar} aria-hidden="true">
                <span
                  className={`${s.domainFill} ${enough ? pctFillClass(pct) : s.fillThin}`}
                  style={{ width: `${r.total > 0 ? Math.max(pct, 2) : 0}%` }}
                />
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function DiffTiles({
  tiles,
}: {
  tiles: Array<{ key: number; label: string; className: string; correct: number; attempts: number }>;
}) {
  return (
    <div className={s.diffRow}>
      {tiles.map((d) => {
        const pct = d.attempts > 0 ? Math.round((d.correct / d.attempts) * 100) : null;
        return (
          <div key={d.key} className={`${s.diffTile} ${d.className}`}>
            <div className={s.diffLabel}>{d.label}</div>
            <div className={s.diffValue}>{d.correct} / {d.attempts}</div>
            {pct != null && <div className={s.diffPct}>{pct}%</div>}
          </div>
        );
      })}
    </div>
  );
}

function EmptyCard({ children }: { children: ReactNode }) {
  return <section className={`${s.card} ${s.emptyCard}`}>{children}</section>;
}

// ──────────────────────────────────────────────────────────────

// Adapt the SQL aggregate's [{date, attempts, correct}] rows to
// the ReviewDailyMap shape: { days, firstDay, lastDay, totalAttempts },
// with empty calendar days filled in from first practice through
// today so the strip reads as a continuous timeline (gap days =
// "no practice").
function buildDailyMapFromAgg(
  rows: Array<{ date: string; attempts: number | string; correct: number | string }>,
): { days: Array<{ date: string; attempts: number; correct: number }>; firstDay: string | null; lastDay: string | null; totalAttempts: number } {
  if (!rows.length) {
    return { days: [], firstDay: null, lastDay: null, totalAttempts: 0 };
  }
  const byDay = new Map<string, { attempts: number; correct: number }>();
  let totalAttempts = 0;
  for (const r of rows) {
    const att = Number(r.attempts ?? 0);
    const cor = Number(r.correct  ?? 0);
    byDay.set(r.date, { attempts: att, correct: cor });
    totalAttempts += att;
  }
  const firstIso = [...byDay.keys()].sort()[0];
  const lastIso = new Date().toISOString().slice(0, 10);
  const days: Array<{ date: string; attempts: number; correct: number }> = [];
  const cursor = new Date(`${firstIso}T00:00:00Z`);
  const end = new Date(`${lastIso}T00:00:00Z`);
  while (cursor <= end) {
    const iso = cursor.toISOString().slice(0, 10);
    const entry = byDay.get(iso) ?? { attempts: 0, correct: 0 };
    days.push({ date: iso, ...entry });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return { days, firstDay: firstIso, lastDay: lastIso, totalAttempts };
}

function countDaysPracticed(rows: Array<{ attempts: number | string }>): number {
  let n = 0;
  for (const r of rows) if (Number(r.attempts ?? 0) > 0) n += 1;
  return n;
}

function difficultyLabel(d: number): string {
  if (d === 1) return 'Easy';
  if (d === 2) return 'Medium';
  if (d === 3) return 'Hard';
  return `Difficulty ${d}`;
}

function diffClass(d: number): string {
  if (d === 1) return s.diffEasy;
  if (d === 2) return s.diffMed;
  if (d === 3) return s.diffHard;
  return '';
}

/** ACT difficulty is 1–5: 1–2 read as easy, 3 as medium, 4–5 as hard. */
function actDiffClass(d: number): string {
  if (d <= 2) return s.diffEasy;
  if (d === 3) return s.diffMed;
  return s.diffHard;
}

function pctToneClass(pct: number): string {
  if (pct >= 75) return s.pctGood;
  if (pct >= 50) return s.pctOk;
  return s.pctBad;
}

function pctFillClass(pct: number): string {
  if (pct >= 75) return s.fillGood;
  if (pct >= 50) return s.fillOk;
  return s.fillBad;
}

function accuracyTone(pct: number | null): 'good' | 'ok' | 'bad' | undefined {
  if (pct == null) return undefined;
  if (pct >= 80) return 'good';
  if (pct >= 50) return 'ok';
  return 'bad';
}
