import test from 'node:test';
import assert from 'node:assert/strict';
import { isActiveRevision, publicationFor, type RevisionRef } from './revision-history.ts';

const previous: RevisionRef = {
  id: 'prior', state: 'approved', owner_id: 'author',
  base_lesson_id: 'lesson', published_lesson_id: null,
  reviewed_at: null, updated_at: '2026-11-17T10:00:00Z',
};
const released = '2026-12-19T10:00:00Z';
const current = {
  ...previous, id: 'new', owner_id: 'other-author', published_lesson_id: 'lesson',
  reviewed_at: released, updated_at: released,
};
const live = new Map([['lesson', {
  id: 'lesson', updated_at: released, history: [{ revision_id: current.id, created_at: released }],
}]]);

test('a replacement retires prior approvals, including legacy ones without a reviewed date', () => {
  const retired = { label: 'Retired', liveId: 'lesson' };
  assert.deepEqual(publicationFor(previous, live), retired);
  assert.deepEqual(publicationFor({ ...previous, published_lesson_id: 'lesson', reviewed_at: previous.updated_at }, live), retired);
  assert.deepEqual(publicationFor(current, live), { label: 'Published', liveId: 'lesson' });
  assert.equal(previous.state, 'approved');
});

test('a release marker can identify a legacy approval despite a later metadata edit', () => {
  const edited = new Map([['lesson', {
    id: 'lesson', updated_at: released, history: [{ revision_id: previous.id, created_at: previous.updated_at }],
  }]]);
  assert.equal(publicationFor(previous, edited).label, 'Published');
});

test('a first publication has no prior snapshot and a timestamp change alone cannot prove retirement', () => {
  const initial = { ...current, base_lesson_id: null };
  const entry = { id: 'lesson', updated_at: released, history: [] };
  assert.equal(publicationFor(initial, new Map([['lesson', entry]])).label, 'Published');
  assert.equal(publicationFor(initial, new Map([['lesson', { ...entry, updated_at: '2026-12-20' }]])).label, 'Approved');
  assert.equal(publicationFor({ ...previous, base_lesson_id: null }, live).label, 'Approved');
});

test('an archived lesson has no live link, even for its most recent approval', () => {
  assert.deepEqual(publicationFor(current, new Map()), { label: 'Retired', liveId: null });
});

test('only ongoing work belongs in My drafts', () => {
  const states = ['approved', 'draft', 'withdrawn', 'submitted', 'rejected', 'changes_requested'];
  assert.deepEqual(states.filter(isActiveRevision), ['draft', 'submitted', 'changes_requested']);
});
