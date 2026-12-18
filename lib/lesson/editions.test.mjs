import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveLessonEditions } from './editions.mjs';
import { buildCheckReview } from './check-review.mjs';
import { resolveLessonProgress } from './progress-report.mjs';
import { resolveResumeNavigation } from './runtime-navigation.mjs';

const lesson = { id: 'math', title: 'Revised', visibility: 'shared', status: 'published' };
const profile = { id: 'me', role: 'student' };
const block = (id, sort_order, prompt) => ({
  id, lesson_id: lesson.id, sort_order, block_type: prompt ? 'check' : 'text',
  content: prompt ? { prompt, choices: ['1', '2'], correct_index: 0 } : {},
});
const blocks = [block('new', 0, 'New question')];
const original = {
  created_at: '2026-12-18', lesson: { ...lesson, title: 'Original' },
  blocks: [block('end', 2), block('old', 1, 'Original question'), block('start', 0)],
};
const progress = {
  student_id: profile.id, lesson_id: lesson.id, started_at: '2026-12-15',
  completed_blocks: ['start', 'old'], check_answers: { old: { selected: 1, correct: false } },
};
const input = { profile, lesson, blocks, progressRows: [progress] };

test('legacy answers without embedded questions resolve to the original question and selection', async () => {
  const done = { ...progress, completed_at: '2026-12-17', completed_blocks: ['start', 'old', 'end'] };
  const before = structuredClone(done);
  const select = await resolveLessonEditions({ ...input, progressRows: [done] }, async () => [original]);
  const edition = select(done);
  assert.equal(edition.historical, true);
  assert.equal(edition.title, 'Original');
  assert.deepEqual(edition.blocks.map(b => b.id), ['start', 'old', 'end']);
  assert.equal(resolveLessonProgress(edition.blocks, done).hasStale, false);
  const { rows } = buildCheckReview(edition.blocks, done.check_answers);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].question.prompt, 'Original question');
  assert.equal(rows[0].versions[0].answers[0].selected, 1);
  assert.deepEqual(done, before);
});

test('unfinished work resumes at the next original step, even after another replacement', async () => {
  const select = await resolveLessonEditions(input, async (id, since) => {
    assert.equal(id, lesson.id);
    assert.equal(since, '2026-12-15T00:00:00.000Z');
    return [{ ...original, blocks: [block('other', 0)] }, original];
  });
  const edition = select(progress);
  const resolved = resolveLessonProgress(edition.blocks, progress);
  assert.equal(resolveResumeNavigation({ ...resolved, blocks: edition.blocks }).currentIndex, 2);
  assert.equal(select(null).blocks, blocks);
});

test('new starts, current or mixed work, hidden lessons, demos and unrelated records never request history', async () => {
  for (const change of [
    { progressRows: [null] },
    { progressRows: [{ ...progress, completed_blocks: [], check_answers: {} }] },
    { progressRows: [{ ...progress, completed_blocks: ['new'] }] },
    { progressRows: [{ ...progress, lesson_id: 'other' }] },
    { progressRows: [{ ...progress, student_id: 'other' }] },
    { profile: { ...profile, is_demo: true } },
    { lesson: { ...lesson, visibility: 'private' } },
    { lesson: { ...lesson, status: 'draft' } },
    { blocks: [] },
  ]) {
    const select = await resolveLessonEditions({ ...input, ...change }, () => assert.fail('history read'));
    assert.equal(select(progress).historical, false);
  }
});

test('ignore private, unrelated, partial, pre-start and overlapping snapshots', async () => {
  const select = await resolveLessonEditions(input, async () => [
    { ...original, lesson: { ...lesson, visibility: 'private' } },
    { ...original, lesson: { ...lesson, status: 'draft' } },
    { ...original, lesson: { ...lesson, id: 'other' } },
    { ...original, blocks: original.blocks.filter(b => b.id !== 'old') },
    { ...original, created_at: '2026-12-14' },
    { ...original, blocks: [...original.blocks, ...blocks] },
  ]);
  assert.equal(select(progress).historical, false);
});

test('a failed history lookup never silently restarts work', async () => {
  await assert.rejects(resolveLessonEditions(input, async () => { throw new Error('unavailable'); }), /unavailable/);
});
