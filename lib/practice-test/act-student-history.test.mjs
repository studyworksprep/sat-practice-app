import assert from 'node:assert/strict';
import test from 'node:test';
import {
  actSuperscore,
  buildCategoryGrids,
  buildFormCoverage,
  summarizeActScores,
} from './act-student-history.ts';

const attempt = (id, finishedAt, scores, extra = {}) => ({
  id, sourceTest: id, formName: id, finishedAt, timeMultiplier: 1, untimed: false, scores, ...extra,
});

test('score summaries follow each section in test order and skip sections never scored', () => {
  const history = [
    attempt('oct-25', '2026-12-01T01:41:00Z', { math: 31 }, { timeMultiplier: 1.5 }),
    attempt('apr-26', '2026-10-27T01:33:00Z', { math: 26 }),
    attempt('jun-26', '2026-11-10T21:59:00Z', { math: 25 }),
    attempt('oct-26', '2026-11-24T17:02:00Z', { math: 27 }),
  ];
  const { sections, composite } = summarizeActScores(history);
  assert.equal(composite, null);
  assert.deepEqual(sections.map((entry) => entry.key), ['math']);
  const [math] = sections;
  assert.deepEqual([math.first, math.latest, math.best, math.count], [26, 31, 31, 4]);
  assert.equal(math.latestFormName, 'oct-25');
  assert.equal(math.trend.delta, 4);
  assert.equal(math.trend.points.length, 4);
});

test('composite summaries use only attempts with a composite', () => {
  const { sections, composite } = summarizeActScores([
    attempt('full-1', '2026-09-01T00:00:00Z', { english: 20, math: 22, reading: 24, composite: 22 }),
    attempt('math-only', '2026-10-01T00:00:00Z', { math: 25 }),
    attempt('full-2', '2026-11-01T00:00:00Z', { english: 24, math: 23, reading: 25, composite: 24 }),
  ]);
  assert.deepEqual(sections.map((entry) => [entry.key, entry.latest, entry.count]), [
    ['english', 24, 2], ['math', 23, 3], ['reading', 25, 2],
  ]);
  assert.deepEqual([composite.first, composite.latest, composite.best, composite.count], [22, 24, 24, 2]);
});

test('superscore takes each section best from any test and needs English, Math and Reading', () => {
  const history = [
    attempt('a', '2026-09-01T00:00:00Z', { english: 20, math: 22, reading: 27 }),
    attempt('b', '2026-10-01T00:00:00Z', { math: 28 }),
    attempt('c', '2026-11-01T00:00:00Z', { english: 24, reading: 21, science: 30 }),
  ];
  assert.deepEqual(actSuperscore(history), {
    score: 26,
    parts: [
      { section: 'english', score: 24, formName: 'c' },
      { section: 'math', score: 28, formName: 'b' },
      { section: 'reading', score: 27, formName: 'a' },
    ],
  });
  assert.equal(actSuperscore([attempt('m', '2026-10-01T00:00:00Z', { math: 31 })]), null);
});

const breakdown = (attemptId, finishedAt, categories, modeling = null, section = 'math') => ({
  attemptId, formName: attemptId, finishedAt, timeMultiplier: 1, untimed: false, section, categories, modeling,
});
const phm = (subs, extra = 0) => ({
  name: 'Preparing for Higher Math',
  total: subs.reduce((n, [, , t]) => n + t, 0) + extra,
  correct: subs.reduce((n, [, c]) => n + c, 0),
  subcategories: subs.map(([name, correct, total]) => ({ name, correct, total })),
});

test('category grids nest Math subcategories in ACT order under their category, Modeling last', () => {
  const grids = buildCategoryGrids([
    breakdown('oct-26', '2026-11-24T00:00:00Z', [
      { name: 'Integrating Essential Skills', correct: 5, total: 8 },
      phm([['Statistics & Probability', 4, 5], ['Algebra', 5, 8], ['Number & Quantity', 3, 5]]),
    ], { name: 'Modeling', correct: 10, total: 13 }),
    breakdown('apr-26', '2026-10-27T00:00:00Z', [
      { name: 'Integrating Essential Skills', correct: 3, total: 8 },
      phm([['Algebra', 5, 8], ['Geometry', 4, 8]], 2),
    ]),
    breakdown('eng', '2026-11-01T00:00:00Z', [{ name: 'Conventions', correct: 9, total: 12 }], null, 'english'),
  ]);
  assert.deepEqual(grids.map((grid) => grid.section), ['english', 'math']);
  const math = grids[1];
  assert.deepEqual(math.columns.map((column) => column.attemptId), ['apr-26', 'oct-26'], 'oldest first');
  assert.deepEqual(math.rows.map((row) => [row.name, row.parent != null, row.overlapping]), [
    ['Integrating Essential Skills', false, false],
    ['Preparing for Higher Math', false, false],
    ['Number & Quantity', true, false],
    ['Algebra', true, false],
    ['Geometry', true, false],
    ['Statistics & Probability', true, false],
    ['Preparing for Higher Math (other)', true, false],
    ['Modeling', false, true],
  ]);
  const ies = math.rows[0];
  assert.deepEqual(ies.cells.map((cell) => cell && `${cell.correct}/${cell.total}`), ['3/8', '5/8']);
  assert.deepEqual(ies.total, { correct: 8, total: 16 });
  const geometry = math.rows.find((row) => row.name === 'Geometry');
  assert.deepEqual(geometry.cells.map((cell) => cell && cell.correct), [4, null], 'a test without the row leaves a gap');
  const parent = math.rows.find((row) => row.name === 'Preparing for Higher Math');
  assert.deepEqual(parent.cells.map((cell) => cell && `${cell.correct}/${cell.total}`), ['9/18', '12/18']);
  const other = math.rows.find((row) => row.name.endsWith('(other)'));
  assert.deepEqual(other.cells[0], { name: 'Preparing for Higher Math (other)', correct: 0, total: 2 });
  const modeling = math.rows.at(-1);
  assert.deepEqual(modeling.cells.map((cell) => cell && cell.total), [null, 13]);
});

test('category grids keep only the latest columns', () => {
  const entries = Array.from({ length: 8 }, (_, i) =>
    breakdown(`t${i}`, `2026-10-0${i + 1}T00:00:00Z`, [{ name: 'Algebra', correct: i, total: 8 }]));
  const [grid] = buildCategoryGrids(entries, 6);
  assert.deepEqual(grid.columns.map((column) => column.attemptId), ['t2', 't3', 't4', 't5', 't6', 't7']);
  assert.deepEqual(grid.rows[0].total, { correct: 2 + 3 + 4 + 5 + 6 + 7, total: 48 });
  assert.deepEqual(buildCategoryGrids([]), []);
});

test('form coverage lists every form with its sections and the latest score taken', () => {
  const questions = [
    { source_test: 'ACT-2025-Oct', section: 'english' },
    { source_test: 'ACT-2025-Oct', section: 'math' },
    { source_test: 'ACT-2025-Oct', section: 'math' },
    { source_test: 'ACT-2026-April-FormJ01', section: 'math' },
    { source_test: 'ACT-Online-Practice-Test-3', section: 'science' },
    { source_test: null, section: 'math' },
    { source_test: 'ACT-2025-Oct', section: 'writing' },
  ];
  const coverage = buildFormCoverage(questions,
    [{ source_test: 'ACT-2025-Oct', kind: 'released' }, { source_test: 'ACT-Online-Practice-Test-3', kind: 'practice' }],
    [
      { ...attempt('x', '2026-11-01T00:00:00Z', { math: 27 }), sourceTest: 'ACT-2025-Oct' },
      { ...attempt('y', '2026-12-01T00:00:00Z', { math: 31 }), sourceTest: 'ACT-2025-Oct' },
    ],
    (key) => `name:${key}`);
  assert.deepEqual(coverage.map((form) => form.sourceTest), [
    'ACT-2026-April-FormJ01', 'ACT-2025-Oct', 'ACT-Online-Practice-Test-3',
  ], 'catalog order: dated forms newest first, then online practice tests');
  const oct = coverage[1];
  assert.equal(oct.name, 'name:ACT-2025-Oct');
  assert.equal(oct.kind, 'released');
  assert.equal(oct.taken, true);
  assert.deepEqual(oct.sections, [
    { section: 'english', score: null, taken: false },
    { section: 'math', score: 31, taken: true },
  ]);
  assert.equal(coverage[0].kind, null);
  assert.equal(coverage[0].taken, false);
});
