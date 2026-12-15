import test from 'node:test';
import assert from 'node:assert/strict';
import { importSpecIntoBlocks } from './builder-import.ts';

const spec = (blocks: unknown[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({ title: 'Lines', description: 'Graph lines', blocks, ...extra });

const text = (html: string, extra: Record<string, unknown> = {}) => ({ kind: 'text', html, ...extra });
const finish = { kind: 'raw_block', block_type: 'lesson_complete', content: { html: '<p>Done</p>', button_label: 'Complete Lesson' } };

test('replace swaps every block and reports the spec title', () => {
  const result = importSpecIntoBlocks(spec([text('<p>One</p>'), text('<p>Two</p>')]), [
    { id: 'old', block_type: 'text', content: { id: 'old', html: '<p>Old</p>' } },
  ], 'replace');
  assert.ok(result.ok);
  assert.equal(result.blocks.length, 2);
  assert.equal(result.added, 2);
  assert.equal(result.title, 'Lines');
  assert.ok(result.blocks.every((block) => block.content?.html !== '<p>Old</p>'));
});

test('append keeps existing blocks and puts new ones before the finish screen', () => {
  const existing = [
    { id: 'a', block_type: 'text', content: { id: 'a', html: '<p>Old</p>' } },
    { id: 'z', block_type: 'lesson_complete', content: { id: 'z', html: '<p>Done</p>', button_label: 'Complete Lesson' } },
  ];
  const result = importSpecIntoBlocks(spec([text('<p>New</p>')]), existing, 'append');
  assert.ok(result.ok);
  assert.deepEqual(result.blocks.map((block) => block.block_type), ['text', 'text', 'lesson_complete']);
  assert.equal(result.blocks[1].content?.html, '<p>New</p>');
  assert.equal(result.added, 1);
});

test('a calculator preset on a text block is carried into the block', () => {
  const calculator = { display: 'open', mode: 'preset', initial_expressions: [{ id: 'r', latex: 'y=x^2' }] };
  const result = importSpecIntoBlocks(spec([text('<p>Look</p>', { calculator })]), [], 'replace');
  assert.ok(result.ok);
  assert.deepEqual(result.blocks[0].content?.calculator, calculator);
});

test('appending a second finish screen is refused', () => {
  const existing = [{ id: 'z', block_type: 'lesson_complete', content: { id: 'z', html: '<p>Done</p>', button_label: 'Complete Lesson' } }];
  const result = importSpecIntoBlocks(spec([finish]), existing, 'append');
  assert.equal(result.ok, false);
});

test('bad JSON, unknown kinds and invalid blocks are reported, not imported', () => {
  assert.equal(importSpecIntoBlocks('', [], 'replace').ok, false);
  assert.equal(importSpecIntoBlocks('{ nope', [], 'replace').ok, false);
  assert.equal(importSpecIntoBlocks(spec([{ kind: 'mystery' }]), [], 'replace').ok, false);
  const invalid = importSpecIntoBlocks(spec([text('<p>x</p>', { calculator: { mode: 'sideways' } })]), [], 'replace');
  assert.equal(invalid.ok, false);
});

test('replace keeps the identity of a block that is recognisably the same', () => {
  const existing = [
    { id: 'row-1', source_block_id: 'live-1', block_type: 'text', content: { id: 'row-1', html: '<p>Slope is rise over run.</p>' } },
    { id: 'row-2', source_block_id: 'live-2', block_type: 'text', content: { id: 'row-2', html: '<p>Gone</p>' } },
  ];
  const result = importSpecIntoBlocks(
    spec([text('<p>Brand new</p>'), text('<p>Slope is rise over run.</p>')]),
    existing,
    'replace',
  );
  assert.ok(result.ok);
  assert.equal(result.blocks[1].id, 'row-1');
  assert.equal(result.blocks[1].source_block_id, 'live-1');
  assert.notEqual(result.blocks[0].id, 'row-2');
  assert.equal(result.blocks[0].source_block_id, undefined);
});
