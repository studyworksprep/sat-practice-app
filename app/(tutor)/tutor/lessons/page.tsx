import { isActiveRevision, type RevisionRef } from '@/lib/lesson/revision-history';
import { loadPublications } from '@/lib/lesson/revision-history.server';
import { IconTile } from '@/lib/ui/IconTile';
import { LayersIcon, PencilIcon, ResourceIcon } from '@/lib/ui/icons';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { isOutsideTeacher, requireUser } from '@/lib/api/auth';
import { Button } from '@/lib/ui/Button';
import { filterLessonCatalog, getLessonCatalogFacets } from '@/lib/lesson/catalog';
import { loadLessonCatalog } from '@/lib/lesson/catalog-server';
import { LessonCatalogFilterBar } from '@/lib/ui/LessonCatalogFilters';
import { LessonScopeChips } from '@/lib/ui/LessonScopeChips';
import { createNewLessonDraft, proposeLessonEdit } from './actions';
import { PageHeader } from '@/lib/ui/PageHeader';
import s from './Lessons.module.css';

export const dynamic = 'force-dynamic';

type DirectFormAction = (formData: FormData) => void | Promise<void>;
const createDraftAction = createNewLessonDraft as unknown as DirectFormAction;
const proposeEditAction = proposeLessonEdit as unknown as DirectFormAction;

type Revision = RevisionRef & {
  title: string;
  submitted_at: string | null;
  review_note: string | null;
};

export default async function TutorLessonsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireUser();
  const { user, profile, supabase } = ctx;
  if (profile.role === 'admin') redirect('/admin/lessons');
  if (!['teacher', 'manager'].includes(profile.role)) redirect('/dashboard');
  // Proposing edits and drafting new lessons is a Studyworks tool
  // (lesson_revisions RLS, migration 20261114160750). Outside tutors get
  // the library: preview and assign.
  const canDraft = !isOutsideTeacher(profile);

  const sp = (await searchParams) ?? {};
  const catalogFilters = {
    q: stringParam(sp.q),
    section: stringParam(sp.section),
    domain: stringParam(sp.domain),
    kind: stringParam(sp.kind),
    sort: stringParam(sp.sort) || 'title',
  };

  const [lessonRows, { data: revisions }] = await Promise.all([
    loadLessonCatalog(supabase, { status: 'published', visibility: 'shared' }),
    supabase
      .from('lesson_revisions')
      .select('id, owner_id, base_lesson_id, published_lesson_id, title, state, updated_at, submitted_at, reviewed_at, review_note')
      .eq('owner_id', user.id)
      .order('updated_at', { ascending: false }),
  ]);
  const allRevisions = (revisions ?? []) as Revision[];
  const revisionRows = allRevisions.filter(row => isActiveRevision(row.state));
  const history = allRevisions.filter(row => !isActiveRevision(row.state));
  const publications = await loadPublications(ctx, history);
  const visibleLessons = filterLessonCatalog(lessonRows, catalogFilters);
  const catalogFacets = getLessonCatalogFacets(lessonRows);

  const activeByBase = new Map<string, Revision>();
  for (const revision of revisionRows) {
    if (revision.base_lesson_id) {
      activeByBase.set(revision.base_lesson_id, revision);
    }
  }

  return (
    <main className={s.container}>
      <PageHeader
        eyebrow="Teach · Lessons"
        title="Lesson library"
        description={
          canDraft
            ? 'Preview lessons, propose improvements, or draft new ones for admin review.'
            : 'Preview the lessons your students see, then assign them from Assignments.'
        }
        actions={
          canDraft ? (
            <form action={createDraftAction} className={s.newForm}>
              <input name="title" aria-label="New lesson title" placeholder="New lesson title" />
              <Button type="submit">Create draft</Button>
            </form>
          ) : undefined
        }
      />

      {canDraft && (
      <section className={s.section}>
        <div className={s.sectionHead}>
          <div>
            <h2><IconTile icon={PencilIcon} palette="gold" size="md" />My drafts{revisionRows.length > 0 && <span className={s.count}>{revisionRows.length}</span>}</h2>
            <p>Only you and admins can see these drafts. Submitted work stays read-only during review.</p>
          </div>
        </div>
        {revisionRows.length === 0 ? (
          <p className={s.empty}>You have no lesson drafts yet.</p>
        ) : (
          <div className={s.draftGrid}>
            {revisionRows.map((revision) => (
              <Link key={revision.id} href={`/tutor/lessons/drafts/${revision.id}`} className={s.draftCard}>
                <div className={s.cardTop}>
                  <strong>{revision.title}</strong>
                  <StateBadge state={revision.state} />
                </div>
                <span className={s.cardMeta}>
                  {revision.base_lesson_id ? 'Proposed update' : 'New lesson'} · Updated{' '}
                  {formatDate(revision.updated_at)}
                </span>
                {revision.review_note && (
                  <span className={s.reviewNote}>Admin note: {revision.review_note}</span>
                )}
              </Link>
            ))}
          </div>
        )}
        {history.length > 0 && (
          <details className={s.history}>
            <summary>Revision history <span className={s.count}>{history.length}</span></summary>
            <p>Retired editions are kept for reference. Only lessons in the published list can be assigned.</p>
            {history.map(row => {
              const publication = publications.get(row.id);
              return (
                <Link key={row.id} href={`/tutor/lessons/drafts/${row.id}`} className={s.historyRow}>
                  <strong>{row.title}</strong>
                  <span className={s.cardMeta}>{formatDate(row.reviewed_at ?? row.updated_at)}</span>
                  <StateBadge state={publication?.label.toLowerCase() ?? row.state} />
                </Link>
              );
            })}
          </details>
        )}
      </section>
      )}

      <section className={s.section}>
        <div className={s.sectionHead}>
          <div>
            <h2><IconTile icon={ResourceIcon} palette="success" size="md" />Published lessons<span className={s.count}>{lessonRows.length}</span></h2>
            <p>
              {visibleLessons.length === lessonRows.length
                ? `${lessonRows.length} ${lessonRows.length === 1 ? 'lesson' : 'lessons'} available to students.`
                : `${visibleLessons.length} of ${lessonRows.length} lessons match these filters.`}
            </p>
          </div>
        </div>
        <LessonCatalogFilterBar
          action="/tutor/lessons"
          filters={catalogFilters}
          facets={catalogFacets}
        />
        {lessonRows.length === 0 ? (
          <p className={s.empty}>No published lessons are available.</p>
        ) : visibleLessons.length === 0 ? (
          <p className={`${s.empty} ${s.filteredEmpty}`}>
            No lessons match these filters. <Link href="/tutor/lessons">Clear filters</Link>
          </p>
        ) : (
          <div className={s.lessonList}>
            {visibleLessons.map((lesson) => {
              const active = activeByBase.get(lesson.id);
              return (
                <article key={lesson.id} className={s.lessonRow}>
                  <IconTile icon={lesson.kind === 'foundation' ? LayersIcon : ResourceIcon} palette={lesson.kind === 'foundation' ? 'gold' : 'cyan'} size="md" />
                  <div className={s.lessonBody}>
                    <div className={s.cardTop}>
                      <strong>{lesson.title}</strong>
                      {lesson.kind === 'foundation' && <span className={s.kindBadge}>Foundation</span>}
                    </div>
                    {lesson.description && <p>{lesson.description}</p>}
                    <LessonScopeChips lesson={lesson} />
                  </div>
                  <div className={s.actions}>
                    <Button href={`/tutor/lessons/${lesson.id}/preview`} variant="secondary">
                      Preview
                    </Button>
                    {!canDraft ? null : active ? (
                      <Button href={`/tutor/lessons/drafts/${active.id}`}>
                        {active.state === 'submitted' ? 'View submission' : 'Resume draft'}
                      </Button>
                    ) : (
                      <form action={proposeEditAction}>
                        <input type="hidden" name="lesson_id" value={lesson.id} />
                        <Button type="submit">Propose changes</Button>
                      </form>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}

function StateBadge({ state }: { state: string }) {
  const labels: Record<string, string> = {
    draft: 'Draft', submitted: 'In review', changes_requested: 'Changes requested',
    approved: 'Approved', published: 'Published', retired: 'Retired', rejected: 'Rejected', withdrawn: 'Withdrawn',
  };
  return <span className={`${s.stateBadge} ${s[`state_${state}`] ?? ''}`}>{labels[state] ?? state}</span>;
}

function formatDate(value: string | null) {
  if (!value) return '—';
  return new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function stringParam(value: string | string[] | undefined): string {
  return typeof value === 'string' ? value : '';
}
