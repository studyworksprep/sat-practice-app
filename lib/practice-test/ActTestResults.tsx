// ACT practice-test results view. Server Component shared by the
// student and tutor routes — the loaders (load-act-test-results.ts,
// load-act-report-insights.ts) do the reads; this renders the
// composite + per-section tiles, each section's insights (score
// history, next points, time, question strip, difficulty, questions
// to review), the category breakdown, and links to the
// question-by-question review of each section.
//
// The composite follows the form's format: all four sections on the
// classic ACT, English/Math/Reading on the enhanced ACT (Science is
// reported separately). Forms that lack a section or a conversion
// table show why the composite is blank.

import type { ReactNode } from 'react';
import Link from 'next/link';
import { LocalDate } from '@/lib/ui/LocalDate';
import { ActScoreSummary } from './ActScoreSummary';
import { ActSectionInsights, Sparkline } from './ActSectionInsights';
import { nextScoreSteps, scoreTrend } from './act-report-insights';
import type { ActReportInsightsData } from './load-act-report-insights';
import { ActBreakdownCards } from '@/lib/practice/ActBreakdownCards';
import { sectionLabel } from '@/lib/practice/act-taxonomy';
import { actFormName } from '@/lib/practice/act-form-names';
import {
  ACT_FORMAT_LABELS,
  compositeDescription,
  compositeSectionsFor,
} from '@/lib/practice/act-test-plan';
import type { ActSectionRow, ActTestResultsAttempt } from './load-act-test-results';
import s from './ActResults.module.css';
import { findActSectionReviewLink } from './act-review-navigation';

export interface ReviewLink {
  label: string;
  href: string;
  section?: string;
}

function sectionReviewHref(href: string, section: string) {
  if (href.startsWith('/practice/test/act/')) return href;
  const [path, query] = href.split('?');
  const params = new URLSearchParams(query);
  params.set('section', section);
  return `${path}?${params}`;
}

/** The section review opened at one question (1-based). */
function withQuestion(href: string, position: number) {
  const [path, query] = href.split('?');
  const params = new URLSearchParams(query);
  params.set('q', String(position));
  return `${path}?${params}`;
}

interface ActTestResultsProps {
  attempt: ActTestResultsAttempt;
  sectionRows: ActSectionRow[];
  /** One "open review" link per section session (student:
   *  /practice/test/act/attempt/<id>/review/<section>; tutor: /tutor/sessions/<sid>). Empty
   *  hides the review card's links. */
  reviewLinks: ReviewLink[];
  /** Optional breadcrumb target + label. */
  backHref?: string | null;
  backLabel?: string;
  /** Optional line under the title (e.g. the student's name on the
   *  tutor route). */
  viewerNote?: string | null;
  /** Optional control under the title line; the tutor route puts the
   *  Reviewed checkbox here (lib/tutor/ReviewedCheckbox). */
  headerExtra?: ReactNode;
  /** Score history + conversion rows (load-act-report-insights.ts).
   *  Without them the history and next-point tiles say so. */
  insights?: ActReportInsightsData | null;
}

export function ActTestResults({
  attempt,
  sectionRows,
  reviewLinks,
  backHref = null,
  backLabel = '← Back',
  viewerNote = null,
  headerExtra = null,
  insights = null,
}: ActTestResultsProps) {
  const needed = compositeSectionsFor(attempt.format);
  const present = new Set(sectionRows.map((r) => r.section));
  const missingSections = needed.filter((sec) => !present.has(sec));
  const pendingSections = needed.filter(
    (sec) => present.has(sec) && sectionRows.find((r) => r.section === sec)?.scaled == null,
  );
  const reviewHrefs: Record<string, string> = Object.fromEntries(sectionRows.flatMap((row) => {
    const link = findActSectionReviewLink(reviewLinks, row.section, row.sessionId);
    return link ? [[row.section, sectionReviewHref(link.href, row.section)]] : [];
  }));
  const compositeTrend = insights && attempt.compositeScore != null
    ? scoreTrend(insights.history, 'composite', attempt.id)
    : null;

  return (
    <main className={s.container}>
      <header className={s.header}>
        {backHref && (
          <Link href={backHref} className={s.reviewLink}>{backLabel}</Link>
        )}
        <div className={s.eyebrow}>ACT score report</div>
        <h1 className={s.h1}>{actFormName(attempt.sourceTest, attempt.formName)}</h1>
        <p className={s.sub}>
          {ACT_FORMAT_LABELS[attempt.format]}
          {' · '}Finished <LocalDate iso={attempt.finishedAt} />
          {attempt.untimed ? ' · Untimed' : attempt.timeMultiplier > 1 ? ` · ${attempt.timeMultiplier}× time` : ''}
          {viewerNote ? ` · ${viewerNote}` : ''}
        </p>
        {headerExtra && <div className={s.headerExtra}>{headerExtra}</div>}
      </header>

      <ActScoreSummary
        sectionRows={sectionRows}
        compositeScore={attempt.compositeScore}
        scoreDescription={Number.isFinite(attempt.compositeScore) ? compositeDescription(attempt.format)
          : missingSections.length ? 'Composite requires ' + missingSections.map(sectionLabel).join(', ') + '.'
          : 'Composite pending scaled scores for ' + pendingSections.map(sectionLabel).join(', ') + '.'}
        sectionReviewHrefs={reviewHrefs}
      />

      {compositeTrend && compositeTrend.points.length >= 2 && (
        <section className={s.card} aria-label="Composite history">
          <div className={s.compositeTrend}>
            <div>
              <div className={s.h2}>Composite history</div>
              <p className={s.reviewBody}>
                {compositeTrend.delta != null && compositeTrend.previous
                  ? `${compositeTrend.delta > 0 ? '+' : ''}${compositeTrend.delta} since ${compositeTrend.previous.formName} (${compositeTrend.previous.score}). `
                  : ''}
                {compositeTrend.isBest
                  ? `Best of ${compositeTrend.points.length} composites.`
                  : `Best so far: ${compositeTrend.best}.`}
              </p>
            </div>
            <Sparkline trend={compositeTrend} />
          </div>
        </section>
      )}

      {sectionRows.map((row) => {
        const base = reviewHrefs[row.section];
        return (
          <ActSectionInsights
            key={row.section}
            row={row}
            showHeading={sectionRows.length > 1}
            trend={insights ? scoreTrend(insights.history, row.section, attempt.id) : null}
            steps={insights ? nextScoreSteps(insights.conversion[row.section] ?? [], row.raw.correct, row.scaled) : null}
            questionHref={base ? (position) => withQuestion(base, position) : null}
          />
        );
      })}

      <section aria-label="Performance by ACT category" className={s.breakdownGrid}>
        <ActBreakdownCards domains={sectionRows.map((row) => ({
          code: row.section, name: row.label, correct: row.raw.correct,
          total: row.raw.total, categories: row.categories, modeling: row.modeling,
        }))} />
      </section>

      <section className={s.card}>
        <div className={s.h2}>Review your answers</div>
        <p className={s.reviewBody}>
          Open a section to go through every question with your answer, the
          correct answer, flagged questions, and your time. Explanations
          appear where they have been written.
        </p>
        {reviewLinks.length > 0 && (
          <ul className={s.reviewList}>
            {reviewLinks.map((l) => (
              <li key={l.href}>
                <Link className={s.reviewLink} href={l.href}>
                  {l.label} →
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
