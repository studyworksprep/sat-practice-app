// Official ACT scores (public.act_official_scores, migration
// 20261202144303): the rules shared by the tutor's student page and any
// later student self-report form. Pure functions only.
//
// A score report has English, Math and Reading on the 1-36 scale, an
// optional Science score, and a composite. On the enhanced ACT
// (national tests from September 2025) the composite is the rounded
// average of English, Math and Reading; on the classic ACT it averages
// all four. ACT rounds halves up. The database CHECK accepts either
// rule, so the composite stored is the one printed on the report.
// "Self-reported" works as for SAT scores (lib/practice/official-tests.ts):
// created_by = student_id.

export interface ActOfficialSections {
  english: number;
  math: number;
  reading: number;
  science: number | null;
}

export interface ActOfficialScoreRow {
  id: string;
  student_id: string;
  test_date: string;
  english_score: number;
  math_score: number;
  reading_score: number;
  science_score: number | null;
  composite_score: number;
  created_by: string | null;
}

/** First national test date on the enhanced ACT's composite rule. Only
 *  used to suggest a composite; either rule is accepted. */
export const ENHANCED_ACT_START = '2025-09-01';

/** Typo guard for test dates ("0202-…"). */
export const EARLIEST_ACT_DATE = '2010-01-01';

/** Composite under each rule; classic is null without Science. */
export function actCompositeOptions(s: ActOfficialSections): { enhanced: number; classic: number | null } {
  return {
    enhanced: Math.round((s.english + s.math + s.reading) / 3),
    classic: s.science == null ? null : Math.round((s.english + s.math + s.reading + s.science) / 4),
  };
}

/** The composite the report most likely shows: the classic rule for a
 *  pre-September-2025 test with Science, the enhanced rule otherwise. */
export function suggestedActComposite(s: ActOfficialSections, testDate: string | null): number {
  const { enhanced, classic } = actCompositeOptions(s);
  return classic != null && testDate != null && testDate < ENHANCED_ACT_START ? classic : enhanced;
}

/** The suggestion for a score form as it is being filled in: null
 *  until English, Math and Reading are all whole 1-36 scores. Science
 *  counts only once it is one too, and a blank date means a recent
 *  test. Used by the tutor modal and the student form. */
export function suggestedCompositeFromFields(
  fields: { english: string; math: string; reading: string; science: string },
  testDate: string | null,
): number | null {
  const english = Number(fields.english);
  const math = Number(fields.math);
  const reading = Number(fields.reading);
  if (![english, math, reading].every(isActScore)) return null;
  const science = Number(fields.science);
  return suggestedActComposite(
    { english, math, reading, science: isActScore(science) ? science : null },
    testDate || null,
  );
}

/** STEM score: the rounded average of Math and Science. */
export function actStemScore(math: number, science: number | null): number | null {
  return science == null ? null : Math.round((math + science) / 2);
}

function isActScore(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= 36;
}

/** An error message, or null when the report's numbers are consistent.
 *  Mirrors the table's CHECK constraints so a tutor sees why. */
export function validateActOfficialScore(s: ActOfficialSections & { composite: number }): string | null {
  for (const [label, n] of [['English', s.english], ['Math', s.math], ['Reading', s.reading]] as const) {
    if (!isActScore(n)) return `${label} must be a whole number from 1 to 36.`;
  }
  if (s.science != null && !isActScore(s.science)) return 'Science must be a whole number from 1 to 36, or blank.';
  if (!isActScore(s.composite)) return 'Composite must be a whole number from 1 to 36.';
  const { enhanced, classic } = actCompositeOptions(s);
  if (s.composite === enhanced || s.composite === classic) return null;
  return classic != null && classic !== enhanced
    ? `The composite should be ${enhanced} (English, Math and Reading) or ${classic} (all four sections). Check the score report.`
    : `The composite should be ${enhanced}, the rounded average of English, Math and Reading. Check the score report.`;
}

/** Parse an optional form field: '' → null, otherwise a number (NaN if
 *  it isn't one, which validation then rejects). */
export function parseOptionalScore(raw: FormDataEntryValue | null): number | null {
  if (raw == null || String(raw).trim() === '') return null;
  return Number(raw);
}

export interface ActOfficialSuperscore {
  score: number;
  parts: Array<{ section: 'english' | 'math' | 'reading'; score: number; testDate: string }>;
  /** How many sittings the best scores came from. */
  sittings: number;
}

/** ACT's superscore across official sittings: the rounded average of
 *  the best English, Math and Reading. Null with no rows. */
export function actOfficialSuperscore(rows: readonly ActOfficialScoreRow[]): ActOfficialSuperscore | null {
  if (rows.length === 0) return null;
  const parts = (['english', 'math', 'reading'] as const).map((section) => {
    let best = rows[0];
    for (const row of rows) if (row[`${section}_score`] > best[`${section}_score`]) best = row;
    return { section, score: best[`${section}_score`], testDate: best.test_date };
  });
  return {
    score: Math.round(parts.reduce((sum, part) => sum + part.score, 0) / parts.length),
    parts,
    sittings: new Set(parts.map((part) => part.testDate)).size,
  };
}
