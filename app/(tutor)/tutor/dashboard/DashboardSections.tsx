// Server-rendered dashboard sections: the count tiles, the "Needs your
// attention" summary (how many students have each problem; the roster
// lists them, most urgent first), and "Your students". The data comes
// from lib/tutor/dashboard-attention (pure) via the page.
//
// Visuals follow the 2026-12 student-profile revamp: tinted tiles with
// an IconTile, colored rows, buttons instead of text links.

import type { ComponentType } from 'react';
import Link from 'next/link';
import { formatRelativeShort } from '@/lib/formatters';
import {
  ACTIVITY_LOOKBACK_DAYS,
  IDLE_DAYS,
  type AttentionSummary,
  type DashboardTiles,
  type StudentSignals,
} from '@/lib/tutor/dashboard-attention';
import { ActionLink, ArrowIcon } from '@/lib/ui/ActionLink';
import { IconTile } from '@/lib/ui/IconTile';
import { InfoTip } from '@/lib/ui/InfoTip';
import {
  CalendarIcon, ClipboardCheckIcon, ClockIcon, CorrectIcon, GoalIcon, PracticeIcon,
} from '@/lib/ui/icons';
import s from './Dashboard.module.css';

const STUDENTS_LIMIT = 8;

type Icon = ComponentType<{ size?: number; className?: string }>;
type Palette = 'success' | 'violet' | 'amber' | 'danger' | 'cyan' | 'slate' | 'navy' | 'math' | 'gold' | 'pink' | 'rw';

/** The problems buildAttention flags, in the order the card lists them. */
const PROBLEMS: ReadonlyArray<{
  key: 'planBehind' | 'overdueAssignments' | 'idle'; label: string; icon: Icon; palette: Palette; href: string; action: string;
}> = [
  { key: 'planBehind', label: 'Behind on their study plan', icon: GoalIcon, palette: 'violet', href: '/tutor/roster', action: 'Roster' },
  { key: 'overdueAssignments', label: 'Have overdue assignments', icon: ClipboardCheckIcon, palette: 'danger', href: '/tutor/assignments', action: 'Assignments' },
  { key: 'idle', label: `No practice in ${IDLE_DAYS}+ days`, icon: ClockIcon, palette: 'amber', href: '/tutor/roster', action: 'Roster' },
];

export function CountTiles({ tiles }: { tiles: DashboardTiles }) {
  const practicedPct = tiles.total > 0 ? Math.round((tiles.practicedThisWeek / tiles.total) * 100) : 0;
  const notPracticed = tiles.total - tiles.practicedThisWeek;
  return (
    <section aria-label="This week" className={s.tiles}>
      <Tile
        icon={PracticeIcon}
        palette="success"
        label="Practiced this week"
        value={tiles.practicedThisWeek}
        of={tiles.total}
        meter={practicedPct}
        sub={tiles.total === 0 ? undefined : notPracticed === 0 ? 'Everyone has practiced' : `${notPracticed} haven’t yet`}
      />
      <Tile
        icon={GoalIcon}
        palette="violet"
        label="Behind on their plan"
        value={tiles.behind}
        alert={tiles.behind > 0}
        sub={tiles.behind > 0 ? 'Listed first on the roster' : 'Everyone is on pace'}
        href={tiles.behind > 0 ? '/tutor/roster' : undefined}
        action="Roster"
      />
      <Tile
        icon={ClipboardCheckIcon}
        palette={tiles.lateAssignments > 0 ? 'danger' : 'slate'}
        label="Overdue assignments"
        value={tiles.lateAssignments}
        alert={tiles.lateAssignments > 0}
        sub={tiles.lateAssignments > 0 ? 'Past their due date' : 'Nothing overdue'}
        href={tiles.lateAssignments > 0 ? '/tutor/assignments' : undefined}
        action="Assignments"
      />
      <Tile
        icon={CalendarIcon}
        palette="cyan"
        label="Tests coming up"
        value={tiles.testsSoon}
        sub="In the next 30 days"
      />
    </section>
  );
}

function Tile({ label, value, of, sub, icon, palette, alert, meter, href, action }: {
  label: string; value: number; of?: number; sub?: string; icon: Icon; palette: Palette;
  alert?: boolean; meter?: number; href?: string; action?: string;
}) {
  const body = (
    <>
      <span className={s.tileHead}>
        <IconTile icon={icon} palette={palette} size="sm" />
        <span className={s.tileLabel}>{label}</span>
      </span>
      <span className={[s.tileValue, alert ? s.tileValue_alert : null].filter(Boolean).join(' ')}>
        {value}
        {of != null && <span className={s.tileOf}> of {of}</span>}
      </span>
      {meter != null && (
        <span className={s.tileMeter} aria-hidden="true">
          <span className={s.tileMeterFill} style={{ width: `${meter}%` }} />
        </span>
      )}
      {(sub || href) && (
        <span className={s.tileFoot}>
          {sub && <span className={s.tileSub}>{sub}</span>}
          {href && action && <span className={s.tileGo}>{action}<ArrowIcon /></span>}
        </span>
      )}
    </>
  );
  const cls = [s.tile, s.tintTile, s[`tint_${palette}`], href ? s.tileLink : null].filter(Boolean).join(' ');
  return href
    ? <Link href={href} className={cls}>{body}</Link>
    : <div className={cls}>{body}</div>;
}

export function AttentionSummaryCard({ summary }: { summary: AttentionSummary }) {
  return (
    <section className={s.card} aria-labelledby="attention-heading">
      <div className={s.cardHeader}>
        <div>
          <h2 id="attention-heading" className={s.cardTitle}>
            Needs your attention
            {summary.students > 0 && (
              <InfoTip label="these counts">
                The roster lists these students first. Archive anyone you no longer
                tutor (the roster&apos;s ⋯ menu) to take them off these counts.
              </InfoTip>
            )}
          </h2>
          <p className={s.cardSub}>
            {summary.students === 0
              ? 'Everyone is on track this week.'
              : `${studentCount(summary.students)} in all. A student can count under more than one problem.`}
          </p>
        </div>
        <ActionLink href="/tutor/roster">Roster</ActionLink>
      </div>
      {summary.students === 0 ? (
        <p className={s.allClear}>
          <IconTile icon={CorrectIcon} palette="success" size="sm" />
          No one is behind, overdue, or idle. Nice work.
        </p>
      ) : (
        <ul className={s.problemList}>
          {PROBLEMS.map(({ key, label, icon, palette, href, action }) => {
            const n = summary[key];
            const rowCls = [s.problemRow, n > 0 ? s[`tint_${palette}`] : s.problemRow_zero].filter(Boolean).join(' ');
            const inner = (
              <>
                <IconTile icon={n > 0 ? icon : CorrectIcon} palette={n > 0 ? palette : 'success'} size="md" />
                <span className={s.problemLabel}>{label}</span>
                <span className={s.problemCount}>
                  <span className={s.problemValue}>{n}</span>
                  {n === 1 ? ' student' : ' students'}
                </span>
                {n > 0 && <span className={s.problemGo}>{action}<ArrowIcon /></span>}
              </>
            );
            return (
              <li key={key}>
                {n > 0
                  ? <Link href={href} className={rowCls}>{inner}</Link>
                  : <div className={rowCls}>{inner}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function StudentsPanel({ students, nowMs }: { students: StudentSignals[]; nowMs: number }) {
  // Most recently active first; never-active students last, by name.
  const ordered = [...students].sort((a, b) =>
    (b.lastActiveAt ?? '').localeCompare(a.lastActiveAt ?? '') || a.name.localeCompare(b.name));
  const shown = ordered.slice(0, STUDENTS_LIMIT);
  return (
    <aside className={`${s.card} ${s.studentsPanel}`} aria-labelledby="students-heading">
      <div className={s.cardHeader}>
        <h2 id="students-heading" className={s.cardTitle}>Your students</h2>
        <ActionLink href="/tutor/roster">Roster</ActionLink>
      </div>
      <ul className={s.studentList}>
        {shown.map((st) => {
          const test = upcomingTest(st.testDate, nowMs);
          const flags = [
            st.planBehind ? 'Behind plan' : null,
            st.overdueAssignments > 0 ? `${st.overdueAssignments} overdue` : null,
          ].filter(Boolean) as string[];
          const pct = st.latestScore != null && st.goalScore ? scoreToGoalPct(st.latestScore, st.goalScore) : null;
          return (
            <li key={st.id}>
              <Link href={`/tutor/students/${st.id}`} prefetch={false} className={s.studentRow}>
                <span className={`${s.avatar} ${s[`avatar_${avatarTone(st.id)}`]}`} aria-hidden="true">{initials(st.name)}</span>
                <span className={s.studentMain}>
                  <span className={s.studentName}>{st.name}</span>
                  <span className={s.studentMeta}>
                    <span className={st.lastActiveAt ? undefined : s.studentIdle}>
                      {st.lastActiveAt
                        ? `Active ${formatRelativeShort(st.lastActiveAt)}`
                        : `Not active in ${ACTIVITY_LOOKBACK_DAYS}+ days`}
                    </span>
                    {test && <span className={s.testChip}>Test {test}</span>}
                    {flags.map((f) => <span key={f} className={s.flagChip}>{f}</span>)}
                  </span>
                </span>
                <span className={s.studentScore}>
                  <span className={s.studentScoreValue}>{st.latestScore ?? '—'}</span>
                  {pct != null ? (
                    <span className={s.goalTrack} title={`Goal ${st.goalScore}`}>
                      <span className={`${s.goalFill} ${pct >= 100 ? s.goalMet : ''}`} style={{ width: `${pct}%` }} />
                    </span>
                  ) : null}
                  <span className={s.studentScoreGoal}>{st.goalScore ? `goal ${st.goalScore}` : 'no goal set'}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      <p className={s.cardFoot}>
        {students.length > STUDENTS_LIMIT
          ? `Showing the ${STUDENTS_LIMIT} most recently active of ${students.length}. `
          : ''}
        Score is the latest SAT practice test; the bar shows progress toward the goal from 400.
      </p>
    </aside>
  );
}

function upcomingTest(testDate: string | null, nowMs: number): string | null {
  if (!testDate) return null;
  const d = new Date(`${testDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.getTime() < nowMs - 86_400_000) return null;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** Share of the way from the SAT floor (400) to the goal, 0–100. */
function scoreToGoalPct(score: number, goal: number): number {
  const floor = 400;
  if (goal <= floor) return 100;
  return Math.max(4, Math.min(100, Math.round(((score - floor) / (goal - floor)) * 100)));
}

const AVATAR_TONES = ['navy', 'cyan', 'violet', 'gold', 'math', 'pink'] as const;
function avatarTone(id: string): (typeof AVATAR_TONES)[number] {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return AVATAR_TONES[Math.abs(h) % AVATAR_TONES.length];
}

function initials(name: string): string {
  const parts = name.replace(/@.*/, '').split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
}

function studentCount(n: number): string {
  return `${n} ${n === 1 ? 'student' : 'students'}`;
}
