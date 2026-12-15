import Link from 'next/link';
import { actionLinkClass, ArrowIcon, BackLink } from '@/lib/ui/ActionLink';
import { notFound, redirect } from 'next/navigation';
import type { CSSProperties } from 'react';
import { isOutsideTeacher, requireUser } from '@/lib/api/auth';
import { loadAllTechniques } from '@/lib/practice/load-question-techniques';
import { hasCompleteDraftBlocks } from '@/lib/lesson/draft-session';
import type { Json } from '@/lib/types';
import { LessonSlideshow } from '@/lib/ui/LessonSlideshow';
import { DraftEditor } from './DraftEditor';
import { PageHeader } from '@/lib/ui/PageHeader';
import s from './LessonBuilder.module.css';
import a from '@/app/(admin)/admin.module.css';

export const dynamic = 'force-dynamic';

const EDITABLE = new Set(['draft', 'changes_requested']);

type PreviewBlock = {
  id: string;
  source_block_id: string | null;
  sort_order: number;
  block_type: string;
  content: Json;
};

const Slideshow = LessonSlideshow as unknown as (props: {
  blocks: PreviewBlock[];
  questionLinkHref: string | null;
  showCompleteButton?: boolean;
  reviewMode?: boolean;
  calculatorStoragePrefix: string;
}) => React.ReactElement;

type DraftRevision = {
  id: string;
  base_lesson_id: string | null;
  published_lesson_id: string | null;
  owner_id: string;
  state: string;
  title: string;
  description: string | null;
  kind: string;
  foundation_sequence: number | null;
  change_summary: string | null;
  review_note: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  updated_at: string;
  base: { id: string; title: string; updated_at: string } | null;
};

export default async function TutorLessonDraftPage({
  params,
  searchParams,
}: {
  params: Promise<{ revisionId: string }>;
  searchParams: Promise<{ submitted?: string; advanced?: string }>;
}) {
  const { revisionId } = await params;
  const sp = (await searchParams) ?? {};
  const { user, profile, supabase } = await requireUser();
  if (profile.role === 'admin') redirect(`/admin/lessons/review/${revisionId}`);
  if (!['teacher', 'manager'].includes(profile.role)) redirect('/dashboard');
  // Lesson-edit drafting is a Studyworks tool; outside tutors use the
  // library only.
  if (isOutsideTeacher(profile)) redirect('/tutor/lessons');

  const draftHref = `/tutor/lessons/drafts/${revisionId}`;
  const advanced = sp.advanced === '1';
  // Read the version and the blocks in the same Postgres snapshot. A
  // separate exact count also detects a truncated embedded result.
  const [draft, countResult, topicResult, techniqueResult, techniqueCatalog] = await Promise.all([
    supabase.from('lesson_revisions').select(`
      id, base_lesson_id, published_lesson_id, owner_id, state, title, description, kind,
      foundation_sequence, change_summary, review_note, submitted_at,
      reviewed_at, updated_at,
      blocks:lesson_revision_blocks(id, source_block_id, sort_order, block_type, content),
      base:lessons!lesson_revisions_base_lesson_id_fkey(id, title, updated_at)
    `).eq('id', revisionId).eq('owner_id', user.id).order('sort_order', { referencedTable: 'blocks' }).maybeSingle(),
    supabase.from('lesson_revision_blocks')
      .select('id', { count: 'exact', head: true }).eq('revision_id', revisionId),
    supabase.from('lesson_revision_topics')
      .select('id, source_topic_id, section, domain_name, skill_code')
      .eq('revision_id', revisionId),
    supabase.from('lesson_revision_techniques')
      .select('technique_id, technique:techniques(name)')
      .eq('revision_id', revisionId),
    loadAllTechniques(),
  ]);
  if (!draft.error && !draft.data) notFound();
  if (
    draft.error || !draft.data || !draft.data.updated_at || countResult.error ||
    !hasCompleteDraftBlocks(draft.data.blocks, countResult.count) ||
    topicResult.error || techniqueResult.error
  ) {
    return (
      <main className={a.container}>
        <BackLink href="/tutor/lessons">Lesson library</BackLink>
        <section className={a.section} role="alert">
          <h1 className={a.h2}>We couldn’t load the whole draft</h1>
          <p>Your saved work is unchanged. Try loading the draft again before editing.</p>
          <a className={actionLinkClass()} href={advanced ? `${draftHref}?advanced=1` : draftHref}>Try again</a>
        </section>
      </main>
    );
  }
  const { blocks, ...revisionData } = draft.data;
  const techniques = (techniqueResult.data ?? []).map((r) => {
    const t = Array.isArray(r.technique) ? r.technique[0] : r.technique;
    return { technique_id: r.technique_id, name: t?.name ?? 'Technique' };
  });
  const revision = revisionData as unknown as DraftRevision;

  const editable = EDITABLE.has(revision.state);
  // The lesson builder is the default. Every tutor can also open their
  // own draft in the advanced editor admins use (block ids, lesson type,
  // raw JSON for each block) with ?advanced=1, so nothing an admin can
  // design is out of a tutor's reach. Both write the same draft through
  // the same validator, and an admin still reviews it before it
  // publishes. Admins never reach this page.
  const canUseAdvanced = true;
  return (
    <main className={`${a.container} ${s.page}`}>
      <nav className={s.pageNav}>
        <a className={actionLinkClass('outline')} href="/tutor/lessons">← Lesson library</a>
        <span className={s.pageNavLinks}>
          {/* Document navigation triggers the unsaved-edits guard in both editors. */}
          {revision.base_lesson_id && (
            <a className={actionLinkClass()} href={`/tutor/lessons/${revision.base_lesson_id}/preview`}>See the published lesson <ArrowIcon /></a>
          )}
          {editable && canUseAdvanced && (
            <a className={actionLinkClass()} href={advanced ? draftHref : `${draftHref}?advanced=1`}>
              {advanced ? 'Simple builder' : 'Advanced editor'} <ArrowIcon />
            </a>
          )}
        </span>
      </nav>

      <PageHeader
        eyebrow={`${revision.base_lesson_id ? 'Lesson update' : 'New lesson'} · ${stateLabel(revision.state)}`}
        title={revision.title}
        description={
          `${revision.base?.title ? `Based on “${revision.base.title}”. ` : ''}${
            editable
              ? 'Only you and admins can see this until you send it for review.'
              : 'This lesson can’t be edited right now.'
          }`
        }
      />

      {sp.submitted === '1' && <div style={S.success}>Submitted for admin review.</div>}
      {revision.state === 'approved' && revision.published_lesson_id && (
        <div style={S.success}>
          Published. <Link href={`/tutor/lessons/${revision.published_lesson_id}/preview`}>Preview the canonical lesson →</Link>
        </div>
      )}
      {revision.state === 'changes_requested' && revision.review_note && (
        <section className={a.section} style={S.requested}>
          <h2 className={a.h2}>Changes requested</h2>
          <p style={{ margin: 0 }}>{revision.review_note}</p>
        </section>
      )}
      {revision.review_note && ['rejected', 'approved'].includes(revision.state) && (
        <section className={a.section}>
          <h2 className={a.h2}>Admin review note</h2>
          <p style={{ margin: 0 }}>{revision.review_note}</p>
        </section>
      )}

      {editable ? (
        <DraftEditor
          key={revision.id}
          revision={revision}
          advanced={advanced}
          initialBlocks={blocks as unknown as React.ComponentProps<typeof DraftEditor>['initialBlocks']}
          topics={topicResult.data ?? []}
          techniques={techniques}
          techniqueCatalog={techniqueCatalog}
        />
      ) : (
        <section className={a.section}>
          <div>
            <h2 className={a.h2}>Submitted preview</h2>
            <p className={a.help}>Browse every slide with answers and feedback shown. No answers required.</p>
            {revision.change_summary && <p className={a.help}>{revision.change_summary}</p>}
          </div>
          <Slideshow
            blocks={blocks}
            questionLinkHref={null}
            showCompleteButton={false}
            reviewMode
            calculatorStoragePrefix={`lesson-revision:${revision.id}`}
          />
        </section>
      )}
    </main>
  );
}

function stateLabel(state: string) {
  return ({
    draft: 'Draft', submitted: 'In review', changes_requested: 'Changes requested',
    approved: 'Published', rejected: 'Rejected', withdrawn: 'Withdrawn',
  } as Record<string, string>)[state] ?? state;
}

const S = {
  success: { padding: '10px 14px', border: '1px solid var(--color-success)', borderRadius: 8, background: 'var(--color-success-bg)', color: 'var(--color-diff-easy-fg)' },
  requested: { borderColor: 'var(--color-diff-med-fg)', background: 'var(--color-diff-med-bg)' },
} satisfies Record<string, CSSProperties>;
