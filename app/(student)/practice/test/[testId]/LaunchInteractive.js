// Launch-screen client island for a practice test. Shows the
// test's name + per-module summary, warns about an in-progress
// attempt if any, and hands control to the startTestAttempt
// Server Action on submit — the action creates the attempt row
// and returns { attemptId } which we then route to.

'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import s from './Launch.module.css';

export function LaunchInteractive({
  test,
  summary,
  inProgress,
  initialSections = 'both',
  planTaskId = null,
  defaultMultiplier = 1,
  startTestAttemptAction,
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [confirmed, setConfirmed] = useState(false);

  // Extra-time accommodation. Defaults can come in via query params
  // from the compact launcher on /practice/start: ?ext=1&mult=1.5
  // means "open the launch page with 1.5× already selected". Times
  // shown in the module summary below are scaled by the current
  // multiplier so the student sees the clock they'll actually get.
  // With no query hint, the student's standing accommodation (Account
  // page) pre-selects the controls; ?ext=0 from the compact launcher
  // means they switched it off for this test.
  const standing = defaultMultiplier === 2 || defaultMultiplier === 1.5 ? defaultMultiplier : 1;
  const extParam = searchParams?.get('ext');
  const initialExt = extParam == null ? standing > 1 : extParam === '1';
  const rawMult = Number(searchParams?.get('mult'));
  const initialMult = rawMult === 2 || rawMult === 1.5 ? rawMult : standing > 1 ? standing : 1.5;
  const [accommodationOn, setAccommodationOn] = useState(initialExt);
  const [multiplier, setMultiplier] = useState(initialMult);

  // Sections picker. 'both' = full test; 'rw' / 'math' = single-
  // section attempt. Pre-filled from the page's ?sections= param
  // (assignment-driven default) but always overridable.
  const [selectedSections, setSections] = useState(
    initialSections === 'rw' || initialSections === 'math' ? initialSections : 'both',
  );
  const sections = planTaskId ? 'both' : selectedSections;

  const activeMultiplier = accommodationOn ? multiplier : 1;

  // Plan starts keep the student's existing test progress. Free practice
  // keeps its existing option to replace an attempt with confirmation.
  const blockedByAttempt = inProgress != null && (Boolean(planTaskId) || !confirmed);

  // Filter the module summary by the chosen section so the student
  // sees the actual modules they'll sit (and the total time reflects
  // a single-section attempt rather than a full test).
  const filteredSummary = summary.filter((m) =>
    sections === 'both' ? true :
    sections === 'rw'   ? m.subject === 'RW' :
                          m.subject === 'MATH',
  );

  const totalMinutes = Math.round(
    (filteredSummary.reduce((acc, m) => acc + m.timeSeconds, 0) * activeMultiplier) / 60,
  );
  const totalQuestions = filteredSummary.reduce(
    (acc, m) => acc + (m.itemCount ?? 0), 0,
  );

  async function handleSubmit(e) {
    e.preventDefault();
    if (blockedByAttempt) return;
    setSubmitting(true);
    setError(null);
    const fd = new FormData();
    fd.set('testId', test.id);
    if (planTaskId) fd.set('planTaskId', planTaskId);
    if (sections !== 'both') fd.set('sections', sections);
    // Always explicit: a 1 here overrides the standing accommodation
    // the action would otherwise fall back to.
    fd.set('timeMultiplier', String(accommodationOn && multiplier > 1 ? multiplier : 1));
    try {
      const res = await startTestAttemptAction(null, fd);
      if (!res?.ok) {
        setError(res?.error ?? 'Could not start the test.');
      } else {
        router.push(`/practice/test/attempt/${res.attemptId}`);
      }
    } catch (err) {
      setError(err.message ?? String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className={s.container}>
      <header className={s.header}>
        <div className={s.eyebrow}>Practice test</div>
        <h1 className={s.h1}>{test.name}</h1>
        <div className={s.sub}>
          {test.code}
          {test.isAdaptive && <span className={s.adaptiveBadge}>Adaptive</span>}
        </div>
      </header>

      <section className={s.card}>
        <div className={s.sectionLabel}>Before you begin</div>
        <ul className={s.rules}>
          <li>
            Each module has its own timer. When the timer runs out,
            the module auto-submits and you move on.
          </li>
          <li>
            You can mark questions for review and revisit them from
            the review page at the end of each module.
          </li>
          <li>
            Leaving the page does not pause the timer, so plan to finish
            the module once you start.
          </li>
          {test.isAdaptive && (
            <li>
              This test is <strong>adaptive</strong>. Your performance
              on module 1 of each section determines which module 2
              you get next.
            </li>
          )}
        </ul>
      </section>

      <section className={s.card}>
        <div className={s.sectionLabel}>Sections</div>
        {planTaskId ? <p>Full test · Reading &amp; Writing and Math</p> : <div className={s.accomOptions}>
          <label className={s.radioRow}>
            <input
              type="radio"
              name="sections"
              checked={sections === 'both'}
              onChange={() => setSections('both')}
            />
            <span>
              <strong>Full test</strong>{' '}— Reading &amp; Writing and Math
            </span>
          </label>
          <label className={s.radioRow}>
            <input
              type="radio"
              name="sections"
              checked={sections === 'rw'}
              onChange={() => setSections('rw')}
            />
            <span>
              <strong>R&amp;W only</strong>{' '}— Reading &amp; Writing modules
            </span>
          </label>
          <label className={s.radioRow}>
            <input
              type="radio"
              name="sections"
              checked={sections === 'math'}
              onChange={() => setSections('math')}
            />
            <span>
              <strong>Math only</strong> — Math modules
            </span>
          </label>
        </div>}
      </section>

      <section className={s.card}>
        <div className={s.sectionLabel}>
          {totalQuestions} questions · about {totalMinutes} minutes total
        </div>
        <ol className={s.moduleList}>
          {filteredSummary.map((m) => (
            <li key={`${m.subject}-${m.moduleNumber}`} className={s.moduleItem}>
              <div className={s.moduleLeft}>
                <div className={s.moduleName}>
                  {subjectName(m.subject)} · Module {m.moduleNumber}
                </div>
                {m.itemCount != null && (
                  <div className={s.moduleMeta}>
                    {m.itemCount} question{m.itemCount === 1 ? '' : 's'}
                  </div>
                )}
              </div>
              <div className={s.moduleTime}>
                {Math.round((m.timeSeconds * activeMultiplier) / 60)} min
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className={s.card}>
        <div className={s.sectionLabel}>Accommodations</div>
        <label className={s.accomRow}>
          <input
            type="checkbox"
            checked={accommodationOn}
            onChange={(e) => setAccommodationOn(e.target.checked)}
          />
          <span>I have an approved extra-time accommodation</span>
        </label>
        {standing > 1 && (
          <div className={s.accomHint}>
            Pre-selected from your Account page. Untick it to take this
            test at standard time.
          </div>
        )}
        {accommodationOn && (
          <div className={s.accomOptions}>
            <label className={s.radioRow}>
              <input
                type="radio"
                name="multiplier"
                checked={multiplier === 1.5}
                onChange={() => setMultiplier(1.5)}
              />
              <span>
                <strong>1.5× time</strong> — Standard extended time
              </span>
            </label>
            <label className={s.radioRow}>
              <input
                type="radio"
                name="multiplier"
                checked={multiplier === 2}
                onChange={() => setMultiplier(2)}
              />
              <span>
                <strong>2× time</strong> — Double time
              </span>
            </label>
          </div>
        )}
      </section>

      {inProgress && (
        <section className={`${s.card} ${s.warnCard}`}>
          <div className={s.warnTitle}>
            {inProgress.sameTest
              ? 'You already have this test in progress.'
              : 'You have a different test in progress.'}
          </div>
          <div className={s.warnBody}>
            {planTaskId ? 'Finish your current test before starting this checkpoint. ' : (
              <>Starting now will abandon that attempt — its answers
                will stay on your record but you won&apos;t be able to
                resume it. Or{' '}</>
            )}
            <Link href={`/practice/test/attempt/${inProgress.attemptId}`} className={s.warnLink}>
              Resume the existing attempt
            </Link>
          </div>
          {!planTaskId && !confirmed && (
            <label className={s.confirmRow}>
              <input
                type="checkbox"
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              I understand — abandon the existing attempt
            </label>
          )}
        </section>
      )}

      <form onSubmit={handleSubmit} className={s.actions}>
        <Link href={planTaskId ? '/plan' : '/practice/start'} className={s.backLink}>
          ← Cancel
        </Link>
        <button
          type="submit"
          className={s.beginBtn}
          disabled={submitting || blockedByAttempt}
        >
          {submitting
            ? 'Starting…'
            : sections === 'rw'
              ? 'Begin R&W section'
              : sections === 'math'
                ? 'Begin Math section'
                : 'Begin test'}
        </button>
        {error && <p className={s.error}>{error}</p>}
      </form>
    </main>
  );
}

function subjectName(code) {
  if (code === 'RW') return 'Reading & Writing';
  if (code === 'MATH') return 'Math';
  return code;
}
