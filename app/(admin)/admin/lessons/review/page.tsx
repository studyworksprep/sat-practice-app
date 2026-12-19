import type { RevisionRef } from '@/lib/lesson/revision-history';
import { loadPublications } from '@/lib/lesson/revision-history.server';
import { redirect } from 'next/navigation';
import type { CSSProperties, ReactNode } from 'react';
import { requireUser } from '@/lib/api/auth';
import { Table, Th, Td } from '@/lib/ui/Table';
import a from '@/app/(admin)/admin.module.css';
import { ActionLink, BackLink } from '@/lib/ui/ActionLink';

export const dynamic = 'force-dynamic';

type Person = {
  first_name: string | null;
  last_name: string | null;
  email: string | null;
};

type SubmittedRevision = {
  id: string;
  title: string;
  base_lesson_id: string | null;
  change_summary: string | null;
  submitted_at: string | null;
  owner: Person | null;
  base: { title: string } | null;
};

type RecentRevision = RevisionRef & {
  title: string;
  owner: Person | null;
};

export default async function LessonReviewQueuePage({
  searchParams,
}: {
  searchParams: Promise<{ changes_requested?: string; rejected?: string }>;
}) {
  const sp = (await searchParams) ?? {};
  const ctx = await requireUser();
  const { profile, supabase } = ctx;
  if (profile.role !== 'admin') {
    if (['teacher', 'manager'].includes(profile.role)) redirect('/tutor/lessons');
    redirect('/dashboard');
  }

  const [{ data: submitted }, { data: recent }] = await Promise.all([
    supabase.from('lesson_revisions').select(`
      id, title, base_lesson_id, change_summary, submitted_at,
      owner:profiles!lesson_revisions_owner_id_fkey(first_name, last_name, email),
      base:lessons!lesson_revisions_base_lesson_id_fkey(title)
    `).eq('state', 'submitted').order('submitted_at'),
    supabase.from('lesson_revisions').select(`
      id, title, state, owner_id, reviewed_at, updated_at, base_lesson_id, published_lesson_id,
      owner:profiles!lesson_revisions_owner_id_fkey(first_name, last_name, email)
    `).in('state', ['approved', 'rejected', 'changes_requested'])
      .order('reviewed_at', { ascending: false, nullsFirst: false }).order('updated_at', { ascending: false }).limit(20),
  ]);
  const submittedRows = (submitted ?? []) as unknown as SubmittedRevision[];
  const recentRows = (recent ?? []) as unknown as RecentRevision[];
  const publications = await loadPublications(ctx, recentRows);

  return (
    <main className={a.container}>
      <nav className={a.breadcrumb}><BackLink href="/admin/lessons">Lessons</BackLink></nav>
      <header className={a.header}>
        <div className={a.eyebrow}>Admin · Lesson review</div>
        <h1 className={a.h1}>Tutor submissions</h1>
        <p className={a.sub}>Only submitted work appears here; private tutor drafts stay out of the canonical lesson list.</p>
      </header>
      {sp.changes_requested === '1' && <Flash>Changes requested.</Flash>}
      {sp.rejected === '1' && <Flash>Proposal rejected.</Flash>}

      <section className={a.section}>
        <h2 className={a.h2}>Awaiting review ({submittedRows.length})</h2>
        {submittedRows.length === 0 ? <p className={a.help}>Nothing is waiting for review.</p> : (
          <Table><thead><tr><Th>Proposal</Th><Th>Contributor</Th><Th>Source</Th><Th>Submitted</Th><Th /></tr></thead>
            <tbody>{submittedRows.map((row) => <tr key={row.id}>
              <Td><strong>{row.title}</strong>{row.change_summary && <div style={S.muted}>{row.change_summary}</div>}</Td>
              <Td>{personName(row.owner)}</Td>
              <Td>{row.base?.title ?? 'New lesson'}</Td>
              <Td>{formatDate(row.submitted_at)}</Td>
              <Td><ActionLink href={`/admin/lessons/review/${row.id}`} variant="outline">Review</ActionLink></Td>
            </tr>)}</tbody>
          </Table>
        )}
      </section>

      <section className={a.section}>
        <h2 className={a.h2}>Recent decisions</h2>
        {recentRows.length === 0 ? <p className={a.help}>No decisions yet.</p> : (
          <Table><thead><tr><Th>Proposal</Th><Th>Contributor</Th><Th>Status</Th><Th>Date</Th><Th /></tr></thead>
            <tbody>{recentRows.map((row) => <tr key={row.id}>
              <Td>{row.title}</Td><Td>{personName(row.owner)}</Td><Td>{publications.get(row.id)?.label ?? stateLabel(row.state)}</Td>
              <Td>{formatDate(row.reviewed_at ?? row.updated_at)}</Td>
              <Td><ActionLink href={`/admin/lessons/review/${row.id}`} variant="outline">View</ActionLink></Td>
            </tr>)}</tbody>
          </Table>
        )}
      </section>
    </main>
  );
}

function Flash({ children }: { children: ReactNode }) { return <div style={S.flash}>{children}</div>; }
function personName(person: Person | null) { return [person?.first_name, person?.last_name].filter(Boolean).join(' ') || person?.email || 'Tutor'; }
function formatDate(value: string | null) { return value ? new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'; }
function stateLabel(value: string) { return ({ approved: 'Approved', rejected: 'Rejected', changes_requested: 'Changes requested' } as Record<string, string>)[value] ?? value; }
const S = {
  muted: { color: 'var(--fg3)', fontSize: 12, marginTop: 4, maxWidth: 520 },
  flash: { padding: '10px 14px', background: 'var(--color-success-bg)', color: 'var(--color-diff-easy-fg)', border: '1px solid var(--color-success)', borderRadius: 8 },
} satisfies Record<string, CSSProperties>;
