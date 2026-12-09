// Dashboard · Recent results: the last few things the student finished
// (their own practice sessions, practice tests, assignments), each
// linking to its report. The full list lives in practice history.
// load-sections.ts shapes the entries; this renders them.

import Link from 'next/link';
import { ActionLink } from '@/lib/ui/ActionLink';
import { LocalDate } from '@/lib/ui/LocalDate';
import s from './Dashboard.module.css';

export type FinishedKind = 'session' | 'act_session' | 'test' | 'act_test' | 'assignment';

export interface FinishedEntry {
  kind: FinishedKind;
  id: string;
  title: string;
  subtitle?: string | null;
  finishedAt: string;
  metric: string;
  tone: 'good' | 'ok' | 'warn' | 'neutral';
  href: string;
}

const KIND_LABEL: Record<FinishedKind, string> = {
  assignment: 'Assignment',
  test: 'Practice test',
  act_test: 'ACT test',
  session: 'Practice',
  act_session: 'ACT practice',
};

export function RecentResults({ entries }: { entries: FinishedEntry[] }) {
  return (
    <section className={`${s.card} ${s.tasksCard}`} aria-labelledby="dashboard-finished">
      <div className={s.cardHeader}>
        <h2 id="dashboard-finished" className={s.sectionLabel}>
          Recent results
        </h2>
        <ActionLink href="/practice/history">All results</ActionLink>
      </div>
      {entries.length === 0 ? (
        <p className={s.empty}>Finished work shows up here with a link to its report.</p>
      ) : (
        <ul className={s.finishedList}>
          {entries.map((row) => (
            <li key={`${row.kind}-${row.id}`}>
              <Link href={row.href} className={s.finishedRow}>
                <span className={`${s.typeBadge} ${s[`typeBadge_${row.kind}`]}`}>
                  {KIND_LABEL[row.kind]}
                </span>
                <div className={s.finishedMain}>
                  <div className={s.finishedTitle}>
                    {row.title}
                    {row.subtitle && (
                      <span className={s.finishedSubtitle}> · {row.subtitle}</span>
                    )}
                  </div>
                  <div className={s.finishedMeta}>
                    <span className={`${s.finishedMetric} ${s[`metricTone_${row.tone}`]}`}>
                      {row.metric}
                    </span>
                    <span className={s.finishedDot}>·</span>
                    <span className={s.finishedDate}>
                      <LocalDate iso={row.finishedAt} />
                    </span>
                  </div>
                </div>
                <span className={s.finishedChevron} aria-hidden="true">→</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
