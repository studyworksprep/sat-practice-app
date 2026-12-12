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
