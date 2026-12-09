// Admin drafts list — every open question_content_drafts row,
// linking to its side-by-side editor. Status defaults to
// 'pending'; the list excludes 'promoted' so once a draft has
// shipped it falls off the board.

import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import { formatDate } from '@/lib/formatters';
import { Table, Th, Td } from '@/lib/ui/Table';
import a from '../../../admin.module.css';
import { BackLink } from '@/lib/ui/ActionLink';

export const dynamic = 'force-dynamic';

export default async function DraftsListPage() {
  const { profile, supabase } = await requireUser();
  if (profile.role !== 'admin') redirect('/');

  const { data: drafts } = await supabase
    .from('question_content_drafts')
    .select(`
      id, question_id, status, notes, created_at, updated_at,
      stem_html, stimulus_html, rationale_html, options, hints,
      question:questions_v2(display_code, question_type)
    `)
    .neq('status', 'promoted')
    .order('updated_at', { ascending: false })
    .limit(200);

  const rows = (drafts ?? []).map((d) => ({
    id: d.id,
    question_id: d.question_id,
    status: d.status,
    notes: d.notes,
    updated_at: d.updated_at,
    display_code: d.question?.display_code ?? null,
    question_type: d.question?.question_type ?? null,
    // "Touches" — which content fields the draft proposes to
    // change. NULL means "leave as-is"; non-null means "replace".
    touches: [
      d.stem_html      != null && 'stem',
      d.stimulus_html  != null && 'stimulus',
      d.rationale_html != null && 'rationale',
      d.options        != null && 'options',
      d.hints          != null && 'hints',
    ].filter(Boolean).join(', ') || '—',
  }));

  return (
    <main className={a.container}>
      <nav className={a.breadcrumb}>
        <BackLink href="/admin/content">Admin content</BackLink>
      </nav>

      <header className={a.header}>
        <div className={a.eyebrow}>Admin · Drafts</div>
        <h1 className={a.h1}>Content drafts</h1>
        <p className={a.sub}>
          Staged content fixes for questions_v2 rows. Promoted drafts drop off this list.
        </p>
      </header>

      {rows.length === 0 ? (
        <p style={S.empty}>No open drafts.</p>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Question</Th>
              <Th>Type</Th>
              <Th>Status</Th>
              <Th>Touches</Th>
              <Th>Notes</Th>
              <Th>Updated</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <Td>
                  <Link href={`/admin/content/drafts/${r.id}`}>
                    {r.display_code || r.question_id.slice(0, 8)}
                  </Link>
                </Td>
                <Td>{r.question_type ?? ''}</Td>
                <Td><StatusPill status={r.status} /></Td>
                <Td>{r.touches}</Td>
                <Td style={{ maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {r.notes?.slice(0, 80) ?? ''}
                </Td>
                <Td>{formatDate(r.updated_at)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </main>
  );
}

function StatusPill({ status }) {
  const colors = {
    pending:  { bg: 'var(--color-amber-100)', fg: 'var(--color-amber-800)' },
    review:   { bg: 'var(--color-blue-100)', fg: 'var(--color-blue-800)' },
    approved: { bg: 'var(--color-green-100)', fg: 'var(--color-green-800)' },
    rejected: { bg: 'var(--color-red-100)', fg: 'var(--color-red-800)' },
    promoted: { bg: 'var(--color-gray-100)', fg: 'var(--color-gray-700)' },
  }[status] ?? { bg: 'var(--color-gray-100)', fg: 'var(--color-gray-700)' };
  return (
    <span style={{
      display: 'inline-block',
      padding: '0.125rem 0.5rem',
      borderRadius: 999,
      fontSize: '0.75rem',
      fontWeight: 600,
      background: colors.bg,
      color: colors.fg,
    }}>
      {status}
    </span>
  );
}

const S = {
  main: { maxWidth: 1100, margin: '2rem auto', padding: '0 1.5rem', fontFamily: 'system-ui, sans-serif' },
  backLink: { color: 'var(--color-app-primary)', textDecoration: 'none', fontSize: '0.9rem' },
  header: { marginBottom: '1.5rem', paddingBottom: '0.75rem', borderBottom: '1px solid var(--color-gray-200)' },
  h1: { fontSize: '1.5rem', fontWeight: 700, margin: 0 },
  sub: { color: 'var(--color-gray-500)', fontSize: '0.875rem', marginTop: '0.25rem' },
  empty: { color: 'var(--color-gray-500)', padding: '2rem', textAlign: 'center' },
};
