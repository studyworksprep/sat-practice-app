import assert from 'node:assert/strict';
import test from 'node:test';
import { canSendFeedback, MAX_DESCRIPTION, parseFeedback } from './report.ts';

const input = {
  category: 'bug',
  description: '  Assignment filter reset\nI selected Math and clicked Apply.  ',
  pagePath: '/tutor/assignments?search=private#fragment',
  viewport: '390 × 844',
  submissionKey: '12345678-abcd-4321-abcd-123456789abc',
};

test('feedback records only the path and ignores client-supplied identity', () => {
  const result = parseFeedback({ ...input, reporter_id: 'fake', created_by: 'fake', browser: 'fake' });
  assert.deepEqual(result, {
    category: 'bug', title: 'Assignment filter reset',
    description: input.description.trim(), page_path: '/tutor/assignments',
    viewport: input.viewport, submission_key: input.submissionKey,
  });
});

test('feature requests support long descriptions and optional diagnostics', () => {
  const result = parseFeedback({ ...input, category: 'feature', description: 'x'.repeat(MAX_DESCRIPTION), viewport: null });
  assert.equal(result.title.length, 100);
  assert.equal(result.category, 'feature');
  assert.equal(result.viewport, null);
});

test('malformed reports never enter the queue', () => {
  for (const bad of [{ category: 'other' }, { description: ' ' }, { description: 'x'.repeat(MAX_DESCRIPTION + 1) },
    { pagePath: '//elsewhere.test' }, { pagePath: 'https://elsewhere.test' }, { submissionKey: 'invalid' }]) {
    assert.equal(parseFeedback({ ...input, ...bad }), null);
  }
});

test('sidebar and legacy navigation expose feedback only to teaching accounts with write access', () => {
  for (const role of ['teacher', 'manager', 'admin']) {
    assert.equal(canSendFeedback({ role }), true);
    assert.equal(canSendFeedback({ role, isDemo: true }), false);
  }
  for (const role of ['student', 'practice', 'contributor']) assert.equal(canSendFeedback({ role }), false);
});
