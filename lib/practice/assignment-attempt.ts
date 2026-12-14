import { isUuid } from '../act-as/core.ts';
import type { AttemptIdentity } from './attempt-scope.ts';

/** Match within an already scoped student, question and date window.
 * An assignment can span several sessions. A tagged practice or test
 * response must never fall back to the old ACT time-window rule. */
export function belongsToAssignment(
  attempt: AttemptIdentity,
  assignmentId: string,
  isAct: boolean,
  simulatedSessionId?: string | null,
): boolean {
  const linked = attempt.context_type === 'assignment' && attempt.context_id === assignmentId;
  if (simulatedSessionId) {
    return isAct ? attempt.source === 'test_sim:' + simulatedSessionId
      : linked && attempt.source === 'test_sim';
  }
  if (attempt.source === 'test_sim' || attempt.source?.startsWith('test_sim:')) return false;
  return linked || (isAct && attempt.practice_session_id == null
    && attempt.context_type == null && attempt.context_id == null);
}

/** Reduce the ACT rows pulled for a single assignment. The caller still
 * distinguishes simulator sessions with belongsToAssignment. */
export function actAssignmentFilter(assignmentId: string): string {
  if (!isUuid(assignmentId)) throw new Error('Invalid assignment ID');
  return `and(context_type.eq.assignment,context_id.eq.${assignmentId}),`
    + 'and(practice_session_id.is.null,context_type.is.null,context_id.is.null)';
}
