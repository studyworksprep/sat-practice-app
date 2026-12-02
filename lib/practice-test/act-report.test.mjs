import assert from 'node:assert/strict';
import test from 'node:test';
import { buildActSectionRows } from './act-report.ts';

const questions = [
  { id: 'english-1', section: 'english', category: 'Conventions' },
  { id: 'math-1', section: 'math', category: 'Algebra' },
  { id: 'math-2', section: 'math', category: null },
];
const finished = '2026-10-18T15:00:00Z';

test('ACT report counts unanswered questions and preserves section/category labels', () => {
  const rows = buildActSectionRows(questions.map((question) => question.id), questions, [
    { question_id: 'math-1', is_correct: true, created_at: '2026-10-18T14:00:00Z', time_spent_ms: 5000 },
    { question_id: 'english-1', is_correct: false, created_at: '2026-10-18T14:00:00Z', time_spent_ms: 2000 },
  ], { math_scaled: 24 }, finished);
  assert.deepEqual(rows.map((row) => row.label), ['English', 'Math']);
  assert.deepEqual(rows[1].raw, { total: 2, correct: 1 });
  assert.equal(rows[1].attempted, 1);
  assert.equal(rows[1].timeMs, 5000);
  assert.equal(rows[1].scaled, 24);
  assert.equal(rows[0].scaled, null);
  assert.deepEqual(rows[1].categories, [
    { name: 'Algebra', total: 1, correct: 1 },
    { name: 'Uncategorized', total: 1, correct: 0 },
  ]);
});

test('later practice cannot fill an unanswered test question or replace its first answer', () => {
  const rows = buildActSectionRows(['math-1', 'math-2'], questions, [
    { question_id: 'math-2', is_correct: true, created_at: '2026-10-19T14:00:00Z', time_spent_ms: 8000 },
    { question_id: 'math-1', is_correct: true, created_at: '2026-10-18T14:30:00Z' },
    { question_id: 'math-1', is_correct: false, created_at: '2026-10-18T14:00:00Z', time_spent_ms: 3000 },
  ], {}, finished);
  assert.deepEqual(rows[0].raw, { total: 2, correct: 0 });
  assert.equal(rows[0].attempted, 1);
  assert.equal(rows[0].timeMs, 3000);
});

test('empty and single-section reports do not invent scores or sections', () => {
  assert.deepEqual(buildActSectionRows([], questions, [], {}, finished), []);
  const rows = buildActSectionRows(['math-1', 'math-1'], questions, [], { math_scaled: NaN }, finished);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].raw, { total: 1, correct: 0 });
  assert.equal(rows[0].scaled, null);
});

test('score summaries keep higher math and essential skills as peers, with five nested math subcategories', () => {
  const subcategories = ['Number & Quantity', 'Algebra', 'Functions', 'Geometry', 'Statistics & Probability'];
  const questions = [
    ...subcategories.map((subcategory) => ({ id: subcategory, section: 'math', category: 'Preparing for Higher Math', subcategory })),
    { id: 'skipped-algebra', section: 'math', category: 'Preparing for Higher Math', subcategory: 'Algebra' },
    { id: 'IES', section: 'math', category: 'Integrating Essential Skills', subcategory: null },
    { id: 'english', section: 'english', category: 'Conventions', subcategory: 'Punctuation' },
  ];
  const rows = buildActSectionRows(questions.map((question) => question.id), questions, [
    { question_id: 'Algebra', is_correct: true, created_at: '2026-10-18T14:00:00Z' },
    { question_id: 'IES', is_correct: true, created_at: '2026-10-18T14:00:00Z' },
  ], {}, finished);
  assert.deepEqual(rows.find((row) => row.section === 'math').categories, [
    { name: 'Integrating Essential Skills', total: 1, correct: 1 },
    { name: 'Preparing for Higher Math', total: 6, correct: 1, subcategories: [
      { name: 'Algebra', total: 2, correct: 1 },
      { name: 'Functions', total: 1, correct: 0 },
      { name: 'Geometry', total: 1, correct: 0 },
      { name: 'Number & Quantity', total: 1, correct: 0 },
      { name: 'Statistics & Probability', total: 1, correct: 0 },
    ] },
  ]);
  assert.deepEqual(rows.find((row) => row.section === 'english').categories, [
    { name: 'Conventions', total: 1, correct: 0 },
  ]);
});

test('parent totals include math questions without subcategories without counting children twice', () => {
  const questions = [
    { id: 'classified', section: 'math', category: 'Preparing for Higher Math', subcategory: 'Algebra' },
    { id: 'unclassified', section: 'math', category: 'Preparing for Higher Math' },
    { id: 'essential', section: 'math', category: 'Integrating Essential Skills' },
  ];
  const rows = buildActSectionRows(questions.map((q) => q.id), questions, [
    { question_id: 'unclassified', is_correct: true, created_at: '2026-10-18T14:00:00Z' },
  ], {}, finished);
  assert.deepEqual(rows[0].categories.find((c) => c.name === 'Preparing for Higher Math'), {
    name: 'Preparing for Higher Math', total: 2, correct: 1,
    subcategories: [{ name: 'Algebra', total: 1, correct: 0 }],
  });
  assert.equal(rows[0].categories.reduce((sum, c) => sum + c.total, 0), rows[0].raw.total);
});

test('report items keep served order, difficulty, result, and time; Modeling overlaps the categories', () => {
  const questions = [
    { id: 'm1', section: 'math', category: 'Preparing for Higher Math', subcategory: 'Algebra', difficulty: 1, is_modeling: true },
    { id: 'm2', section: 'math', category: 'Integrating Essential Skills', difficulty: 3, is_modeling: true },
    { id: 'e1', section: 'english', category: 'Conventions', difficulty: 2, is_modeling: true },
    { id: 'm3', section: 'math', category: 'Preparing for Higher Math', subcategory: 'Geometry', difficulty: null },
  ];
  const rows = buildActSectionRows(['m2', 'e1', 'm1', 'm3'], questions, [
    { question_id: 'm1', is_correct: true, created_at: '2026-10-18T14:00:00Z', time_spent_ms: 40_000 },
    { question_id: 'm2', is_correct: false, created_at: '2026-10-18T14:01:00Z', time_spent_ms: 90_000 },
  ], {}, finished);
  const math = rows.find((row) => row.section === 'math');
  assert.deepEqual(math.items.map((i) => [i.position, i.questionId, i.result, i.difficulty, i.timeMs]), [
    [1, 'm2', 'incorrect', 3, 90_000],
    [2, 'm1', 'correct', 1, 40_000],
    [3, 'm3', 'unanswered', null, 0],
  ]);
  assert.equal(math.items[0].subcategory, null);
  assert.equal(math.items[1].subcategory, 'Algebra');
  assert.deepEqual(math.modeling, { name: 'Modeling', total: 2, correct: 1 });
  assert.equal(math.categories.some((c) => c.name === 'Modeling'), false);
  const english = rows.find((row) => row.section === 'english');
  assert.equal(english.modeling, null, 'Modeling is a Math category only');
  assert.equal(english.items[0].position, 1);
});

test('a math form without Modeling tags reports no Modeling row', () => {
  const rows = buildActSectionRows(['m1'], [{ id: 'm1', section: 'math', category: 'Algebra' }], [], {}, finished);
  assert.equal(rows[0].modeling, null);
  assert.equal(rows[0].items[0].isModeling, false);
});
