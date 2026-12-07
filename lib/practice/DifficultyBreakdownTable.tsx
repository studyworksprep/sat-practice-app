// Accuracy split by difficulty, one line per skill, domain, section or
// answer source — the Performance page's main table
// (lib/practice/StudentStatsView.tsx).
//
// Every cell carries its own evidence: the percentage and the answers
// behind it. Below MIN_SAMPLE answers the cell shows the count alone,
// so a thin result reads as thin rather than as a verdict.
//
// On a phone each line stacks: the name on its own row, the four
// numbers in a row under it (the CSS turns each <tr> into a grid).
// The explicit ARIA roles are there for that layout — some browsers
// stop exposing a table as a table once its display changes.
//
// Server Component, no state.

import type { ReactNode } from 'react';
import { MIN_SAMPLE, pct } from './stats-breakdown';
import type { Split, Tally } from './stats-breakdown';
import s from './DifficultyBreakdownTable.module.css';

export interface BreakdownLine {
  key: string;
  label: ReactNode;
  /** Smaller line under the label (the domain a skill sits in). */
  sub?: ReactNode;
  split: Split;
  /** A subtotal line (a section or a domain) rather than a leaf. */
  group?: boolean;
  /** Trailing cell, e.g. the student's Drill link. */
  action?: ReactNode;
}

interface Props {
  /** Heading of the first column. */
  firstColumn: string;
  lines: BreakdownLine[];
  /** Reserve a trailing column for `action` cells. */
  withActions?: boolean;
  /** Screen-reader name for the action column. */
  actionLabel?: string;
}

export function DifficultyBreakdownTable({ firstColumn, lines, withActions = false, actionLabel = 'Actions' }: Props) {
  return (
    <table role="table" className={withActions ? `${s.table} ${s.withActions}` : s.table}>
      <thead role="rowgroup">
        <tr role="row">
          <th role="columnheader" scope="col" className={s.thName}>{firstColumn}</th>
          <th role="columnheader" scope="col" className={s.th}>Overall</th>
          <th role="columnheader" scope="col" className={`${s.th} ${s.thEasy}`}>Easy</th>
          <th role="columnheader" scope="col" className={`${s.th} ${s.thMed}`}>Medium</th>
          <th role="columnheader" scope="col" className={`${s.th} ${s.thHard}`}>Hard</th>
          {withActions && (
            <th role="columnheader" scope="col" className={`${s.th} ${s.thAction}`}>
              <span className={s.srOnly}>{actionLabel}</span>
            </th>
          )}
        </tr>
      </thead>
      <tbody role="rowgroup">
        {lines.map((line) => (
          <tr role="row" key={line.key} className={line.group ? s.groupRow : undefined}>
            <th role="rowheader" scope="row" className={s.name}>
              <span className={line.group ? s.groupLabel : s.label}>{line.label}</span>
              {line.sub && <span className={s.sub}>{line.sub}</span>}
            </th>
            <Cell tally={line.split.all} />
            <Cell tally={line.split.easy} />
            <Cell tally={line.split.medium} />
            <Cell tally={line.split.hard} />
            {withActions && <td role="cell" className={s.action}>{line.action}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Cell({ tally }: { tally: Tally }) {
  const p = pct(tally);
  if (p == null) {
    return (
      <td role="cell" className={s.cell}>
        <span className={s.none} aria-hidden="true">—</span>
        <span className={s.srOnly}>No answers</span>
      </td>
    );
  }
  if (tally.total < MIN_SAMPLE) {
    return (
      <td role="cell" className={s.cell}>
        <span className={s.thin}>{tally.correct} of {tally.total}</span>
      </td>
    );
  }
  return (
    <td role="cell" className={s.cell}>
      <span className={`${s.pct} ${toneClass(p)}`}>{p}%</span>
      <span className={s.count}>{tally.correct} of {tally.total}</span>
    </td>
  );
}

function toneClass(p: number): string {
  if (p >= 75) return s.good;
  if (p >= 50) return s.ok;
  return s.bad;
}
