// Approval is a permanent review decision. Only the most recent release
// of a shared, published lesson can be offered to new learners.
export type RevisionRef = {
  id: string;
  state: string;
  owner_id: string | null;
  base_lesson_id: string | null;
  published_lesson_id: string | null;
  reviewed_at: string | null;
  updated_at: string;
};

type Release = {
  id: string;
  updated_at: string | null;
  history: { revision_id: string | null; created_at: string }[];
};

export type Publication = {
  label: 'Published' | 'Retired' | 'Approved';
  liveId: string | null;
};

export function revisionLessonId(row: RevisionRef) {
  // Earlier bulk releases recorded only the base ID and a history entry.
  return row.published_lesson_id ?? row.base_lesson_id;
}

export function publicationFor(row: RevisionRef, sharedLessons: Map<string, Release>): Publication {
  const id = revisionLessonId(row);
  const unknown: Publication = { label: 'Approved', liveId: null };
  if (!id || row.state !== 'approved') return unknown;
  const live = sharedLessons.get(id);
  if (!live) return { label: 'Retired', liveId: null };
  const latest = live.history[0];
  if (latest?.revision_id === row.id) return { label: 'Published', liveId: id };
  // A new lesson has no previous version to snapshot. Its first release
  // stamps the lesson and review in the same transaction.
  if (!latest && row.published_lesson_id && row.reviewed_at && row.reviewed_at === live.updated_at) {
    return { label: 'Published', liveId: id };
  }
  // A metadata edit alone is not evidence of a replacement.
  const superseded = latest && Date.parse(latest.created_at) > Date.parse(row.reviewed_at ?? row.updated_at);
  return { label: superseded ? 'Retired' : 'Approved', liveId: id };
}

export function isActiveRevision(state: string) {
  return state === 'draft' || state === 'submitted' || state === 'changes_requested';
}
