// Tutor-facing assignment report. Mirrors the practice-test
// score report's vocabulary so the two surfaces feel like one
// product:
//   - score strip up top
//   - daily-distribution heatmap so a tutor can see at a glance
//     whether the work was crammed or spaced
//   - by-domain breakdown card with per-skill rows + bars
//   - by-difficulty pills
//   - question map (clickable grid; status icon + difficulty
//     tint per cell) that drives a selected-question detail
//     card below
//
// Shared visual primitives:
//   - QuestionMapGrid (canonical home; the practice-test report
//     should switch to importing it in a follow-up)
//   - ReviewDailyMap (already shared with the student review)
//   - QuestionRenderer in mode='review' (used by every review
//     surface)
//
// The data props line up with buildSessionReview's output so a
// page can hand the view-model straight in.

'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/lib/ui/Button';
import { QuestionRenderer } from '@/lib/ui/QuestionRenderer';
import { FloatingCalculator } from '@/lib/ui/FloatingCalculator';
import { ReferenceSheetButton } from '@/lib/ui/ReferenceSheetButton';
import { ConceptTags } from './ConceptTags';
import { QuestionTechniqueTags } from './QuestionTechniqueTags';
import { DesmosSavedStateButton } from './DesmosSavedStateButton';
import { BrokenButton } from './BrokenButton';
import { QuestionStatsButton } from './QuestionStatsButton';
import { ErrorLogButton } from './ErrorLogButton';
import { FlashcardsButton } from './FlashcardsButton';
import { QuestionNotes } from './QuestionNotes';
import { PresenterMode } from './PresenterMode';
import { QuestionMapGrid } from './QuestionMapGrid';
import { ReviewDailyMap } from './ReviewDailyMap';
import { ReviewTimingBand } from './ReviewTimingBand';
import { subjectFromDomainCode } from './DomainBreakdownCard';
import { SkillBreakdownCard } from './SkillBreakdownCard';
import { ActBreakdownCards } from './ActBreakdownCards';
import { ActScoreSummary } from '@/lib/practice-test/ActScoreSummary';
import { ReportHero } from './ReportHero';
import { CalendarIcon, IncorrectIcon, QuestionBankIcon, ScoreIcon, TimeSpentIcon } from '@/lib/ui/icons';
import { IconTile } from '@/lib/ui/IconTile';
import { BackLink } from '@/lib/ui/ActionLink';
import { formatDuration } from './format-duration';
import { formatDate } from '@/lib/formatters';
import { formatReportTimestamp, REPORT_TIME_ZONE } from './report-dates';
import s from './AssignmentReport.module.css';

// Domain codes that get the math toolkit (Desmos + reference
// sheet). 'H','P','Q','S' are SAT math domains; 'math' is the
// ACT section literal. Mirrors DESMOS_DOMAINS in load-question.ts
// — the runner uses that one. Worth merging if a third surface
// shows up.
const MATH_DOMAIN_CODES_FOR_CALC = new Set(['H', 'P', 'Q', 'S', 'math']);


export function AssignmentReport({
  sessionMeta,
  initialSection = null,
  // 0-based position to open on; the ACT score report links straight
  // to a question. Wins over initialSection when it exists.
  initialPosition = null,
  items,
  metrics,
  timing = null,
  assignment = null,
  studentName = null,
  studentHref = null,
  backHref = null,
  backLabel = '← Back',
  desmosCanSave = false,
  conceptTagsCatalog = null,
  conceptTagsCanTag = false,
  conceptTagsCanDelete = false,
  techniqueCatalog = null,
  techniquesCanTag = false,
  questionNotesCanView = false,
  questionNotesIsAdmin = false,
  currentUserId = null,
  canFlagBroken = false,
  canViewStats = false,
  // Optional URL the tutor can click to force a fresh rebuild
  // of the report from raw attempts (skips whichever
  // practice_sessions row the page picked, expands to legacy
  // v1 attempt ids). Set on the session view; null on the
  // already-rebuilt per-trainee view.
  rebuildHref = null,
  // Optional control at the front of the header actions. The tutor
  // homework reports put the Reviewed checkbox here
  // (lib/tutor/ReviewedCheckbox).
  headerExtra = null,
}) {
  // Live Desmos calc handle for the saved-state button. The
  // FloatingCalculator below renders a single panel for the whole
  // report, so the same ref serves every selected question.
  const calcRef = useRef(null);
  const [refOpen, setRefOpen] = useState(false);
  // Assignments are linear by nature — a single ordered list,
  // no domain/skill split. The metrics card above already shows
  // the per-domain breakdown, so the question map stays a flat
  // run of positions.
  const groups = useMemo(
    () => [{
      key: 'all',
      label: '',
      items: items.map((it) => ({
        id: it.position,
        ordinalLabel: it.position + 1,
        status: it.status,
        difficulty: it.taxonomy?.difficulty ?? null,
        marked: !!it.marked,
        missing: it.missing,
        ariaLabel: `Question ${it.position + 1}, ${it.status}${it.marked ? ', marked' : ''}`,
      })),
    }],
    [items],
  );

  const isAct = sessionMeta.testType === 'act';
  const questionPreview = Boolean(assignment && !assignment.completedAt && metrics.attempted === 0);
  const firstReal = items.find((item) => item.position === initialPosition)
    ?? items.find((item) => item.taxonomy?.domain_code === initialSection)
    ?? items.find((it) => !it.missing) ?? items[0];
  const [selectedPosition, setSelectedPosition] = useState(
    firstReal ? firstReal.position : 0,
  );
  const [revealed, setRevealed] = useState(() => new Set());
  // Hovered timing-band segment. Owned here rather than inside the
  // band so the band's readout can stay a plain presentational
  // component (the student review does the same).
  const [hoverPosition, setHoverPosition] = useState(null);
  // Presenter mode (§4.2). Shares selection + reveal state with the
  // report proper, so anything revealed while projecting stays
  // marked on the map after exiting.
  const [presenting, setPresenting] = useState(false);

  function reveal(position) {
    setRevealed((prev) => {
      if (prev.has(position)) return prev;
      const next = new Set(prev);
      next.add(position);
      return next;
    });
  }

  function revealAll() {
    setRevealed(new Set(items.map((it) => it.position)));
  }

  const selected = items.find((it) => it.position === selectedPosition) ?? items[0];
  const isRevealed = revealed.has(selected?.position);

  const sessionDate = formatSessionDate(sessionMeta.createdAt);
  const accuracyPct = metrics.accuracy == null
    ? null
    : Math.round(metrics.accuracy * 100);

  const totalMs = timing?.totalMs ?? 0;
  const medianMs = timing?.medianMs ?? 0;
  const measuredCount = timing?.measuredCount ?? 0;

  const weakSkills = useMemo(() => buildWeakSkills(metrics), [metrics]);

  // Split metrics.byDomain into RW + Math buckets so the
  // DomainBreakdownCard component (subject-tinted bars in the
  // shared style) can render one card per subject — same pattern
  // as the practice-test results page. Domains without a
  // recognised code fall into RW since most legacy rows on the
  // RW side have older codes.
  const { rwDomains, mathDomains } = useMemo(
    () => splitDomainsBySubject(metrics.byDomain ?? []),
    [metrics],
  );

  return (
    <main className={s.container}>
      {backHref && (
        <BackLink href={backHref}>{String(backLabel).replace(/^←\s*/, '')}</BackLink>
      )}

      {sessionMeta.scoreReportHref && sessionMeta.scoreReportHref !== backHref && (
        <BackLink href={sessionMeta.scoreReportHref}>Back to ACT score report</BackLink>
      )}
      <header className={s.header}>
        <div className={s.headerMain}>
          <div className={s.eyebrow}>
            {questionPreview ? 'Assignment questions' : sessionMeta.actTestReport ? 'ACT practice test report' : assignment ? 'Assignment report' : 'Session report'}
          </div>
          <h1 className={s.h1}>
            {assignment ? assignment.title : sessionMeta.sourceTest ?? sessionDate}
          </h1>
          <div className={s.subtitleRow}>
            {studentName && (studentHref ? (
              <Link href={studentHref} className={s.studentLink}>
                {studentName}
              </Link>
            ) : (
              <span className={s.studentName}>{studentName}</span>
            ))}
            {studentName && <span className={s.dot}>·</span>}
            {assignment ? (
              <>
                <span>Assigned {formatReportTimestamp(assignment.assignedAt)}</span>
                <span className={s.dot}>·</span>
                <span>{assignment.startedAt ? `Started ${formatReportTimestamp(assignment.startedAt)}` : 'No recorded start'}</span>
                <span className={s.dot}>·</span>
                <span>{assignment.completedAt ? `Completed ${formatReportTimestamp(assignment.completedAt)}` : 'Not completed'}</span>
              </>
            ) : <span>Started {sessionDate}</span>}
            {totalMs > 0 && (
              <>
                <span className={s.dot}>·</span>
                <span>{formatDuration(totalMs)} working time</span>
              </>
            )}
          </div>
        </div>
        <div className={s.headerActions}>
          {headerExtra}
          <Button
            onClick={() => setPresenting(true)}
            title="Full-screen review for a live session: large type, arrow-key navigation, reveal controls, drawing overlay"
          >
            ▶ Present
          </Button>
          {rebuildHref && (
            <Button
              variant="secondary"
              href={rebuildHref}
              title="Recompute the report from every attempt the student has on this assignment's questions"
            >
              ↻ Rebuild from attempts
            </Button>
          )}
        </div>
      </header>

      {assignment?.completedAt && metrics.attempted === 0 && (
        <section className={s.submissionNotice} aria-label="Submission status">
          <strong>Submitted without recorded answers</strong>
          <p>This assignment was marked complete, but no answers were recorded for it.
            Answers from other assignments or independent practice are not included.</p>
        </section>
      )}

      {questionPreview && (
        <section className={s.submissionNotice} aria-label="Question preview">
          <strong>Ready to work through together</strong>
          <p>No answers have been recorded yet. Choose a question below or use Present
            to work through the assignment with your student. Viewing questions and
            revealing answers here does not record student answers or mark the assignment complete.</p>
        </section>
      )}

      {!questionPreview && <>
      {/* ---------- Headline + supporting tiles ----------
           Hero = accuracy %, the headline metric a tutor reads
           first. Supporting tiles repeat the practice-test report's
           visual rhythm: questions answered, correct/wrong, time. */}
      {sessionMeta.actTestReport ? <ActScoreSummary {...sessionMeta.actTestReport} /> : (
        <ReportHero
        primary={{
          label: 'Accuracy',
          tone: accuracyTone(accuracyPct),
          meter: accuracyPct,
          value: accuracyPct == null ? '—' : `${accuracyPct}%`,
          sub: accuracyPct == null
            ? 'No attempts yet'
            : `${metrics.correct} of ${metrics.attempted} correct${
                metrics.attempted < metrics.total
                  ? ` · ${metrics.total - metrics.attempted} unanswered`
                  : ''
              }`,
        }}
        tiles={[
          {
            label: 'Questions',
            icon: QuestionBankIcon,
            value: `${metrics.attempted} / ${metrics.total}`,
            sub: metrics.attempted < metrics.total
              ? `${metrics.total - metrics.attempted} unanswered`
              : 'All answered',
          },
          {
            label: 'Wrong answers',
            icon: IncorrectIcon,
            value: String(metrics.attempted - metrics.correct),
            sub: accuracyBand(accuracyPct),
            tone: accuracyPct == null ? 'neutral' : accuracyTone(accuracyPct),
          },
          {
            label: 'Time',
            icon: TimeSpentIcon,
            value: formatDuration(totalMs) || '—',
            sub: measuredCount > 0
              ? `Median ${formatDuration(medianMs)} per question`
              : 'No timing recorded',
          },
        ]}
      />
      )}

      {/* ---------- Daily distribution ---------- */}
      {assignment?.dailyMap?.days?.length > 0 && (
        <section className={s.card}>
          <div className={s.cardHead}>
            <div className={s.cardHeadMain}>
              <h2 className={s.h2}><IconTile icon={CalendarIcon} palette="cyan" size="md" />Daily distribution</h2>
              <p className={s.cardHint}>
                One bar per day from the assignment&apos;s issue
                date through today. Bar height shows attempt
                volume, bar color shows accuracy — green ≥80%,
                amber 50–79%, red &lt;50%. Slate marks days with
                no practice, so spaced effort vs. last-minute
                cramming reads at a glance. All dates and times are Eastern.
              </p>
            </div>
          </div>
          <ReviewDailyMap dailyMap={assignment.dailyMap} />
        </section>
      )}

      {/* ---------- Weak spots + by-domain breakdown ---------- */}
      {!sessionMeta.actTestReport && weakSkills.length > 0 && (
        <section className={s.weakCard}>
          <div className={s.weakLabel}><IconTile icon={IncorrectIcon} palette="danger" size="sm" />Weak spots</div>
          <div className={s.weakRow}>
            {weakSkills.map((sk) => (
              <span key={sk.name} className={s.weakPill}>
                {sk.name}
                <span className={s.weakPillCount}>{sk.wrong}</span>
              </span>
            ))}
          </div>
        </section>
      )}

      {isAct && <section className={s.cardRow}><ActBreakdownCards domains={metrics.byDomain ?? []} /></section>}
      {!isAct && (rwDomains.length > 0 || mathDomains.length > 0) && (
        <section className={s.cardRow}>
          {rwDomains.length > 0 && (
            <SkillBreakdownCard
              title="Reading & Writing"
              tone="rw"
              domains={rwDomains}
            />
          )}
          {mathDomains.length > 0 && (
            <SkillBreakdownCard
              title="Math"
              tone="math"
              domains={mathDomains}
            />
          )}
        </section>
      )}

      {/* ---------- By score band ----------
           Tile color encodes question difficulty (the score band
           itself), not accuracy: 1–3 green (easy), 4–5 yellow
           (medium), 6–7 red (hard), with within-group shading so
           Band 1 vs 2 vs 3 reads as different shades of green. */}
      {metrics.byScoreBand.length > 0 && (
        <section className={s.card}>
          <div className={s.cardHead}>
            <h2 className={s.h2}><IconTile icon={ScoreIcon} palette="violet" size="md" />By score band</h2>
          </div>
          <div className={s.diffRow}>
            {metrics.byScoreBand
              .filter((d) => d.scoreBand)
              .map((d) => {
                const pct =
                  d.total > 0 ? Math.round((d.correct / d.total) * 100) : null;
                return (
                  <div key={d.scoreBand} className={`${s.diffTile} sw-band-${d.scoreBand}`}>
                    <div className={s.diffLabel}>
                      Band {d.scoreBand}
                    </div>
                    <div className={s.diffValue}>
                      {d.correct} / {d.total}
                    </div>
                    {pct != null && (
                      <div className={s.diffPct}>
                        {pct}%
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        </section>
      )}

      {/* ---------- Pacing ----------
           The hero tile above gives total + median; this is where
           the per-question detail lives. Two reads of the same
           timing.entries: the band shows the whole session's shape
           (segment width ∝ time, colored by result), the list
           names the specific time sinks. Both jump the review to
           the question when clicked.

           Hidden entirely when nothing was measured — sessions
           from before per-question timing shipped would otherwise
           render an all-zero band, which reads as "the student
           spent no time" rather than "we didn't record it". */}
      {timing && timing.measuredCount > 0 && (
        <section className={s.card}>
          <div className={s.cardHead}>
            <div className={s.cardHeadMain}>
              <h2 className={s.h2}><IconTile icon={TimeSpentIcon} palette="gold" size="md" />Pacing</h2>
              <p className={s.cardHint}>
                One segment per question, sized by the time spent on
                it and colored by the result. Hover for the
                question, click to open it below.
              </p>
            </div>
          </div>

          <ReviewTimingBand
            timing={timing}
            items={items}
            hoverPosition={hoverPosition}
            setHoverPosition={setHoverPosition}
            onSelect={setSelectedPosition}
          />

          {timing.slowest?.length > 0 && (
            <div className={s.slowestBlock}>
              <div className={s.slowestLabel}>Longest questions</div>
              <ol className={s.slowestList}>
                {timing.slowest.map((e) => (
                  <li key={e.position}>
                    <button
                      type="button"
                      className={s.slowestRow}
                      onClick={() => setSelectedPosition(e.position)}
                    >
                      <span className={s.slowestNum}>Q{e.position + 1}</span>
                      <span className={s.slowestSkill}>
                        {e.skillName ?? e.domainName ?? 'Question'}
                      </span>
                      <span className={statusClass(e.status)}>
                        {e.status}
                      </span>
                      <span className={s.slowestTime}>
                        {formatDuration(e.timeSpentMs)}
                        {/* Ratio against the session's own median —
                            "3m" only means something next to what
                            this student's typical question cost. */}
                        {medianMs > 0 && (
                          <span className={s.slowestRel}>
                            {' '}
                            {(e.timeSpentMs / medianMs).toFixed(1)}× median
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </section>
      )}

      </>}

      {/* ---------- Question map ---------- */}
      {/* Per-question review: map on the left, detail on the right
          on wide screens; stacks on narrow. The map sticks to the
          top of the viewport so it stays reachable as the student
          scrolls through long rationales. */}
      <div className={s.reviewLayout}>
        <section className={`${s.card} ${s.reviewMapCard}`}>
          <div className={s.cardHead}>
            <div className={s.cardHeadMain}>
              <h2 className={s.h2}><IconTile icon={QuestionBankIcon} palette="navy" size="md" />{questionPreview ? 'Questions' : 'Per-question review'}</h2>
              <p className={s.cardHint}>
                Every question, color-coded by difficulty with a
                corner mark for status. Click any cell to open the
                detail; revealed answers stay marked with a dot so
                the tutor can track progress through the review.
              </p>
            </div>
          </div>

          <QuestionMapGrid
            groups={groups}
            selectedId={selected?.position}
            onSelect={setSelectedPosition}
            revealed={revealed}
          />
        </section>

        {/* ---------- Selected-question detail ---------- */}
      {selected && (
        <section className={s.questionCard}>
          <div className={s.questionHeader}>
            <div className={s.questionHeaderLeft}>
              <span className={s.questionNum}>
                Question {selected.position + 1}
              </span>
              {selected.externalId && (
                <span className={s.questionCode}>{selected.externalId}</span>
              )}
              <span className={s.questionMeta}>
                {selected.taxonomy?.domain_name && (
                  <>{selected.taxonomy.domain_name}</>
                )}
                {selected.taxonomy?.skill_name && (
                  <> · {selected.taxonomy.skill_name}</>
                )}
                {selected.taxonomy?.score_band != null && (
                  <> · Band {selected.taxonomy.score_band}</>
                )}
                {/* Guard on > 0, not != null: formatDuration(0)
                    returns '', which used to leave a dangling
                    separator on rows with a zero-time attempt. */}
                {(selected.studentAnswer?.timeSpentMs ?? 0) > 0 && (
                  <>
                    {' · '}
                    {formatDuration(selected.studentAnswer.timeSpentMs)} on
                    this question
                  </>
                )}
                {selected.studentAnswer?.submittedAt && (
                  <> · Answered {formatReportTimestamp(selected.studentAnswer.submittedAt)}</>
                )}
              </span>
            </div>
            <div className={s.questionHeaderRight}>
              {/* Desmos saved state goes first so the lightbulb is
                  the leftmost affordance on every math-question
                  row — distinct visual weight from the ref + calc
                  toggles to its right. */}
              {!selected.missing
                && MATH_DOMAIN_CODES_FOR_CALC.has(selected.taxonomy?.domain_code ?? '')
                && (desmosCanSave || selected.desmosSavedState != null) && (
                <DesmosSavedStateButton
                  key={`desmos-${selected.questionId}`}
                  questionId={selected.questionId}
                  initialSavedState={selected.desmosSavedState ?? null}
                  canSave={desmosCanSave}
                  calcRef={calcRef}
                />
              )}
              {/* Reference sheet + floating calculator — math only. */}
              {!isAct && !selected.missing && MATH_DOMAIN_CODES_FOR_CALC.has(selected.taxonomy?.domain_code ?? '') && (
                <ReferenceSheetButton
                  open={refOpen}
                  onOpenChange={setRefOpen}
                />
              )}
              {!selected.missing && MATH_DOMAIN_CODES_FOR_CALC.has(selected.taxonomy?.domain_code ?? '') && (
                <FloatingCalculator
                  storageKey={`desmos:report:${sessionMeta.sessionId}`}
                  onCalcReady={(c) => { calcRef.current = c; }}
                />
              )}
              {questionNotesCanView && !selected.missing && (
                <QuestionNotes
                  key={`notes-${selected.questionId}`}
                  questionId={selected.questionId}
                  initialNotes={selected.questionNotes ?? []}
                  isAdmin={questionNotesIsAdmin}
                  currentUserId={currentUserId}
                  canView={questionNotesCanView}
                />
              )}
              <FlashcardsButton />
              {!selected.missing && (
                <ErrorLogButton
                  key={`elog-${selected.questionId}`}
                  questionId={selected.questionId}
                  initialNote={selected.errorNote ?? null}
                />
              )}
              {canViewStats && !selected.missing && (
                <QuestionStatsButton
                  key={`stats-${selected.questionId}`}
                  questionId={selected.questionId}
                  canView
                />
              )}
              {canFlagBroken && !selected.missing && (
                <BrokenButton
                  key={`broken-${selected.questionId}`}
                  questionId={selected.questionId}
                  canEdit
                  lazy
                />
              )}
            </div>
          </div>

          {selected.missing ? (
            <p className={s.missingNote}>
              This question is no longer available in the question bank.
            </p>
          ) : (
            <QuestionRenderer
              key={`assignment-${selected.position}-${isRevealed ? 'r' : 'q'}`}
              mode="review"
              layout={selected.layout ?? 'single'}
              question={selected}
              selectedOptionId={selected.studentAnswer?.selectedOptionId ?? null}
              responseText={selected.studentAnswer?.responseText ?? ''}
              result={isRevealed ? {
                isCorrect: selected.studentAnswer?.isCorrect ?? null,
                correctOptionId: selected.reveal.correctOptionId,
                correctAnswerDisplay: selected.reveal.correctAnswerDisplay,
                rationaleHtml: selected.reveal.rationaleHtml,
              } : null}
              controlsNode={
                (conceptTagsCanTag && conceptTagsCatalog) ||
                (techniquesCanTag && techniqueCatalog) ? (
                  <div className={s.tutorTools}>
                    {conceptTagsCanTag && conceptTagsCatalog && (
                      <ConceptTags
                        key={`tags-${selected.questionId}`}
                        questionId={selected.questionId}
                        initialTags={conceptTagsCatalog}
                        initialQuestionTagIds={selected.conceptTagIds ?? []}
                        canTag={conceptTagsCanTag}
                        canDelete={conceptTagsCanDelete}
                      />
                    )}
                    {techniquesCanTag && techniqueCatalog && !selected.missing && (
                      <QuestionTechniqueTags
                        key={`techniques-${selected.questionId}`}
                        questionId={selected.questionId}
                        skillCode={selected.taxonomy?.skill_code ?? null}
                        techniques={techniqueCatalog}
                        initialTechniqueIds={selected.techniqueIds ?? []}
                        canTag={techniquesCanTag}
                      />
                    )}
                  </div>
                ) : null
              }
            />
          )}
          {!isRevealed && !selected.missing && (
            <div className="sw-reveal-row">
              <button
                type="button"
                className={s.revealBtn}
                onClick={() => reveal(selected.position)}
              >
                Reveal answer &amp; rationale
              </button>
            </div>
          )}

          {!selected.missing && (selected.additionalAttempts?.length ?? 0) > 0 && (
            <AdditionalAttempts
              attempts={selected.additionalAttempts}
              options={selected.options ?? []}
            />
          )}
        </section>
      )}
      </div>

      {/* ---------- Presenter mode (§4.2) ---------- */}
      {presenting && selected && (
        <PresenterMode
          title={assignment ? assignment.title : 'Session review'}
          subtitle={studentName}
          groups={groups}
          positions={items.map((it) => it.position)}
          selectedPosition={selected.position}
          onSelect={setSelectedPosition}
          revealed={revealed}
          onReveal={reveal}
          onRevealAll={revealAll}
          onExit={() => setPresenting(false)}
          submittedAt={selected.studentAnswer?.submittedAt ?? null}
          timeSpentMs={selected.studentAnswer?.timeSpentMs ?? null}
          timestampLabel="Answered"
          taxonomy={selected.missing ? null : {
            domainName: selected.taxonomy?.domain_name ?? null,
            skillName: selected.taxonomy?.skill_name ?? null,
            scoreBand: selected.taxonomy?.score_band ?? null,
          }}
          desmosEligible={!selected.missing
            && MATH_DOMAIN_CODES_FOR_CALC.has(selected.taxonomy?.domain_code ?? '')}
          desmosKey={selected.questionId}
          tagsNode={
            !selected.missing && conceptTagsCanTag && conceptTagsCatalog ? (
              <ConceptTags
                key={`present-tags-${selected.questionId}`}
                questionId={selected.questionId}
                initialTags={conceptTagsCatalog}
                initialQuestionTagIds={selected.conceptTagIds ?? []}
                canTag={conceptTagsCanTag}
                canDelete={conceptTagsCanDelete}
              />
            ) : null
          }
        >
          {selected.missing ? (
            <p className={s.missingNote}>
              This question is no longer available in the question bank.
            </p>
          ) : (
            <QuestionRenderer
              key={`present-${selected.position}-${isRevealed ? 'r' : 'q'}`}
              frameless
              mode="review"
              layout={selected.layout ?? 'single'}
              question={selected}
              selectedOptionId={selected.studentAnswer?.selectedOptionId ?? null}
              responseText={selected.studentAnswer?.responseText ?? ''}
              result={isRevealed ? {
                isCorrect: selected.studentAnswer?.isCorrect ?? null,
                correctOptionId: selected.reveal.correctOptionId,
                correctAnswerDisplay: selected.reveal.correctAnswerDisplay,
                rationaleHtml: selected.reveal.rationaleHtml,
              } : null}
            />
          )}
        </PresenterMode>
      )}
    </main>
  );
}

// ──────────────────────────────────────────────────────────────

// Status chip on a "longest questions" row. Slow-and-wrong is the
// row a tutor acts on, so the three states stay visually distinct
// rather than sharing one neutral pill.
function statusClass(status) {
  if (status === 'correct') return `${s.slowestStatus} ${s.slowestCorrect}`;
  if (status === 'incorrect') return `${s.slowestStatus} ${s.slowestWrong}`;
  return `${s.slowestStatus} ${s.slowestMissing}`;
}

function buildWeakSkills(metrics) {
  const out = [];
  for (const d of metrics.byDomain ?? []) {
    for (const sk of d.skills ?? []) {
      const wrong = sk.total - sk.correct;
      if (wrong > 0) out.push({ name: sk.name, wrong, total: sk.total });
    }
  }
  out.sort((a, b) => b.wrong - a.wrong || b.total - a.total);
  return out.slice(0, 6);
}

// Bucket thresholds match SkillBreakdownCard's segmented bars:
// ≥75 good, ≥50 ok, <50 bad. Earlier this used a stricter ≥80
// for "good" which made 75% read amber on the score-band tile
// while the same skill read green on the bar above — visually
// inconsistent. Aligned here so a tutor sees one signal across
// the report.
function accuracyTone(pct) {
  if (pct == null) return 'neutral';
  if (pct >= 75) return 'good';
  if (pct >= 50) return 'ok';
  return 'bad';
}

function accuracyBand(pct) {
  if (pct == null) return '—';
  if (pct >= 90) return 'Mastery';
  if (pct >= 80) return 'Strong';
  if (pct >= 60) return 'Working';
  if (pct >= 40) return 'Needs review';
  return 'Struggling';
}

function splitDomainsBySubject(byDomain) {
  // metrics.byDomain shape: [{ name, code, correct, total, skills:
  // [{ name, correct, total }] }]. DomainBreakdownCard expects
  // the same shape (one less field — domains there are flat).
  // Skills get sorted weakest-first within each domain so the
  // review-lesson plan reads top-to-bottom.
  const rwDomains = [];
  const mathDomains = [];
  for (const d of byDomain) {
    const subj = subjectFromDomainCode(d.code);
    const skills = (d.skills ?? [])
      .map((sk) => ({
        name: sk.name,
        correct: sk.correct ?? 0,
        total: sk.total ?? 0,
      }))
      .sort((a, b) => skillRank(a) - skillRank(b));
    const entry = {
      name: d.name,
      correct: d.correct ?? 0,
      total: d.total ?? 0,
      skills,
    };
    if (subj === 'MATH') {
      mathDomains.push(entry);
    } else {
      rwDomains.push(entry);
    }
  }
  return { rwDomains, mathDomains };
}

function skillRank(sk) {
  if (sk.total <= 0) return Number.POSITIVE_INFINITY;
  return sk.correct / sk.total;
}

function AdditionalAttempts({ attempts, options }) {
  // Map of option id (the MCQ label, or option.id for ACT) → label
  // so we can render "Selected B" rather than the raw uuid for ACT.
  const labelById = new Map();
  for (const opt of options ?? []) {
    if (opt?.id != null) labelById.set(opt.id, opt.label ?? opt.id);
  }
  return (
    <div className={s.attemptsPanel}>
      <div className={s.attemptsLabel}>
        Additional attempts ({attempts.length})
      </div>
      <ol className={s.attemptsList}>
        {attempts.map((a, idx) => {
          const ordinal = ordinalLabel(idx + 2);
          const choice = a.responseText
            ? a.responseText
            : a.selectedOptionId != null
              ? (labelById.get(a.selectedOptionId) ?? a.selectedOptionId)
              : null;
          return (
            <li key={`${a.submittedAt}-${idx}`} className={s.attemptsRow}>
              <span className={s.attemptOrdinal}>{ordinal} attempt</span>
              <span
                className={
                  a.isCorrect ? s.attemptCorrect : s.attemptWrong
                }
              >
                {a.isCorrect ? 'Correct' : 'Incorrect'}
              </span>
              {choice != null && (
                <span className={s.attemptChoice}>
                  Answered <strong>{choice}</strong>
                </span>
              )}
              <span className={s.attemptTime}>
                {formatAttemptTimestamp(a.submittedAt)}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function ordinalLabel(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
}

function formatAttemptTimestamp(iso) {
  return formatReportTimestamp(iso);
}

function formatSessionDate(iso) {
  return formatDate(iso, {
    timeZone: REPORT_TIME_ZONE,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }) || 'Practice session';
}
