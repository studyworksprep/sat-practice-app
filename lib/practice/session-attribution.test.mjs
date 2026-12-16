import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { createClient } from '@supabase/supabase-js';
import * as clock from './act-session-clock.ts';
import * as scope from './attempt-scope.ts';

// Exercise submitAnswer, its first-answer lookup and deferred completion together.
// Run the real Supabase query builder against local rows. No network or real users.
const source = await readFile(new URL('./session-actions.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const [a, b, practice, first, second, student, exam] = [1, 2, 3, 4, 5, 6, 7].map(uuid);
const at = minute => `2026-11-01T10:0${minute}:00Z`;

// Parse the small subset of PostgREST filters used by the action. Splitting only
// at depth zero leaves nested fallback conditions intact.
function matches(row, expression) {
  const group = /^(or|and)\((.*)\)$/.exec(expression);
  if (group) {
    const parts = [];
    const body = group[2];
    let depth = 0, start = 0;
    for (let i = 0; i < body.length; i++) {
      if (body[i] === '(') depth++;
      if (body[i] === ')') depth--;
      if (!depth && body[i] === ',') { parts.push(body.slice(start, i)); start = i + 1; }
    }
    parts.push(body.slice(start));
    return parts[group[1] === 'or' ? 'some' : 'every'](part => matches(row, part));
  }
  const [key, op, ...rest] = expression.split('.');
  const value = rest.join('.');
  const actual = key === 'filter_criteria->>assignment_id' ? row.filter_criteria.assignment_id : row[key];
  if (op === 'eq') return actual === value;
  if (op === 'is' && value === 'null') return actual == null;
  if (op === 'in') return value.slice(1, -1).split(',').includes(actual);
  if (op === 'not' && value === 'like.test_sim:*') return !actual.startsWith('test_sim:');
  if (op === 'gte') return actual >= value;
  throw new Error('Unexpected filter ' + expression);
}

function fixture(testType, { secondQuestions = ['shared'], secondStart = 1 } = {}) {
  const sessions = [[a, first, 0, ['shared']], [b, second, secondStart, secondQuestions], [practice, null, 2, ['shared']]]
    .map(([id, assignment_id, minute, question_ids]) => ({
      id, user_id: student, test_type: testType, status: 'in_progress', mode: 'practice',
      question_ids, created_at: at(minute), filter_criteria: assignment_id ? { assignment_id } : {},
    }));
  if (testType === 'act') sessions.push({
    ...sessions[2], id: exam, mode: 'test', filter_criteria: { kind: 'practice_test' },
  });
  const enrollments = [first, second].map(assignment_id => ({ student_id: student, assignment_id, completed_at: null }));
  const attempts = [];
  const tables = {
    practice_sessions: sessions,
    assignments_v2: sessions.slice(0, 2).map(s => ({
      id: s.filter_criteria.assignment_id, assignment_type: 'questions', question_ids: s.question_ids,
    })),
    assignment_students_v2: enrollments,
    [testType === 'act' ? 'act_attempts' : 'attempts']: attempts,
    [testType === 'act' ? 'act_questions' : 'questions_v2']: ['shared', 'other'].map(id =>
      ({ id, question_type: 'mcq', correct_answer: { option_label: 'A' }, rationale_html: '' })),
  };
  const after = [];
  let now;
  const supabase = createClient('https://fixture.invalid', 'fixture', {
    global: { fetch: async (input, init) => {
      const url = new URL(input);
      const table = url.pathname.split('/').at(-1);
      const payload = init.body && JSON.parse(init.body);
      if (table === (testType === 'act' ? 'increment_act_attempt_time' : 'increment_attempt_time')) {
        attempts.find(row => row.id === payload.p_attempt_id).time_spent_ms += payload.p_delta_ms;
        return Response.json(null);
      }
      if (init.method === 'POST') {
        assert.equal(tables[table], attempts);
        const row = { ...payload, id: uuid(100 + attempts.length), created_at: now };
        attempts.push(row);
        return Response.json([row]);
      }
      let rows = [...tables[table]];
      for (const [key, value] of url.searchParams) {
        if (['select', 'order', 'limit'].includes(key)) continue;
        const filter = key === 'or' ? key + value : key + '.' + value;
        rows = rows.filter(row => matches(row, filter));
      }
      if (url.searchParams.get('limit')) rows = rows.slice(0, Number(url.searchParams.get('limit')));
      if (init.method === 'PATCH') rows.forEach(row => Object.assign(row, payload));
      return Response.json(rows);
    } },
  });
  const modules = {
    'next/server': { after: callback => after.push(callback) },
    '@/lib/api/auth': { requireUser: async () => ({ user: { id: student }, supabase }) },
    '@/lib/api/rateLimit': { rateLimit: async () => ({ ok: true }) },
    '@/lib/api/response': { actionFail: error => ({ ok: false, error }) },
    '@/lib/content/watermark': { applyWatermark: value => value },
    '@/lib/review/queue': { recordQuestionOutcome: async () => {} },
    '@/lib/practice/correct-answer': { extractMcqCorrectId: correct => correct.option_label },
    '@/lib/practice/load-act-question': { gradeActMcq: async (_, id, choice) => ({ isCorrect: choice === 'A', correctOptionId: 'A' }) },
    './act-session-clock': clock,
    '@/lib/practice/attempt-scope': scope,
  };
  const actions = {};
  new Function('require', 'exports', outputText)(id => modules[id] ?? {}, actions);
  async function answer(sessionId, minute, optionId, timeSpentMs, position = 0) {
    now = at(minute);
    const form = new FormData();
    for (const [key, value] of Object.entries({ sessionId, position, optionId, timeSpentMs })) form.set(key, String(value));
    const result = await actions.submitAnswer(null, form);
    assert.equal(result.ok, true, result.error);
    while (after.length) await after.shift()();
    return result;
  }
  return { answer, attempts, completed: () => enrollments.map(row => !!row.completed_at) };
}

for (const testType of ['sat', 'act']) {
  for (const secondStart of [1, 4]) {
    const order = secondStart === 1 ? 'before' : 'after';
    test(`${testType}: separate answers and time when B starts ${order} A answers`, async () => {
      const { answer, attempts, completed } = fixture(testType, { secondStart });
      await answer(a, 3, 'A', 17000);
      assert.deepEqual(completed(), [true, false]);
      await answer(b, 5, 'B', 11000);
      assert.equal(attempts.length, 2);
      assert.deepEqual(attempts.map(r => [r.practice_session_id, r.context_type, r.context_id,
        r.response_text ?? r.selected_option_id, r.is_correct, r.time_spent_ms]), [
        [a, 'assignment', first, 'A', true, 17000],
        [b, 'assignment', second, 'B', false, 11000],
      ]);
      assert.deepEqual(completed(), [true, true]);
    });
  }

  test(`${testType}: an answer in A cannot complete a two-question assignment B`, async () => {
    const { answer, completed } = fixture(testType, { secondQuestions: ['shared', 'other'] });
    await answer(a, 3, 'A', 14000);
    await answer(b, 4, 'B', 19000, 1);
    assert.deepEqual(completed(), [true, false]);
    await answer(b, 5, 'A', 9000);
    assert.deepEqual(completed(), [true, true]);
  });

  test(`${testType}: independent practice and a retry in B keep distinct first answers`, async () => {
    const { answer, attempts, completed } = fixture(testType, { secondQuestions: ['shared', 'other'] });
    await answer(practice, 3, 'A', 9000);
    await answer(b, 4, 'B', 5000);
    await answer(b, 5, 'A', 2000);
    assert.deepEqual(attempts.map(r => [r.practice_session_id, r.is_correct, r.time_spent_ms]),
      [[practice, true, 9000], [b, false, 7000]]);
    assert.deepEqual(completed(), [false, false]);
  });
}

test('act: changing a timed response leaves the independent practice answer untouched', async () => {
  const { answer, attempts } = fixture('act');
  await answer(practice, 3, 'A', 7000);
  const initial = await answer(exam, 4, 'A', 3000);
  const changed = await answer(exam, 5, 'B', 5000);
  assert.equal(initial.isCorrect, null);
  assert.equal(changed.isCorrect, null);
  assert.deepEqual(attempts.map(r => [r.practice_session_id, r.selected_option_id, r.is_correct, r.time_spent_ms]),
    [[practice, 'A', true, 7000], [exam, 'B', false, 8000]]);
});

test('act: resume keeps an older ordinary answer but never adopts a simulated answer', async () => {
  const { answer, attempts } = fixture('act');
  const previous = {
    user_id: student, question_id: 'shared', context_type: null, context_id: null,
    practice_session_id: null, selected_option_id: 'B', is_correct: false, time_spent_ms: 7000,
  };
  attempts.push(
    { ...previous, id: uuid(50), created_at: at(2), source: 'test_sim:' + exam },
    { ...previous, id: uuid(51), created_at: at(3), source: 'practice' },
  );
  await answer(b, 4, 'A', 2000);
  assert.deepEqual(attempts.map(r => [r.id, r.selected_option_id, r.time_spent_ms]),
    [[uuid(50), 'B', 7000], [uuid(51), 'B', 9000]]);
});
