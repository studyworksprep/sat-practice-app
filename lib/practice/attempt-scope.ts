// Keep the REST predicate and the batched in-memory predicate in sync.
// The caller also filters user, question and creation time. Old rows without
// a session link are eligible only under the original attribution rules.
export type AttemptIdentity = {
  practice_session_id?: string | null;
  context_type?: string | null;
  context_id?: string | null;
  source?: string | null;
};

export function matchesSessionAttempt(
  a: AttemptIdentity, sessionId: string, bank: 'sat' | 'act',
  assignmentId?: string | null, simulated = false,
) {
  if (bank === 'act' && simulated) return a.source === 'test_sim:' + sessionId;
  if (a.practice_session_id != null) return a.practice_session_id === sessionId;
  if (bank === 'act') {
    return a.context_type == null && a.context_id == null && !a.source?.startsWith('test_sim:');
  }
  if (assignmentId) return a.context_type === 'assignment' && a.context_id === assignmentId;
  if (a.context_type == null && a.context_id == null) return true;
  return a.context_id === sessionId && ['practice', 'review', 'training'].includes(a.context_type ?? '');
}

export function sessionAttemptFilter(
  sessionId: string, bank: 'sat' | 'act', assignmentId?: string | null, simulated = false,
): string {
  // Only persisted IDs may enter the raw PostgREST expression.
  if (!/^[\w-]+$/.test(sessionId) || (assignmentId && !/^[\w-]+$/.test(assignmentId))) {
    throw new Error('Invalid attempt scope');
  }
  if (bank === 'act' && simulated) return 'source.eq.test_sim:' + sessionId;
  const legacy = bank === 'act'
    ? 'context_type.is.null,context_id.is.null,source.not.like.test_sim:*'
    : assignmentId
      ? `context_type.eq.assignment,context_id.eq.${assignmentId}`
      : `or(and(context_type.in.(practice,review,training),context_id.eq.${sessionId}),and(context_type.is.null,context_id.is.null))`;
  return `practice_session_id.eq.${sessionId},and(practice_session_id.is.null,${legacy})`;
}
