// Score progress: the first card on the student's Performance Overview.
// Server Component. One test at a time (the sidebar's SAT/ACT choice);
// rules in ./score-progress.ts, rows from ./load-sat-act-scores.ts.
//
// Layout: four headline tiles (best official sitting, official
// superscore, latest practice test, practice change since the first
// test), the total over time, the same over time for each section as
// small multiples, then every test in a table. All time, whatever date
// range the rest of the page is set to: a score history is short and
// reads best whole.
//
// Encoding: one hue (the test's color, as on the SAT vs ACT card), so
// official vs practice is carried by the mark, not by color — filled
// markers on a solid line for official scores, hollow markers on a
// dashed line for practice tests (estimates). The two are never joined.
// Hover detail is SVG <title>; every number is also in the table.

import Link from 'next/link';
import { formatDate, parseLocalOrIso } from '@/lib/formatters';
import type { ConcordanceTest } from './sat-act-concordance';
import type { ScoreRecord } from './sat-act-comparison';
import {
  buildScoreProgress,
  progressAxis,
  signed,
  TOTAL_SCALE,
  type ProgressRow,
  type ScoreProgress,
  type SectionKey,
} from './score-progress';
import s from './ScoreProgressCard.module.css';
import { IconTile } from '@/lib/ui/IconTile';
import { ScoreIcon } from '@/lib/ui/icons';

const TEST_NAME: Record<ConcordanceTest, string> = { sat: 'SAT', act: 'ACT' };

function reportHref(test: ConcordanceTest, row: ProgressRow): string | null {
  if (row.kind !== 'practice') return null;
  return test === 'sat'
    ? `/practice/test/attempt/${row.id}/results`
    : `/practice/test/act/attempt/${row.id}/results`;
}

export function ScoreProgressCard({ records, test, target, scoresHref }: {
  records: readonly ScoreRecord[];
  test: ConcordanceTest;
  target?: number | null;
  /** Where official scores are added (the Test dates & scores tab). */
  scoresHref?: string;
}) {
  const p = buildScoreProgress(records, test, target);
  const name = TEST_NAME[test];
  const tone = test === 'sat' ? s.toneSat : s.toneAct;

  return (
    <section className={`${s.card} ${tone}`} aria-labelledby="score-progress-title">
      <div className={s.head}>
        <div>
          <h2 id="score-progress-title" className={s.title}><IconTile icon={ScoreIcon} palette="gold" size="sm" />Score progress</h2>
          <p className={s.sub}>
            Every official {name} score and {name} practice test, all time. Official scores are what
            colleges see; practice tests are estimates of where you&apos;d score.
          </p>
        </div>
        {scoresHref && (
          <Link href={scoresHref} className={s.headLink} scroll={false}>
            {p.officialCount > 0 ? 'Official scores →' : 'Add official scores →'}
          </Link>
        )}
      </div>

      {p.rows.length === 0 ? (
        <p className={s.empty}>
          No {name} scores yet. <Link href="/practice/tests">Take a practice test</Link>
          {scoresHref && <> or <Link href={scoresHref} scroll={false}>add an official score</Link></>}
          {' '}and your progress starts here.
        </p>
      ) : (
        <>
          <Tiles p={p} />
          <TotalChart p={p} />
          {p.sections.length > 0 && (
            <div className={s.multiples}>
              {p.sections.map((d) => (
                <SectionChart key={d.key} p={p} section={d.key} label={d.label} scale={d} />
              ))}
            </div>
          )}
          <ScoreTable p={p} />
        </>
      )}
    </section>
  );
}

// ── Tiles ────────────────────────────────────────────────────────────

function Tiles({ p }: { p: ScoreProgress }) {
  const total = TOTAL_SCALE[p.test].label;
  const best = p.bestSitting;
  const latest = p.latestPractice;
  const targetLine = p.target != null && p.toGo != null
    ? (p.toGo === 0 ? `Target ${p.target} reached` : `${p.toGo} to go to ${p.target}`)
    : null;

  return (
    <div className={s.tiles}>
      <Tile
        label="Best official score"
        value={best?.total ?? null}
        sub={best
          ? `${total} · ${formatDate(best.date)}${p.officialCount > 1 ? ' · best single sitting' : ''}`
          : 'No official score yet'}
        note={p.superscore ? null : targetLine}
        official
      />
      <Tile
        label="Superscore"
        value={p.superscore?.total ?? null}
        sub={p.superscore
          ? p.superscore.parts.map((pt) => `${pt.short} ${pt.score} (${formatDate(pt.date)})`).join(' · ')
          : p.officialCount === 1 ? 'Needs a second official test' : 'From two or more official tests'}
        note={p.superscore ? targetLine : null}
        official
      />
      <Tile
        label="Latest practice test"
        value={latest?.total ?? null}
        sub={latest ? `${latest.label} · ${formatDate(latest.date)}` : 'No full practice test yet'}
        note={latest?.change != null ? `${signed(latest.change)} vs the one before` : null}
      />
      <Tile
        label="Practice test change"
        value={p.practiceGain == null ? null : signed(p.practiceGain)}
        sub={p.practiceGain != null && p.firstPractice
          ? `Since your first, ${formatDate(p.firstPractice.date)} (${p.firstPractice.total})`
          : 'Needs two full practice tests'}
        tone={p.practiceGain == null ? undefined : p.practiceGain > 0 ? 'up' : p.practiceGain < 0 ? 'down' : undefined}
      />
    </div>
  );
}

function Tile({ label, value, sub, note, official = false, tone }: {
  label: string;
  value: number | string | null;
  sub: string;
  note?: string | null;
  official?: boolean;
  tone?: 'up' | 'down';
}) {
  const valueCls = [s.tileValue, tone === 'up' ? s.up : tone === 'down' ? s.down : ''].join(' ');
  return (
    <div className={s.tile}>
      <span className={s.tileLabel}>
        {label}
        <span className={official ? s.kindOfficial : s.kindPractice}>{official ? 'Official' : 'Practice'}</span>
      </span>
      <span className={valueCls}>{value ?? '—'}</span>
      <span className={s.tileSub}>{sub}</span>
      {note && <span className={s.tileNote}>{note}</span>}
    </div>
  );
}

// ── Charts ───────────────────────────────────────────────────────────

/** Horizontal inset, in % of the plot width, so edge markers aren't cut. */
const X_INSET = 4;

interface Pt { row: ProgressRow; value: number }

function Plot({ points, scale, height, target, title, valueName, compact = false, staff = false }: {
  points: Pt[];
  scale: { min: number; max: number };
  height: number;
  target?: number | null;
  title: string;
  valueName: string;
  compact?: boolean;
  /** A tutor is looking: hover text says "self-reported", not "you entered it". */
  staff?: boolean;
}) {
  const padTop = compact ? 14 : 20;
  const padBottom = 24;
  const onAxis = target != null && target >= scale.min && target <= scale.max ? target : null;
  const axis = progressAxis([...points.map((pt) => pt.value), ...(onAxis != null ? [onAxis] : [])], scale);
  const t0 = points.length ? Date.parse(points[0].row.date) : 0;
  const t1 = points.length ? Date.parse(points[points.length - 1].row.date) : 0;
  const x = (date: string) => (t1 === t0 ? 50 : X_INSET + ((100 - 2 * X_INSET) * (Date.parse(date) - t0)) / (t1 - t0));
  const y = (v: number) => padTop + (1 - (v - axis.min) / Math.max(1, axis.max - axis.min)) * (height - padTop - padBottom);

  const series = (['official', 'practice'] as const).map((kind) => points.filter((pt) => pt.row.kind === kind));
  // Direct labels on each series' latest point; the second drops below
  // its marker when the two would collide.
  const ends = series.map((pts) => pts[pts.length - 1]).filter((pt): pt is Pt => pt != null);
  const collide = ends.length === 2
    && Math.abs(x(ends[0].row.date) - x(ends[1].row.date)) < 14 && Math.abs(y(ends[0].value) - y(ends[1].value)) < 16;
  const below = collide ? (y(ends[0].value) > y(ends[1].value) ? ends[0].row.id : ends[1].row.id) : null;

  const spanDays = (t1 - t0) / 86_400_000;
  const xLabels = points.length === 0 ? [] : t1 === t0
    ? [{ at: 50, text: formatDate(points[0].row.date), anchor: 'middle' as const }]
    : [
        { at: 0, text: formatDate(points[0].row.date), anchor: 'start' as const },
        ...(!compact && spanDays > 120
          ? [1 / 3, 2 / 3].map((f) => ({
              at: X_INSET + (100 - 2 * X_INSET) * f,
              text: monthYear(new Date(t0 + (t1 - t0) * f).toISOString().slice(0, 10)),
              anchor: 'middle' as const,
            }))
          : []),
        { at: 100, text: formatDate(points[points.length - 1].row.date), anchor: 'end' as const },
      ];

  return (
    <div className={s.chart}>
      <div className={s.yAxis} aria-hidden="true" style={{ height }}>
        {axis.ticks.map((t) => <span key={t} style={{ top: y(t) - 7 }}>{t}</span>)}
      </div>
      <svg className={s.plot} width="100%" height={height} role="img"
        aria-label={`${title}. Every score is listed in the table below.`}>
        {axis.ticks.map((t) => <line key={t} x1="0" x2="100%" y1={y(t)} y2={y(t)} className={s.grid} />)}
        {onAxis != null && (
          <g>
            <line x1="0" x2="100%" y1={y(onAxis)} y2={y(onAxis)} className={s.target} />
            <text x="0" y={y(onAxis) - 5} className={s.targetLabel}>Target {onAxis}</text>
          </g>
        )}
        {series.map((pts) => pts.slice(1).map((pt, i) => (
          <line key={`seg-${pt.row.id}`}
            x1={`${x(pts[i].row.date)}%`} y1={y(pts[i].value)} x2={`${x(pt.row.date)}%`} y2={y(pt.value)}
            className={pt.row.kind === 'official' ? s.lineOfficial : s.linePractice} />
        )))}
        {points.map((pt) => {
          const px = x(pt.row.date);
          const end = ends.some((e) => e.row.id === pt.row.id);
          const anchor = px > 88 ? 'end' : px < 12 ? 'start' : 'middle';
          return (
            <g key={pt.row.id} className={s.pt}>
              <circle cx={`${px}%`} cy={y(pt.value)}
                r={(compact ? 4 : 5) + (pt.row.kind === 'official' ? 1.5 : 0)}
                className={pt.row.kind === 'official' ? s.mk : `${s.mk} ${s.mkHollow}`} />
              {end && (
                <text x={`${px}%`} y={pt.row.id === below ? y(pt.value) + 18 : y(pt.value) - 10}
                  textAnchor={anchor} className={s.endLabel}>
                  {pt.value}
                </text>
              )}
              <circle cx={`${px}%`} cy={y(pt.value)} r={12} className={s.hit}>
                <title>{pointTitle(pt, valueName, staff)}</title>
              </circle>
            </g>
          );
        })}
        {xLabels.map((l) => (
          <text key={`${l.at}-${l.text}`} x={`${l.at}%`} y={height - 6} textAnchor={l.anchor} className={s.xLabel}>{l.text}</text>
        ))}
      </svg>
    </div>
  );
}

function pointTitle(pt: Pt, valueName: string, staff = false): string {
  const source = pt.row.kind === 'official'
    ? `${pt.row.label}${pt.row.selfReported ? (staff ? ' (self-reported)' : ' (you entered it)') : ''}`
    : `Practice test (estimate): ${pt.row.label}`;
  return `${valueName} ${pt.value} · ${source} · ${formatDate(pt.row.date)}`;
}

function monthYear(iso: string): string {
  return parseLocalOrIso(iso).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

function chronologicalPoints(p: ScoreProgress, pick: (r: ProgressRow) => number | null | undefined): Pt[] {
  return [...p.rows].reverse().flatMap((row) => {
    const value = pick(row);
    return typeof value === 'number' ? [{ row, value }] : [];
  });
}

function Legend({ p }: { p: ScoreProgress }) {
  const hasOfficial = p.rows.some((r) => r.kind === 'official');
  const hasPractice = p.rows.some((r) => r.kind === 'practice');
  return (
    <span className={s.legend}>
      {hasOfficial && (
        <span className={s.legendItem}><Glyph hollow={false} /> Official</span>
      )}
      {hasPractice && (
        <span className={s.legendItem}><Glyph hollow /> Practice test (estimate)</span>
      )}
      {p.target != null && (
        <span className={s.legendItem}>
          <svg width="22" height="12" viewBox="0 0 22 12" aria-hidden="true" className={s.glyph}>
            <line x1="1" x2="21" y1="6" y2="6" className={s.target} />
          </svg>
          Target
        </span>
      )}
    </span>
  );
}

function Glyph({ hollow }: { hollow: boolean }) {
  return (
    <svg width="22" height="12" viewBox="0 0 22 12" aria-hidden="true" className={s.glyph}>
      <line x1="1" x2="21" y1="6" y2="6" className={hollow ? s.linePractice : s.lineOfficial} />
      <circle cx="11" cy="6" r="4" className={hollow ? `${s.mk} ${s.mkHollow}` : s.mk} />
    </svg>
  );
}

/** The total-over-time chart alone, with its legend, for a summary
 *  card elsewhere (the tutor's student Overview). `p` comes from
 *  buildScoreProgress. */
export function ScoreTrendChart({ p, height = 180, staff = false }: { p: ScoreProgress; height?: number; staff?: boolean }) {
  const scale = TOTAL_SCALE[p.test];
  const points = chronologicalPoints(p, (r) => r.total);
  return (
    <figure className={`${s.figure} ${p.test === 'sat' ? s.toneSat : s.toneAct}`}>
      <figcaption className={s.figHead}>
        <span className={s.figTitle}>{TEST_NAME[p.test]} {scale.label.toLowerCase()} over time</span>
        <Legend p={p} />
      </figcaption>
      {points.length > 0 ? (
        <Plot points={points} scale={scale} height={height} target={p.target} staff={staff}
          title={`${TEST_NAME[p.test]} ${scale.label.toLowerCase()} scores over time`} valueName={scale.label} />
      ) : (
        <p className={s.note}>No full-length scores yet, so there is no {scale.label.toLowerCase()} to draw.</p>
      )}
    </figure>
  );
}

function TotalChart({ p }: { p: ScoreProgress }) {
  const scale = TOTAL_SCALE[p.test];
  const points = chronologicalPoints(p, (r) => r.total);
  const sectionOnly = p.rows.filter((r) => r.total == null).length;
  return (
    <figure className={s.figure}>
      <figcaption className={s.figHead}>
        <span className={s.figTitle}>{TEST_NAME[p.test]} {scale.label.toLowerCase()} over time</span>
        <Legend p={p} />
      </figcaption>
      {points.length > 0 ? (
        <Plot points={points} scale={scale} height={220} target={p.target}
          title={`${TEST_NAME[p.test]} ${scale.label.toLowerCase()} scores over time`} valueName={scale.label} />
      ) : (
        <p className={s.note}>No full-length scores yet, so there is no {scale.label.toLowerCase()} to draw.</p>
      )}
      {sectionOnly > 0 && (
        <p className={s.note}>
          {sectionOnly === 1 ? 'One practice test' : `${sectionOnly} practice tests`} covered only some
          sections, so {sectionOnly === 1 ? 'it has' : 'they have'} no {scale.label.toLowerCase()} and
          {sectionOnly === 1 ? ' appears' : ' appear'} in the section charts only.
        </p>
      )}
    </figure>
  );
}

function SectionChart({ p, section, label, scale }: {
  p: ScoreProgress;
  section: SectionKey;
  label: string;
  scale: { min: number; max: number };
}) {
  const points = chronologicalPoints(p, (r) => r.sections[section]);
  const latest = points[points.length - 1];
  return (
    <figure className={s.multiple}>
      <figcaption className={s.multipleHead}>
        <span className={s.figTitle}>{label}</span>
        {latest && <span className={s.multipleMeta}>Latest {latest.value}</span>}
      </figcaption>
      <Plot points={points} scale={scale} height={130} compact
        title={`${label} scores over time`} valueName={label} />
    </figure>
  );
}

// ── Table ────────────────────────────────────────────────────────────

function ScoreTable({ p }: { p: ScoreProgress }) {
  const total = TOTAL_SCALE[p.test].label;
  return (
    <div className={s.tableWrap}>
      <table className={s.table}>
        <caption className={s.tableCaption}>Every test, newest first</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Test</th>
            <th scope="col" className={s.num}>{total}</th>
            {p.sections.map((d) => <th key={d.key} scope="col" className={s.num}>{d.short}</th>)}
            <th scope="col" className={s.num} title="Against the previous test of the same kind">Change</th>
          </tr>
        </thead>
        <tbody>
          {p.rows.map((r) => {
            const href = reportHref(p.test, r);
            return (
              <tr key={r.id}>
                <td className={s.date}>{formatDate(r.date)}</td>
                <td>
                  <span className={r.kind === 'official' ? s.kindOfficial : s.kindPractice}>
                    {r.kind === 'official' ? 'Official' : 'Practice'}
                  </span>{' '}
                  {href ? <Link href={href} className={s.rowLink}>{r.label}</Link> : r.label}
                </td>
                <td className={`${s.num} ${s.totalCell}`}>{r.total ?? '—'}</td>
                {p.sections.map((d) => (
                  <td key={d.key} className={s.num}>{r.sections[d.key] ?? '—'}</td>
                ))}
                <td className={`${s.num} ${r.change == null ? '' : r.change > 0 ? s.up : r.change < 0 ? s.down : ''}`}>
                  {r.change == null ? '—' : signed(r.change)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className={s.note}>
        Change compares each test with the previous one of the same kind: official with official,
        practice with practice.
      </p>
    </div>
  );
}
