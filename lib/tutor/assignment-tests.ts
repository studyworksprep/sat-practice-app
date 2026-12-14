// Test attempts carry no assignment id. Match only visible student copies,
// as the signed-in caller, using the same scope rules as test completion.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Tables } from '../types/database';
import { fetchAllCounted } from '../api/paginate.ts';
import { plansActAssignmentScope, satisfiesActAssignmentScope } from '../practice/act-assignment-scope.ts';

export interface TestCopy {
  id: string;
  test_type: string;
  practice_test_id: string | null;
  act_source_test: string | null;
  filter_criteria: unknown;
  studentId: string;
  assignedAt: string;
  completedAt: string | null;
}

export interface TestProgress {
  started: boolean;
  reportHref: string | null;
}

type TestAttempt =
  | Pick<Tables<'practice_test_attempts_v2'>, 'id' | 'user_id' | 'practice_test_id' | 'status' | 'finished_at'>
  | Pick<Tables<'act_practice_test_attempts'>, 'id' | 'user_id' | 'source_test' | 'status' | 'finished_at' | 'format' | 'sections'>;

const formId = (copy: TestCopy) => copy.test_type === 'act' ? copy.act_source_test : copy.practice_test_id;
const key = (id: string, student: string) => `${id}:${student}`;

/** Input is sorted by finish descending, then id, on both sides of the report link. */
export function matchTestAttempt(copy: TestCopy, attempts: readonly TestAttempt[]) {
  const scope = (copy.filter_criteria as { sections?: unknown } | null)?.sections;
  // Latest eligible finish at or before completion, never a later
  // retake or an older attempt completed before this copy existed.
  return attempts.find(a => {
    if (a.user_id !== copy.studentId) return false;
    if (copy.completedAt) {
      if (a.status !== 'completed' || !a.finished_at) return false;
      const finished = Date.parse(a.finished_at);
      if (!(finished >= Date.parse(copy.assignedAt) && finished <= Date.parse(copy.completedAt))) return false;
    } else if (a.status !== 'in_progress') return false;
    // SAT sections are an overridable launch preference. ACT sections
    // determine which assignments an attempt can actually fulfill.
    if ('practice_test_id' in a) return a.practice_test_id === copy.practice_test_id;
    if (a.source_test !== copy.act_source_test) return false;
    const covers = copy.completedAt ? satisfiesActAssignmentScope : plansActAssignmentScope;
    return covers(a.sections, a.format, scope);
  });
}

// Limit URL size for groups. A 12-card page takes one batch per test type,
// regardless of the number of assignments or repeated students.
export async function loadTestProgress(supabase: SupabaseClient<Database>, copies: TestCopy[]) {
  const byCopy = new Map<string, TestProgress>();
  await Promise.all(['sat', 'act'].map(async type => {
    const relevant = copies.filter(c => c.test_type === type && formId(c));
    for (let i = 0; i < relevant.length; i += 32) {
      const batch = relevant.slice(i, i + 32);
      const students = [...new Set(batch.map(c => c.studentId))];
      const forms = [...new Set(batch.map(c => formId(c)!))];
      const statuses = [...new Set(batch.map(c => c.completedAt ? 'completed' : 'in_progress'))];
      const order = [{ column: 'finished_at', ascending: false }, { column: 'id' }];
      const attempts = await fetchAllCounted<TestAttempt>(selectOptions => {
        const query = type === 'act'
          ? supabase.from('act_practice_test_attempts')
              .select('id, user_id, source_test, status, finished_at, format, sections', selectOptions)
              .in('source_test', forms).in('user_id', students).in('status', statuses)
          : supabase.from('practice_test_attempts_v2')
              .select('id, user_id, practice_test_id, status, finished_at', selectOptions)
              .in('practice_test_id', forms).in('user_id', students).in('status', statuses);
        if (statuses.includes('in_progress')) return query;
        const earliest = batch.reduce((a, b) => Date.parse(a.assignedAt) < Date.parse(b.assignedAt) ? a : b);
        const latest = batch.reduce((a, b) => Date.parse(a.completedAt!) > Date.parse(b.completedAt!) ? a : b);
        return query.gte('finished_at', earliest.assignedAt).lte('finished_at', latest.completedAt!);
      }, { order });

      for (const copy of batch) {
        const attempt = matchTestAttempt(copy, attempts);
        byCopy.set(key(copy.id, copy.studentId), {
          started: Boolean(attempt),
          reportHref: copy.completedAt && attempt
            ? `/tutor/students/${copy.studentId}/tests/${attempt.id}/results` : null,
        });
      }
    }
  }));
  return (id: string, studentId: string) => byCopy.get(key(id, studentId)) ?? null;
}
