import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveLessonEditions } from './editions.mjs';
import { buildLessonRoster } from './roster-progress.mjs';

const lesson = { id: 'lesson', status: 'published', visibility: 'shared' };
const profile = { id: 'teacher', role: 'teacher' };
const block = id => ({ id, lesson_id: lesson.id, block_type: 'check' });
const prior = [block('a'), block('b')];
const current = [block('c')];
function progress(student, id) {
  return {
    student_id: student, lesson_id: lesson.id, started_at: '2026-12-01',
    completed_blocks: [id], check_answers: { [id]: { correct: true, first_try_correct: true } },
  };
}

async function roster(rows, count, blocks = current) {
  const editionFor = await resolveLessonEditions({ lesson, blocks, progressRows: rows, profile },
    async () => [{ lesson, blocks: prior, created_at: '2026-12-18' }]);
  return buildLessonRoster(blocks, rows, count, editionFor);
}

test('an earlier cohort keeps the original steps, first tries and check totals', async () => {
  const result = await roster([progress('s1', 'a'), progress('s2', 'b')], 2);
  assert.equal(result.totalBlocks, 2);
  assert.equal(result.byStudent.get('s1').firstTryCorrect, 1);
  assert.deepEqual(result.rollup.map(row => [row.blockId, row.attemptedCount]), [['a', 1], ['b', 1]]);
});

test('unstarted students count towards the current edition and keep its denominator', async () => {
  const result = await roster([progress('s1', 'a')], 2);
  assert.equal(result.editionCount, 2);
  assert.equal(result.byStudent.get('s1').completedBlocks, 1);
  assert.equal(result.byStudent.get('s1').totalBlocks, 2);
  assert.equal(result.totalBlocks, 1);
  assert.deepEqual(result.rollup, []);
});

test('equal-length editions still have different checks and separate first tries', async () => {
  const result = await roster([progress('s1', 'a'), progress('s2', 'c')], 2, [...current, block('d')]);
  assert.equal(result.editionCount, 2);
  assert.equal(result.byStudent.get('s2').answered, 1);
  assert.equal(result.byStudent.get('s2').historical, false);
  assert.deepEqual(result.rollup, []);
});
