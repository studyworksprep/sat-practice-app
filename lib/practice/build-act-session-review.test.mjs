import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseHTML } from 'linkedom';
import ts from 'typescript';

// Exercise the real loader while isolating unrelated annotation services.
const loaderSource = (await readFile(new URL('./build-act-session-review.js', import.meta.url), 'utf8'))
  .replace("'@/lib/practice/assignment-attempt'", JSON.stringify(new URL('./assignment-attempt.ts', import.meta.url).href))
  .replace("'@/lib/practice/attempt-scope'", JSON.stringify(new URL('./attempt-scope.ts', import.meta.url).href))
  .replace("'@/lib/content/act-display-code'", JSON.stringify(new URL('../content/act-display-code.ts', import.meta.url).href))
  .replace("'@/lib/content/watermark'", JSON.stringify(new URL('../content/watermark.js', import.meta.url).href))
  .replace("'@/lib/practice/correct-answer'", JSON.stringify(new URL('./correct-answer.js', import.meta.url).href))
  .replace("'@/lib/practice/act-taxonomy'", JSON.stringify(new URL('./act-taxonomy.ts', import.meta.url).href))
  .replace("'@/lib/practice-test/act-report'", JSON.stringify(new URL('../practice-test/act-report.ts', import.meta.url).href))
  .replace("'@/lib/practice/act-test-plan'", JSON.stringify(new URL('./act-test-plan.ts', import.meta.url).href))
  .replace("'@/lib/practice/act-form-names'", JSON.stringify(new URL('./act-form-names.ts', import.meta.url).href))
  .replace(/import \{ loadQuestionNotesByQuestion \} from '[^']+';/,
    'const loadQuestionNotesByQuestion = async () => ({ canView: false });')
  .replace(/import \{ loadStudentNotesByQuestion \} from '[^']+';/,
    'const loadStudentNotesByQuestion = async () => new Map();');
const { buildActSessionReview } = await import(`data:text/javascript;base64,${Buffer.from(loaderSource).toString('base64')}`);

const reactUrl = pathToFileURL(createRequire(import.meta.url).resolve('react')).href;
const cardSource = (await readFile(new URL('./SkillBreakdownCard.jsx', import.meta.url), 'utf8'))
  .replace(/import s from '[^']+\.module\.css';/, 'const s = new Proxy({}, { get: (_, key) => key });');
const cardCompiled = ts.transpileModule(cardSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.React },
}).outputText;
const cardUrl = `data:text/javascript;base64,${Buffer.from(`import React from ${JSON.stringify(reactUrl)};\n${cardCompiled}`).toString('base64')}`;
const breakdownSource = (await readFile(new URL('./ActBreakdownCards.tsx', import.meta.url), 'utf8'))
  .replace("'./act-taxonomy'", JSON.stringify(new URL('./act-taxonomy.ts', import.meta.url).href))
  .replace("'./SkillBreakdownCard'", JSON.stringify(cardUrl));
const breakdownCompiled = ts.transpileModule(breakdownSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.React },
}).outputText;
const { ActBreakdownCards } = await import(`data:text/javascript;base64,${Buffer.from(`import React from ${JSON.stringify(reactUrl)};\n${breakdownCompiled}`).toString('base64')}`);

const categories = [
  ['NQ', 'Number & Quantity'],
  ['ALG', 'Algebra'],
  ['FUN', 'Functions'],
  ['GEO', 'Geometry'],
  ['SP', 'Statistics & Probability'],
];

function mathQuestion(id, subcategoryCode, subcategory) {
  return {
    id, section: 'math', category: 'Preparing for Higher Math', category_code: 'PHM',
    subcategory_code: subcategoryCode, subcategory, question_type: 'mcq',
  };
}

function fakeClient(questions, attempts) {
  return {
    from(table) {
      const rows = { act_questions: questions, act_attempts: attempts }[table] ?? [];
      const query = {
        select(columns) {
          if (table === 'act_questions') {
            assert.match(columns, /\bdisplay_code\b/);
            assert.match(columns, /\bexternal_id\b/);
          }
          return query;
        },
        eq() { return query; },
        in() { return query; },
        gte() { return query; },
        or() { return query; },
        order() { return query; },
        then(resolve, reject) { return Promise.resolve({ data: rows }).then(resolve, reject); },
      };
      return query;
    },
  };
}

function review(questions, attempts) {
  return buildActSessionReview({
    supabase: fakeClient(questions, attempts),
    user: { id: 'student-1' },
    session: {
      id: 'session-1', question_ids: questions.map((q) => q.id),
      created_at: '2026-10-27T12:00:00Z', mode: 'test', filter_criteria: {},
    },
  });
}

test('ACT reviews show the bank code without changing question order, UUID or source ordinal', async () => {
  const base = mathQuestion('a', 'ALG', 'Algebra');
  const report = await review([
    { ...base, display_code: 'ACT-M-00123', external_id: 'source-44', source_ordinal: 44 },
    { ...base, id: 'b', display_code: null, external_id: 'source-12', source_ordinal: 12 },
    { ...base, id: 'c' },
  ], []);
  assert.deepEqual(report.items.map((item) => [item.position, item.questionId, item.externalId, item.qrefOrdinal]), [
    [0, 'a', 'ACT-M-00123', 44],
    [1, 'b', 'source-12', 12],
    [2, 'c', null, null],
  ]);
});

test('ACT math reports parent categories with nested subcategories and includes unanswered questions in totals', async () => {
  const questions = [
    ...categories.map(([code, name]) => mathQuestion(code, code, name)),
    mathQuestion('ALG-wrong', 'ALG', 'Algebra'),
    mathQuestion('ALG-skipped', 'ALG', 'Algebra'),
    { id: 'IES', section: 'math', category_code: 'IES', category: 'Integrating Essential Skills' },
    {
      id: 'english', section: 'english', category_code: 'CSE', category: 'Conventions of Standard English',
      subcategory_code: 'PUN', subcategory: 'Punctuation',
    },
  ];
  const attempts = questions.filter((q) => q.id !== 'ALG-skipped').map((q) => ({
    question_id: q.id, is_correct: !['ALG-wrong', 'IES'].includes(q.id), time_spent_ms: 1000,
  }));
  // A later retry must not improve the original test result.
  attempts.push({ question_id: 'ALG-wrong', is_correct: true });

  const report = await review(questions, attempts);
  const math = report.metrics.byDomain.find((d) => d.code === 'math');
  assert.equal(math.total, 8);
  assert.equal(math.correct, 5);
  assert.deepEqual(math.skills, [
    { name: 'Algebra', correct: 1, total: 3 },
    { name: 'Functions', correct: 1, total: 1 },
    { name: 'Geometry', correct: 1, total: 1 },
    { name: 'Integrating Essential Skills', correct: 0, total: 1 },
    { name: 'Number & Quantity', correct: 1, total: 1 },
    { name: 'Statistics & Probability', correct: 1, total: 1 },
  ]);
  assert.equal(math.skills.reduce((sum, sk) => sum + sk.total, 0), math.total);
  assert.deepEqual(math.categories, [
    { name: 'Integrating Essential Skills', correct: 0, total: 1 },
    { name: 'Preparing for Higher Math', correct: 5, total: 7, subcategories: [
      { name: 'Algebra', correct: 1, total: 3 },
      { name: 'Functions', correct: 1, total: 1 },
      { name: 'Geometry', correct: 1, total: 1 },
      { name: 'Number & Quantity', correct: 1, total: 1 },
      { name: 'Statistics & Probability', correct: 1, total: 1 },
    ] },
  ]);
  assert.equal(math.categories.reduce((sum, category) => sum + category.total, 0), math.total);
  assert.equal(report.items.find((it) => it.questionId === 'ALG').taxonomy.skill_code, 'ALG');
  assert.equal(report.timing.entries.find((it) => it.questionId === 'ALG').skillName, 'Algebra');
  assert.deepEqual(report.metrics.byDomain.find((d) => d.code === 'english').skills, [
    { name: 'Conventions of Standard English', correct: 1, total: 1 },
  ]);

  const html = renderToStaticMarkup(React.createElement(ActBreakdownCards, {
    domains: [math],
  }));
  const { document } = parseHTML(html);
  const rows = [...document.querySelectorAll('.domainList > li .domainHead')];
  assert.deepEqual(rows.map((row) => row.textContent), [
    'Integrating Essential Skills0/1 · 0%',
    'Preparing for Higher Math5/7 · 71%',
  ]);
  const nestedList = document.querySelector('ul[aria-label="Preparing for Higher Math subcategories"]');
  assert.equal(nestedList.closest('.domain').querySelector('.domainName').textContent, 'Preparing for Higher Math');
  assert.deepEqual([...nestedList.children].map((row) => row.textContent), [
    'Algebra1/3 · 33%', 'Functions1/1 · 100%', 'Geometry1/1 · 100%',
    'Number & Quantity1/1 · 100%', 'Statistics & Probability1/1 · 100%',
  ]);
  assert.equal(document.querySelectorAll('.titlePctMath')[0].textContent, '63%');
});

test('legacy math questions without subcategories retain their original category', async () => {
  const report = await review([
    mathQuestion('unclassified', null, null),
    { id: 'legacy', section: 'math', category_code: 'A', category: 'Algebra' },
  ], []);
  assert.deepEqual(report.metrics.byDomain[0].skills, [
    { name: 'Algebra', correct: 0, total: 1 },
    { name: 'Preparing for Higher Math', correct: 0, total: 1 },
  ]);
});

test('test reviews use the same dated names and saved online names as score reports', async () => {
  for (const [source, saved, expected] of [
    ['ACT-2024-April-FormG19', 'ACT April 2024 — Form G19', 'April 2024'],
    ['ACT-25MC5', 'Online Multiple Choice Test 4 (2025)', 'Online Multiple Choice Test 4 (2025)'],
  ]) {
    const supabase = fakeClient([], []);
    const originalFrom = supabase.from;
    supabase.from = table => {
      if (table === 'act_forms') return { select: async () => ({ data: [{ source_test: source, display_name: saved }] }) };
      if (table !== 'act_practice_test_attempts') return originalFrom(table);
      const query = {
        select: () => query, eq: () => query,
        maybeSingle: async () => ({ data: { id: 'test-1', source_test: source, status: 'completed', sections: [], finished_at: '2026-11-19T11:00:00Z' } }),
      };
      return query;
    };
    const report = await buildActSessionReview({ supabase, user: { id: 'student-1' },
      session: { id: 'session-1', question_ids: [], created_at: '2026-11-19T10:00:00Z', mode: 'test', filter_criteria: { kind: 'practice_test' } },
    });
    assert.equal(report.sessionMeta.sourceTest, expected);
  }
});

test('ACT reports never credit another open assignment or independent practice for a shared item', async () => {
  const a = '10000000-0000-4000-8000-000000000001';
  const b = '10000000-0000-4000-8000-000000000002';
  const row = { question_id: 'shared', is_correct: true, time_spent_ms: 17000,
    source: 'practice', created_at: '2026-10-27T12:03:00Z', practice_session_id: 'first',
    context_type: 'assignment', context_id: a };
  const rows = [row, { ...row, context_type: 'practice', context_id: 'third', practice_session_id: 'third' }];
  const run = (assignment_id, id) => buildActSessionReview({
    supabase: fakeClient([mathQuestion('shared', 'ALG', 'Algebra')], rows),
    user: { id: 'student-1' },
    session: { id, question_ids: ['shared'], created_at: '2026-10-27T12:00:00Z',
      mode: 'practice', filter_criteria: { assignment_id } },
  });
  assert.equal((await run(a, 'first')).items[0].studentAnswer.timeSpentMs, 17000);
  assert.equal((await run(b, 'second')).metrics.attempted, 0);
  rows.push({ ...row, context_id: b, practice_session_id: 'second', is_correct: false, time_spent_ms: 11000 });
  const own = await run(b, 'second');
  assert.equal(own.items[0].status, 'incorrect');
  assert.equal(own.items[0].studentAnswer.timeSpentMs, 11000);
  assert.equal(own.items[0].additionalAttempts.length, 0);
  assert.equal((await run(a, 'first')).items[0].additionalAttempts.length, 0);
});
