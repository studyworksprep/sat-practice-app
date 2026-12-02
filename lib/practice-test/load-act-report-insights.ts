// Reads behind the ACT score report's per-section insights: the
// student's other completed ACT practice tests (score trend) and this
// form's raw→scaled conversion rows (next-point targets). Kept apart
// from loadActTestResults because the section review pages share that
// loader and need neither.
//
// Access is RLS: act_practice_test_attempts.select is can_view(user_id)
// (the student and their tutors); act_score_conversion and act_forms
// are readable by every signed-in user.

import { ACT_SECTIONS, type ActSection } from '@/lib/practice/act-taxonomy';
import { isUntimedPlan } from '@/lib/practice/act-test-plan';
import { loadActFormNamer } from '@/lib/practice/act-form-names';
import type { ActConversionRow, ActHistoryAttempt } from './act-report-insights';
import type { ActTestResultsAttempt } from './load-act-test-results';

/** Plenty for a trend line; a student rarely has more than a dozen. */
const HISTORY_LIMIT = 100;

export interface ActReportInsightsData {
  history: ActHistoryAttempt[];
  conversion: Partial<Record<ActSection, ActConversionRow[]>>;
}

type HistoryRow = {
  id: string;
  source_test: string;
  finished_at: string | null;
  time_multiplier: number | string | null;
  sections: unknown;
  composite_score: number | null;
} & Partial<Record<`${ActSection}_scaled`, number | null>>;

export async function loadActReportInsights({
  supabase,
  attempt,
  sectionRows,
}: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  attempt: ActTestResultsAttempt;
  sectionRows: ReadonlyArray<{ section: ActSection; scaled: number | null }>;
}): Promise<ActReportInsightsData> {
  const sections = sectionRows.map((row) => row.section);
  const [{ data: historyRows }, { data: conversionRows }, nameOf] = await Promise.all([
    supabase.from('act_practice_test_attempts')
      .select('id, source_test, finished_at, time_multiplier, sections, composite_score, '
        + 'english_scaled, math_scaled, reading_scaled, science_scaled')
      .eq('user_id', attempt.userId)
      .eq('status', 'completed')
      // Newest first so the cap drops the oldest; scoreTrend re-sorts.
      .order('finished_at', { ascending: false })
      .limit(HISTORY_LIMIT),
    sections.length
      ? supabase.from('act_score_conversion')
          .select('section, raw_score, scaled_score')
          .eq('source_test', attempt.sourceTest)
          .in('section', sections)
      : Promise.resolve({ data: [] }),
    loadActFormNamer(supabase),
  ]);

  const history: ActHistoryAttempt[] = ((historyRows ?? []) as HistoryRow[]).map((row) => ({
    id: row.id,
    formName: nameOf(row.source_test),
    finishedAt: row.finished_at,
    timeMultiplier: Number(row.time_multiplier ?? 1) || 1,
    untimed: isUntimedPlan(row.sections),
    scores: {
      composite: row.composite_score,
      ...Object.fromEntries(ACT_SECTIONS.map((section) => [section, row[`${section}_scaled`] ?? null])),
    },
  }));
  // The report's own attempt is always on the trend, even past the cap.
  if (!history.some((entry) => entry.id === attempt.id)) {
    history.push({
      id: attempt.id,
      formName: attempt.formName,
      finishedAt: attempt.finishedAt,
      timeMultiplier: attempt.timeMultiplier,
      untimed: attempt.untimed,
      scores: {
        composite: attempt.compositeScore,
        ...Object.fromEntries(sectionRows.map((row) => [row.section, row.scaled])),
      },
    });
  }

  const conversion: Partial<Record<ActSection, ActConversionRow[]>> = {};
  for (const row of (conversionRows ?? []) as Array<{ section: ActSection; raw_score: number; scaled_score: number }>) {
    (conversion[row.section] ??= []).push({ raw: row.raw_score, scaled: row.scaled_score });
  }
  return { history, conversion };
}
