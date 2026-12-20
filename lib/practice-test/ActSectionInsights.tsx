// Per-section insights on the ACT score report: score history, the
// raw score each next scaled point needs, time against standard time,
// a question-by-question strip (bar height = time, color = result,
// each bar opens that question's review), accuracy by difficulty, and
// the questions to review. Server Component; hover detail is CSS-only.
// The numbers come from act-report-insights.ts.

import Link from 'next/link';
import { formatDate } from '@/lib/formatters';
import { formatDuration } from '@/lib/practice/format-duration';
import type { ActReportItem } from './act-report';
import {
  averageTimes,
  difficultyBands,
  fitsStandardTime,
  timingLabel,
  type ActDifficultyBand,
  type ActScoreStep,
  type ActScoreTrend,
  type ActSectionTiming,
} from './act-report-insights';
import type { ActSectionRow } from './load-act-test-results';
import s from './ActSectionInsights.module.css';

const RESULT_LABELS = { correct: 'Correct', incorrect: 'Incorrect', unanswered: 'Unanswered' } as const;

export function ActSectionInsights({ row, trend, steps, questionHref, showHeading }: {
  row: Omit<ActSectionRow, 'sessionId'>;
  trend: ActScoreTrend | null;
  steps: ActScoreStep[] | null;
  /** Review link for a 1-based question number; null hides the links. */
  questionHref: ((position: number) => string) | null;
  /** Multi-section reports name each card; a single section doesn't. */
  showHeading: boolean;
}) {
  const bands = difficultyBands(row.items);
  return (
    <section className={s.card} aria-label={`${row.label} details`}>
      {showHeading && (
        <h2 className={s.heading}>
          {row.label}
          <span className={s.headingScore}>{row.scaled ?? '—'}<small> / 36</small></span>
        </h2>
      )}
      <div className={s.tiles}>
        <TrendTile label={row.label} trend={trend} />
        <StepsTile raw={row.raw.correct} scaled={row.scaled} steps={steps} />
        <TimeTile timing={row.timing} items={row.items} recordedMs={row.timeMs} />
      </div>
      {row.items.length > 0 && (
        <QuestionStrip items={row.items} bands={bands} questionHref={questionHref} label={row.label} />
      )}
      {row.items.length > 0 && (
        <div className={s.lower}>
          {bands.length > 0 && <DifficultyTile bands={bands} />}
          <ToReview items={row.items} questionHref={questionHref} />
        </div>
      )}
    </section>
  );
}

// ── Score history ────────────────────────────────────────────────────

function TrendTile({ label, trend }: { label: string; trend: ActScoreTrend | null }) {
  return (
    <div className={s.tile}>
      <h3 className={s.tileTitle}>{label} score history</h3>
      {!trend ? (
        <p className={s.muted}>No scaled score for this section yet.</p>
      ) : trend.points.length < 2 ? (
        <p className={s.muted}>The first {label} score on record. Later tests will chart against it.</p>
      ) : (
        <>
          <Sparkline trend={trend} />
          <p className={s.tileLine}>
            {trend.delta != null && trend.previous && (
              <span className={trend.delta > 0 ? s.up : trend.delta < 0 ? s.down : undefined}>
                {trend.delta > 0 ? `+${trend.delta}` : trend.delta === 0 ? 'No change' : trend.delta}
              </span>
            )}
            {trend.previous && <> since {trend.previous.formName} ({trend.previous.score})</>}
          </p>
          <p className={s.tileSub}>
            {trend.isBest
              ? `Best of ${trend.points.length} ${label} scores`
              : `Best so far: ${trend.best} · ${trend.points.length} ${label} scores`}
            {trend.mixedTiming && ' · hollow dots = extended time or untimed'}
          </p>
        </>
      )}
    </div>
  );
}

/** Single-series line: points spaced in test order (not by date), the
 *  current test emphasized, extended/untimed tests hollow. */
export function Sparkline({ trend }: { trend: ActScoreTrend }) {
  const W = 240;
  const H = 64;
  const PAD_X = 8;
  const PAD_Y = 12;
  const scores = trend.points.map((p) => p.score);
  const lo = Math.max(1, Math.min(...scores) - 2);
  const hi = Math.min(36, Math.max(...scores) + 2);
  const x = (i: number) => PAD_X + (trend.points.length === 1 ? (W - 2 * PAD_X) / 2 : (i * (W - 2 * PAD_X)) / (trend.points.length - 1));
  const y = (v: number) => H - PAD_Y - ((v - lo) / Math.max(1, hi - lo)) * (H - 2 * PAD_Y);
  const path = trend.points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.score).toFixed(1)}`).join(' ');
  return (
    <figure className={s.sparkFigure}>
      <svg viewBox={`0 0 ${W} ${H}`} className={s.spark} role="img"
        aria-label={`Scores in test order: ${trend.points.map((p) => p.score).join(', ')}`}>
        <path d={path} className={s.sparkLine} />
        {trend.points.map((p, i) => {
          const hollow = timingLabel(p) != null;
          return (
            <g key={p.attemptId}>
              <circle cx={x(i)} cy={y(p.score)} r={p.current ? 5.5 : 4}
                className={[s.sparkDot, hollow ? s.sparkDotHollow : '', p.current ? s.sparkDotCurrent : ''].join(' ')} />
              {/* Larger invisible target so the tooltip is easy to hit. */}
              <circle cx={x(i)} cy={y(p.score)} r={11} className={s.sparkHit}>
                <title>{pointTitle(p)}</title>
              </circle>
              {(p.current || i === 0) && (
                <text x={x(i)} y={y(p.score) - 9} textAnchor="middle" className={s.sparkLabel}>{p.score}</text>
              )}
            </g>
          );
        })}
      </svg>
      <figcaption className="srOnly">
        <ol>{trend.points.map((p) => <li key={p.attemptId}>{pointTitle(p)}</li>)}</ol>
      </figcaption>
    </figure>
  );
}

function pointTitle(p: ActScoreTrend['points'][number]) {
  return [
    `${p.formName}: ${p.score}`,
    timingLabel(p),
    p.finishedAt ? `taken ${formatDate(p.finishedAt)}` : null,
    p.current ? 'this test' : null,
  ].filter(Boolean).join(' · ');
}

// ── Next points ──────────────────────────────────────────────────────

function StepsTile({ raw, scaled, steps }: { raw: number; scaled: number | null; steps: ActScoreStep[] | null }) {
  return (
    <div className={s.tile}>
      <h3 className={s.tileTitle}>Next points</h3>
      {steps == null ? (
        <p className={s.muted}>This form has no score conversion table yet.</p>
      ) : (
        <>
          <p className={s.tileLine}><strong>{raw} correct</strong> scored {scaled}.</p>
          {steps.length === 0 ? (
            <p className={s.tileSub}>That is the top of the scale for this form.</p>
          ) : (
            <ul className={s.steps}>
              {steps.map((step) => (
                <li key={step.scaled}>
                  <span className={s.stepMore}>+{step.more} correct</span>
                  <span className={s.stepArrow} aria-hidden="true">→</span>
                  <span className={s.stepScore}>{step.scaled}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

// ── Time ─────────────────────────────────────────────────────────────

function TimeTile({ timing, items, recordedMs }: {
  timing: ActSectionTiming | null;
  items: ActReportItem[];
  recordedMs: number;
}) {
  const averages = averageTimes(items);
  const fits = timing ? fitsStandardTime(timing) : null;
  const scale = timing ? Math.max(timing.limitMs ?? 0, timing.standardMs, timing.usedMs ?? 0) : 0;
  return (
    <div className={s.tile}>
      <h3 className={s.tileTitle}>Time</h3>
      {!timing || timing.usedMs == null ? (
        <p className={s.tileLine}>{recordedMs > 0 ? `${formatDuration(recordedMs)} recorded on questions` : 'No time recorded.'}</p>
      ) : (
        <>
          <p className={s.tileLine}>
            <strong>{formatDuration(timing.usedMs)}</strong>
            {timing.limitMs != null ? <> of {formatDuration(timing.limitMs)}</> : ' · untimed'}
            {timing.multiplier > 1 && <span className={s.badge}>{timing.multiplier}× time</span>}
          </p>
          <div className={s.timeBar} role="img"
            aria-label={`Used ${formatDuration(timing.usedMs)}; standard time is ${formatDuration(timing.standardMs)}`}>
            <span className={s.timeFill} style={{ width: `${(timing.usedMs / scale) * 100}%` }} />
            {(timing.multiplier > 1 || timing.limitMs == null) && (
              <span className={s.timeTick} style={{ left: `${(timing.standardMs / scale) * 100}%` }} />
            )}
          </div>
          <p className={s.tileSub}>
            {fits === true && `Finished inside standard time (${formatDuration(timing.standardMs)}), so this score compares with standard-time tests.`}
            {fits === false && `Ran past standard time (${formatDuration(timing.standardMs)}); compare with standard-time scores carefully.`}
            {fits == null && timing.limitMs != null && (timing.limitMs - timing.usedMs < 30_000
              ? 'Used the full time.'
              : `${formatDuration(timing.limitMs - timing.usedMs)} left on the clock.`)}
          </p>
        </>
      )}
      {averages.correctMs != null && averages.incorrectMs != null && (
        <p className={s.tileSub}>
          Average per question: {formatDuration(averages.correctMs)} on correct answers, {formatDuration(averages.incorrectMs)} on incorrect ones.
        </p>
      )}
    </div>
  );
}

// ── Question by question ─────────────────────────────────────────────

function QuestionStrip({ items, bands, questionHref, label }: {
  items: ActReportItem[];
  bands: ActDifficultyBand[];
  questionHref: ((position: number) => string) | null;
  label: string;
}) {
  const maxMs = Math.max(1, ...items.map((item) => item.timeMs));
  const columns = { gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` };
  // Draw the level rail only when the levels run in unbroken order.
  const rail = bands.length > 0 && bands.every((band, i) =>
    (i === 0 || bands[i - 1].lastPosition < band.firstPosition)
    && items.every((item) => item.position < band.firstPosition || item.position > band.lastPosition || item.difficulty === band.level));
  // 1, every tenth, and the last — minus a tenth that would crowd the last.
  const ticks = new Set([1, items.length, ...items
    .filter((item) => item.position % 10 === 0 && items.length - item.position > 3)
    .map((item) => item.position)]);
  return (
    <div className={s.strip}>
      <div className={s.stripHead}>
        <h3 className={s.tileTitle}>Question by question</h3>
        <ul className={s.legend} aria-label="Legend">
          <li><span className={`${s.swatch} ${s.correct}`} />Correct</li>
          <li><span className={`${s.swatch} ${s.incorrect}`} />Incorrect</li>
          <li><span className={`${s.swatch} ${s.unanswered}`} />Unanswered</li>
        </ul>
      </div>
      <p className={s.tileSub}>
        Bar height is time spent{questionHref ? '. Select a bar to review that question.' : '.'}
      </p>
      <div className={items.length > 50 ? `${s.stripScroll} ${s.dense}` : s.stripScroll}>
        <ol className={s.bars} style={columns} aria-label={`${label} questions`}>
          {items.map((item) => {
            const height = item.timeMs > 0 ? Math.max(6, (item.timeMs / maxMs) * 100) : 4;
            const text = itemSummary(item);
            const bar = <span className={`${s.bar} ${s[item.result]}`} style={{ height: `${height}%` }} />;
            return (
              <li key={item.questionId} className={s.barCell}>
                {questionHref
                  ? <Link href={questionHref(item.position)} className={s.barLink} aria-label={text}>{bar}</Link>
                  : <span className={s.barLink} aria-label={text} tabIndex={0}>{bar}</span>}
                <span className={`${s.tooltip} ${tooltipSide(item.position, items.length)}`} role="tooltip">{text}</span>
              </li>
            );
          })}
        </ol>
        <div className={s.axis} style={columns} aria-hidden="true">
          {items.map((item) => (
            <span key={item.questionId}>{ticks.has(item.position) ? item.position : ''}</span>
          ))}
        </div>
        {rail && (
          <div className={s.rail} style={columns} aria-hidden="true">
            {bands.map((band) => (
              <span key={band.level} className={s.railBand}
                style={{ gridColumn: `${band.firstPosition} / ${band.lastPosition + 1}` }}>
                Level {band.level}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Anchor a tooltip toward the strip's middle so it never spills past
 *  the card's edge. */
function tooltipSide(position: number, count: number) {
  if (position <= count / 3) return s.tooltipStart;
  if (position > (2 * count) / 3) return s.tooltipEnd;
  return '';
}

function itemSummary(item: ActReportItem) {
  return [
    `Question ${item.position}`,
    item.displayCode,
    item.subcategory ?? item.category,
    item.isModeling ? 'Modeling' : null,
    item.difficulty != null ? `Level ${item.difficulty}` : null,
    item.timeMs > 0 ? formatDuration(item.timeMs) : null,
    RESULT_LABELS[item.result],
  ].filter(Boolean).join(' · ');
}

// ── Difficulty + questions to review ────────────────────────────────

function DifficultyTile({ bands }: { bands: ActDifficultyBand[] }) {
  return (
    <div className={s.tile}>
      <h3 className={s.tileTitle}>Accuracy by difficulty</h3>
      <p className={s.tileSub}>ACT orders each section from easier to harder questions.</p>
      <ul className={s.levels}>
        {bands.map((band) => {
          const pct = Math.round((band.correct / band.total) * 100);
          return (
            <li key={band.level} className={s.level}>
              <span className={s.levelName}>
                Level {band.level}
                <small>{band.firstPosition === band.lastPosition ? `Q${band.firstPosition}` : `Q${band.firstPosition}–${band.lastPosition}`}</small>
              </span>
              <span className={s.levelTrack} aria-hidden="true">
                <span className={`${s.levelFill} ${pct >= 75 ? s.high : pct >= 50 ? s.mid : s.low}`} style={{ width: `${pct}%` }} />
              </span>
              <span className={s.levelStat}>{band.correct}/{band.total}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ToReview({ items, questionHref }: {
  items: ActReportItem[];
  questionHref: ((position: number) => string) | null;
}) {
  const missed = items.filter((item) => item.result !== 'correct');
  return (
    <div className={s.tile}>
      <h3 className={s.tileTitle}>Questions to review · {missed.length}</h3>
      {missed.length === 0 ? (
        <p className={s.muted}>Every question correct.</p>
      ) : (
        <ul className={s.review}>
          {missed.map((item) => (
            <li key={item.questionId}>
              {questionHref
                ? <Link href={questionHref(item.position)} className={s.reviewNum}>Q{item.position}</Link>
                : <span className={s.reviewNum}>Q{item.position}</span>}
              <span className={s.reviewTopic}>
                {item.subcategory ?? item.category}
                {item.isModeling && <span className={s.reviewTag}>Modeling</span>}
                {item.displayCode && <span className={s.questionCode}>{item.displayCode}</span>}
              </span>
              <span className={s.reviewMeta}>
                {item.difficulty != null && `Level ${item.difficulty}`}
                {item.difficulty != null && item.timeMs > 0 && ' · '}
                {item.timeMs > 0 && formatDuration(item.timeMs)}
              </span>
              <span className={`${s.reviewResult} ${s[`${item.result}Text`]}`}>{RESULT_LABELS[item.result]}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
