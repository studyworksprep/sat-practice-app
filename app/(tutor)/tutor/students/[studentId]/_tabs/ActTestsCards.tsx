// ACT cards on the Tests & scores tab: scores with their trends and
// the superscore, a category-by-test grid, and form coverage. Data:
// ../load-act-tests.ts. Server Components.

import Link from 'next/link';
import { LocalDate } from '@/lib/ui/LocalDate';
import { Sparkline } from '@/lib/practice-test/ActSectionInsights';
import { timingLabel } from '@/lib/practice-test/act-report-insights';
import type { ActScoreSummary } from '@/lib/practice-test/act-student-history';
import { sectionLabel } from '@/lib/practice/act-taxonomy';
import type { StudentActTests } from '../load-act-tests';
import { CardHead } from './parts';
import detail from '../StudentDetail.module.css';
import s from './ActTestsCards.module.css';

export function ActScoresCard({ data }: { data: StudentActTests }) {
  const tiles = [...(data.composite ? [data.composite] : []), ...data.sections];
  return (
    <section className={detail.card}>
      <CardHead title="ACT scores" />
      {tiles.length === 0 ? (
        <p className={detail.empty}>No scaled ACT scores yet.</p>
      ) : (
        <div className={s.scoreGrid}>
          {tiles.map((tile) => <ScoreTile key={tile.key} tile={tile} />)}
        </div>
      )}
      {data.superscore && (
        <p className={s.superscore}>
          <strong>Superscore {data.superscore.score}</strong>
          {' · best '}
          {data.superscore.parts.map((part, i) => (
            <span key={part.section}>
              {i > 0 && ', '}
              {sectionLabel(part.section)} {part.score} <span className={detail.muted}>({part.formName})</span>
            </span>
          ))}
        </p>
      )}
      <p className={detail.cardFoot}>
        From completed ACT practice tests. Hollow dots are extended-time or untimed tests.
        Official ACT scores and ACT test dates can&apos;t be recorded yet.
      </p>
    </section>
  );
}

function ScoreTile({ tile }: { tile: ActScoreSummary }) {
  const change = tile.latest - tile.first;
  return (
    <div className={s.scoreTile}>
      <div className={s.scoreLabel}>{tile.label}</div>
      <div className={s.scoreValue}>{tile.latest}<small> / 36</small></div>
      <div className={s.scoreMeta}>
        {tile.count === 1
          ? <>One test · {tile.latestFormName}</>
          : <>
            Best {tile.best} · {tile.count} tests
            {change !== 0 && (
              <span className={change > 0 ? s.up : s.down}>
                {' · '}{change > 0 ? '+' : ''}{change} since first
              </span>
            )}
          </>}
      </div>
      {tile.trend && tile.trend.points.length >= 2 && <Sparkline trend={tile.trend} />}
    </div>
  );
}

export function ActCategoryGridCard({ data, studentId }: { data: StudentActTests; studentId: string }) {
  if (data.grids.length === 0) return null;
  return (
    <section className={detail.card}>
      <CardHead title="ACT categories by test">
        <span className={detail.cardHeaderHint}>Correct of total, oldest test first</span>
      </CardHead>
      {data.grids.map((grid) => (
        <div key={grid.section} className={s.gridBlock}>
          {data.grids.length > 1 && <h3 className={s.gridTitle}>{grid.label}</h3>}
          <div className={s.tableScroll}>
            <table className={s.grid}>
              <thead>
                <tr>
                  <th scope="col" className={s.rowHead}>Category</th>
                  {grid.columns.map((column) => (
                    <th key={column.attemptId} scope="col">
                      <Link href={`/tutor/students/${studentId}/tests/${column.attemptId}/results`} className={s.colLink}>
                        {column.formName}
                      </Link>
                      <span className={s.colMeta}>
                        <LocalDate iso={column.finishedAt} />
                        {timingLabel(column) && <> · {timingLabel(column)}</>}
                      </span>
                    </th>
                  ))}
                  <th scope="col">All</th>
                </tr>
              </thead>
              <tbody>
                {grid.rows.map((row) => (
                  <tr key={`${row.parent ?? ''}:${row.name}`} className={row.overlapping ? s.overlapRow : undefined}>
                    <th scope="row" className={[s.rowHead, row.parent ? s.subRow : ''].join(' ')}>
                      {row.name}
                      {row.overlapping && <span className={s.rowNote}>Also counted above</span>}
                    </th>
                    {row.cells.map((cell, i) => (
                      <td key={grid.columns[i].attemptId} className={cell ? bucket(cell.correct, cell.total) : s.none}>
                        {cell ? `${cell.correct}/${cell.total}` : '—'}
                      </td>
                    ))}
                    <td className={[s.totalCell, bucket(row.total.correct, row.total.total)].join(' ')}>
                      {row.total.total > 0 ? `${Math.round((row.total.correct / row.total.total) * 100)}%` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      <p className={detail.cardFoot}>
        Green 75%+, amber 50–74%, red under 50%. Indented rows are Math subcategories.
      </p>
    </section>
  );
}

function bucket(correct: number, total: number) {
  if (total <= 0) return s.none;
  const pct = (correct / total) * 100;
  return pct >= 75 ? s.high : pct >= 50 ? s.mid : s.low;
}

export function ActFormCoverageCard({ data }: { data: StudentActTests }) {
  if (data.coverage.length === 0) return null;
  const taken = data.coverage.filter((form) => form.taken).length;
  return (
    <section className={detail.card}>
      <CardHead title="ACT forms">
        <span className={detail.cardHeaderHint}>{taken} of {data.coverage.length} started</span>
      </CardHead>
      <ul className={s.forms}>
        {data.coverage.map((form) => (
          <li key={form.sourceTest} className={form.taken ? s.formTaken : undefined}>
            <span className={s.formName}>
              {form.name}
              {form.kind === 'practice' && <span className={s.formKind}>Practice</span>}
            </span>
            <span className={s.chips}>
              {form.sections.map((section) => (
                <span
                  key={section.section}
                  className={section.taken ? s.chipTaken : s.chip}
                  title={section.taken
                    ? `${sectionLabel(section.section)}: ${section.score}`
                    : `${sectionLabel(section.section)}: not taken`}
                >
                  {sectionLabel(section.section).charAt(0)}
                  {section.taken && <b>{section.score}</b>}
                </span>
              ))}
            </span>
          </li>
        ))}
      </ul>
      <p className={detail.cardFoot}>Letters are the sections each form has; a score means the student has taken it.</p>
    </section>
  );
}
