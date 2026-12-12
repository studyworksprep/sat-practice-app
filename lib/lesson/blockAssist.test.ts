import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBlockAssistSuggestion,
  undoBlockAssistSuggestion,
  buildBlockAssistUserMessage,
  describeTutorInput,
  hasAssistMaterial,
  isAssistableBlockType,
  mergeAssistedContent,
  pickAssistedBlock,
  plainText,
} from './blockAssist.ts';
import { gradeNumericCheck, withEditedNumericAnswer } from './numeric-check.mjs';
import { generatedSpecToBlocks } from './generated-spec.mjs';
import { validateLessonBlocks } from './lesson-validation.mjs';

const deps = {
  resolveQuestion: async () => 'q-1',
  sanitizeHtml: (html: string) => html,
  appendCloser: false,
};

test('video blocks have no AI assist; the others do', () => {
  assert.equal(isAssistableBlockType('video'), false);
  for (const type of ['text', 'check', 'question_link', 'desmos_interactive', 'lesson_complete']) {
    assert.equal(isAssistableBlockType(type), true);
  }
});

test('plainText keeps the words and drops the tags', () => {
  assert.equal(plainText('<p>Slope is <strong>rise</strong> over run.</p><script>x()</script>'), 'Slope is rise over run.\nx()');
});

test('the tutor input lists the question, choices and the marked answer', () => {
  const text = describeTutorInput('check', {
    prompt: 'What is the slope of y=3x+1?',
    choices: ['1', '3'],
    correct_index: 1,
    explanation: '',
  });
  assert.match(text, /Question: What is the slope/);
  assert.match(text, /Choice B \(marked correct\): 3/);
  assert.doesNotMatch(text, /Explanation/);
});

test('an untouched new block with no instruction is not enough to go on', () => {
  assert.equal(hasAssistMaterial('check', { prompt: '', choices: ['', '', '', ''], correct_index: 0 }), false);
  assert.equal(hasAssistMaterial('text', { html: '<p>New text block</p>' }), false);
  assert.equal(hasAssistMaterial('text', { html: '' }, 'explain slope'), true);
  assert.equal(hasAssistMaterial('check', { prompt: 'slope of y=3x+1' }), true);
});

test('the user message carries the lesson, the typed input and the instruction', () => {
  const message = buildBlockAssistUserMessage({
    blockType: 'text',
    content: { html: '<p>slope = rise/run</p>' },
    request: 'add an example',
    lesson: { title: 'Slope', outline: ['1. Explanation: intro'] },
  });
  assert.match(message, /EXPLANATION slide/);
  assert.match(message, /Lesson title: Slope/);
  assert.match(message, /slope = rise\/run/);
  assert.match(message, /add an example/);
});

test('a check spec compiles to one valid check block and no finish screen', async () => {
  const mapped = await generatedSpecToBlocks(
    {
      title: 't',
      description: 'd',
      blocks: [
        {
          kind: 'raw_block',
          block_type: 'check',
          content: { prompt: 'Slope of \\(y=3x+1\\)?', choices: ['1', '3', '-3', '1/3'], correct_index: 1, explanation: 'm is 3.' },
        },
      ],
    },
    deps,
  );
  assert.equal(mapped.blocks.length, 1);
  const block = pickAssistedBlock(mapped.blocks, 'check');
  assert.ok(block);
  const errors = validateLessonBlocks([block]).errors.filter((e: { code: string }) => e.code !== 'dead_end_block');
  assert.deepEqual(errors, []);
});

test('a question suggestion resolves to a bank question; a miss is not a block', async () => {
  const spec = { kind: 'question_suggestion', domain_name: 'Algebra', skill_name: 'Linear functions', note: 'n' };
  const hit = await generatedSpecToBlocks({ title: 't', description: 'd', blocks: [spec] }, deps);
  assert.equal(pickAssistedBlock(hit.blocks, 'question_link')?.content?.question_id, 'q-1');
  const miss = await generatedSpecToBlocks(
    { title: 't', description: 'd', blocks: [spec] },
    { ...deps, resolveQuestion: async () => null },
  );
  assert.equal(pickAssistedBlock(miss.blocks, 'question_link'), null);
});

test('a graphing spec compiles to a valid activity that does not hard-block', async () => {
  const mapped = await generatedSpecToBlocks(
    {
      title: 't',
      description: 'd',
      blocks: [
        {
          kind: 'desmos_enter_expression',
          title: 'Graph it',
          instructions_html: '<p>Type y=2x+1.</p>',
          expression: 'y=2x+1',
          test_values: [-1, 0, 2],
          require_success: true,
        },
      ],
    },
    deps,
  );
  const block = pickAssistedBlock(mapped.blocks, 'desmos_interactive');
  assert.ok(block);
  assert.equal((block.content?.progression as { require_success: boolean }).require_success, false);
});

test('merging keeps the block identity and hidden settings, and takes the new words', () => {
  const merged = mergeAssistedContent(
    { id: 'keep-me', prompt: 'old', calculator: { display: 'open', mode: 'scratch' }, on_incorrect_block_id: 'b2' },
    { id: 'gen_1', prompt: 'new', choices: ['a', 'b'], correct_index: 0, allow_retry: true, hint: 'h' },
  );
  assert.equal(merged.id, 'keep-me');
  assert.equal(merged.prompt, 'new');
  assert.deepEqual(merged.calculator, { display: 'open', mode: 'scratch' });
  // A branching check cannot also be a retry gate.
  assert.equal(merged.allow_retry, undefined);
  assert.equal(merged.hint, undefined);
});

test('AI suggestions cannot replace typing added while waiting or reviewing', () => {
  const original = { html: '<p>Original</p>' };
  const manualEdit = { html: '<p>My newer edit</p>' };
  const generated = { html: '<p>Suggested</p>' };
  const suggestion = { base: original, suggested: generated };
  assert.equal(applyBlockAssistSuggestion(manualEdit, suggestion), null);
  const accepted = applyBlockAssistSuggestion(original, suggestion);
  assert.ok(accepted);
  assert.equal(accepted.previous, original);
  assert.equal(accepted.applied, generated);
  assert.equal(undoBlockAssistSuggestion(generated, accepted), original);
  assert.equal(undoBlockAssistSuggestion(manualEdit, accepted), null);
});

test('editing a numeric key clears stale alternate answers and grading tolerance', () => {
  const original = { id: 'stable', input: 'numeric', answer: '25/2', accept: ['12.5'], tolerance: 0.1 };
  const changed = withEditedNumericAnswer(original, '4');
  assert.equal(changed.id, original.id);
  assert.equal(gradeNumericCheck(changed, '12.5'), false);
  assert.equal(gradeNumericCheck(changed, '4.05'), false);
  assert.equal(gradeNumericCheck(changed, '8/2'), true);
  // Intermediate keystrokes must not erase the settings on an equivalent edit.
  const retyped = withEditedNumericAnswer(withEditedNumericAnswer(original, ''), '12.50', original);
  assert.deepEqual(retyped.accept, ['12.5']);
  assert.equal(retyped.tolerance, 0.1);
  assert.equal(gradeNumericCheck(retyped, '12.45'), true);
  const reworded = mergeAssistedContent(original, { input: 'numeric', answer: 12.5, prompt: 'New prompt' });
  assert.equal(reworded.tolerance, 0.1);
  assert.deepEqual(reworded.accept, ['12.5']);
  const suggested = mergeAssistedContent(original, { input: 'numeric', answer: 4, accept: ['12.5'], tolerance: 9 });
  assert.equal(gradeNumericCheck(suggested, '12.5'), false);
  assert.equal(suggested.tolerance, undefined);
});

test('AI numeric checks compile and grade without choices, including zero', async () => {
  for (const answer of ['25/2', 0]) {
    const content = { input: 'numeric', prompt: 'Find x.', answer, allow_retry: true, hint: 'Isolate x.' };
    const mapped = await generatedSpecToBlocks({
      title: 'Test', description: 'Test', blocks: [{ kind: 'raw_block', block_type: 'check', content }],
    }, deps);
    const block = pickAssistedBlock(mapped.blocks, 'check');
    assert.ok(block?.content);
    assert.equal(block.content.choices, undefined);
    assert.equal(block.content.correct_index, undefined);
    assert.equal(block.content.allow_retry, true);
    assert.equal(gradeNumericCheck(block.content, answer === 0 ? '0' : '12.5'), true);
    const errors = validateLessonBlocks([block]).errors.filter((e: { code: string }) => e.code !== 'dead_end_block');
    assert.deepEqual(errors, []);
  }
});

test('invalid numeric and mixed-format checks are dropped before reaching the editor', async () => {
  for (const invalid of [
    { answer: '1/0' }, { answer: '' }, { prompt: '' }, { tolerance: -1 },
    { accept: ['not a number'] }, { choices: ['1', '2'] }, { correct_index: 0 },
  ]) {
    const content = { input: 'numeric', prompt: 'Find x.', answer: '1', ...invalid };
    const mapped = await generatedSpecToBlocks({
      title: 'Test', description: 'Test', blocks: [{ kind: 'raw_block', block_type: 'check', content }],
    }, deps);
    assert.equal(mapped.blocks.length, 0);
    assert.ok(mapped.warnings.length > 0);
  }
});
