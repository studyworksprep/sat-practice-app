// Overview → Score trend: the big picture of a student's scores, where
// the Overview used to show only the latest official test. One test at
// a time (SAT, or ACT for an ACT-only student). Rules come from
// lib/practice/score-progress.ts, the same ones behind the student's
// own Score progress card; the chart is that card's, drawn smaller.
//
//   four stats   official (superscore from two sittings, else the best
//                sitting) · latest practice test and its change · practice
//                gain since the first practice test · goal and points to go
//   the chart    total over time, official solid, practice dashed
//   recent       the last few tests, newest first, each with its change
//                against the previous test of the same kind
//   next test    the next registered official test date, if any
//
// The full history and the score records live on Tests & scores.

import Link from 'next/link';
import { formatCalendarDate, formatDate } from '@/lib/formatters';
import { ActionLink } from '@/lib/ui/ActionLink';
import { ScoreTrendChart } from '@/lib/practice/ScoreProgressCard';
import { buildScoreProgress, signed, TOTAL_SCALE, type ProgressRow } from '@/lib/practice/score-progress';
import type { OverviewData } from '../_load/overview';
import { profileHref } from '@/lib/tutor/student-page-paths';
import { CardHead } from './parts';
import o from './Overview.module.css';
import s from '../StudentDetail.module.css';

const RECENT_LIMIT = 4;

export function ScoreTrendCard({ d }: { d: OverviewData }) {
  const { student } = d;
  const test = d.actOnly ? 'act' : 'sat';
  const name = test === 'sat' ? 'SAT' : 'ACT';
  // The profile's target is an SAT score; ACT has none to draw.
  const p = buildScoreProgress(d.scoreRecords, test, test === 'sat' ? student.targetScore : null);
  const testsHref = profileHref(student.id, 'tests');
  const totalLabel = TOTAL_SCALE[test].label;

  const today = new Date().toISOString().slice(0, 10);
  const nextRegistration = test === 'sat' ? d.registrations.find((r) => r.test_date >= today) ?? null : null;

  const officialValue = p.superscore?.total ?? p.bestSitting?.total ?? null;
  const latest = p.latestPractice;
  // Points to go: from the official standing when there is one, else
  // from the latest practice test (labeled as such).
  const basis = officialValue ?? latest?.total ?? null;
  const toGo = p.target != null && basis != null ? Math.max(0, p.target - basis) : null;
  const recent = p.rows.slice(0, RECENT_LIMIT);

  return (
    <section className={`${s.card} ${o.trendCard}`}>
      <CardHead
        title={`${name} score trend`}
        tip={<>
          Every official {name} score and full {name} practice test, all time. Official scores are what
          colleges see; practice tests are estimates. The superscore takes each section&apos;s best
          official score and shows once there are two sittings. Change compares a test with the
          previous one of the same kind.
        </>}
      >
        <ActionLink href={testsHref}>Tests &amp; scores</ActionLink>
      </CardHead>

      {p.rows.length === 0 ? (
        <div className={s.emptyWithAction}>
          <p className={s.empty}>No official scores or full practice tests yet.</p>
          <ActionLink href={testsHref} variant="outline">Add an official score</ActionLink>
        </div>
      ) : (
        <>
          <div className={o.stats}>
            <Stat
              tone="navy"
              kind="official"
              label={p.superscore ? 'Superscore' : 'Best official'}
              value={officialValue ?? '—'}
              sub={p.superscore
                ? p.superscore.parts.map((pt) => `${pt.short} ${pt.score}`).join(' · ')
                : p.bestSitting
                  ? `${formatDate(p.bestSitting.date)}${p.bestSitting.selfReported ? ' · self-reported' : ''}`
                  : 'None yet'}
            />
            <Stat
              tone="math"
              label="Latest practice test"
              value={latest?.total ?? '—'}
              sub={latest ? formatDate(latest.date) : 'No full practice test'}
              change={latest?.change ?? null}
            />
            <Stat
              tone="violet"
              label="Practice gain"
              value={p.practiceGain == null ? '—' : signed(p.practiceGain)}
              sub={p.practiceGain != null && p.firstPractice
                ? `From ${p.firstPractice.total} on ${formatDate(p.firstPractice.date)}`
                : 'Needs two practice tests'}
              valueTone={p.practiceGain == null || p.practiceGain === 0 ? undefined : p.practiceGain > 0 ? 'up' : 'down'}
            />
            <Stat
              tone="gold"
              label="Goal"
              value={p.target ?? '—'}
              sub={p.target == null
                ? (test === 'sat' ? 'Set one under Settings' : 'No ACT goal recorded')
                : toGo == null
                  ? 'No score to measure from yet'
                  : toGo === 0
                    ? 'Reached'
                    : `${toGo} to go${officialValue == null ? ' (from practice)' : ''}`}
              valueTone={toGo === 0 ? 'up' : undefined}
            />
          </div>

          <ScoreTrendChart p={p} height={170} staff />

          <div className={o.recent}>
            <h3 className={o.recentTitle}>Recent tests</h3>
            <ul className={o.recentList}>
              {recent.map((r) => <RecentRow key={r.id} r={r} studentId={student.id} totalLabel={totalLabel} />)}
            </ul>
            {p.rows.length > RECENT_LIMIT && (
              <p className={s.cardFoot}>
                {p.rows.length - RECENT_LIMIT} more on <Link href={testsHref}>Tests &amp; scores</Link>.
              </p>
            )}
          </div>
        </>
      )}

      {nextRegistration && (
        <p className={o.nextTest}>
          <span className={o.nextTestLabel}>Next official SAT</span>
          {formatCalendarDate(nextRegistration.test_date)}
          <span className={s.muted}> · {daysUntilLabel(nextRegistration.test_date, today)}</span>
        </p>
      )}
    </section>
  );
}

function Stat({ tone, kind, label, value, sub, change, valueTone }: {
  tone: 'navy' | 'math' | 'violet' | 'gold';
  /** Badge for a stat whose label doesn't already say practice. */
  kind?: 'official';
  label: string;
  value: string | number;
  sub: string;
  change?: number | null;
  valueTone?: 'up' | 'down';
}) {
  return (
    <div className={`${o.stat} ${o[`tone_${tone}`]}`}>
      <span className={o.statLabel}>
        {label}
        {kind && <span className={o.kindOfficial}>Official</span>}
      </span>
      <span className={`${o.statValue} ${valueTone === 'up' ? o.up : valueTone === 'down' ? o.down : ''}`}>
        {value}
        {change != null && (
          <span className={`${o.change} ${change > 0 ? o.up : change < 0 ? o.down : ''}`}>{signed(change)}</span>
        )}
      </span>
      <span className={o.statSub}>{sub}</span>
    </div>
  );
}

function RecentRow({ r, studentId, totalLabel }: { r: ProgressRow; studentId: string; totalLabel: string }) {
  const parts = Object.values(r.sections).filter((v): v is number => typeof v === 'number');
  const body = (
    <>
      <span className={r.kind === 'official' ? o.kindOfficial : o.kindPractice}>
        {r.kind === 'official' ? 'Official' : 'Practice'}
      </span>
      <span className={o.recentName}>
        <span className={o.recentLabel}>
          {r.label}
          {r.selfReported && <span className={s.selfReported}>Self-reported</span>}
        </span>
        <span className={o.recentDate}>{formatDate(r.date)}</span>
      </span>
      <span className={o.recentScore} title={r.total == null ? 'Section scores only' : totalLabel}>
        {r.total ?? parts.join(' / ')}
      </span>
      <span className={`${o.recentChange} ${r.change == null ? '' : r.change > 0 ? o.up : r.change < 0 ? o.down : ''}`}>
        {r.change == null ? '' : signed(r.change)}
      </span>
    </>
  );
  // Practice tests open their report; official scores have none.
  return (
    <li>
      {r.kind === 'practice' ? (
        <Link href={`/tutor/students/${studentId}/tests/${r.id}/results`} className={`${o.recentRow} ${o.recentLink}`}>
          {body}
        </Link>
      ) : (
        <div className={o.recentRow}>{body}</div>
      )}
    </li>
  );
}

function daysUntilLabel(date: string, today: string): string {
  const days = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (days <= 0) return 'today';
  return `in ${days} day${days === 1 ? '' : 's'}`;
}
