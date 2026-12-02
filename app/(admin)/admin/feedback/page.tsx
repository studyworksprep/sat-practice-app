import Link from 'next/link';
import { requireRole } from '@/lib/api/auth';
import { paginate } from '@/lib/api/paginate';
import { formatDateTime } from '@/lib/formatters';
import { FEEDBACK_CATEGORIES } from '@/lib/feedback/report';
import s from '../../admin.module.css';
import f from './feedback.module.css';

export default async function FeedbackInbox({ searchParams }: {
  searchParams: Promise<{ page?: string }>;
}) {
  const { supabase } = await requireRole(['admin']);
  const { items, page, hasMore } = await paginate(
    supabase.from('bug_reports')
      .select('id, title, description, status, category, created_at, created_by, reporter_id, reporter_role, page_path, browser, viewport, app_revision', { count: 'exact' }),
    { page: (await searchParams).page, pageSize: 25 },
  );

  return (
    <main className={s.container}>
      <header className={s.header}>
        <Link href="/admin" className={s.link}>Admin overview</Link>
        <h1 className={s.h1}>Website feedback</h1>
      </header>
      {items.length === 0 && <p className={s.help}>{page === 1 ? 'No reports yet.' : 'No more reports.'}</p>}
      {items.map(report => (
        <details key={report.id} className={f.report}>
          <summary>
            <span className={f.summary}>
              <span className={f.meta}>
                {report.category === 'feature' ? FEEDBACK_CATEGORIES.feature : FEEDBACK_CATEGORIES.bug}
                {' · '}{report.status.replaceAll('_', ' ')}{' · '}<time dateTime={report.created_at}>{formatDateTime(report.created_at)}</time>
              </span>
              <strong>{report.title}</strong>
              <span className={f.meta}>{[report.created_by, report.page_path].filter(Boolean).join(' · ')}</span>
            </span>
          </summary>
          <p className={f.message}>{report.description}</p>
          <dl className={f.diagnostics}>
            {Object.entries({
              'Account ID': report.reporter_id,
              Role: report.reporter_role,
              Browser: report.browser,
              'Window size': report.viewport,
              'App revision': report.app_revision,
              'Report ID': report.id,
            }).map(([label, value]) => value && <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
        </details>
      ))}
      {(page > 1 || hasMore) && (
        <nav aria-label="Feedback pages" className={f.pager}>
          {page > 1 && <Link className={s.link} href={`?page=${page - 1}`}>Newer reports</Link>}
          {hasMore && <Link className={s.link} href={`?page=${page + 1}`}>Older reports</Link>}
        </nav>
      )}
    </main>
  );
}
