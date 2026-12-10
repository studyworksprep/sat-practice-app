// ACT attempt entry page (Phase 3 multi-section test mode).
//
//   /practice/test/act/attempt/[attemptId]
//
// Works out where inside the attempt the student should be:
//   - completed  → results
//   - abandoned  → hub with a note
//   - a section in progress whose deadline is still ahead → the
//     runner at the saved position
//   - a section in progress whose deadline passed while the student
//     was away → score it (expireOverdueSection), then fall through
//   - the next section pending → the intermission panel: the
//     "before you begin" summary for section 1, the break countdown
//     after Math, and the Start button that opens the section
//     (startActSection creates the timed session)
//   - nothing left → finalize, then results
//
// The section plan lives on the attempt row (lib/practice/
// act-test-plan.ts); session rows are created lazily per section so
// a section's clock starts when the student starts it, not at test
// start.

import { notFound, redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import { sectionLabel } from '@/lib/practice/act-taxonomy';
import {
  ACT_FORMAT_LABELS,
  breakRemainingMs,
  parsePlan,
} from '@/lib/practice/act-test-plan';
import {
  attemptFormat,
  attemptPath,
  attemptResultsPath,
  enterActSection,
  finalizeActAttempt,
  loadOwnActAttempt,
} from '@/lib/practice-test/act-attempt';
import { abandonActPracticeTest, startActSection } from '@/app/(student)/practice/tests/actions';
import { ActAttemptPanel } from './ActAttemptPanel';
import { actFormName } from '@/lib/practice/act-form-names';

export const dynamic = 'force-dynamic';

export default async function ActAttemptEntryPage({
  params,
}: {
  params: Promise<{ attemptId: string }>;
}) {
  const { attemptId } = await params;
  const { user, profile, supabase } = await requireUser();

  if (profile.role === 'admin') redirect('/admin');
  if (profile.role === 'teacher' || profile.role === 'manager') redirect('/tutor/dashboard');
  if (profile.role === 'practice') redirect('/subscribe');

  let attempt = await loadOwnActAttempt(supabase, user.id, attemptId);
  if (!attempt) notFound();

  if (attempt.status === 'completed') redirect(attemptResultsPath(attemptId));
  if (attempt.status === 'abandoned') redirect('/practice/tests?test=act&abandoned=1');

  let plan = parsePlan(attempt.sections);
  if (plan.length === 0) {
    // Pre-Phase-3 attempt still in progress: its single session is
    // the whole test. Send the student back into it if it is open,
    // else to the hub.
    if (attempt.practice_session_id) {
      const { data: s } = await supabase
        .from('practice_sessions')
        .select('current_position, status')
        .eq('id', attempt.practice_session_id)
        .maybeSingle();
      if (s?.status === 'in_progress') {
        redirect(`/practice/s/${attempt.practice_session_id}/${s.current_position ?? 0}`);
      }
    }
    redirect('/practice/tests?test=act');
  }

  let idx = attempt.current_section_index ?? 0;
  let cur = plan[idx];

  if (cur?.status === 'in_progress' && cur.session_id) {
    const result = await enterActSection(supabase, user.id, cur.session_id);
    if (!result.ok) return <RetryScoring attemptId={attemptId} />;
    if (result.redirectTo !== attemptPath(attemptId)) redirect(result.redirectTo);
    // Expiry advanced the attempt to its intermission on this same URL.
    attempt = await loadOwnActAttempt(supabase, user.id, attemptId);
    if (!attempt) notFound();
    plan = parsePlan(attempt.sections);
    idx = attempt.current_section_index ?? 0;
    cur = plan[idx];
  }

  if (!cur) {
    const result = await finalizeActAttempt(supabase, attempt, plan);
    if (!result.ok) return <RetryScoring attemptId={attemptId} />;
    redirect(attemptResultsPath(attemptId));
  }

  const previous = idx > 0 ? plan[idx - 1] : null;
  const breakLeftMs = previous ? breakRemainingMs(previous) : 0;
  const format = attemptFormat(attempt);

  // Readable form name: the admin's display_name or the default
  // derived from the key ("April 2026").
  const { data: formRow } = await supabase
    .from('act_forms')
    .select('display_name')
    .eq('source_test', attempt.source_test)
    .maybeSingle();
  const formName = actFormName(
    attempt.source_test,
    (formRow as { display_name?: string | null } | null)?.display_name,
  );

  return (
    <ActAttemptPanel
      attemptId={attemptId}
      formName={formName}
      formatLabel={ACT_FORMAT_LABELS[format]}
      timeMultiplier={Number(attempt.time_multiplier ?? 1)}
      sections={plan.map((s) => ({
        index: s.index,
        label: sectionLabel(s.section),
        questionCount: s.question_count,
        timeLimitMs: s.time_limit_ms,
        breakAfterMs: s.break_after_ms,
        status: s.status,
      }))}
      currentIndex={idx}
      breakLeftMs={breakLeftMs}
      breakTotalMs={previous?.break_after_ms ?? 0}
      startSectionAction={startActSection}
      abandonAction={abandonActPracticeTest}
    />
  );
}

function RetryScoring({ attemptId }: { attemptId: string }) {
  return (
    <section className="mx-auto max-w-xl space-y-4 py-8">
      <h1 className="text-2xl font-semibold">Could not finish this ACT test</h1>
      <p>Your answers are saved. Try again to finish scoring.</p>
      <form action={attemptPath(attemptId)} method="get">
        <button type="submit" className="rounded-md border px-4 py-2 font-medium">
          Try again
        </button>
      </form>
    </section>
  );
}
