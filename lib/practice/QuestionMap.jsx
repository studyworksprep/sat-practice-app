'use client';

// Question-navigation strip for a practice session. Renders one
// pill per position (1..total) with color / icon reflecting
// status, highlights current position, and links each pill to
// the corresponding session URL.
//
// The practice toolbar opens the map from its progress counter. Standalone
// callers keep the narrow-screen Map button.
//
// Status data is supplied by the server (pre-computed from
// attempts rows) rather than fetched client-side, so the strip
// renders server-side and stays in sync with the reveal state
// the student sees.
//
// Finish. The strip ends with a "Finish" pill that closes out
// the session (even mid-set, leaving unanswered questions marked
// Unanswered on the review report). The pill lives inline at
// the end of the question cells — visually the "last step after
// the questions" — rather than flush-right at the bottom of the
// strip, so it can't be confused with the per-question Submit
// button on the question card. The server action is idempotent
// so a double-click is safe.

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { submitPracticeSession } from './session-actions';
import { domainSection } from '@/lib/ui/question-layout';
import { useConfirm } from '@/lib/ui/ConfirmDialog';
import s from './QuestionMap.module.css';

/**
 * @param {object} props
 * @param {string} props.basePath             — e.g. "/practice" or "/review"
 * @param {string} props.sessionId
 * @param {number} props.currentPosition      — 0-indexed
 * @param {Array<{
 *   position: number,
 *   status: 'unanswered' | 'answered' | 'correct' | 'incorrect' | 'removed'
 *   ('answered' is the test-mode value — saved, correctness withheld)
 * }>} props.items
 * @param {boolean} [props.open] — controlled by the runner's counter when supplied.
 * @param {(open: boolean) => void} [props.onOpenChange]
 * @param {boolean} [props.canSubmit=true] — hide the Submit button
 *   when the page doesn't own the session (review mode), etc.
 * @param {(position: number) => void} [props.onJump] — when supplied,
 *   pill clicks call this instead of doing a route change. Used by
 *   the in-runner client-state navigation; falls back to <a href> for
 *   any caller (e.g. the soft "removed" page render) that doesn't
 *   have an in-page state machine to drive.
 */
export function QuestionMap({
  basePath,
  sessionId,
  currentPosition,
  items,
  canSubmit = true,
  onJump,
  // Test mode (ACT practice tests): legend collapses to answered /
  // unanswered, and Finish defers to the runner's own submit flow
  // when onFinish is provided.
  testMode = false,
  onFinish = null,
  open,
  onOpenChange,
}) {
  const router = useRouter();
  const [localOpen, setLocalOpen] = useState(false);
  const modalOpen = open ?? localOpen;
  const setModalOpen = onOpenChange ?? setLocalOpen;
  const [isPending, startTransition] = useTransition();
  const [confirm, confirmDialog] = useConfirm();
  const [submitError, setSubmitError] = useState(null);

  async function handleSubmitSet() {
    setSubmitError(null);
    const ok = await confirm({
      title: 'Finish this set?',
      body: 'Any unanswered questions will be marked as skipped.',
      confirmLabel: 'Finish',
    });
    if (!ok) return;
    if (onFinish) {
      onFinish();
      return;
    }
    startTransition(async () => {
      const fd = new FormData();
      fd.set('sessionId', sessionId);
      try {
        const res = await submitPracticeSession(null, fd);
        if (!res?.ok) {
          setSubmitError(res?.error ?? 'Could not submit');
          return;
        }
        // Mirror the runner's URL prefix so a tutor training set
        // closes out into /tutor/training/practice/review/...
        // instead of bouncing through the (student) tree.
        router.push(`${basePath}/review/${sessionId}`);
      } catch (err) {
        setSubmitError(err.message ?? String(err));
      }
    });
  }

  const handlePillClick = onJump
    ? (e, position) => {
        // Close the modal (if open) before the runner re-renders
        // the new question.
        e.preventDefault();
        setModalOpen(false);
        onJump(position);
      }
    : null;

  // Live counts feed the strip header. "Answered" includes
  // correct + incorrect (the student has submitted) and the
  // test-mode 'answered' status; "Remaining" is everything else
  // (unanswered + removed).
  const answeredCount = items.filter(
    (it) => it.status === 'correct' || it.status === 'incorrect' || it.status === 'answered',
  ).length;
  const remainingCount = items.length - answeredCount;
  // Test mode (ACT practice tests) never shows right/wrong, so the
  // legend collapses to answered / unanswered.
  const withholdGrading = testMode;

  const finishPill = canSubmit ? (
    <button
      type="button"
      onClick={handleSubmitSet}
      disabled={isPending}
      className={s.finishPill}
      title="Finish this set and see the report"
    >
      {isPending ? 'Finishing…' : 'Finish'}
    </button>
  ) : null;

  const grid = (
    <div className={s.track}>
      {items.map((it) => (
        <Cell
          key={it.position}
          item={it}
          isCurrent={it.position === currentPosition}
          href={`${basePath}/s/${sessionId}/${it.position}`}
          onClick={handlePillClick ? (e) => handlePillClick(e, it.position) : undefined}
        />
      ))}
      {finishPill}
    </div>
  );

  const progress = `${answeredCount} answered · ${remainingCount} remaining`;
  const legend = (
    <div className={s.stripLegend}>
      <span className={s.legendItem}>
        <span className={`${s.legendDot} ${s.legendCurrent}`} />
        Current
      </span>
      {withholdGrading ? (
        <span className={s.legendItem}>
          <span className={`${s.legendDot} ${s.legendAnswered}`} />
          Answered
        </span>
      ) : (
        <>
          <span className={s.legendItem}>
            <span className={`${s.legendDot} ${s.legendCorrect}`} />
            Correct
          </span>
          <span className={s.legendItem}>
            <span className={`${s.legendDot} ${s.legendIncorrect}`} />
            Incorrect
          </span>
        </>
      )}
      <span className={s.legendItem}>
        <span className={`${s.legendDot} ${s.legendUnanswered}`} />
        Unanswered
      </span>
      {items.some(item => item.marked) && (
        <span className={s.legendItem}><span className={s.legendFlag} />Marked for review</span>
      )}
    </div>
  );
  const [collapsed, setCollapsed] = useState(testMode);
  const stripHeader = (
    <div className={s.stripHeader}>
      <div className={s.stripTitle}>
        <button
          type="button"
          className={s.toggle}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((value) => !value)}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3 10l5-5 5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {collapsed ? 'Show' : 'Hide'} question navigator
        </button>
        <span className={s.stripCount}>
          {progress}
        </span>
      </div>
      {collapsed ? finishPill : legend}
    </div>
  );

  return (
    <>
      <nav data-collapsed={collapsed} aria-label="Question navigation" className={`${s.footerWide} ${onOpenChange ? s.toolbarMap : ''}`}>
        {stripHeader}
        {!collapsed && grid}
        {submitError && <div className={s.submitError} role="alert">{submitError}</div>}
      </nav>

      {!onOpenChange && <div className={s.footerNarrow}>
        <button type="button" onClick={() => setModalOpen(true)} className={s.mapBtn}>
          Map ({currentPosition + 1}/{items.length})
        </button>
      </div>}

      {modalOpen && (
        <QuestionMapDialog onDismiss={() => setModalOpen(false)} progress={progress}>
          {legend}
          {grid}
          {submitError && <div className={s.submitError} role="alert">{submitError}</div>}
        </QuestionMapDialog>
      )}
      {confirmDialog}
    </>
  );
}

function QuestionMapDialog({ onDismiss, progress, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    dialog.showModal();
    dialog.querySelector('[aria-current="step"]')?.focus();
    return () => {
      dialog.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={s.modal}
      aria-label="Question map"
      onCancel={event => { event.preventDefault(); onDismiss(); }}
      onClick={event => { if (event.target === event.currentTarget) onDismiss(); }}
    >
      <div className={s.modalBody}>
        <header className={s.modalHeader}>
          <div><strong>Questions</strong><div className={s.stripCount}>{progress}</div></div>
          <button type="button" onClick={onDismiss} className={s.closeBtn}>Close</button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

function Cell({ item, isCurrent, href, onClick }) {
  // Status drives the cell's tone. `current` overrides everything —
  // navy fill + the "you are here" arrow underneath the cell.
  const statusClass =
    item.status === 'correct'   ? s.cellCorrect   :
    item.status === 'incorrect' ? s.cellIncorrect :
    item.status === 'answered'  ? s.cellAnswered  :
    item.status === 'removed'   ? s.cellRemoved   :
    s.cellUnanswered;
  const cellClass = [
    s.cell,
    statusClass,
    isCurrent ? s.cellCurrent : null,
  ].filter(Boolean).join(' ');
  // Subject (RW / Math) tints unanswered cells via [data-subject];
  // current + correct + incorrect override it visually but the
  // attribute stays on the element so a hover or focus ring can
  // still pick up the subject color if needed.
  const subject = item.domainCode ? domainSection(item.domainCode) : null;
  return (
    <a
      href={href}
      onClick={onClick}
      className={cellClass}
      data-subject={subject ?? undefined}
      aria-current={isCurrent ? 'step' : undefined}
      aria-label={[`Question ${item.position + 1}`, item.status, item.marked && 'marked for review'].filter(Boolean).join(', ')}
    >
      <span className={s.cellNum}>{item.position + 1}</span>
      {item.marked && <span className={s.cellFlag} aria-hidden="true" />}
      {isCurrent && <span className={s.currentArrow} aria-hidden="true" />}
    </a>
  );
}
