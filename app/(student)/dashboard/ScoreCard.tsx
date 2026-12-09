// Dashboard · where the student stands: their most recent full score
// against their target. One number and its direction; the breakdown by
// domain and skill is a page away on Performance.

import Link from 'next/link';
import { ActionLink } from '@/lib/ui/ActionLink';
import { LocalDate } from '@/lib/ui/LocalDate';
import { formatDate } from '@/lib/formatters';
import type { DashboardScore } from '@/lib/practice/dashboard-score';
import s from './Dashboard.module.css';

export function ScoreCard({ score }: { score: DashboardScore }) {
  const { latest, change, target, toGo } = score;
  const name = score.test === 'act' ? 'ACT' : 'SAT';
  return (
    <section className={`${s.card} ${s.tasksCard}`} aria-labelledby="dashboard-score">
      <div className={s.cardHeader}>
        <h2 className={s.sectionLabel} id="dashboard-score">
          Your {name} score
        </h2>
        <ActionLink href="/performance">Performance</ActionLink>
      </div>
      {latest ? (
        <>
          <div className={s.scoreRow}>
            <span className={s.scoreValue}>{latest.total}</span>
            {change != null && change !== 0 && (
              <span className={change > 0 ? s.scoreUp : s.scoreDown}>
                {change > 0 ? '▲' : '▼'} {Math.abs(change)} since your last one
              </span>
            )}
          </div>
          <p className={s.scoreMeta}>
            {latest.href ? (
              <Link className={s.inlineLink} href={latest.href}>
                {latest.label}
              </Link>
            ) : (
              latest.label
            )}
            {' · '}
            {latest.kind === 'official'
              ? formatDate(latest.at.slice(0, 10))
              : <LocalDate iso={latest.at} />}
            {latest.parts && <> · {latest.parts}</>}
          </p>
          {target != null && (
            <p className={s.scoreTarget}>
              {toGo === 0
                ? `You’ve reached your target of ${target}.`
                : `Target ${target} · ${toGo} point${toGo === 1 ? '' : 's'} to go`}
            </p>
          )}
        </>
      ) : (
        <div className={s.emptyWithAction}>
          <p className={s.empty}>
            No full test score yet.
            {target != null && <> Your target is {target}.</>}
          </p>
          <ActionLink href="/practice/tests" variant="outline">Take a practice test</ActionLink>
        </div>
      )}
      {target == null && score.test === 'sat' && (
        <div>
          <ActionLink href="/account" variant="outline">Set a target score</ActionLink>
        </div>
      )}
    </section>
  );
}
