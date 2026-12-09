// Admin → ACT → Imports → [jobId].
//
// Per-job status page. Shows the uploaded files (with signed-URL
// download links for verification), the per-section parser
// status, and the trigger buttons that fire each section parser
// (PR 10b adds the wired actions; PR 10a renders disabled
// placeholders so the layout is in place when 10b lands).
//
// When all 5 parses (4 sections + scale conversion) finish, a
// "Open review" button surfaces to send the admin to the drafts
// review page (PR 10c).

import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { requireRole } from '@/lib/api/auth';
import { loadActFormNamer } from '@/lib/practice/act-form-names';
import { formatDate } from '@/lib/formatters';
import { sectionLabel } from '@/lib/practice/act-taxonomy';
import { ParseButton } from './ParseButton';
import { FileUploadButton } from './FileUploadButton';
import {
  parseEnglish,
  parseMath,
  parseReading,
  parseScience,
  parseScaleAction,
  addJobFile,
} from './actions';

// Slot config the file-row upload affordance needs: which
// MIME / extension the picker accepts per slot. Kept inline
// here (rather than imported from lib/act-import/upload-slots)
// so the page module stays Server-Component-only — the client
// island that calls addJobFile receives the accept string as a
// plain prop.
const SLOT_ACCEPT = {
  test_pdf:     'application/pdf,.pdf',
  math_html:    'text/html,.html,.htm',
  science_html: 'text/html,.html,.htm',
  answer_key:   'application/pdf,.pdf',
  scale:        'application/pdf,.pdf',
};
import s from '../Imports.module.css';
import { BackLink } from '@/lib/ui/ActionLink';

const SECTION_ACTIONS = {
  english: parseEnglish,
  math: parseMath,
  reading: parseReading,
  science: parseScience,
};

export const dynamic = 'force-dynamic';

const STATUS_LABEL = {
  uploaded: 'Uploaded',
  parsing: 'Parsing',
  ready_for_review: 'Ready for review',
  completed: 'Completed',
  failed: 'Failed',
};

const PARSE_STATUS_LABEL = {
  pending: 'Pending',
  running: 'Running…',
  completed: 'Completed',
  failed: 'Failed',
  skipped: 'Skipped',
};

const SECTION_KEYS = ['english', 'math', 'reading', 'science'];

export default async function ImportJobStatusPage({ params }) {
  const { jobId } = await params;

  let supabase;
  try {
    ({ supabase } = await requireRole(['admin']));
  } catch {
    redirect('/');
  }

  const [{ data: job }, nameOf] = await Promise.all([supabase
    .from('act_import_jobs')
    .select(
      'id, source_test, status, test_pdf_url, math_html_url, science_html_url, answer_key_url, scale_url, ' +
      'english_status, math_status, reading_status, science_status, scale_status, ' +
      'log_json, created_at, updated_at',
    )
    .eq('id', jobId)
    .maybeSingle(),
    loadActFormNamer(supabase),
  ]);
  if (!job) notFound();

  // How many drafts has the job produced so far? Lets the page
  // surface "12 drafts ready" without waiting for the review-page
  // link to appear.
  const { count: draftsCount } = await supabase
    .from('act_question_drafts')
    .select('id', { count: 'exact', head: true })
    .eq('import_job_id', jobId);

  // Signed-URL helpers for the uploaded files so the admin
  // can re-verify the upload landed correctly. 5 min expiry is
  // plenty for a click-through download.
  const signedUrls = await Promise.all(
    [
      ['test_pdf_url',     job.test_pdf_url],
      ['math_html_url',    job.math_html_url],
      ['science_html_url', job.science_html_url],
      ['answer_key_url',   job.answer_key_url],
      ['scale_url',        job.scale_url],
    ].map(async ([slot, path]) => {
      if (!path) return [slot, null];
      const { data } = await supabase.storage
        .from('act-imports')
        .createSignedUrl(path, 300);
      return [slot, data?.signedUrl ?? null];
    }),
  );
  const urls = Object.fromEntries(signedUrls);

  const allSectionsDone = SECTION_KEYS.every(
    (k) => job[`${k}_status`] === 'completed' || job[`${k}_status`] === 'skipped',
  );

  return (
    <main className={s.container}>
      <header className={s.header}>
        <BackLink href="/admin/act/imports">All imports</BackLink>
        <div className={s.titleRow}>
          <div>
            <h1 className={s.h1}>{nameOf(job.source_test)}</h1>
            <p className={s.sub}>
              Created {formatDate(job.created_at)} ·{' '}
              <span className={`${s.statusPill} ${s[`statusPill_${job.status}`] ?? ''}`}>
                {STATUS_LABEL[job.status] ?? job.status}
              </span>
            </p>
          </div>
          {allSectionsDone && draftsCount > 0 && (
            <Link href={`/admin/act/imports/${jobId}/review`} className={s.btnPrimary}>
              Open review · {draftsCount} draft{draftsCount === 1 ? '' : 's'} →
            </Link>
          )}
        </div>
      </header>

      <section className={s.card}>
        <div className={s.cardHeader}>
          <div className={s.h2}>Uploaded files</div>
        </div>
        <ul className={s.fileList}>
          <FileRow jobId={jobId} slot="test_pdf"     label="Whole-test PDF"          path={job.test_pdf_url}      href={urls.test_pdf_url} />
          <FileRow jobId={jobId} slot="math_html"    label="Math (Mathpix HTML)"     path={job.math_html_url}     href={urls.math_html_url} />
          <FileRow jobId={jobId} slot="science_html" label="Science (Mathpix HTML)"  path={job.science_html_url}  href={urls.science_html_url} />
          <FileRow jobId={jobId} slot="answer_key"   label="Answer key"              path={job.answer_key_url}    href={urls.answer_key_url} />
          <FileRow jobId={jobId} slot="scale"        label="Score conversion"        path={job.scale_url}         href={urls.scale_url} />
        </ul>
      </section>

      <section className={s.card}>
        <div className={s.cardHeader}>
          <div>
            <div className={s.h2}>Parse sections</div>
            <div className={s.cardHint}>
              Each button kicks off a Claude vision pass over the
              uploaded files for that section, writing drafts as
              it goes. PR 10b wires these up; for now they show
              the current status only.
            </div>
          </div>
        </div>

        <div className={s.parseGrid}>
          {SECTION_KEYS.map((sec) => {
            const status = job[`${sec}_status`];
            const running = status === 'running';
            const hasTestPdf = Boolean(job.test_pdf_url);
            return (
              <ParseTile
                key={sec}
                label={sectionLabel(sec)}
                status={status}
                jobId={jobId}
                action={SECTION_ACTIONS[sec]}
                disabled={!hasTestPdf || running}
                note={
                  !hasTestPdf
                    ? 'Upload the test PDF to enable.'
                    : status === 'completed'
                      ? 'Re-running replaces existing drafts.'
                      : null
                }
                confirmMessage={
                  status === 'completed'
                    ? {
                        title: 'Re-parse this section?',
                        body: 'Existing drafts will be replaced.',
                      }
                    : null
                }
              />
            );
          })}
          <ParseTile
            label="Score conversion"
            status={job.scale_status}
            jobId={jobId}
            action={parseScaleAction}
            disabled={!job.scale_url || job.scale_status === 'running'}
            note={
              !job.scale_url
                ? 'Upload the score-conversion PDF to enable.'
                : 'Writes directly to act_score_conversion.'
            }
          />
        </div>
      </section>

      {Array.isArray(job.log_json) && job.log_json.length > 0 && (
        <section className={s.card}>
          <div className={s.cardHeader}>
            <div className={s.h2}>Parse log</div>
          </div>
          <ul className={s.logList}>
            {job.log_json.map((entry, i) => (
              <li key={i} className={s.logRow}>
                <span className={s.logTs}>
                  {entry.ts ? new Date(entry.ts).toLocaleString() : ''}
                </span>
                <span className={`${s.logLevel} ${s[`logLevel_${entry.level}`] ?? ''}`}>
                  {entry.level ?? 'info'}
                </span>
                <span className={s.logMessage}>{entry.message ?? ''}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

function FileRow({ jobId, slot, label, path, href }) {
  return (
    <li className={s.fileRow}>
      <span className={s.fileLabel}>{label}</span>
      <span className={s.fileRowRight}>
        {path ? (
          <a href={href} target="_blank" rel="noreferrer" className={s.fileLink}>
            {path.split('/').slice(1).join('/')} ↗
          </a>
        ) : (
          <span className={s.fileMissing}>not uploaded</span>
        )}
        <FileUploadButton
          jobId={jobId}
          slot={slot}
          accept={SLOT_ACCEPT[slot]}
          hasExisting={Boolean(path)}
          action={addJobFile}
        />
      </span>
    </li>
  );
}

function ParseTile({ label, status, jobId, action, disabled, note, confirmMessage }) {
  return (
    <div className={s.parseTile}>
      <div className={s.parseTileHeader}>
        <span className={s.parseTileLabel}>{label}</span>
        <span className={`${s.parseStatus} ${s[`parseStatus_${status}`] ?? ''}`}>
          {PARSE_STATUS_LABEL[status] ?? status}
        </span>
      </div>
      <ParseButton
        jobId={jobId}
        action={action}
        label={status === 'completed' ? 'Re-parse' : 'Parse'}
        disabled={disabled}
        confirmMessage={confirmMessage}
      />
      {note && <div className={s.parseTileNote}>{note}</div>}
    </div>
  );
}
