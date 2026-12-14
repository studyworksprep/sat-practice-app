import type { TypedSupabaseClient } from '../supabase/server';
import { loadTestProgress, type TestCopy } from '../tutor/assignment-tests.ts';

type PendingRow = Omit<TestCopy, 'studentId' | 'assignedAt' | 'completedAt'> & {
  assignment_type: string;
  lesson_id: string | null;
  created_at: string;
  student_completed_at: string | null;
};

// This is a label hint only. The detail page still checks enrollment and
// owns the launch. If a read fails, keep "Open" for that kind of work.
export async function loadResumableAssignments(
  supabase: TypedSupabaseClient, studentId: string, rows: PendingRow[],
) {
  const pending = rows.filter(row => !row.student_completed_at);
  const tests = pending.filter(row => row.assignment_type === 'practice_test')
    .map(row => ({ ...row, studentId, assignedAt: row.created_at, completedAt: null }));
  const lessons = pending.filter(row => row.assignment_type === 'lesson' && row.lesson_id);
  const lessonIds = [...new Set(lessons.map(row => row.lesson_id!))];
  const [testFor, started] = await Promise.all([
    loadTestProgress(supabase, tests).catch(() => null),
    (async () => {
      const found = new Set<string>();
      for (let i = 0; i < lessonIds.length; i += 64) {
        const { data, error } = await supabase.from('lesson_progress')
          .select('lesson_id').eq('student_id', studentId).is('completed_at', null)
          .in('lesson_id', lessonIds.slice(i, i + 64));
        if (!error) for (const row of data ?? []) found.add(row.lesson_id);
      }
      return found;
    })().catch(() => new Set<string>()),
  ]);
  const ids = new Set(tests.filter(row => testFor?.(row.id, studentId)?.started).map(row => row.id));
  for (const lesson of lessons) if (started.has(lesson.lesson_id!)) ids.add(lesson.id);
  return ids;
}
