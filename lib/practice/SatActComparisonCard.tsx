// SAT vs ACT: a student's SAT and ACT scores on one scale, converted
// with the official 2018 ACT/SAT concordance. Server Component, rendered
// on the student's Performance page (both the SAT and ACT views, on the
// sidebar test's scale) and on the tutor's Tests & scores tab (with a
// scale switch). Renders nothing unless the student has a total on each
// test. Rules: ./sat-act-comparison.ts; data: ./load-sat-act-scores.ts.
//
// Layout: head-to-head tables (official, then practice tests — like with
// like), a verdict sentence only when earned, then one timeline on ONE
// y-scale: the other test's totals are converted and drawn as diamonds,
// with the native score first in each tooltip. Hover detail is SVG
// <title>; the same numbers are in the table view under the chart.

import Link from 'next/link';
import { formatDate, parseLocalOrIso } from '@/lib/formatters';
import type { ConcordanceMeasure, ConcordanceTest } from './sat-act-concordance';
import {
  buildHeadToHead,
  buildTimeline,
  hasBothTests,
  KIND_LABELS,
  MEASURE_LABELS,
  otherTest,
  scoreName,
  timelineAxis,
  verdictSentence,
  type ComparisonSide,
  type HeadToHead,
  type ScoreRecord,
  type TimelinePoint,
  type Verdict,
} from './sat-act-comparison';
import s from './SatActComparisonCard.module.css';

const TEST_NAME: Record<ConcordanceTest, string> = { sat: 'SAT', act: 'ACT' };

export function SatActComparisonCard({ records: loaded, scale, scaleHref, markSelfReported = false }: {
  records: readonly ScoreRecord[];
  /** The y-scale and the side converted to: the sidebar test for a
   *  student, the switch's choice for a tutor. */
  scale: ConcordanceTest;
  /** Tutor only: links that redraw the card on either scale. */
  scaleHref?: (scale: ConcordanceTest) => string;
  /** Tutor only: label official scores the student entered as
   *  self-reported (the lib/practice/official-tests.ts convention). */
  markSelfReported?: boolean;
}) {
  if (!hasBothTests(loaded)) return null;
  const records = markSelfReported
    ? loaded.map((r) => (r.selfReported ? { ...r, label: `${r.label} (self-reported)` } : r))
    : loaded;
  const pairs = buildHeadToHead(records);
  const points = buildTimeline(records, scale);
  const hasSections = pairs.some((h) => h.rows.some((r) => r.measure !== 'total'));

  return (
    <section className={s.card} aria-labelledby="sat-act-title">
      <div className={s.head}>
        <div>
          <h2 id="sat-act-title" className={s.title}>SAT vs ACT</h2>
          <p className={s.sub}>
            Both tests on the {TEST_NAME[scale]} scale, converted with the official ACT/SAT
            concordance: the same table colleges use to compare SAT and ACT scores.
          </p>
        </div>
        {scaleHref && (
          <nav className={s.scaleSwitch} aria-label="Scale">
            {(['sat', 'act'] as const).map((t) => (
              <Link key={t} href={scaleHref(t)} scroll={false}
                className={t === scale ? `${s.scaleOpt} ${s.scaleOn}` : s.scaleOpt}
                aria-current={t === scale ? 'true' : undefined}>
                {TEST_NAME[t]} scale
              </Link>
            ))}
          </nav>
        )}
      </div>

      {pairs.length === 0
        ? <p className={s.note}>{mixedKindsNote(records)}</p>
        : pairs.map((h) => <PairBlock key={h.kind} h={h} scale={scale} />)}

      {hasSections && (
        <p className={s.foot}>
          The section rows are a rougher comparison. ACT has said its enhanced composite still lines
          up with this table, but hasn&apos;t said the same for section scores.
        </p>
      )}

      <Timeline points={points} scale={scale} />
    </section>
  );
}

/** No pairing: every SAT total is one kind and every ACT total the other. */
function mixedKindsNote(records: readonly ScoreRecord[]): string {
  const satOfficial = records.some((r) => r.test === 'sat' && r.kind === 'official');
  const [official, practice] = satOfficial ? ['SAT', 'ACT'] : ['ACT', 'SAT'];
  return `The ${official} scores on record are official and the ${practice} scores are from practice tests, `
    + 'so the two aren’t set head to head: a practice-test estimate and an official score aren’t like for like. '
    + 'The timeline below shows both.';
}

// ── Head to head ─────────────────────────────────────────────────────

function rowLabel(measure: ConcordanceMeasure, scale: ConcordanceTest): string {
  if (measure === 'math') return 'Math';
  return `${MEASURE_LABELS[measure][scale]} ↔ ${MEASURE_LABELS[measure][otherTest(scale)]}`;
}

/** Native score in a cell: the row names the measure, so Math cells
 *  drop it; Reading cells keep "RW" / "E+R" (the ACT side is a sum). */
function cellName(test: ConcordanceTest, measure: ConcordanceMeasure, score: number): string {
  return measure === 'math' ? `${TEST_NAME[test]} ${score}` : scoreName(test, measure, score);
}

function PairBlock({ h, scale }: { h: HeadToHead; scale: ConcordanceTest }) {
  const order: ConcordanceTest[] = [scale, otherTest(scale)];
  const total = h.rows.find((row) => row.measure === 'total') ?? null;
  return (
    <div className={s.block}>
      <h3 className={s.blockTitle}>
        {KIND_LABELS[h.kind]}
        {h.kind === 'practice' && <span className={s.estimate}>estimates</span>}
      </h3>
      <table className={s.h2h}>
        <thead>
          <tr>
            <td className={s.corner} />
            {order.map((t) => (
              <th key={t} scope="col">
                <span className={s.colTest}><Glyph test={t} converted={t !== scale} /> {TEST_NAME[t]}</span>
                {total && (
                  <span className={s.colMeta}>{formatDate(total[t].record.date)} · {total[t].record.label}</span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {h.rows.map((row) => (
            <tr key={row.measure} className={row.measure === 'total' ? undefined : s.rough}>
              <th scope="row">
                {rowLabel(row.measure, scale)}
                {row.measure !== 'total' && <span className={s.roughTag}>rougher</span>}
              </th>
              {order.map((t) => (
                <td key={t}>
                  <Cell side={row[t]} measure={row.measure} showMeta={!total || row[t].record.id !== total[t].record.id} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {h.verdict && total && (
        <p className={`${s.verdict} ${verdictClass(h.verdict)}`}>
          {verdictSentence(h.verdict, { sat: total.sat.native, act: total.act.native }, scale)}
        </p>
      )}
    </div>
  );
}

function verdictClass(v: Verdict): string {
  if (v.kind === 'stronger') return v.test === 'sat' ? s.verdictSat : s.verdictAct;
  return s.verdictNeutral;
}

function Cell({ side, measure, showMeta }: { side: ComparisonSide; measure: ConcordanceMeasure; showMeta: boolean }) {
  const eq = side.equivalent;
  const parts = measure === 'rw' ? side.record.rwParts : null;
  return (
    <>
      <span className={s.native}>{cellName(side.test, measure, side.native)}</span>{' '}
      {eq ? (
        <span className={s.equiv}>
          ≈ {cellName(otherTest(side.test), measure, eq.score)}
          {eq.range && <span className={s.range}> ({eq.range[0]}–{eq.range[1]})</span>}
        </span>
      ) : (
        <span className={`${s.equiv} ${s.equivOff}`}>· below the concordance table</span>
      )}
      {parts && <span className={s.cellMeta}>English {parts.english} + Reading {parts.reading}</span>}
      {showMeta && <span className={s.cellMeta}>{formatDate(side.record.date)} · {side.record.label}</span>}
    </>
  );
}

// ── Timeline ─────────────────────────────────────────────────────────

const H = 200;
const PAD_TOP = 22;
const PAD_BOTTOM = 26;
/** Horizontal inset, in % of the plot width, so edge markers aren't cut. */
const X_INSET = 4;

function pointTitle(p: TimelinePoint, scale: ConcordanceTest): string {
  const native = scoreName(p.test, 'total', p.native);
  const onScale = p.converted
    ? p.value == null
      ? ' (below the concordance table)'
      : ` ≈ ${scoreName(scale, 'total', p.value)}${p.range ? ` (${p.range[0]}–${p.range[1]})` : ''}`
    : '';
  const source = p.kind === 'official' ? p.label : `Practice test (estimate): ${p.label}`;
  return `${native}${onScale} · ${source} · ${formatDate(p.date)}`;
}

function monthYear(iso: string): string {
  return parseLocalOrIso(iso).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

function Timeline({ points, scale }: { points: TimelinePoint[]; scale: ConcordanceTest }) {
  const drawn = points.filter((p): p is TimelinePoint & { value: number } => p.value != null);
  const offTable = points.filter((p) => p.value == null);
  const other = otherTest(scale);
  const axis = timelineAxis(drawn.map((p) => p.value), scale);
  const t0 = drawn.length ? Date.parse(drawn[0].date) : 0;
  const t1 = drawn.length ? Date.parse(drawn[drawn.length - 1].date) : 0;
  const x = (date: string) => (t1 === t0 ? 50 : X_INSET + ((100 - 2 * X_INSET) * (Date.parse(date) - t0)) / (t1 - t0));
  const y = (v: number) => PAD_TOP + (1 - (v - axis.min) / Math.max(1, axis.max - axis.min)) * (H - PAD_TOP - PAD_BOTTOM);

  // Direct labels on each test's latest point; the second drops below
  // its marker when the two would collide.
  const lastOf = (t: ConcordanceTest) => [...drawn].reverse().find((p) => p.test === t) ?? null;
  const ends = (['sat', 'act'] as const).map(lastOf).filter((p): p is TimelinePoint & { value: number } => p != null);
  const collide = ends.length === 2
    && Math.abs(x(ends[0].date) - x(ends[1].date)) < 14 && Math.abs(y(ends[0].value) - y(ends[1].value)) < 18;
  const below = collide ? (y(ends[0].value) > y(ends[1].value) ? ends[0].id : ends[1].id) : null;

  const spanDays = (t1 - t0) / 86_400_000;
  const xLabels = t1 === t0
    ? [{ at: 50, text: formatDate(drawn[0]?.date ?? ''), anchor: 'middle' as const }]
    : [
        { at: 0, text: formatDate(drawn[0].date), anchor: 'start' as const },
        ...(spanDays > 120
          ? [1 / 3, 2 / 3].map((f) => ({
              at: X_INSET + (100 - 2 * X_INSET) * f,
              text: monthYear(new Date(t0 + (t1 - t0) * f).toISOString().slice(0, 10)),
              anchor: 'middle' as const,
            }))
          : []),
        { at: 100, text: formatDate(drawn[drawn.length - 1].date), anchor: 'end' as const },
      ];

  return (
    <figure className={s.timeline}>
      <figcaption className={s.timelineHead}>
        <span className={s.timelineTitle}>Over time, on the {TEST_NAME[scale]} scale</span>
        <span className={s.legend}>
          <span className={s.legendItem}><Glyph test={scale} converted={false} /> {TEST_NAME[scale]}</span>
          <span className={s.legendItem}><Glyph test={other} converted /> {TEST_NAME[other]}, converted</span>
          <span className={s.legendItem}><KindGlyph hollow={false} /> Official</span>
          <span className={s.legendItem}><KindGlyph hollow /> Practice test (estimate)</span>
        </span>
      </figcaption>

      <div className={s.chart}>
        <div className={s.yAxis} aria-hidden="true" style={{ height: H }}>
          {axis.ticks.map((t) => <span key={t} style={{ top: y(t) - 7 }}>{t}</span>)}
        </div>
        <svg className={s.plot} width="100%" height={H} role="img"
          aria-label={`SAT and ACT totals over time on the ${TEST_NAME[scale]} scale. Every score is listed in the table below.`}>
          {axis.ticks.map((t) => <line key={t} x1="0" x2="100%" y1={y(t)} y2={y(t)} className={s.grid} />)}
          {/* Lines join like with like: one test's official scores, or its
              practice tests, never an estimate to an official score. */}
          {(['sat', 'act'] as const).flatMap((t) => (['official', 'practice'] as const).map((kind) => {
            const series = drawn.filter((p) => p.test === t && p.kind === kind);
            return series.slice(1).map((p, i) => (
              <line key={`${t}-${p.id}`} x1={`${x(series[i].date)}%`} y1={y(series[i].value)} x2={`${x(p.date)}%`} y2={y(p.value)}
                className={`${s.line} ${t === 'sat' ? s.strokeSat : s.strokeAct}`} />
            ));
          }))}
          {drawn.map((p) => {
            const end = ends.some((e) => e.id === p.id);
            const px = x(p.date);
            const anchor = px > 88 ? 'end' : px < 12 ? 'start' : 'middle';
            return (
              <g key={p.id} className={s.pt}>
                <Marker test={p.test} converted={p.converted} hollow={p.kind === 'practice'} x={`${px}%`} y={y(p.value)} />
                {end && (
                  <text x={`${px}%`} y={p.id === below ? y(p.value) + 19 : y(p.value) - 11} textAnchor={anchor} className={s.endLabel}>
                    {scoreName(p.test, 'total', p.native)}
                  </text>
                )}
                {/* Larger invisible target so the tooltip is easy to hit. */}
                <circle cx={`${px}%`} cy={y(p.value)} r={12} className={s.hit}>
                  <title>{pointTitle(p, scale)}</title>
                </circle>
              </g>
            );
          })}
          {xLabels.map((l) => (
            <text key={`${l.at}-${l.text}`} x={`${l.at}%`} y={H - 6} textAnchor={l.anchor} className={s.xLabel}>{l.text}</text>
          ))}
        </svg>
      </div>

      {offTable.length > 0 && (
        <p className={s.foot}>
          Not drawn: {offTable.map((p) => `${scoreName(p.test, 'total', p.native)} (${formatDate(p.date)})`).join(', ')},
          below where the concordance table starts.
        </p>
      )}

      <details className={s.tableView}>
        <summary>Show every score as a table</summary>
        <table className={s.scoreTable}>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Score</th>
              <th scope="col">Source</th>
              <th scope="col">On the {TEST_NAME[scale]} scale</th>
            </tr>
          </thead>
          <tbody>
            {[...points].reverse().map((p) => (
              <tr key={p.id}>
                <td>{formatDate(p.date)}</td>
                <td>{scoreName(p.test, 'total', p.native)}</td>
                <td>{p.kind === 'official' ? p.label : `Practice: ${p.label}`}</td>
                <td>
                  {!p.converted
                    ? p.native
                    : p.value == null
                      ? 'Below the table'
                      : <>{p.value}{p.range && <span className={s.range}> ({p.range[0]}–{p.range[1]})</span>}</>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/** A circle for the scale's own test, a diamond for the converted one;
 *  hollow for a practice test. */
function Marker({ test, converted, hollow, x, y }: {
  test: ConcordanceTest; converted: boolean; hollow: boolean; x: string; y: number;
}) {
  const cls = [s.mk, test === 'sat' ? s.mkSat : s.mkAct, hollow ? s.mkHollow : ''].join(' ');
  return converted ? (
    <svg x={x} y={y} overflow="visible" className={s.mkWrap}>
      <path d="M0,-6.5L6.5,0L0,6.5L-6.5,0Z" className={cls} />
    </svg>
  ) : (
    <circle cx={x} cy={y} r={5} className={cls} />
  );
}

function Glyph({ test, converted }: { test: ConcordanceTest; converted: boolean }) {
  return (
    <svg width="22" height="12" viewBox="0 0 22 12" aria-hidden="true" className={s.glyph}>
      <line x1="1" x2="21" y1="6" y2="6" className={`${s.line} ${test === 'sat' ? s.strokeSat : s.strokeAct}`} />
      <Marker test={test} converted={converted} hollow={false} x="11" y={6} />
    </svg>
  );
}

function KindGlyph({ hollow }: { hollow: boolean }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className={s.glyph}>
      <circle cx="6" cy="6" r="4" className={`${s.mk} ${s.mkNeutral} ${hollow ? s.mkHollow : ''}`} />
    </svg>
  );
}
