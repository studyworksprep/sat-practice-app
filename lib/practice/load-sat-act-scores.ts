// Loads every SAT and ACT score a student has, normalized for the SAT vs
// ACT card (./SatActComparisonCard.tsx, rules in ./sat-act-comparison.ts)
// and the Performance Overview's score progress card
// (./ScoreProgressCard.tsx, rules in ./score-progress.ts).
// Four sources, read on the caller's RLS-scoped client — a student sees
// their own rows, a tutor only their students' (can_view). Self-reported
// official rows (the student entered them) count like any other; the
// tutor's card marks them:
//   official  sat_official_scores (SAT rows; PSAT is a different scale)
//             act_official_scores
//   practice  completed practice_test_attempts_v2 (a Math-only or
//             Reading-and-Writing-only test feeds only its section)
//             completed act_practice_test_attempts (a test that ran only
//             some sections has no composite and feeds only its sections)

import type { TypedSupabaseClient } from '@/lib/supabase/server';
import { loadActFormNamer } from './act-form-names';
import { isSelfReported, parseTestType } from './official-tests';
import { reportDay } from './report-dates';
import type { ScoreRecord } from './sat-act-comparison';

/** Plenty for a timeline; a student with more has long since decided. */
const PRACTICE_LIMIT = 60;

export async function loadSatActScores(supabase: TypedSupabaseClient, studentId: string): Promise<ScoreRecord[]> {
  const [{ data: satOfficial }, { data: actOfficial }, { data: satPractice }, { data: actPractice }, actFormName] =
    await Promise.all([
      supabase.from('sat_official_scores')
        .select('id, student_id, created_by, test_date, test_type, rw_score, math_score, composite_score')
        .eq('student_id', studentId),
      supabase.from('act_official_scores')
        .select('id, student_id, created_by, test_date, english_score, math_score, reading_score, science_score, composite_score')
        .eq('student_id', studentId),
      supabase.from('practice_test_attempts_v2')
        .select('id, started_at, finished_at, composite_score, rw_scaled, math_scaled, sections_only, practice_test:practice_tests_v2(name)')
        .eq('user_id', studentId)
        .eq('status', 'completed')
        .order('finished_at', { ascending: false })
        .limit(PRACTICE_LIMIT),
      supabase.from('act_practice_test_attempts')
        .select('id, source_test, started_at, finished_at, english_scaled, math_scaled, reading_scaled, science_scaled, composite_score')
        .eq('user_id', studentId)
        .eq('status', 'completed')
        .order('finished_at', { ascending: false })
        .limit(PRACTICE_LIMIT),
      loadActFormNamer(supabase),
    ]);

  const records: ScoreRecord[] = [];

  for (const r of satOfficial ?? []) {
    if (parseTestType(r.test_type) !== 'SAT') continue;
    records.push({
      id: r.id, test: 'sat', kind: 'official', date: String(r.test_date).slice(0, 10), label: 'Official SAT',
      selfReported: isSelfReported(r),
      total: r.composite_score, math: r.math_score, rw: r.rw_score,
    });
  }

  for (const r of actOfficial ?? []) {
    records.push({
      id: r.id, test: 'act', kind: 'official', date: String(r.test_date).slice(0, 10), label: 'Official ACT',
      selfReported: isSelfReported(r),
      total: r.composite_score, math: r.math_score, rw: r.english_score + r.reading_score,
      rwParts: { english: r.english_score, reading: r.reading_score },
      actSections: { english: r.english_score, reading: r.reading_score, science: r.science_score },
    });
  }

  for (const r of satPractice ?? []) {
    const when = r.finished_at ?? r.started_at;
    if (!when) continue;
    const only = r.sections_only;
    records.push({
      id: r.id, test: 'sat', kind: 'practice', date: reportDay(when), practiceAt: when,
      label: (r.practice_test as { name?: string | null } | null)?.name ?? 'SAT practice test',
      total: only ? null : r.composite_score,
      math: only === 'RW' ? null : r.math_scaled,
      rw: only === 'MATH' ? null : r.rw_scaled,
    });
  }

  for (const r of actPractice ?? []) {
    const when = r.finished_at ?? r.started_at;
    if (!when) continue;
    const both = typeof r.english_scaled === 'number' && typeof r.reading_scaled === 'number';
    records.push({
      id: r.id, test: 'act', kind: 'practice', date: reportDay(when), practiceAt: when, label: actFormName(r.source_test),
      total: r.composite_score, math: r.math_scaled,
      rw: both ? (r.english_scaled as number) + (r.reading_scaled as number) : null,
      rwParts: both ? { english: r.english_scaled as number, reading: r.reading_scaled as number } : null,
      actSections: { english: r.english_scaled, reading: r.reading_scaled, science: r.science_scaled },
    });
  }

  return records;
}
