import { assessActQuestions, combineActFormQuestions } from '@/lib/practice/act-format-detection';
import { ACT_FORMAT_LABELS } from '@/lib/practice/act-test-plan';
import { fetchAll } from '@/lib/supabase/fetchAll';
// Admin → ACT → Imports → [jobId] → Review.
//
// Listing of every draft produced by the per-section parsers
// (PR 10b), grouped by section, with approve / reject / edit
// affordances per row plus a section-level bulk-approve.
//
// Drafts whose status is "approved" land on act_questions; the
// "Finalize job" button at the bottom flips the job's top-level
// status to "completed" once nothing is left in the ready-for-
// review or parsing buckets.

import Link from 'next/link';
import { BackLink } from '@/lib/ui/ActionLink';
import { notFound, redirect } from 'next/navigation';
import { requireRole } from '@/lib/api/auth';
import { loadActFormNamer } from '@/lib/practice/act-form-names';
import { sectionLabel, ACT_SECTIONS } from '@/lib/practice/act-taxonomy';
import { loadReview } from '@/lib/act-import/load-review.mjs';
import { DraftCard } from './DraftCard';
import { BulkApproveButton, FinalizeJobButton } from './BulkButtons';
import {
  saveDraft,
  approveDraft,
  rejectDraft,
  unapproveDraft,
  bulkApprove,
  finalizeJob,
} from './actions';
import s from './Review.module.css';

export const dynamic = 'force-dynamic';

const STATUS_LABEL = {
  parsing: 'Parsing',
  ready_for_review: 'Ready',
  approved: 'Approved',
  rejected: 'Rejected',
};

export default async function ReviewPage({ params, searchParams }) {
  const { jobId } = await params;
  const sp = (await searchParams) ?? {};

  let supabase;
  try {
    ({ supabase } = await requireRole(['admin']));
  } catch {
    redirect('/');
  }

  const [{ data: job, error: jobError }, nameOf] = await Promise.all([supabase
    .from('act_import_jobs')
    .select('id, source_test, status')
    .eq('id', jobId)
    .maybeSingle()
    .abortSignal(AbortSignal.timeout(15000)),
    loadActFormNamer(supabase),
  ]);
  if (jobError) throw new Error('Could not load import job', { cause: jobError });
  if (!job) notFound();

  const { drafts: visible, counts, filter, page, pages, total, offset } =
    await loadReview(supabase, jobId, sp);

  // Live questions already in the bank for this form, keyed by
  // section:number. A pending draft with a match links to that
  // question on approve instead of inserting a duplicate (fill-gaps
  // re-import — see review/actions.ts approveOne).
  const { data: existingRows, error: existingError } = await supabase
    .from('act_questions')
    .select('id, section, source_ordinal, is_broken')
    .eq('source_test', job.source_test)
    .is('deleted_at', null)
    .abortSignal(AbortSignal.timeout(15000));
  if (existingError) throw new Error('Could not load existing questions', { cause: existingError });
  const existingByKey = new Map(
    (existingRows ?? []).map((r) => [`${r.section}:${r.source_ordinal}`, r.id]),
  );
  const existingFor = (d) => existingByKey.get(`${d.section}:${d.source_ordinal}`) ?? null;

  const inBank = visible.filter((d) => d.status !== 'approved' && existingFor(d)).length;

  const bySection = new Map();
  for (const sec of ACT_SECTIONS) bySection.set(sec, []);
  for (const d of visible) {
    if (!bySection.has(d.section)) bySection.set(d.section, []);
    bySection.get(d.section).push(d);
  }

  const [draftIdentities, formSettings] = await Promise.all([
    fetchAll((from, to) => supabase.from('act_question_drafts')
      .select('section, source_ordinal').eq('import_job_id', jobId).neq('status', 'rejected')
      .order('id').range(from, to)),
    supabase.from('act_forms').select('format, kind').eq('source_test', job.source_test).maybeSingle(),
  ]);
  if (formSettings.error) throw new Error('Could not load ACT format settings', { cause: formSettings.error });
  const detection = assessActQuestions(
    combineActFormQuestions((existingRows ?? []).filter(q => !q.is_broken), draftIdentities),
    { ...formSettings.data, sourceTest: job.source_test },
  );
  const allDone = counts.ready_for_review === 0 && counts.parsing === 0 && counts.all > 0;

  return (
    <main className={s.container}>
      <header className={s.header}>
        <BackLink href={`/admin/act/imports/${jobId}`}>Job status</BackLink>
        <div className={s.titleRow}>
          <div>
            <h1 className={s.h1}>{nameOf(job.source_test)}</h1>
            <p className={s.sub}>
              {counts.all} draft{counts.all === 1 ? '' : 's'} ·{' '}
              {counts.approved} approved · {counts.ready_for_review} pending ·{' '}
              {counts.rejected} rejected
              {inBank > 0 ? ` · ${inBank} on this page already in the bank (approve links instead of duplicating)` : ''}
            </p>
          </div>
          {allDone && job.status !== 'completed' && (
            <FinalizeJobButton jobId={jobId} action={finalizeJob} />
          )}
        </div>
        <FilterChips jobId={jobId} active={filter} counts={counts} />
      </header>

      <p role="status">
        {detection.reviewReason ? 'Timed test needs review: ' + detection.reviewReason : 'Detected format: ' + ACT_FORMAT_LABELS[detection.format]}
        {' '}<Link href="/admin/act/forms">Review form settings</Link>
        {allDone && detection.reviewReason && ' You can finalize this reviewed import; timed tests remain unavailable until the form is complete and consistent.'}
      </p>
      {total > 0 && (
        <nav className={s.chips} aria-label="Draft pages">
          {page > 1 && <Link className={s.chip} prefetch={false} href={`?status=${filter}&page=${page - 1}`}>← Previous</Link>}
          <span className={s.sub}>Drafts {offset + 1}–{offset + visible.length} of {total} · Page {page} of {pages}</span>
          {page < pages && <Link className={s.chip} prefetch={false} href={`?status=${filter}&page=${page + 1}`}>Next →</Link>}
        </nav>
      )}
      {visible.length === 0 ? (
        <div className={s.empty}>
          <div className={s.emptyTitle}>No drafts in this view.</div>
          <div className={s.emptyBody}>
            {counts.all === 0
              ? 'Run a section parser on the job page to produce drafts.'
              : 'Switch the filter above to see drafts in other states.'}
          </div>
        </div>
      ) : (
        Array.from(bySection.entries())
          .filter(([, list]) => list.length > 0)
          .map(([section, list]) => (
            <section key={section} className={s.section}>
              <div className={s.sectionHeader}>
                <div className={s.sectionTitle}>
                  {sectionLabel(section)}{' '}
                  <span className={s.sectionCount}>· {list.length} on this page</span>
                </div>
                <BulkApproveButton
                  jobId={jobId}
                  section={section}
                  action={bulkApprove}
                  disabled={list.every((d) => d.status !== 'ready_for_review')}
                />
              </div>
              <ul className={s.draftList}>
                {list.map((d) => (
                  <li key={d.id}>
                    <DraftCard
                      jobId={jobId}
                      draft={d}
                      existingQuestionId={existingFor(d)}
                      statusLabel={STATUS_LABEL[d.status] ?? d.status}
                      saveAction={saveDraft}
                      approveAction={approveDraft}
                      rejectAction={rejectDraft}
                      unapproveAction={unapproveDraft}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ))
      )}
    </main>
  );
}

function FilterChips({ jobId, active, counts }) {
  const chips = [
    { key: 'all', label: 'All', n: counts.all },
    { key: 'ready_for_review', label: 'Pending', n: counts.ready_for_review },
    { key: 'approved', label: 'Approved', n: counts.approved },
    { key: 'rejected', label: 'Rejected', n: counts.rejected },
  ];
  return (
    <div className={s.chips}>
      {chips.map((c) => (
        <Link
          key={c.key}
          prefetch={false}
          href={
            c.key === 'all'
              ? `/admin/act/imports/${jobId}/review`
              : `/admin/act/imports/${jobId}/review?status=${c.key}`
          }
          className={`${s.chip} ${active === c.key ? s.chipActive : ''}`}
        >
          {c.label} <span className={s.chipCount}>{c.n}</span>
        </Link>
      ))}
    </div>
  );
}
