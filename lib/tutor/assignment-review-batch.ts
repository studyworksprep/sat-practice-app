import type { TypedSupabaseClient } from '@/lib/supabase/server';

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** One transaction for group or bulk review, even for a selection of one.
 *  Only the individual action may explicitly mark unfinished work reviewed. */
export async function reviewAssignmentCopies(
  supabase: TypedSupabaseClient,
  ids: readonly string[],
  reviewed: boolean,
) {
  const { data, error } = await supabase.rpc('set_assignments_reviewed', {
    p_assignment_ids: [...ids],
    p_reviewed: reviewed,
  });
  if (error) throw error;
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Missing review result');
  const { count, skipped, unchanged, student_ids: students } = data;
  if (!isCount(count) || !isCount(skipped) || !isCount(unchanged)
    || !Array.isArray(students) || students.length !== count
    || !students.every((id) => typeof id === 'string')) {
    throw new Error('Invalid review result');
  }
  return {
    studentIds: new Set(students),
    summary: { count, skipped, unchanged },
  };
}
