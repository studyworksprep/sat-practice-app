import Link from 'next/link';
import { ActionLink, BackLink } from '@/lib/ui/ActionLink';
import { notFound, redirect } from 'next/navigation';
import type { CSSProperties } from 'react';
import { isOutsideTeacher, requireUser } from '@/lib/api/auth';
import { loadAllTechniques } from '@/lib/practice/load-question-techniques';
import { Button } from '@/lib/ui/Button';
import type { Json } from '@/lib/types';
import { LessonSlideshow } from '@/lib/ui/LessonSlideshow';
import { EditorClient } from '@/app/(admin)/admin/lessons/[lessonId]/EditorClient';
import { PageHeader } from '@/lib/ui/PageHeader';
import { LessonBuilder } from './LessonBuilder';
import {
  addRevisionTopic,
  deleteRevision,
  removeRevisionTopic,
  addRevisionTechnique,
  removeRevisionTechnique,
  saveRevisionBlocks,
  saveRevisionDraft,
  submitRevision,
  submitRevisionFromBuilder,
  updateRevisionMetadata,
} from './actions';
import s from './LessonBuilder.module.css';
import a from '@/app/(admin)/admin.module.css';
import f from '@/app/(admin)/forms.module.css';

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

type DirectFormAction = (formData: FormData) => void | Promise<void>;
const submitDraftAction = submitRevision as unknown as DirectFormAction;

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

  const [{ data: revisionData }, { data: blocks }, { data: topics }, { data: techniqueRows }, techniqueCatalog] = await Promise.all([
    supabase.from('lesson_revisions').select(`
      id, base_lesson_id, published_lesson_id, owner_id, state, title, description, kind,
      foundation_sequence, change_summary, review_note, submitted_at,
      reviewed_at, updated_at,
      base:lessons!lesson_revisions_base_lesson_id_fkey(id, title, updated_at)
    `).eq('id', revisionId).eq('owner_id', user.id).maybeSingle(),
    supabase.from('lesson_revision_blocks')
      .select('id, source_block_id, sort_order, block_type, content').eq('revision_id', revisionId).order('sort_order'),
    supabase.from('lesson_revision_topics')
      .select('id, source_topic_id, section, domain_name, skill_code')
      .eq('revision_id', revisionId),
    supabase.from('lesson_revision_techniques')
      .select('technique_id, technique:techniques(name)')
      .eq('revision_id', revisionId),
    loadAllTechniques(),
  ]);
  const techniques = (techniqueRows ?? []).map((r) => {
    const t = Array.isArray(r.technique) ? r.technique[0] : r.technique;
    return { technique_id: r.technique_id, name: t?.name ?? 'Technique' };
  });
  if (!revisionData) notFound();
  const revision = revisionData as unknown as DraftRevision;

  const editable = EDITABLE.has(revision.state);
  // Tutors get the lesson builder. Managers can also open the same draft
  // in the advanced editor admins use (block ids, branching, calculator
  // presets, raw JSON) with ?advanced=1; admins never reach this page.
  const canUseAdvanced = profile.role === 'manager';
  const advanced = canUseAdvanced && sp.advanced === '1';
  const draftHref = `/tutor/lessons/drafts/${revision.id}`;
  return (
    <main className={`${a.container} ${s.page}`}>
      <nav className={s.pageNav}>
        <BackLink href="/tutor/lessons">Lesson library</BackLink>
        <span className={s.pageNavLinks}>
          {revision.base_lesson_id && (
            <ActionLink href={`/tutor/lessons/${revision.base_lesson_id}/preview`}>See the published lesson</ActionLink>
          )}
          {editable && canUseAdvanced && (
            <ActionLink href={advanced ? draftHref : `${draftHref}?advanced=1`}>
              {advanced ? 'Simple builder' : 'Advanced editor'}
            </ActionLink>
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

      {editable && !advanced ? (
        <LessonBuilder
          revision={{
            id: revision.id,
            title: revision.title,
            description: revision.description,
            change_summary: revision.change_summary,
          }}
          initialBlocks={(blocks ?? []) as unknown as React.ComponentProps<typeof LessonBuilder>['initialBlocks']}
          topics={topics ?? []}
          techniques={techniques}
          techniqueCatalog={techniqueCatalog}
          actions={{
            saveDraft: saveRevisionDraft,
            submit: submitRevisionFromBuilder,
            deleteDraft: deleteRevision,
            addTopic: addRevisionTopic,
            removeTopic: removeRevisionTopic,
            addTechnique: addRevisionTechnique,
            removeTechnique: removeRevisionTechnique,
          }}
        />
      ) : editable ? (
        <>
          <EditorClient
            lesson={{ ...revision, status: 'draft', visibility: 'private' }}
            initialBlocks={blocks ?? []}
            topics={topics ?? []}
            techniques={techniques}
            techniqueCatalog={techniqueCatalog}
            revisionMode
            actions={{
              updateMetadata: updateRevisionMetadata,
              saveBlocks: saveRevisionBlocks,
              deleteLesson: deleteRevision,
              addTopic: addRevisionTopic,
              removeTopic: removeRevisionTopic,
              addTechnique: addRevisionTechnique,
              removeTechnique: removeRevisionTechnique,
            }}
          />
          <section className={a.section} style={S.submitSection}>
            <div>
              <h2 className={a.h2}>Submit for review</h2>
              <p className={a.help}>
                Save metadata and blocks first. Submission locks the draft while an admin reviews it.
              </p>
            </div>
            <form action={submitDraftAction} className={f.form}>
              <input type="hidden" name="revision_id" value={revision.id} />
              <label className={f.label}>
                <span className={f.labelText}>Reviewer summary</span>
                <textarea
                  name="change_summary"
                  defaultValue={revision.change_summary ?? ''}
                  placeholder="What did you create or improve, and what should the reviewer check?"
                  className={f.input}
                  rows={4}
                  required
                  minLength={10}
                />
              </label>
              <div><Button type="submit">Submit for admin review</Button></div>
            </form>
          </section>
        </>
      ) : (
        <section className={a.section}>
          <div>
            <h2 className={a.h2}>Submitted preview</h2>
            <p className={a.help}>Browse every slide with answers and feedback shown. No answers required.</p>
            {revision.change_summary && <p className={a.help}>{revision.change_summary}</p>}
          </div>
          <Slideshow
            blocks={blocks ?? []}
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
  submitSection: { borderColor: 'var(--color-app-accent)' },
} satisfies Record<string, CSSProperties>;
