import 'server-only';
import { requireServiceRole, type AuthProfile } from '@/lib/api/auth';
import type { Tables } from '@/lib/types/database';
import { resolveLessonEditions } from './editions.mjs';

type EditionInput = {
  lesson: Pick<Tables<'lessons'>, 'id' | 'title' | 'status' | 'visibility'>;
  blocks: Pick<Tables<'lesson_blocks'>, 'id' | 'lesson_id' | 'sort_order' | 'block_type' | 'content'>[];
  progressRows: (Pick<Tables<'lesson_progress'>,
    'lesson_id' | 'student_id' | 'started_at' | 'completed_at' | 'completed_blocks' | 'check_answers'> | null)[];
  profile: AuthProfile;
};

// Call only with lesson, blocks and progress returned by successful reads
// through the caller's RLS client. No service-role student data access.
export function loadLessonEditions(input: EditionInput) {
  return resolveLessonEditions(input, async (lessonId: string, since: string) => {
    const { service } = await requireServiceRole(
      'lesson: resolve prior published blocks for authorized progress after a full replacement',
      { allowedRoles: ['student', 'teacher', 'manager', 'admin'] },
    );
    const { data, error } = await service.from('lesson_publication_history')
      .select('created_at, lesson:snapshot->lesson, blocks:snapshot->blocks')
      .eq('lesson_id', lessonId)
      .gt('created_at', since)
      .order('created_at', { ascending: false });
    if (error) throw new Error('Unable to load previous lesson version.');
    return data;
  });
}
