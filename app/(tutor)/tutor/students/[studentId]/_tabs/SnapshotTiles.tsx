// The five tiles that open the Overview: latest score against the goal,
// test date, plan, accuracy, last active (with curriculum coverage).

import { formatCalendarDate, formatRelativeShort } from '@/lib/formatters';
import { adherenceSummaryLine, ADHERENCE_LABELS } from '@/lib/plan/adherence';
import type { ComponentType } from 'react';
import { IconTile } from '@/lib/ui/IconTile';
import { AccuracyIcon, CalendarIcon, ClockIcon, GoalIcon, ScoreIcon } from '@/lib/ui/icons';
import type { OverviewData } from '../_load/overview';
import o from './Overview.module.css';
import s from '../StudentDetail.module.css';

type Palette = 'navy' | 'gold' | 'cyan' | 'violet' | 'math' | 'slate';

export function SnapshotTiles({ d }: { d: OverviewData }) {
  const { student, activity, scoreSummary, planState, coverage } = d;
  const days = daysUntil(student.satTestDate);
  const adherence = planState.adherence;
  const scoreSub = [
    student.targetScore != null ? `goal ${student.targetScore}` : 'no goal set',
    scoreSummary.startingScore != null ? `started ${scoreSummary.startingScore}` : null,
  ].filter(Boolean).join(' · ');

  return (
    <section aria-label="Snapshot" className={s.tiles}>
      {d.actOnly ? <LatestActTile d={d} /> : <Tile label="Latest score" value={scoreSummary.finalScore ?? '—'} sub={scoreSub} icon={ScoreIcon} palette="gold" />}
      <Tile
        icon={CalendarIcon}
        palette="cyan"
        label="Test date"
        value={days == null ? 'Not set' : days < 0 ? 'Past' : days === 0 ? 'Today' : `${days} day${days === 1 ? '' : 's'}`}
        sub={student.satTestDate
          ? `SAT · ${formatCalendarDate(student.satTestDate)}`
          : d.actOnly ? 'ACT test dates can’t be recorded yet' : 'Add one under Tests & scores'}
      />
      <Tile
        icon={GoalIcon}
        palette="violet"
        label="Plan"
        value={adherence ? ADHERENCE_LABELS[adherence.status] : planState.draft ? 'Draft' : 'No plan'}
        sub={adherence ? adherenceSummaryLine(adherence) : planState.draft ? 'Awaiting your review' : 'Build one from Study plan'}
        tone={adherence?.status === 'behind' ? 'bad' : adherence?.status === 'on_track' || adherence?.status === 'ahead' ? 'good' : undefined}
      />
      <Tile
        icon={AccuracyIcon}
        palette="math"
        label="Accuracy"
        value={activity.accuracy != null ? `${activity.accuracy}%` : '—'}
        sub={activity.totalAttempts > 0
          ? `${activity.correctAttempts.toLocaleString()} of ${activity.totalAttempts.toLocaleString()} · ${activity.weekAttempts} this week`
          : 'No questions answered yet'}
        tone={activity.accuracy == null ? undefined : activity.accuracy >= 80 ? 'good' : activity.accuracy < 50 ? 'bad' : undefined}
      />
      <Tile
        icon={ClockIcon}
        palette="slate"
        label="Last active"
        value={formatRelativeShort(activity.lastActivityAt) ?? '—'}
        sub={coverage.total > 0
          ? `${coverage.started} of ${coverage.total} units covered${coverage.decayed > 0 ? ` · ${coverage.decayed} decayed` : ''}`
          : undefined}
      />
    </section>
  );
}

/** ACT-only students: the latest official ACT composite when there is
 *  one, else the latest practice test's composite, or its one section
 *  score for a single-section test. */
function LatestActTile({ d }: { d: OverviewData }) {
  const official = d.actOfficialScores[0];
  if (official) {
    return (
      <Tile
        icon={ScoreIcon}
        palette="gold"
        label="Latest ACT"
        value={official.composite_score}
        sub={`Official · ${formatCalendarDate(official.test_date)}${official.self_reported ? ' · self-reported' : ''}`}
      />
    );
  }
  const latest = d.latestAct;
  if (!latest) return <Tile icon={ScoreIcon} palette="gold" label="Latest ACT" value="—" sub="No ACT practice tests yet" />;
  const single = latest.composite == null && latest.sections.length === 1 ? latest.sections[0] : null;
  const value = latest.composite ?? single?.[1] ?? '—';
  const what = latest.composite != null ? 'Composite' : single ? `${single[0]} only` : 'No composite';
  return <Tile icon={ScoreIcon} palette="gold" label="Latest ACT" value={value} sub={`${what} · ${latest.formName}`} />;
}

export function Tile({ label, value, sub, tone, icon, palette }: {
  label: string;
  value: string | number;
  sub?: string;
  tone?: 'good' | 'bad';
  /** With a palette, the tile is tinted in that color and wears the icon. */
  icon?: ComponentType<{ size?: number; className?: string }>;
  palette?: Palette;
}) {
  return (
    <div className={[s.tile, palette ? o.tintTile : null, palette ? o[`tint_${palette}`] : null].filter(Boolean).join(' ')}>
      {palette ? (
        <div className={o.tileHead}>
          {icon && <IconTile icon={icon} palette={palette} size="sm" />}
          <span className={s.tileLabel}>{label}</span>
        </div>
      ) : (
        <div className={s.tileLabel}>{label}</div>
      )}
      <div className={[s.tileValue, tone === 'good' ? s.tileGood : tone === 'bad' ? s.tileBad : null].filter(Boolean).join(' ')}>
        {value}
      </div>
      {sub && <div className={s.tileSub}>{sub}</div>}
    </div>
  );
}

function daysUntil(date: string | null): number | null {
  if (!date) return null;
  const target = Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(target)) return null;
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((target - today) / 86_400_000);
}
