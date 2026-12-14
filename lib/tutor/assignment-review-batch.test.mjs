import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewAssignmentCopies } from './assignment-review-batch.ts';

function fixture(data, error = null) {
  const calls = [];
  const db = {
    async rpc(name, args) {
      calls.push([name, args]);
      return { data, error };
    },
  };
  return { db, calls };
}

test('group review and undo send one atomic request and refresh each changed student once', async () => {
  for (const reviewed of [true, false]) {
    const skipped = reviewed ? 1 : 0;
    const { db, calls } = fixture({ count: 3, student_ids: ['x', 'y', 'x'], skipped, unchanged: 2 });
    const result = await reviewAssignmentCopies(db, ['a', 'b'], reviewed);
    assert.deepEqual(calls, [['set_assignments_reviewed', { p_assignment_ids: ['a', 'b'], p_reviewed: reviewed }]]);
    assert.deepEqual(result.summary, { count: 3, skipped, unchanged: 2 });
    assert.deepEqual([...result.studentIds], ['x', 'y']);
  }
});

test('a bulk selection of one unfinished copy still goes through the completed-only RPC', async () => {
  const { db, calls } = fixture({ count: 0, student_ids: [], skipped: 1, unchanged: 0 });
  const result = await reviewAssignmentCopies(db, ['a'], true);
  assert.deepEqual(calls, [['set_assignments_reviewed', { p_assignment_ids: ['a'], p_reviewed: true }]]);
  assert.deepEqual(result.summary, { count: 0, skipped: 1, unchanged: 0 });
  assert.equal(result.studentIds.size, 0);
});

test('an RPC failure is never retried per student or shown as a partial success', async () => {
  const { db, calls } = fixture(null, new Error('Access changed'));
  await assert.rejects(reviewAssignmentCopies(db, ['a', 'b'], true), /Access changed/);
  assert.equal(calls.length, 1);
});

test('absent, malformed and inconsistent summaries cannot report success', async () => {
  for (const result of [
    null, [], { count: 1, student_ids: [] }, { count: 1, student_ids: [], skipped: 0, unchanged: 0 },
    { count: 1, student_ids: [null], skipped: 0, unchanged: 0 },
    { count: 0, student_ids: [], skipped: -1, unchanged: 0 },
  ]) {
    const { db } = fixture(result);
    await assert.rejects(reviewAssignmentCopies(db, ['a'], true), /review result/);
  }
});
