// Reusable lesson slideshow runtime.
//
// Shared by the admin lesson preview AND the student viewer
// (app/(student)/learn/[lessonId]/LessonViewerInteractive.jsx) —
// both render the same block-by-block playthrough: branching
// knowledge checks (on_correct/on_incorrect/rejoin, executed for
// students via lib/lesson/runtime-navigation.mjs), Desmos
// interactives, and completion gating.
//
// Side effects are wired through optional callbacks:
//   onMarkBlockComplete(blockId)
//   onSubmitCheck(blockId, selectedIndex, isCorrect, { markComplete })
//   onSubmitDesmos(blockId, isCorrect, { markComplete })
//   onMarkComplete()
//
// Every submitted attempt is reported — including wrong attempts on
// retry checks and gated Desmos blocks. markComplete says whether this
// attempt finalizes the block; when false the handler must persist the
// attempt WITHOUT adding the block to completed_blocks, or the retry
// gate could be bypassed on reload.
//
// Student viewer wires these to /api/lessons/[id]/progress; admin
// preview leaves them undefined and the runtime keeps progress in
// local state only, so admins can step through a lesson exactly
// the way a student would without writing to lesson_progress.
// Manager and admin previews (published and draft) and submitted-draft previews enable
// reviewMode: linear navigation, visible answer feedback, and no progress or completion recording.
//
// questionLinkHref is a function (questionId) => href used by
// question_link blocks. Pass null to render question_link blocks
// as inert info cards (admin preview's default — preview should
// not navigate the user away into the practice runner).
//
// DesmosPanel loads the calculator SDK when a lesson calculator mounts.
//
// runner turns on the focused, full-screen chrome the practice-set and
// test runners use: a top bar with the lesson title, step progress,
// calculator toggle and Save & exit, over a tinted page with no app
// navigation (the route is listed in isShellSuppressedPath). Shape:
//   { title, eyebrow?, exitHref, exitLabel?, notice? }
// Save & exit waits for every queued progress write to land before it
// leaves. Saved answers also restore branching feedback and rejoin
// points through resolveResumeNavigation. Hosts
// with no progress callbacks get a plain Exit link instead. Without
// runner the slideshow keeps its framed card for the authoring tools.
//
// All styling lives in LessonSlideshow.module.css — add classes there
// rather than reaching for inline styles, which can't express the
// hover / focus / disabled / reduced-motion states this runtime needs.

'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import HtmlBlock from '@/components/HtmlBlock';
import { CalculatorIcon } from '@/lib/ui/icons';
import { ToolButton } from '@/lib/ui/ToolButton';
import { MathText } from '@/lib/ui/MathText';
import { LessonCalculatorPane } from '@/lib/ui/LessonCalculatorPane';
import { CheckAnswerReview, DesmosAnswerReview } from '@/lib/ui/LessonAnswerReview';
import s from './LessonSlideshow.module.css';
import {
  isLessonCompletionLocked,
  normalizeLessonCalculatorPresentation,
  parseDesmosInteractiveContent,
  validateDesmosSubmission,
} from '@/lib/lesson/desmos-interactive.mjs';
import { calculatorSubmission } from '@/lib/lesson/check-review.mjs';
import { normalizeLessonFigure } from '@/lib/lesson/figure.mjs';
import { indexSharedPrompts, sharedPromptIdFor } from '@/lib/lesson/editor-utils.mjs';
import {
  buildBlockIndexMap,
  resolveAnswerNavigation,
  resolveContinueNavigation,
  resolveResumeNavigation,
} from '@/lib/lesson/runtime-navigation.mjs';
import {
  applyCheckAttempt,
  checkMissCount,
  maxAttemptsBeforeReveal,
  resolveCheckRestoreState,
  skippedBlockIdsForForwardJump,
  shouldCompleteDesmosResult,
  shouldCompleteOnContinue,
  summarizeCheckAttempts,
  completionHighlights,
} from '@/lib/lesson/runtime-progress.mjs';
import {
  formatNumericCheckAnswer,
  gradeNumericCheck,
  isNumericCheck,
} from '@/lib/lesson/numeric-check.mjs';

// Above this many blocks the per-step segments get too thin to read, so
// the progress meter falls back to a continuous bar.
const MAX_SEGMENTED_BLOCKS = 30;

// Match the single-column breakpoint in LessonSlideshow.module.css.
const NARROW_SCREEN = '(max-width: 800px)';
function subscribeToWidth(notify) {
  const query = window.matchMedia(NARROW_SCREEN);
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
}

// Full-screen routes have no sidebar. Failed loads need an exit even
// when the lesson or its progress could not be read.
export function LessonLoadError({ exitHref, exitLabel = 'Exit lesson' }) {
  const router = useRouter();
  const [retrying, startRetry] = useTransition();
  return (
    <div className={s.empty}>
      <p role="alert">We couldn’t load this lesson. Please try again.</p>
      <button type="button" className={s.runnerExit} disabled={retrying}
        onClick={() => startRetry(() => router.refresh())}>
        {retrying ? 'Retrying…' : 'Retry'}
      </button>{' '}
      <Link href={exitHref} className={s.runnerExit}>{exitLabel}</Link>
    </div>
  );
}

export function LessonSlideshow({
  blocks = [],
  initialCompletedBlockIds = [],
  initialCheckAnswers = {},
  initialIsComplete = false,
  onMarkBlockComplete,
  onSubmitCheck,
  onSubmitDesmos,
  onMarkComplete,
  questionLinkHref = null,
  showProgressBar = true,
  showCompleteButton = true,
  debugMode = false,
  // Enabled by staff preview routes, never inferred from missing callbacks.
  reviewMode = false,
  calculatorStoragePrefix = 'lesson-desmos',
  // Optional call-to-action on the completion banner. The admin preview
  // leaves these unset so a read-only playthrough has no exit ramp.
  reportHref = null,
  completionHref = null,
  completionLabel = 'Back to lessons',
  // Plan 5.2 — an optional node rendered as the completion banner's
  // primary CTA (the "Practice this now" drill). Passed in rather than
  // built here so this shared runtime stays free of server actions;
  // when it is absent the banner is exactly what it was.
  completionPrimary = null,
  // Focused full-screen chrome; see the header comment for its shape.
  runner = null,
}) {
  const router = useRouter();
  const [savingExit, setSavingExit] = useState(false);
  const [exitError, setExitError] = useState(false);
  const [resume] = useState(() => resolveResumeNavigation({
    blocks,
    completedBlockIds: initialCompletedBlockIds,
    checkAnswers: initialCheckAnswers,
    isComplete: reviewMode || initialIsComplete,
  }));
  const [currentIndex, setCurrentIndex] = useState(resume.currentIndex);
  const [showResumeNotice, setShowResumeNotice] = useState(resume.currentIndex > 0);
  const [completedBlockIds, setCompletedBlockIds] = useState(
    () => new Set([...initialCompletedBlockIds, ...resume.skippedBlockIds]),
  );
  const completedBlockIdsRef = useRef(completedBlockIds);
  // Treat restored forward jumps like Continue. Save the skipped steps
  // with the next progress write or Save & exit, never during page load.
  const pendingWrites = useRef(onMarkBlockComplete
    ? resume.skippedBlockIds.map((id) => () => onMarkBlockComplete(id))
    : []);
  const writeInFlight = useRef(null);
  const [writeFailed, setWriteFailed] = useState(false);
  const [checkAnswers, setCheckAnswers] = useState(initialCheckAnswers);
  const [isComplete, setIsComplete] = useState(initialIsComplete);
  const [isCompleting, setIsCompleting] = useState(false);
  const [completionError, setCompletionError] = useState(false);
  const [forceUnlockedBlockIds, setForceUnlockedBlockIds] = useState([]);
  const [debugByBlock, setDebugByBlock] = useState({});
  const [workflowDesmosContext, setWorkflowDesmosContext] = useState({});
  const [activeBranchState, setActiveBranchState] = useState(resume.activeBranchState);
  // Where the currently-answered block should go on the next Continue.
  // Set at answer time but applied only when the learner clicks
  // Continue, so feedback stays visible and desmos answers can be
  // retried. Shape: { fromIndex, nextIndex, activeBranchState }.
  const [pendingAdvance, setPendingAdvance] = useState(null);
  const [lessonCalculator, setLessonCalculator] = useState(null);
  const [calculatorOpenOverride, setCalculatorOpenOverride] = useState(null);
  // Scope lesson shortcuts separately from Desmos graph navigation.
  const lessonColumnRef = useRef(null);
  const viewerRef = useRef(null);
  const previousIndex = useRef(currentIndex);

  const blockIndexById = useMemo(() => buildBlockIndexMap(blocks), [blocks]);
  const currentBlock = blocks[currentIndex] || null;
  const narrow = useSyncExternalStore(
    subscribeToWidth, () => window.matchMedia(NARROW_SCREEN).matches, () => false,
  );
  const baseCalculatorPresentation = useMemo(
    () => normalizeLessonCalculatorPresentation(currentBlock, { narrow }),
    [currentBlock, narrow],
  );
  const calculatorPresentation = useMemo(() => {
    if (
      currentBlock?.block_type === 'desmos_interactive' &&
      currentBlock.content?.inherit_from_previous_workflow_desmos
    ) {
      const inherited = workflowDesmosContext[currentBlock.content?.workflow_id];
      if (inherited?.state) {
        return { ...baseCalculatorPresentation, initial_state: inherited.state };
      }
    }
    return baseCalculatorPresentation;
  }, [baseCalculatorPresentation, currentBlock, workflowDesmosContext]);
  // Guard on the override existing first: with no override AND no
  // current block (a lesson with zero blocks), the blockId comparison
  // is undefined === undefined and reading .open would crash.
  const currentCalculatorOverride =
    calculatorOpenOverride && calculatorOpenOverride.blockId === currentBlock?.id
      ? calculatorOpenOverride.open
      : null;
  const calculatorOpen = calculatorPresentation.display !== 'hidden' && (
    currentCalculatorOverride ?? calculatorPresentation.display === 'open'
  );
  const inlineCalculator = calculatorPresentation.inline && calculatorPresentation.display !== 'hidden';
  useEffect(() => {
    const moved = previousIndex.current !== currentIndex;
    previousIndex.current = currentIndex;
    if (!moved || !inlineCalculator) return;
    // Continue is below the graph. Return to the prompt, even when this
    // viewer is embedded partway down an editor page.
    viewerRef.current?.focus({ preventScroll: true });
    viewerRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [currentIndex, inlineCalculator]);
  const calculatorStorageKey = `${calculatorStoragePrefix}:${calculatorPresentation.scope}${
    calculatorPresentation.seed_version ? `:${calculatorPresentation.seed_version}` : ''
  }`;
  // Pinned figure (plan 3.1): a block's content.figure renders in the
  // side pane for as long as that block is on screen, so a diagram
  // referenced across several slides stays visible on each of them.
  const currentFigure = useMemo(
    () => normalizeLessonFigure(currentBlock),
    [currentBlock],
  );
  const sharedPrompts = useMemo(() => indexSharedPrompts(blocks), [blocks]);
  const currentPrompt = sharedPrompts.get(sharedPromptIdFor(currentBlock));
  const showSidePane = calculatorOpen || Boolean(currentFigure);
  const promptBesideLesson = currentPrompt && !calculatorOpen;
  const workspaceClassName = [
    s.workspace,
    !showSidePane && !currentPrompt && s.workspaceSingle,
    promptBesideLesson && s.workspaceWithPrompt,
    promptBesideLesson && currentFigure && s.workspacePromptStacked,
    currentPrompt && calculatorOpen && s.workspacePromptAboveLesson,
  ].filter(Boolean).join(' ');

  const progressPct =
    blocks.length > 0
      ? Math.round(((reviewMode ? currentIndex + 1 : completedBlockIds.size) / blocks.length) * 100)
      : 0;

  // First-try tally for the completion banner. Counts only blocks the
  // learner actually submitted, so a lesson finished without doing
  // every optional check still reports an honest denominator.
  const checkTally = useMemo(
    () => summarizeCheckAttempts(blocks, checkAnswers),
    [blocks, checkAnswers],
  );

  // Why Continue is disabled, as learner-facing copy — null when it
  // isn't. A silently dead button reads as a broken page, so the footer
  // renders this alongside it.
  const lockReason = (() => {
    if (reviewMode || !currentBlock) return null;
    if (
      currentBlock.block_type === 'desmos_interactive' &&
      currentBlock.content?.progression?.require_success &&
      !completedBlockIds.has(currentBlock.id) &&
      !forceUnlockedBlockIds.includes(currentBlock.id)
    ) {
      return 'Finish this activity in Desmos and check your work to continue.';
    }
    // A retry check gates Continue until it's answered correctly, the
    // same way a require_success desmos block does. It completes only on
    // a correct answer (see the check onSubmit wiring), so a
    // not-yet-completed retry check keeps the learner on the slide.
    if (
      currentBlock.block_type === 'check' &&
      currentBlock.content?.allow_retry &&
      !completedBlockIds.has(currentBlock.id)
    ) {
      return 'Answer correctly to continue.';
    }
    return null;
  })();
  const currentIsLocked = Boolean(lockReason);

  // A failed save stays at the front. Replaying an acknowledged submission
  // is safe because its ID was created when the student clicked Check.
  const flushWrites = useCallback(() => {
    if (writeInFlight.current) return writeInFlight.current;
    writeInFlight.current = Promise.resolve().then(async () => {
      try {
        while (pendingWrites.current.length) {
          await pendingWrites.current[0]();
          pendingWrites.current.shift();
        }
        setWriteFailed(false);
        return true;
      } catch {
        setWriteFailed(true);
        return false;
      } finally {
        writeInFlight.current = null;
      }
    });
    return writeInFlight.current;
  }, []);

  const enqueueProgressWrite = useCallback((write) => {
    pendingWrites.current.push(write);
    return flushWrites();
  }, [flushWrites]);

  const recordBlocksComplete = useCallback((blockIds) => {
    if (reviewMode) return;
    const freshIds = [...new Set(blockIds || [])]
      .filter(Boolean)
      .filter((blockId) => !completedBlockIdsRef.current.has(blockId));
    if (freshIds.length === 0) return;
    const next = new Set(completedBlockIdsRef.current);
    freshIds.forEach((blockId) => next.add(blockId));
    completedBlockIdsRef.current = next;
    setCompletedBlockIds(next);
    if (onMarkBlockComplete) {
      enqueueProgressWrite(async () => {
        for (const blockId of freshIds) {
          await onMarkBlockComplete(blockId);
        }
      });
    }
  }, [enqueueProgressWrite, onMarkBlockComplete, reviewMode]);

  const recordBlockComplete = useCallback((blockId) => {
    recordBlocksComplete([blockId]);
  }, [recordBlocksComplete]);

  function recordCheckAnswer(blockId, attempt, { markComplete = true } = {}) {
    setCheckAnswers((prev) => ({
      ...prev,
      [blockId]: applyCheckAttempt(prev[blockId], {
        ...attempt,
        at: new Date().toISOString(),
      }),
    }));
    if (markComplete) {
      const next = new Set(completedBlockIdsRef.current);
      next.add(blockId);
      completedBlockIdsRef.current = next;
      setCompletedBlockIds(next);
    }
  }

  // Record where an answered block should navigate next, but stay put:
  // the learner reads the correct/incorrect feedback (and can retry a
  // desmos block) before advancing. The footer Continue button applies
  // this via goNext, honouring any on_correct/on_incorrect target.
  function recordAnswerNav(block, isCorrect) {
    const result = resolveAnswerNavigation({
      block,
      isCorrect,
      currentIndex,
      totalBlocks: blocks.length,
      blockIndexById,
    });
    setPendingAdvance({
      fromIndex: currentIndex,
      nextIndex: result.nextIndex,
      activeBranchState: result.activeBranchState,
    });
  }

  const goNext = useCallback(() => {
    setShowResumeNotice(false);
    if (reviewMode) {
      const result = resolveContinueNavigation({ blocks, currentIndex, reviewMode });
      setCurrentIndex(result.nextIndex);
      return;
    }
    const departingBlock = blocks[currentIndex];
    if (shouldCompleteOnContinue(departingBlock)) {
      recordBlockComplete(departingBlock.id);
    }
    // Previous and Start from the beginning can revisit a finalized
    // question after a reload, when there is no pending in-memory jump.
    const saved = checkAnswers[departingBlock.id];
    const advance = pendingAdvance?.fromIndex === currentIndex
      ? pendingAdvance
      : completedBlockIds.has(departingBlock.id) && typeof saved?.correct === 'boolean'
        ? resolveAnswerNavigation({
            block: departingBlock, isCorrect: saved.correct, currentIndex,
            totalBlocks: blocks.length, blockIndexById,
          })
        : null;
    if (advance) {
      recordBlocksComplete(
        skippedBlockIdsForForwardJump(blocks, currentIndex, advance.nextIndex),
      );
      setCurrentIndex(advance.nextIndex);
      setActiveBranchState(advance.activeBranchState);
      setPendingAdvance(null);
      return;
    }
    const result = resolveContinueNavigation({
      blocks,
      currentIndex,
      activeBranchState,
      blockIndexById,
    });
    recordBlocksComplete(
      skippedBlockIdsForForwardJump(blocks, currentIndex, result.nextIndex),
    );
    setCurrentIndex(result.nextIndex);
    setActiveBranchState(result.activeBranchState);
  }, [activeBranchState, blockIndexById, blocks, checkAnswers, completedBlockIds, currentIndex, pendingAdvance, recordBlockComplete, recordBlocksComplete, reviewMode]);

  const goPrev = useCallback(() => {
    setShowResumeNotice(false);
    setCurrentIndex((prev) => Math.max(prev - 1, 0));
  }, []);

  function restartFromBeginning() {
    setShowResumeNotice(false);
    setCurrentIndex(0);
    setActiveBranchState(null);
    setPendingAdvance(null);
  }

  const canGoNext = currentIndex < blocks.length - 1 && !currentIsLocked;
  const canGoPrev = currentIndex > 0;

  // ← / → step through the lesson. Scoped to the lesson column so the
  // shortcut never steals arrow keys from Desmos (which owns them for
  // graph navigation) or from a text field; `document.body` is included
  // so the keys work before anything has been focused.
  useEffect(() => {
    function onKeyDown(event) {
      if (event.defaultPrevented) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;

      const target = event.target;
      if (target?.closest?.('[data-inline-calculator]')) return;
      const inScope =
        target === document.body ||
        target === viewerRef.current ||
        (lessonColumnRef.current && lessonColumnRef.current.contains(target));
      if (!inScope) return;
      if (
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }

      if (event.key === 'ArrowRight' && canGoNext) {
        event.preventDefault();
        goNext();
      } else if (event.key === 'ArrowLeft' && canGoPrev) {
        event.preventDefault();
        goPrev();
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canGoNext, canGoPrev, goNext, goPrev]);

  function captureWorkflowDesmosState(block, payload) {
    const workflowId = block?.content?.workflow_id;
    if (!workflowId || !payload?.state) return;
    setWorkflowDesmosContext((prev) => ({
      ...prev,
      [workflowId]: payload,
    }));
  }

  async function handleMarkComplete() {
    if (reviewMode || isCompleting || isComplete) return;
    if (currentBlock?.block_type === 'lesson_complete') {
      recordBlockComplete(currentBlock.id);
    }
    setIsCompleting(true);
    setCompletionError(false);
    try {
      if (!await flushWrites()) return;
      if (onMarkComplete) await onMarkComplete();
      setIsComplete(true);
    } catch {
      setCompletionError(true);
    } finally {
      setIsCompleting(false);
    }
  }

  // Progress is already written as the student goes; Save & exit only
  // has to wait for the queue to drain so nothing is lost on the way out.
  const savesProgress = !reviewMode && Boolean(onMarkBlockComplete);
  async function handleSaveExit() {
    if (!runner || savingExit) return;
    setSavingExit(true);
    setExitError(false);
    if (!await flushWrites()) {
      setExitError(true);
      setSavingExit(false);
      return;
    }
    router.push(runner.exitHref);
  }

  if (blocks.length === 0) {
    return (
      <div className={s.empty}>
        <p className={s.muted}>This lesson has no blocks yet.</p>
        {runner && (
          <Link href={runner.exitHref} className={s.runnerExit}>{runner.exitLabel ?? 'Exit lesson'}</Link>
        )}
      </div>
    );
  }

  const calculatorToggleVisible =
    calculatorPresentation.display !== 'hidden' && !calculatorOpen;

  const progressMeter = blocks.length <= MAX_SEGMENTED_BLOCKS ? (
    <div className={s.progressSegments} aria-hidden="true">
      {blocks.map((block, i) => (
        <span
          key={block.id ?? i}
          className={`${s.segment} ${
            (reviewMode ? i < currentIndex : completedBlockIds.has(block.id)) ? s.segmentDone : ''
          } ${i === currentIndex ? s.segmentCurrent : ''}`}
        />
      ))}
    </div>
  ) : (
    <div className={s.progressTrack} aria-hidden="true">
      <div
        className={`${s.progressFill} ${!reviewMode && isComplete ? s.progressFillComplete : ''}`}
        style={{ width: `${progressPct}%` }}
      />
    </div>
  );

  const stepLabel = `${Math.min(currentIndex + 1, blocks.length)} of ${blocks.length}`;
  const exitSaves = savesProgress && !isComplete;
  const exitLabel = runner?.exitLabel ?? (exitSaves ? 'Save & exit' : 'Exit');
  const calculatorPane = calculatorPresentation.display !== 'hidden' && (
    <LessonCalculatorPane
      open={calculatorOpen}
      presentation={calculatorPresentation}
      storageKey={calculatorStorageKey}
      onClose={() => setCalculatorOpenOverride({ blockId: currentBlock?.id, open: false })}
      onCalcReady={setLessonCalculator}
    />
  );

  return (
    <div
      ref={viewerRef}
      tabIndex={inlineCalculator ? -1 : undefined}
      className={`${s.viewer} ${runner ? s.viewerRunner : ''}`}
    >
      {runner && (
        <header className={s.runnerBar}>
          <div className={s.runnerHeading}>
            {runner.eyebrow && <span className={s.runnerEyebrow}>{runner.eyebrow}</span>}
            <h1 className={s.runnerTitle} title={runner.title}>{runner.title}</h1>
          </div>
          <div
            className={s.runnerProgress}
            role="group"
            aria-label={`Step ${stepLabel}`}
          >
            {progressMeter}
            <span className={s.runnerStep}>
              {!reviewMode && isComplete ? 'Complete' : stepLabel}
            </span>
          </div>
          <div className={s.runnerTools}>
            {calculatorPresentation.display !== 'hidden' && (
              <ToolButton
                className={s.runnerToolBtn}
                icon={<CalculatorIcon />}
                label="Calculator"
                active={calculatorOpen}
                aria-pressed={calculatorOpen}
                title={calculatorPresentation.required
                  ? 'Desmos calculator (needed for this step)'
                  : 'Toggle the Desmos calculator'}
                onClick={() => setCalculatorOpenOverride({ blockId: currentBlock?.id, open: !calculatorOpen })}
              />
            )}
            {exitSaves ? (
              <button
                type="button"
                className={s.runnerExit}
                onClick={handleSaveExit}
                disabled={savingExit}
                title="Your progress is saved as you go. Pick up from this step any time."
              >
                {savingExit ? 'Saving…' : exitLabel}
              </button>
            ) : (
              <Link href={runner.exitHref} className={s.runnerExit}>
                {exitLabel}
              </Link>
            )}
          </div>
          {exitError && (
            <p role="alert" className={s.runnerError}>
              Your latest work hasn’t saved yet. Check your connection and try Save &amp; exit again.
            </p>
          )}
        </header>
      )}
      {/* One full-width band above both columns: progress + the Desmos
          re-open affordance. Keeping it out of the lesson column means
          the lesson card and the calculator pane top-align, instead of
          the ragged edge the old in-column placement produced. The
          runner bar carries both, so it replaces this band. */}
      {!runner && (showProgressBar || calculatorToggleVisible) && (
        <div className={s.topBand}>
          {showProgressBar && (
            <>
              {progressMeter}
              <span className={s.progressPct}>
                {!reviewMode && isComplete ? 'Complete' : `${progressPct}%`}
              </span>
            </>
          )}
          {calculatorToggleVisible && (
            <button
              type="button"
              className={s.calculatorToggle}
              onClick={() => setCalculatorOpenOverride({ blockId: currentBlock?.id, open: true })}
            >
              Open Desmos
              {calculatorPresentation.required ? ' · required' : ''}
            </button>
          )}
        </div>
      )}

      <div className={workspaceClassName}>
      {currentPrompt && <LessonSharedPrompt prompt={currentPrompt} />}
      <div className={s.lessonColumn} ref={lessonColumnRef}>
      {/* Narrow screens have no side pane, so the pinned figure renders
          inline above the block instead; CSS swaps the two at 800px. */}
      {currentFigure && <LessonFigure figure={currentFigure} className={s.figureInline} />}
      {runner?.notice && (
        <p className={s.resumeNotice} role="status">{runner.notice}</p>
      )}
      {showResumeNotice && (
        <div className={s.resumeNotice} role="status">
          <span>Picking up where you left off.</span>
          <button
            type="button"
            className={s.resumeRestart}
            onClick={restartFromBeginning}
          >
            Start from the beginning
          </button>
        </div>
      )}

      {currentBlock && (
        <div key={currentBlock.id} className={s.blockHost}>
          {currentBlock.block_type === 'text' && (
            <TextBlock
              block={currentBlock}
              isRead={completedBlockIds.has(currentBlock.id)}
              onRead={() => recordBlockComplete(currentBlock.id)}
            />
          )}
          {currentBlock.block_type === 'video' && (
            <VideoBlock
              block={currentBlock}
              isWatched={completedBlockIds.has(currentBlock.id)}
              onWatched={() => recordBlockComplete(currentBlock.id)}
            />
          )}
          {currentBlock.block_type === 'check' && reviewMode && (
            <CheckAnswerReview block={currentBlock} />
          )}
          {currentBlock.block_type === 'check' && !reviewMode && (
            <CheckBlock
              block={currentBlock}
              previousAnswer={checkAnswers[currentBlock.id]}
              onSubmit={(selected, correct, { solutionRevealed = false } = {}) => {
                // Every attempt is recorded — a wrong answer in retry
                // mode included, so the attempt history survives reload
                // and tutors can see where a student struggled. A block
                // finalizes on a correct answer, on any answer when
                // retry is off, or when the escalation policy revealed
                // the solution (2 misses by default) — that last case
                // completes the block with correct:false so the gate
                // opens but the struggle stays visible. A wrong retry
                // attempt below the reveal threshold must not mark the
                // block complete (the gate would be bypassed on reload)
                // and must not arm navigation.
                const allowRetry = Boolean(currentBlock.content?.allow_retry);
                const finalizes = !allowRetry || correct || solutionRevealed;
                recordCheckAnswer(
                  currentBlock.id,
                  { selected, correct },
                  { markComplete: finalizes },
                );
                if (onSubmitCheck) {
                  const id = crypto.randomUUID();
                  enqueueProgressWrite(() =>
                    onSubmitCheck(currentBlock.id, selected, correct, {
                      markComplete: finalizes, id,
                      revealed: solutionRevealed && Boolean(currentBlock.content.solution || currentBlock.content.explanation),
                    }),
                  );
                }
                if (finalizes) {
                  recordAnswerNav(currentBlock, correct);
                }
              }}
            />
          )}
          {currentBlock.block_type === 'question_link' && (
            <QuestionLinkBlock
              block={currentBlock}
              isComplete={completedBlockIds.has(currentBlock.id)}
              hrefFor={questionLinkHref}
              onOpen={() => recordBlockComplete(currentBlock.id)}
              debugMode={debugMode}
            />
          )}
          {currentBlock.block_type === 'desmos_interactive' && (
            <DesmosInteractiveBlock
              block={currentBlock}
              reviewMode={reviewMode}
              calculator={lessonCalculator}
              previousAnswer={checkAnswers[currentBlock.id]}
              onResult={(isCorrect, expressions, revealed) => {
                // For a require_success block, only a correct answer
                // completes it (and so unlocks Continue) — an incorrect
                // attempt leaves it locked so the learner can retry.
                // Either way the attempt itself is persisted.
                const markComplete = shouldCompleteDesmosResult(currentBlock, isCorrect);
                recordCheckAnswer(
                  currentBlock.id,
                  {
                    selected: null,
                    correct: isCorrect,
                    type: 'desmos_interactive',
                  },
                  { markComplete },
                );
                if (onSubmitDesmos) {
                  const id = crypto.randomUUID();
                  enqueueProgressWrite(() =>
                    onSubmitDesmos(currentBlock.id, isCorrect, { markComplete, id, expressions, revealed }),
                  );
                }
                recordAnswerNav(currentBlock, isCorrect);
              }}
              onUnlock={() => {
                setForceUnlockedBlockIds((prev) =>
                  prev.includes(currentBlock.id)
                    ? prev
                    : [...prev, currentBlock.id],
                );
              }}
              onCaptureWorkflowContext={(payload) =>
                captureWorkflowDesmosState(currentBlock, payload)
              }
              debugMode={debugMode}
              onDebug={(payload) => {
                setDebugByBlock((prev) => ({
                  ...prev,
                  [currentBlock.id]: payload,
                }));
              }}
            />
          )}
          {currentBlock.block_type === 'lesson_complete' && (
            <LessonCompleteBlock
              block={currentBlock}
              reviewMode={reviewMode}
              isComplete={isComplete}
              isCompleting={isCompleting}
              onComplete={handleMarkComplete}
            />
          )}
        </div>
      )}

      {debugMode && currentBlock && (
        <details className={s.debugCard}>
          <summary className={s.debugSummary}>Debug info</summary>
          <div className={s.debugGrid}>
            <DebugRow k="block_id" v={currentBlock.id} />
            <DebugRow k="block_type" v={currentBlock.block_type} />
            <DebugRow
              k="workflow"
              v={`${currentBlock.content?.workflow_id || '—'} · step ${
                currentBlock.content?.step_index ?? '—'
              }/${currentBlock.content?.total_steps ?? '—'}`}
            />
            <DebugRow
              k="validation_mode"
              v={currentBlock.content?.validation?.mode || '—'}
            />
            <DebugRow
              k="attempts"
              v={debugByBlock[currentBlock.id]?.attempts ?? 0}
            />
            <DebugRow
              k="result"
              v={debugByBlock[currentBlock.id]?.success ? 'pass' : 'fail'}
            />
            <DebugRow
              k="reasons"
              v={(debugByBlock[currentBlock.id]?.reasons || []).join(', ') || '—'}
            />
            <DebugRow
              k="parameters"
              v={debugByBlock[currentBlock.id]?.parameters || '—'}
            />
            <DebugRow
              k="next_block"
              v={
                debugByBlock[currentBlock.id]?.nextBlockId ||
                blocks[currentIndex + 1]?.id ||
                '—'
              }
            />
            <DebugRow
              k="rejoin_target"
              v={currentBlock.content?.rejoin_at_block_id || '—'}
            />
          </div>
        </details>
      )}

      {inlineCalculator && calculatorPane}
      {/* margin-top:auto pins this to the column's bottom edge, so in
          two-column mode the nav lines up with the calculator pane's
          bottom instead of floating mid-column. */}
      <div className={s.navFooter}>
      <div className={s.navRow}>
        <button
          type="button"
          onClick={goPrev}
          disabled={currentIndex === 0}
          className={s.navBtn}
        >
          Previous
        </button>
        {runner ? (
          <span className={s.navSpacer} aria-hidden />
        ) : (
          <span className={s.navLabel}>Step {stepLabel}</span>
        )}
        {/* The lesson_complete block is a terminal — it carries its own
            "Complete Lesson" button, so no Continue is shown on it. */}
        {currentBlock?.block_type === 'lesson_complete' ? (
          <span className={s.navSpacer} aria-hidden />
        ) : (
          <button
            type="button"
            onClick={goNext}
            disabled={currentIndex >= blocks.length - 1 || currentIsLocked}
            className={`${s.primaryBtn} ${s.navBtnNext}`}
          >
            Continue
          </button>
        )}
      </div>

      {currentIsLocked && (
        <p className={s.lockHint} role="status" aria-live="polite">
          {lockReason}
        </p>
      )}

      {!reviewMode && showCompleteButton &&
        !isComplete &&
        currentBlock?.block_type !== 'lesson_complete' &&
        currentIndex >= blocks.length - 1 && (
          <div className={s.completeWrap}>
            <button
              type="button"
              onClick={handleMarkComplete}
              disabled={isCompleting || isLessonCompletionLocked(blocks, [...completedBlockIds])}
              className={s.completeBtn}
            >
              {isCompleting ? 'Saving…' : 'Mark Lesson Complete'}
            </button>
          </div>
        )}

      {writeFailed && <p role="alert">Some lesson work hasn’t saved. <button type="button" onClick={flushWrites}>Retry save</button></p>}
      {completionError && <p role="alert">Couldn’t save lesson completion. Try again.</p>}

      {!reviewMode && isComplete && (
        <div className={s.completeBanner} role="status">
          <div className={s.completeCheck} aria-hidden="true">
            ✓
          </div>
          <div className={s.completeText}>Lesson complete</div>
          {checkTally.knownChecks > 0 && (
            <p className={s.completeScore}>
              You got {checkTally.correctChecks} of {checkTally.knownChecks} knowledge checks right on the first try.
            </p>
          )}
          {completionHighlights(checkTally).length > 0 && (
            <ul className={s.completeHighlights}>
              {completionHighlights(checkTally).map(line => <li key={line}>{line}</li>)}
            </ul>
          )}
          {(reportHref || completionPrimary || completionHref) && (
            <div className={s.completeCtaRow}>
              {reportHref && <a href={reportHref} className={s.completeCta}>View report</a>}
              {reportHref && checkTally.perBlock.some(row => row.blockType === 'check' &&
                (row.firstTryCorrect === false || row.finalCorrect === false)) && (
                <a href={reportHref + '?view=missed'} className={`${s.completeCta} ${s.completeCtaSecondary}`}>Review missed checks</a>
              )}
              {completionPrimary}
              {completionHref && (
                <a
                  href={completionHref}
                  className={`${s.completeCta}${completionPrimary ? ` ${s.completeCtaSecondary}` : ''}`}
                >
                  {completionLabel}
                </a>
              )}
            </div>
          )}
        </div>
      )}
      </div>
      </div>
      {/* Side pane: pinned figure and calculator. The wrapper
          stays mounted (hidden) while the calculator is merely closed
          so the Desmos instance survives the toggle. When both are
          visible they stack; CSS drops their individual stickiness in
          that case so the two never scroll over each other. */}
      {!inlineCalculator && (calculatorPane || currentFigure) && (
        <div
          className={`${s.sidePane} ${
            showSidePane ? '' : s.sidePaneHidden
          } ${calculatorOpen && currentFigure ? s.sidePaneStacked : ''}`}
        >
          {currentFigure && (
            <LessonFigure figure={currentFigure} className={s.figurePane} />
          )}
          {calculatorPane}
        </div>
      )}
      </div>
    </div>
  );
}

// ─── Block renderers ─────────────────────────────────────────────

function LessonSharedPrompt({ prompt }) {
  return (
    <aside className={s.promptCard} aria-label={prompt.title} tabIndex={0}>
      <p className={s.kicker}>{prompt.title}</p>
      <HtmlBlock html={prompt.html} className={`${s.promptBody} prose lesson-prose`} />
    </aside>
  );
}

// Pinned figure card. Rendered twice per block that carries one — in
// the side pane (desktop) and inline above the block (narrow screens);
// CSS shows exactly one of the two.
function LessonFigure({ figure, className }) {
  return (
    <figure className={`${s.figureCard} ${className || ''}`}>
      {/* Plain <img>: lesson figures are mostly local SVGs, which
          next/image can't optimize, and src may be a remote URL. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className={s.figureImg} src={figure.src} alt={figure.alt} />
      {figure.caption && (
        <figcaption className={s.figureCaption}>{figure.caption}</figcaption>
      )}
    </figure>
  );
}

function TextBlock({ block, isRead, onRead }) {
  useEffect(() => {
    if (isRead) return undefined;
    const timer = setTimeout(() => onRead(), 2000);
    return () => clearTimeout(timer);
  }, [isRead, onRead]);

  return (
    <div className={s.card}>
      <HtmlBlock
        className={`prose lesson-prose ${s.prosePane}`}
        html={block.content?.html || ''}
      />
    </div>
  );
}

// Terminal block: closing content plus a single "Complete Lesson" button
// that finishes the lesson. No Continue button and no dead-end.
function LessonCompleteBlock({ block, isComplete, isCompleting, onComplete, reviewMode = false }) {
  const label = block.content?.button_label || 'Complete Lesson';
  return (
    <div className={s.card}>
      <HtmlBlock
        className={`prose lesson-prose ${s.prosePane}`}
        html={block.content?.html || ''}
      />
      {!reviewMode && (
        <div className={s.completeBlockActions}>
          <button
            type="button"
            onClick={onComplete}
            disabled={isComplete || isCompleting}
            className={s.completeBtn}
          >
            {isComplete ? 'Lesson Complete' : isCompleting ? 'Saving…' : label}
          </button>
        </div>
      )}
    </div>
  );
}

function VideoBlock({ block, isWatched, onWatched }) {
  const embedUrl = getEmbedUrl(block.content?.url);

  return (
    <div className={`${s.card} ${s.cardFlush}`}>
      {embedUrl ? (
        <div
          className={s.videoFrame}
          onClick={() => {
            if (!isWatched) onWatched();
          }}
        >
          <iframe
            src={embedUrl}
            title="lesson video"
            className={s.videoIframe}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        </div>
      ) : (
        <div className={s.videoFallback}>
          {block.content?.url ? (
            <a
              href={block.content.url}
              target="_blank"
              rel="noopener noreferrer"
              className={s.link}
            >
              {block.content.url}
            </a>
          ) : (
            <span className={s.muted}>No video URL set</span>
          )}
        </div>
      )}
      {block.content?.caption && (
        <p className={s.videoCaption}>{block.content.caption}</p>
      )}
    </div>
  );
}

function getEmbedUrl(url) {
  if (!url) return null;
  let m = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  if (m) return `https://www.youtube-nocookie.com/embed/${m[1]}`;
  // An unlisted Vimeo link carries a privacy hash after the id
  // (vimeo.com/123456789/abcd1234); the player rejects the embed
  // without it, so it must ride along as ?h=.
  m = url.match(/vimeo\.com\/(\d+)(?:\/([0-9a-zA-Z]+))?/);
  if (m) return `https://player.vimeo.com/video/${m[1]}${m[2] ? `?h=${m[2]}` : ''}`;
  return null;
}

// Knowledge-check renderer with two modes:
//   - default (one-shot): the first submit reveals the correct answer
//     and explanation and locks the block.
//   - retry (content.allow_retry): a wrong answer shows a hint and lets
//     the learner pick again without revealing the answer; the block
//     reveals + locks once they're correct, or once they've missed
//     max_attempts_before_reveal times (default 2) — then the worked
//     solution (content.solution, falling back to the explanation) is
//     shown, the block completes as struggled, and Continue unlocks.
function CheckBlock({ block, previousAnswer, onSubmit }) {
  const content = block.content || {};
  const choices = content.choices || [];
  const correctIdx = content.correct_index ?? 0;
  const allowRetry = Boolean(content.allow_retry);
  const hintHtml = content.hint || 'Not quite — take another look and try again.';
  const maxAttempts = maxAttemptsBeforeReveal(content);
  // Numeric-entry checks (plan 1.6) take a typed answer instead of a
  // choice. `selected` then holds the typed string — same persistence,
  // same restore, same retry / escalation path; only the answer
  // surface and the grading differ.
  const numeric = isNumericCheck(content);

  const [selected, setSelected] = useState(
    () => resolveCheckRestoreState(previousAnswer, allowRetry, maxAttempts).selected,
  );
  // `revealed` = block finalized: choices lock, correct answer + the
  // explanation show. In retry mode this happens on a correct answer or
  // when the misses hit the reveal threshold; in one-shot mode on the
  // first submit. A persisted wrong retry attempt below the threshold
  // restores live so the learner keeps trying.
  const [revealed, setRevealed] = useState(
    () => resolveCheckRestoreState(previousAnswer, allowRetry, maxAttempts).revealed,
  );
  // Wrong submissions so far, restored from the persisted attempt
  // history so a reload can't reset the escalation countdown.
  const [misses, setMisses] = useState(() => checkMissCount(previousAnswer));
  // Whether the block finalized via the solution reveal rather than a
  // correct answer — that swaps the explanation box for the worked
  // solution. Restored entries finalized wrong in retry mode were
  // revealed by escalation.
  const [showSolution, setShowSolution] = useState(
    () =>
      allowRetry &&
      resolveCheckRestoreState(previousAnswer, allowRetry, maxAttempts).revealed &&
      !previousAnswer?.correct,
  );
  // Set after a wrong attempt in retry mode: show the hint and keep the
  // choices live. Cleared the moment the learner changes their pick.
  const [showHint, setShowHint] = useState(false);
  // How the finalized answer graded. For choices this is redundant with
  // selected === correctIdx; for a typed answer it is the only record,
  // so both modes read it. Restored from the persisted entry.
  const [answeredCorrect, setAnsweredCorrect] = useState(
    () => (previousAnswer ? Boolean(previousAnswer.correct) : null),
  );

  function handleSelect(i) {
    if (revealed) return;
    setSelected(i);
    if (showHint) setShowHint(false);
  }

  function handleType(value) {
    if (revealed) return;
    setSelected(value);
    if (showHint) setShowHint(false);
  }

  const hasAnswer = numeric ? String(selected ?? '').trim() !== '' : selected !== null;

  function handleSubmit() {
    if (!hasAnswer) return;
    const isCorrect = numeric
      ? gradeNumericCheck(content, selected)
      : selected === correctIdx;
    setAnsweredCorrect(isCorrect);
    if (allowRetry && !isCorrect) {
      const nextMisses = misses + 1;
      setMisses(nextMisses);
      if (nextMisses >= maxAttempts) {
        // Escalate: reveal the solution and finalize the block as
        // struggled instead of looping the learner forever.
        onSubmit(selected, false, { solutionRevealed: true });
        setShowHint(false);
        setShowSolution(true);
        setRevealed(true);
      } else {
        onSubmit(selected, false);
        setShowHint(true);
      }
      return;
    }
    onSubmit(selected, isCorrect);
    setShowHint(false);
    setRevealed(true);
  }

  const stateClass = revealed
    ? answeredCorrect
      ? s.checkCardCorrect
      : s.checkCardWrong
    : showHint
      ? s.checkCardWrong
      : '';
  const inputId = `check-${block.id}-answer`;

  return (
    <div className={`${s.card} ${s.checkCard} ${stateClass}`}>
      <div className={s.kicker}>Knowledge Check</div>
      <MathText as="p" className={s.checkPrompt}>{content.prompt}</MathText>

      {numeric ? (
        <div className={s.numericWrap}>
          <label htmlFor={inputId} className={s.numericLabel}>Your answer</label>
          <input
            id={inputId}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            value={selected ?? ''}
            onChange={(e) => handleType(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSubmit();
              }
            }}
            disabled={revealed}
            placeholder="Type your answer"
            className={`${s.numericInput} ${
              revealed
                ? answeredCorrect ? s.numericInputCorrect : s.numericInputWrong
                : showHint ? s.numericInputWrong : ''
            }`}
          />
          <p className={s.numericHint}>
            Enter a number or fraction (e.g. <code>12.5</code> or <code>25/2</code>).
            Don&apos;t include units.
          </p>
        </div>
      ) : (
      <div className={s.choiceList}>
        {choices.map((choice, i) => {
          const isCorrectChoice = i === correctIdx;
          const isSelected = i === selected;
          // Flag a wrong pick in retry mode without giving away which
          // choice is correct — that stays hidden until the learner
          // gets there themselves.
          const isWrongPick = showHint && isSelected && !isCorrectChoice;
          let choiceState = '';
          if (revealed) {
            if (isCorrectChoice) choiceState = s.choiceCorrect;
            else if (isSelected) choiceState = s.choiceWrong;
          } else if (isWrongPick) {
            choiceState = s.choiceWrong;
          } else if (isSelected) {
            choiceState = s.choiceSelected;
          }
          return (
            <button
              key={i}
              type="button"
              onClick={() => handleSelect(i)}
              disabled={revealed}
              className={`${s.choice} ${choiceState}`}
            >
              <span className={s.choiceLetter}>
                {String.fromCharCode(65 + i)}
              </span>
              <MathText as="span">{choice}</MathText>
              {revealed && isCorrectChoice && (
                <span className={s.choiceMark}>✓</span>
              )}
              {((revealed && isSelected && !isCorrectChoice) || isWrongPick) && (
                <span className={s.choiceMark}>✗</span>
              )}
            </button>
          );
        })}
      </div>
      )}

      {!revealed && (
        <button
          type="button"
          onClick={handleSubmit}
          disabled={!hasAnswer}
          className={`${s.primaryBtn} ${s.checkSubmit}`}
        >
          {showHint ? 'Try Again' : 'Check Answer'}
        </button>
      )}

      {showHint && !revealed && (
        <div className={s.hint} role="status" aria-live="polite">
          <strong>Try again.</strong> <MathText as="span">{hintHtml}</MathText>
        </div>
      )}

      {revealed && (numeric || answeredCorrect) && (
        <div
          className={`${s.numericResult} ${answeredCorrect ? s.numericResultCorrect : s.numericResultWrong}`}
          role="status"
        >
          {answeredCorrect ? (
            <>✓ Correct. Nice work!</>
          ) : (
            <>✗ The correct answer was <strong>{formatNumericCheckAnswer(content)}</strong></>
          )}
        </div>
      )}

      {revealed && showSolution && (content.solution || content.explanation) && (
        <div className={s.solutionReveal}>
          <strong>Worked solution:</strong>{' '}
          <MathText as="span" className={s.solutionSteps}>
            {content.solution || content.explanation}
          </MathText>
        </div>
      )}

      {revealed && !showSolution && content.explanation && (
        <div className={s.explanation}>
          <strong>Explanation:</strong> <MathText as="span">{content.explanation}</MathText>
        </div>
      )}
    </div>
  );
}

function QuestionLinkBlock({ block, isComplete, hrefFor, onOpen, debugMode = false }) {
  const questionId = block.content?.question_id;
  if (!questionId) return null;

  const href = typeof hrefFor === 'function' ? hrefFor(questionId) : null;

  return (
    <div className={s.card}>
      <div className={s.questionRow}>
        <div>
          <div className={s.kicker}>Practice Question</div>
          {/* The raw question id is authoring detail — learners get a
              sentence, authors get the id back under debug. */}
          <span className={s.questionLabel}>
            {isComplete
              ? 'Open this question again to review your work.'
              : 'Try this question from the question bank.'}
          </span>
          {debugMode && <div className={s.questionId}>{questionId}</div>}
        </div>
        {href ? (
          <a
            href={href}
            className={s.secondaryBtn}
            onClick={() => {
              if (!isComplete) onOpen?.();
            }}
          >
            {isComplete ? 'Review' : 'Practice'} <span aria-hidden="true">→</span>
          </a>
        ) : (
          <span className={s.inertPill}>Linked question (preview · inert)</span>
        )}
      </div>
    </div>
  );
}

function DesmosInteractiveBlock({
  block,
  calculator,
  previousAnswer,
  onResult,
  onUnlock,
  onDebug,
  onCaptureWorkflowContext,
  debugMode = false,
  reviewMode = false,
}) {
  const [feedbackState, setFeedbackState] = useState(
    previousAnswer?.correct ? 'success' : 'idle',
  );
  const [feedbackHtml, setFeedbackHtml] = useState('');
  const [progressiveHintHtml, setProgressiveHintHtml] = useState('');
  const [solutionHtml, setSolutionHtml] = useState('');
  const [attempts, setAttempts] = useState(0);

  // Parse once per authored content object; feedback rerenders should not
  // repeat schema work while the shared calculator remains mounted.
  const { content, contentError } = useMemo(() => {
    try {
      return { content: parseDesmosInteractiveContent(block.content || {}), contentError: null };
    } catch (err) {
      return { content: null, contentError: err.message };
    }
  }, [block.content]);

  // Tables and fitted regression constants ride along with the plain
  // expression rows: `regressionParameters` (what Desmos solved for)
  // lives only on the state list, and table rows carry their cells in
  // `columns` instead of a `latex` of their own — so unlike the
  // expression rows, tables are kept even though they have no latex.
  function extractStudentExpressions(calculator) {
    const expressionList = calculator?.getExpressions?.() || [];
    const stateList = calculator?.getState?.()?.expressions?.list || [];
    const byId = new Map(stateList.map((row) => [row.id, row]));

    return expressionList
      .map((expr) => {
        const stateRow = byId.get(expr?.id);
        const type = expr?.type || stateRow?.type || 'expression';
        if (type === 'table') {
          return {
            type,
            latex: '',
            columns: expr?.columns || stateRow?.columns || [],
            regression: stateRow?.regression || expr?.regression || null,
          };
        }
        return {
          latex: expr?.latex || stateRow?.latex || '',
          hidden: Boolean(expr?.hidden ?? stateRow?.hidden),
          type,
          sliderBounds: expr?.sliderBounds || stateRow?.sliderBounds || null,
          regressionParameters: stateRow?.regressionParameters || null,
        };
      })
      .filter((expr) => expr.latex || expr.type === 'table');
  }

  function toEvaluableExpression(raw) {
    const value = String(raw || '').trim();
    if (!value) return '';
    const eqIndex = value.indexOf('=');
    return eqIndex >= 0 ? value.slice(eqIndex + 1).trim() : value;
  }

  function evaluateWithDesmos(rawExpression, x) {
    if (!calculator || !calculator.HelperExpression) return NaN;

    const expression = toEvaluableExpression(rawExpression);
    if (!expression) return NaN;

    try {
      const helper = calculator.HelperExpression({
        latex: expression,
        variables: { x },
      });
      const value = helper.numericValue;
      helper?.destroy?.();
      return Number.isFinite(value) ? value : NaN;
    } catch {
      return NaN;
    }
  }

  function handleCheck() {
    if (!content || !calculator) return;
    const nextAttempts = attempts + 1;
    setAttempts(nextAttempts);

    const entered = extractStudentExpressions(calculator);
    const sliderNames = entered
      .map((row) => {
        const match = String(row.latex || '')
          .trim()
          .match(/^([A-Za-z][A-Za-z0-9_]*)\s*=/);
        return match ? match[1] : null;
      })
      .filter(Boolean);
    const result = validateDesmosSubmission({
      content,
      studentExpressions: entered,
      evaluateAtX: evaluateWithDesmos,
      attempts: nextAttempts,
    });
    onCaptureWorkflowContext?.({
      state: calculator.getState?.() || null,
      expressions: entered,
      capturedAt: Date.now(),
    });

    if (result.success) {
      setFeedbackState('success');
      setFeedbackHtml(
        result.feedbackHtml || content.feedback.success_message_html,
      );
      setProgressiveHintHtml(result.progressiveHintHtml || '');
      setSolutionHtml(result.solutionHtml || '');
      onResult?.(true, calculatorSubmission(entered), Boolean(result.solutionHtml));
    } else {
      setFeedbackState('retry');
      setFeedbackHtml(
        result.feedbackHtml || content.feedback.retry_message_html,
      );
      setProgressiveHintHtml(result.progressiveHintHtml || '');
      setSolutionHtml(result.solutionHtml || '');
      onResult?.(false, calculatorSubmission(entered), Boolean(result.solutionHtml));
      if (result.solutionHtml && content.progression?.require_success) {
        onUnlock?.();
      }
    }

    if (debugMode) {
      const branchTarget = result.success
        ? content.on_correct_block_id
        : content.on_incorrect_block_id;
      onDebug?.({
        attempts: nextAttempts,
        success: result.success,
        reasons: result.reasons || [result.reason].filter(Boolean),
        nextBlockId: branchTarget || content.rejoin_at_block_id || null,
        expressionCount: entered.length,
        sliders: [...new Set(sliderNames)],
        parameters: (result.parameterReport || [])
          .map((row) => `${row.name}=${row.actual ?? '—'} (want ${row.expected})`)
          .join(', '),
      });
    }
  }

  if (contentError) {
    return (
      <div className={s.card}>
        <p className={s.errorText}>
          Invalid desmos_interactive block: {contentError}
        </p>
      </div>
    );
  }

  if (!content) return null;

  return (
    <div className={s.card}>
      {content.title && <h3 className={s.desmosTitle}>{content.title}</h3>}
      <HtmlBlock
        className={`prose lesson-prose ${s.prosePane}`}
        html={content.instructions_html}
      />
      {!reviewMode && (
        <div className={s.calculatorCallout}>
          Complete this activity in the Desmos pane, then check your work here.
        </div>
      )}
      {content.caption_html && (
        <HtmlBlock className="prose lesson-prose muted" html={content.caption_html} />
      )}
      {reviewMode ? (
        <DesmosAnswerReview content={content} />
      ) : (
        <>
          {!calculator && (
            <p className={s.loadingText}>
              Desmos is still loading. If it does not appear, refresh and try again.
            </p>
          )}

          <button
            type="button"
            onClick={handleCheck}
            disabled={!calculator}
            className={`${s.primaryBtn} ${s.checkSubmit}`}
          >
            Check Answer
          </button>

          {feedbackState === 'success' && (
            <div role="status" aria-live="polite" className={s.feedbackSuccess}>
              <HtmlBlock
                html={feedbackHtml || content.feedback.success_message_html}
              />
            </div>
          )}
          {feedbackState === 'retry' && (
            <div role="status" aria-live="polite" className={s.feedbackRetry}>
              <HtmlBlock html={feedbackHtml || content.feedback.retry_message_html} />
            </div>
          )}
          {progressiveHintHtml && (
            <div aria-live="polite" className={s.progressiveHint}>
              <HtmlBlock html={progressiveHintHtml} />
            </div>
          )}
          {solutionHtml && (
            <div aria-live="polite" className={s.solution}>
              <HtmlBlock html={solutionHtml} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function DebugRow({ k, v }) {
  return (
    <div>
      {k}: <code>{String(v)}</code>
    </div>
  );
}
