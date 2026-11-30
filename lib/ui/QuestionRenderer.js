// Question renderer. Draws one question in one of three modes:
//
//   'practice'  — options/SPR input are interactive; caller passes
//                 selectedOptionId + onSelectOption (or responseText +
//                 onResponseText for SPR) and owns the state. `result`
//                 is null until the caller passes it in after grading.
//
//   'review'    — read-only. Caller pre-populates `result` with the
//                 correct answer + rationale (and optionally
//                 selectedOptionId as the student's historical choice)
//                 so the reveal state shows immediately.
//
//   'teacher'   — review mode plus a taxonomy strip above the stem
//                 (domain / skill / difficulty / source). Meant for
//                 pages where teachers or admins inspect a single
//                 question in the bank.
//
// The renderer is UI only. It does not fetch, submit, or navigate —
// those responsibilities stay with the caller (e.g.
// PracticeInteractive for the session flow). Splitting along this
// line lets the same renderer serve practice, review, and
// bank-inspection pages without `isTeacherMode` branches.
//
// Layout. The `layout` prop ('single' | 'two-column') decides the
// spatial shape; the `leftSlot` prop (optional) lets callers inject
// a custom left pane (e.g. a DesmosPanel for math). Narrow
// viewports collapse back to single-column via pure CSS @media
// queries — no JS resize observers needed now that we're on CSS
// Modules.

'use client';

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { questionDisplayHtml, sanitizeQuestionHtml } from '@/lib/sanitize';
import { normalizeActPassageHtml } from '@/lib/content/act-passage';
import { useMathTypeset, useQrefHighlight } from '@/lib/ui/preview-effects';
import s from './QuestionRenderer.module.css';

// ---------- Draggable pane divider (two-column layouts) ----------
// Bluebook's reading view lets students drag the boundary between
// the passage and question panes; this ports presenter mode's
// divider (pointer capture, arrow keys, persisted width) to the
// shared renderer so the runners and report surfaces all get the
// same control. The chosen split rides a CSS var on the grid —
// null state = no var = the stylesheet defaults (even split, or
// the wider 6.5b passage pane when the stimulus carries a table).
//
// The Desmos slot layout gets the same divider under its own
// storage key — calculator width and passage width are separate
// preferences (a student may want a slim calculator but a wide
// passage). Slot-layout tracks are expressed in %, not fr, so the
// calculator's open/collapse grid transition still interpolates.
const PANE_SPLIT_KEY = 'sw:qr-pane-split';
const CALC_SPLIT_KEY = 'sw:qr-calc-split';
const SPLIT_MIN_PCT = 25;
const SPLIT_MAX_PCT = 70;
const clampSplitPct = (p) => Math.min(SPLIT_MAX_PCT, Math.max(SPLIT_MIN_PCT, p));

// Memoized HTML block. Renders the underlying span/section once and
// then short-circuits every re-render whose `html` prop is the same
// string — React never gets a chance to revisit the
// dangerouslySetInnerHTML in this subtree, so any MathJax-injected
// DOM stays put when an unrelated state change higher up (e.g. the
// student selecting a different MCQ option) re-renders the parent.
//
// Without this guard, switching radios collapses every typeset
// option back to its raw \(...\) source: React reconciles the option
// labels, the inner span ends up flagged as "needs update", innerHTML
// gets re-set to the original TeX string, and MathJax's CHTML output
// is gone.
const HtmlBlock = memo(function HtmlBlock({ as = 'span', className, html, actPassage = false, displayMath = false }) {
  const Tag = as;
  // Defense-in-depth — admin-authored content goes through the
  // sanitizer before it hits dangerouslySetInnerHTML. The
  // question profile preserves all the math markup we need;
  // <script>, on*, and javascript: URIs are scrubbed.
  const safe = useMemo(() => {
    let source = html ?? '';
    if (displayMath) {
      source = source
        .replace(/\\\(([\s\S]*?)\\\)/g, '\\[$1\\]')
        .replace(/<math\b([^>]*)>/gi, (_, attributes) =>
          `<math${attributes.replace(/\s+display\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')} display="block">`);
    }
    const clean = displayMath ? sanitizeQuestionHtml(source) : questionDisplayHtml(source);
    return actPassage ? normalizeActPassageHtml(clean) : clean;
  }, [html, actPassage, displayMath]);
  return (
    <Tag
      className={className}
      dangerouslySetInnerHTML={{ __html: safe }}
    />
  );
});

// MathJax typeset + ACT qref highlight effects live in
// lib/ui/preview-effects.js so the ACT-import review surface
// can drive the same rendering passes over admin-authored
// HTML without duplicating the implementation.

/**
 * @param {object} props
 * @param {'practice'|'review'|'teacher'} [props.mode='practice']
 * @param {object} props.question
 * @param {string} props.question.questionId
 * @param {'mcq'|'spr'} props.question.questionType
 * @param {string} [props.question.stimulusHtml]
 * @param {string} props.question.stemHtml
 * @param {Array<{id: string, label?: string, content_html: string}>} [props.question.options]
 * @param {object} [props.question.taxonomy]
 * @param {string|null} [props.selectedOptionId]
 * @param {(id: string) => void} [props.onSelectOption]
 * @param {string} [props.responseText]
 * @param {(text: string) => void} [props.onResponseText]
 * @param {object|null} [props.feedback] — { isCorrect } shown after
 *   each submit. Shows the correct/incorrect badge but does NOT
 *   reveal the correct answer or rationale, so a student can
 *   resubmit and get fresh feedback. Inputs stay enabled.
 * @param {object|null} [props.result] — full reveal payload
 *   ({ isCorrect, correctOptionId, correctAnswerDisplay,
 *   rationaleHtml }). Populated only when the caller wants the
 *   answer revealed (post-Reveal-click in practice; always in
 *   review mode). Inputs become disabled, correct option is
 *   highlighted, rationale is shown.
 * @param {'single'|'two-column'} [props.layout='single']
 * @param {React.ReactNode} [props.leftSlot]
 * @param {boolean} [props.leftSlotCollapsed]
 * @param {boolean} [props.slotAnimate] — when true, animate the
 *   left-slot open/collapse grid transition. Default false so the
 *   initial mount (which may restore a saved state from
 *   localStorage) doesn't run the animation. Callers flip it to
 *   true after the first user interaction.
 * @param {React.ReactNode} [props.controlsNode] — optional submit /
 *   error / next-question cluster. Placed inside the right pane
 *   below the response so those controls sit with the answer
 *   choices instead of below the two-pane card.
 * @param {React.ReactNode} [props.headerNode] — optional Bluebook-
 *   style question header (question number + Mark for Review).
 *   Rendered at the very top of the right pane (two-column + slot
 *   layouts) or at the top of the stack (single-column), above the
 *   stimulus and stem.
 * @param {'rw'|'math'|null} [props.subject] — subject identity for the
 *   card's top rail color; omit for a neutral card.
 * @param {boolean} [props.frameless]
 */
export function QuestionRenderer({
  mode = 'practice',
  question,
  selectedOptionId = null,
  onSelectOption,
  responseText = '',
  onResponseText,
  feedback = null,
  result = null,
  layout = 'single',
  leftSlot = null,
  leftSlotCollapsed = false,
  slotAnimate = false,
  controlsNode = null,
  headerNode = null,
  /** Optional cross-out machinery for MCQ. The runner / test
   *  runner own a per-question Set of crossed option ids in
   *  state and toggle entries via onToggleCross. Hidden during
   *  review / teacher mode automatically. */
  crossedOptionIds = null,
  onToggleCross,
  /** Subject identity ('rw' | 'math' | null). Drives the top
   *  rail color on the question card via [data-subject]. Pages
   *  that don't pass a subject get a neutral card (no rail). */
  subject = null,
  /** Presenter variant: drops the rounded-card chrome so the
   *  two-column layouts fill the host edge-to-edge (parity with
   *  the presenter's Desmos split), and clamps the single-column
   *  stack to a readable width instead. */
  frameless = false,
}) {
  const isSpr = question.questionType === 'spr';
  // "Revealed" — caller explicitly asked for the correct answer
  // to be shown. Drives input disabling + option highlighting.
  const isRevealed = result != null;
  // Either feedback or full reveal counts as "graded" for the
  // result banner badge.
  const banner = result ?? (feedback ? { isCorrect: feedback.isCorrect } : null);
  const hasBanner = banner != null;
  const inputsDisabled = mode !== 'practice' || isRevealed;

  // Math typeset target — the wrapping div uses display:contents
  // so it doesn't disturb layout but provides a DOM node for the
  // typeset effect to scope MathJax to. Keyed by questionId +
  // isRevealed so a reveal that pulls in fresh rationale HTML
  // re-typesets the rationale block.
  const typesetRef = useRef(null);
  useMathTypeset(typesetRef, `${question.questionId}-${isRevealed ? 'r' : 'q'}`);
  useQrefHighlight(typesetRef, question.qrefOrdinal ?? null, question.stimulusHtml);

  // Pane split for the two-column layouts. Hooks stay unconditional
  // (both two-column paths are conditional returns below); the
  // state is simply unused elsewhere. The slot (calculator) layout
  // and the reading layout persist under separate keys. Restore
  // runs post-mount so server + first client render agree — same
  // pattern as the Desmos toggle in the runners.
  const splitKey = leftSlot != null ? CALC_SPLIT_KEY : PANE_SPLIT_KEY;
  const twoColRef = useRef(null);
  const [paneSplit, setPaneSplit] = useState(null);
  useEffect(() => {
    try {
      const stored = Number(window.localStorage.getItem(splitKey));
      if (Number.isFinite(stored) && stored >= SPLIT_MIN_PCT && stored <= SPLIT_MAX_PCT) {
        setPaneSplit(stored);
      }
    } catch { /* storage unavailable — keep the stylesheet defaults */ }
  }, [splitKey]);

  function commitPaneSplit(pct) {
    if (pct == null) {
      // Reset (double-click): back to the stylesheet defaults.
      setPaneSplit(null);
      try { window.localStorage.removeItem(splitKey); } catch { /* ignore */ }
      return;
    }
    const next = clampSplitPct(pct);
    setPaneSplit(next);
    try { window.localStorage.setItem(splitKey, String(Math.round(next))); } catch { /* ignore */ }
  }

  // Pointer capture routes every move to the divider (the drag
  // survives crossing the injected passage HTML / Desmos canvas),
  // and the var is written directly during the drag — React state
  // commits once, on release (presenter mode's divider pattern:
  // smoother than a re-render per pointermove). The grid's
  // transition is suspended for the drag's duration: the slot
  // layout animates its open/collapse track change, and easing
  // every pointermove would rubber-band the divider.
  function onDividerPointerDown(e) {
    if (e.button !== 0) return;
    const grid = twoColRef.current;
    if (!grid) return;
    const rect = grid.getBoundingClientRect();
    const divider = e.currentTarget;
    const prevTransition = grid.style.transition;
    grid.style.transition = 'none';
    const pctAt = (clientX) => clampSplitPct(((clientX - rect.left) / rect.width) * 100);
    const onMove = (ev) => {
      grid.style.setProperty('--sw-pane-split', `${pctAt(ev.clientX)}%`);
    };
    const finish = (ev) => {
      grid.style.transition = prevTransition;
      commitPaneSplit(pctAt(ev.clientX));
      divider.removeEventListener('pointermove', onMove);
      divider.removeEventListener('pointerup', finish);
      divider.removeEventListener('pointercancel', finish);
    };
    divider.setPointerCapture(e.pointerId);
    divider.addEventListener('pointermove', onMove);
    divider.addEventListener('pointerup', finish);
    divider.addEventListener('pointercancel', finish);
  }

  const taxonomyNode = mode === 'teacher' && question.taxonomy
    ? <TaxonomyStrip taxonomy={question.taxonomy} />
    : null;

  const isActPassage = ['english', 'reading', 'science'].includes(question.taxonomy?.domain_code);
  const stimulusNode = question.stimulusHtml ? (
    <HtmlBlock
      as="section"
      className={`${leftSlot || layout === 'two-column' ? s.stimulusColumn : s.stimulus}${layout === 'single' && !isActPassage && subject !== 'rw' ? ` ${s.mathStimulus}` : ''} sw-prose sw-stimulus${isActPassage ? ' sw-act-passage' : ''}`}
      displayMath
      actPassage={isActPassage}
      html={question.stimulusHtml}
    />
  ) : null;

  const stemNode = (
    <HtmlBlock
      as="section"
      className={`${s.stem} sw-prose`}
      html={question.stemHtml}
    />
  );

  const responseNode = isSpr ? (
    <SprInput
      value={responseText}
      onChange={onResponseText}
      disabled={inputsDisabled}
      isReviewed={isRevealed}
      isCorrect={banner?.isCorrect ?? null}
    />
  ) : (
    <OptionsList
      questionId={question.questionId}
      options={question.options ?? []}
      selectedId={selectedOptionId}
      onSelect={onSelectOption}
      disabled={inputsDisabled}
      correctOptionId={result?.correctOptionId ?? null}
      isReviewed={isRevealed}
      crossedOptionIds={crossedOptionIds}
      onToggleCross={onToggleCross}
    />
  );

  const resultNode = hasBanner ? (
    <ResultBanner result={banner} reveal={result} isSpr={isSpr} />
  ) : null;

  const subjectAttr = subject ?? undefined;


  // Path 1: caller provides a leftSlot (e.g. Desmos). Use the
  // collapsible two-column layout, with the left pane hosting the
  // slot and the stimulus (if any) moved into the right pane top.
  // The divider stays mounted while collapsed (zero-width, inert)
  // so the grid keeps three tracks in both states and the
  // open/collapse transition still interpolates.
  if (leftSlot != null) {
    const slotClasses = [
      s.twoCol,
      leftSlotCollapsed ? s.slotCollapsed : s.slotOpen,
      slotAnimate ? s.slotAnimated : null,
    ].filter(Boolean).join(' ');
    const effectiveSplit = paneSplit ?? 50;
    return (
      <div ref={typesetRef} className={frameless ? `${s.typesetRoot} ${s.frameless}` : s.typesetRoot}>
        {taxonomyNode}
        <div
          ref={twoColRef}
          className={slotClasses}
          data-subject={subjectAttr}
          style={paneSplit != null ? { '--sw-pane-split': `${paneSplit}%` } : undefined}
        >
          <div
            className={leftSlotCollapsed ? s.slotPaneCollapsed : `${s.twoColLeft} ${s.slotPane}`}
          >
            {leftSlot}
          </div>
          <div
            className={`${s.paneDivider} ${leftSlotCollapsed ? s.paneDividerCollapsed : ''}`}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize calculator pane (drag, or left and right arrow keys; double-click to reset)"
            aria-valuemin={SPLIT_MIN_PCT}
            aria-valuemax={SPLIT_MAX_PCT}
            aria-valuenow={Math.round(effectiveSplit)}
            aria-hidden={leftSlotCollapsed || undefined}
            tabIndex={leftSlotCollapsed ? -1 : 0}
            onPointerDown={leftSlotCollapsed ? undefined : onDividerPointerDown}
            onKeyDown={(e) => {
              if (leftSlotCollapsed) return;
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault();
              commitPaneSplit(effectiveSplit + (e.key === 'ArrowRight' ? 4 : -4));
            }}
            onDoubleClick={leftSlotCollapsed ? undefined : () => commitPaneSplit(null)}
          />
          <div className={s.twoColRight}>
            {headerNode}
            {stimulusNode}
            {stemNode}
            {responseNode}
            {resultNode}
            {controlsNode}
          </div>
        </div>
      </div>
    );
  }

  // Path 2: stimulus + two-column → reading-section layout.
  // Responsive collapse to single-column is handled by CSS
  // @media inside the module; no JS flip.
  if (layout === 'two-column' && stimulusNode) {
    // Data-bearing stimuli get a wider passage pane (see
    // .twoCol[data-stimulus-table] in the module CSS) so multi-
    // column tables fit without the overflow-x scrollbar.
    const stimulusHasTable =
      typeof question.stimulusHtml === 'string'
      && question.stimulusHtml.includes('<table');
    // Baseline for the keyboard step / aria-valuenow when the
    // student hasn't dragged yet — mirrors the stylesheet default
    // for this question shape.
    const effectiveSplit = paneSplit ?? (stimulusHasTable ? 60 : 50);
    return (
      <div ref={typesetRef} className={frameless ? `${s.typesetRoot} ${s.frameless}` : s.typesetRoot}>
        {taxonomyNode}
        <div
          ref={twoColRef}
          className={`${s.twoCol} ${s.twoColSplit}`}
          data-subject={subjectAttr}
          data-stimulus-table={stimulusHasTable ? '' : undefined}
          style={paneSplit != null ? { '--sw-pane-split': `${paneSplit}%` } : undefined}
        >
          <div
            className={isActPassage ? `${s.twoColLeft} ${s.passagePane}` : s.twoColLeft}
            role={isActPassage ? 'region' : undefined}
            aria-label={isActPassage ? 'Passage' : undefined}
            tabIndex={isActPassage ? 0 : undefined}
          >{stimulusNode}</div>
          <div
            className={s.paneDivider}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize passage pane (drag, or left and right arrow keys; double-click to reset)"
            aria-valuemin={SPLIT_MIN_PCT}
            aria-valuemax={SPLIT_MAX_PCT}
            aria-valuenow={Math.round(effectiveSplit)}
            tabIndex={0}
            onPointerDown={onDividerPointerDown}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault();
              commitPaneSplit(effectiveSplit + (e.key === 'ArrowRight' ? 4 : -4));
            }}
            onDoubleClick={() => commitPaneSplit(null)}
          />
          <div className={s.twoColRight}>
            {headerNode}
            {stemNode}
            {responseNode}
            {resultNode}
            {controlsNode}
          </div>
        </div>
      </div>
    );
  }

  // Path 3: single-column stack. In frameless mode the stack gets a
  // readable-width clamp — the host is full-bleed there, and answer
  // options spanning a projector are unreadable.
  const singleStack = (
    <>
      {headerNode}
      {stimulusNode}
      {stemNode}
      {responseNode}
      {resultNode}
      {controlsNode}
    </>
  );
  return (
    <div ref={typesetRef} className={frameless ? `${s.typesetRoot} ${s.frameless}` : s.typesetRoot}>
      {taxonomyNode}
      {frameless ? <div className={s.framelessSingle}>{singleStack}</div> : singleStack}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────
// Sub-components.
// ──────────────────────────────────────────────────────────────

function TaxonomyStrip({ taxonomy }) {
  const parts = [
    taxonomy.domain_name,
    taxonomy.skill_name,
    taxonomy.difficulty ? `difficulty ${taxonomy.difficulty}` : null,
    taxonomy.source,
  ].filter(Boolean);
  return <div className={s.taxonomy}>{parts.join(' · ')}</div>;
}

function OptionsList({
  questionId,
  options,
  selectedId,
  onSelect,
  disabled,
  correctOptionId,
  isReviewed,
  crossedOptionIds,
  onToggleCross,
}) {
  // Cross-out is only meaningful while the student is actively
  // answering — hidden during review/teacher mode and when the
  // caller hasn't wired up an onToggleCross handler.
  const showCrossOut = !!onToggleCross && !disabled && !isReviewed;
  return (
    <fieldset className={s.optionsFieldset}>
      <legend className={s.srOnly}>Answer choices</legend>
      {options.map((opt) => {
        const selected = selectedId === opt.id;
        const isCorrect = correctOptionId != null && opt.id === correctOptionId;
        const isWrongSelection =
          isReviewed && selected && !isCorrect && correctOptionId != null;
        const isCrossed =
          showCrossOut
          && (crossedOptionIds?.has?.(opt.id) ?? crossedOptionIds?.[opt.id] ?? false);
        const optionClass = [
          s.option,
          selected && !isReviewed ? s.optionSelected : null,
          isCorrect ? s.optionCorrect : null,
          isWrongSelection ? s.optionWrong : null,
          disabled ? s.optionDisabled : null,
          isCrossed ? s.optionCrossed : null,
        ].filter(Boolean).join(' ');
        const badgeClass = [
          s.optionBadge,
          selected && !isReviewed ? s.optionBadgeSelected : null,
          isCorrect ? s.optionBadgeCorrect : null,
          isWrongSelection ? s.optionBadgeWrong : null,
        ].filter(Boolean).join(' ');
        const label = opt.label ?? '';
        return (
          // Outer flex-row so the cross-out toggle can sit OUTSIDE
          // the option's <label> — clicks on a button nested inside
          // a label still activate the labeled radio (browser
          // activation behavior, not stoppable via stopPropagation),
          // so the toggle has to be a sibling.
          <div key={opt.id} className={s.optionRow}>
            <label className={optionClass}>
              <input
                type="radio"
                name={`q-${questionId}`}
                value={opt.id}
                checked={selected}
                onChange={() => !disabled && onSelect?.(opt.id)}
                disabled={disabled}
                className={s.radio}
              />
              <span className={badgeClass} aria-hidden="true">{label}</span>
              <HtmlBlock
                className={`${s.optionContent} sw-option-content`}
                html={opt.content_html}
              />
            </label>
            {showCrossOut && (
              <button
                type="button"
                onClick={() => onToggleCross(opt.id)}
                className={
                  isCrossed
                    ? `${s.crossOutBtn} ${s.crossOutBtnActive}`
                    : s.crossOutBtn
                }
                aria-label={isCrossed
                  ? `Undo cross out for option ${label}`
                  : `Cross out option ${label}`}
                title={isCrossed
                  ? 'Restore this option'
                  : 'Cross out this option'}
              >
                {isCrossed ? 'Undo' : label}
              </button>
            )}
          </div>
        );
      })}
    </fieldset>
  );
}

function SprInput({ value, onChange, disabled, isReviewed, isCorrect }) {
  const inputClass = [
    s.sprInput,
    isReviewed && isCorrect === true  ? s.sprInputCorrect : null,
    isReviewed && isCorrect === false ? s.sprInputWrong   : null,
  ].filter(Boolean).join(' ');
  return (
    <div className={s.sprWrap}>
      <label htmlFor="spr-input" className={s.sprLabel}>Your answer</label>
      <input
        id="spr-input"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => !disabled && onChange?.(e.target.value)}
        disabled={disabled}
        placeholder="Type your answer"
        className={inputClass}
      />
      <p className={s.sprHint}>
        Enter a number or fraction (e.g. <code>12.5</code> or{' '}
        <code>25/2</code>). Don&apos;t include units.
      </p>
    </div>
  );
}

function ResultBanner({ result, reveal, isSpr }) {
  // result here is the always-shown grading badge ({isCorrect}).
  // reveal is the full payload, only set after explicit Reveal —
  // gates the SPR correct-answer line and the rationale block.
  const hasGraded = typeof result.isCorrect === 'boolean';
  const showSprCorrect =
    reveal != null
    && isSpr
    && reveal.correctAnswerDisplay
    && (!hasGraded || !result.isCorrect);
  const badgeClass = `${s.resultBadge} ${result.isCorrect ? s.resultBadgeCorrect : s.resultBadgeWrong}`;
  return (
    <section className={s.result}>
      {hasGraded && (
        <div className={badgeClass}>
          {result.isCorrect ? 'Correct' : 'Incorrect'}
        </div>
      )}
      {showSprCorrect && (
        <p className={s.correctAnswer}>
          The correct answer was: <strong>{reveal.correctAnswerDisplay}</strong>
        </p>
      )}
      {reveal?.rationaleHtml && (
        <HtmlBlock
          as="div"
          className={`${s.rationale} sw-prose`}
          html={reveal.rationaleHtml}
        />
      )}
    </section>
  );
}
