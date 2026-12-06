import { actTestAssignmentTitle, defaultActFormName } from '@/lib/practice/act-form-names';

/** An assignment's display title: the tutor's own, or the name of the
 *  lesson / practice test it points at. */
export function assignmentTitle(a: {
  assignment_type: string;
  title: string | null;
  act_source_test?: string | null;
  lesson?: { title: string | null } | null;
  practice_test?: { name: string | null } | null;
}): string {
  if (a.assignment_type === 'practice_test' && a.act_source_test) {
    return actTestAssignmentTitle(a.act_source_test, a.title);
  }
  return a.title
    ?? (a.assignment_type === 'lesson' ? a.lesson?.title : null)
    ?? (a.assignment_type === 'practice_test' ? a.practice_test?.name : null)
    ?? (a.assignment_type === 'practice_test' && a.act_source_test
      ? defaultActFormName(a.act_source_test)
      : null)
    ?? 'Assignment';
}
