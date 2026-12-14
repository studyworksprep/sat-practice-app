import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBlockIndexMap, resolveAnswerNavigation, resolveContinueNavigation } from './runtime-navigation.mjs';
import { tutorBranchOptions, tutorBranchProblems, withTutorNavigationId } from './tutor-branching.mjs';
import { gradeNumericCheck } from './numeric-check.mjs';

const slides = [
  { id: 'row-q', block_type: 'check', content: {
    id: 'q', input: 'numeric', answer: '3.14', accept: ['22/7'], tolerance: 0.002,
    on_correct_block_id: 'good', on_incorrect_block_id: 'review', rejoin_at_block_id: 'next',
  } },
  { id: 'row-good', block_type: 'text', content: { id: 'good' } },
  { id: 'row-review', block_type: 'text', content: { id: 'review' } },
  { id: 'row-next', block_type: 'lesson_complete', content: { id: 'next' } },
];

test('both answer paths survive replacement of draft row ids and skip the other path', () => {
  const blocks = slides.map((block) => ({ ...block, id: `renewed-${block.id}` }));
  const blockIndexById = buildBlockIndexMap(blocks);
  assert.deepEqual(tutorBranchProblems(blocks[0], 0, blockIndexById, blocks), []);
  for (const [value, target] of [['22/7', 1], ['3.141', 1], ['3.12', 2]]) {
    const answer = resolveAnswerNavigation({ block: blocks[0], isCorrect: gradeNumericCheck(blocks[0].content, value), totalBlocks: blocks.length, blockIndexById });
    assert.equal(answer.nextIndex, target);
    assert.equal(resolveContinueNavigation({ blocks, currentIndex: target, blockIndexById, activeBranchState: answer.activeBranchState }).nextIndex, 3);
  }
});

test('later slide options use stable ids, not duplicate content ids', () => {
  const original = { title: 'Legacy', figure: { src: '/figure' } };
  const legacy = { id: 'legacy', block_type: 'text', content: withTutorNavigationId(original, 'canonical-stable') };
  assert.equal(original.id, undefined);
  assert.equal(withTutorNavigationId(legacy.content, 'other'), legacy.content);
  assert.deepEqual(tutorBranchOptions([slides[0], legacy, { ...legacy, id: 'duplicate' }, slides[3]], 0).map(({ id }) => id), ['canonical-stable', 'next']);
});

test('moving or deleting a destination flags the route rather than silently rerouting', () => {
  const moved = [slides[1], slides[0], slides[3], slides[2]];
  assert.match(tutorBranchProblems(slides[0], 1, buildBlockIndexMap(moved), moved).join(' '), /later.*Rejoin/);
  const removed = [slides[0], slides[2], slides[3]];
  assert.match(tutorBranchProblems(slides[0], 0, buildBlockIndexMap(removed), removed)[0], /If the answer is correct/);
});

test('a returning feedback path cannot target a question that chooses its own path', () => {
  const blocks = [slides[0], { ...slides[1], block_type: 'check' }, slides[2], slides[3]];
  assert.match(tutorBranchProblems(blocks[0], 0, buildBlockIndexMap(blocks), blocks)[0], /explanation, video, or linked practice question/);
});
