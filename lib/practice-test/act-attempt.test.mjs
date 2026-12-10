import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('./act-attempt.ts', import.meta.url), 'utf8');
const aliased = source.replace(/'@\/lib\/practice\/([^']+)'/g, (_, module) =>
  JSON.stringify(new URL('../practice/' + module + '.ts', import.meta.url).href));
const { completeActSection, enterActSection } = await import('data:text/javascript;base64,' + Buffer.from(
  ts.transpileModule(aliased, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
  }).outputText,
).toString('base64'));

const user = 'synthetic-user';
const clock = JSON.stringify({ kind: 'practice_test', attempt_id: 'synthetic-attempt' });
function fixture(unscoredOrdinals, size = 45, { finalSection = false, conversion = null } = {}) {
  const ids = Array.from({ length: size }, (_, index) => 'q' + (index + 1));
  const flags = unscoredOrdinals.map((number) => ({ id: 'q' + number }));
  const answers = ids.map((id) => ({
    question_id: id, is_correct: true, created_at: '2026-12-09T12:01:00Z',
  }));
  const writes = [];
  const errors = new Set();
  const session = {
    id: 'synthetic-session', user_id: user, status: 'in_progress', question_ids: ids,
    created_at: '2026-12-09T12:00:00Z', filter_criteria: JSON.parse(clock),
  };
  const attempt = {
    id: 'synthetic-attempt', user_id: user, status: 'in_progress', current_section_index: 0,
    source_test: 'ACT-25MC1', format: 'enhanced',
    sections: [
      { section: 'math', status: 'in_progress', question_ids: ids, session_id: session.id },
      ...(finalSection ? [] : [{ section: 'reading', status: 'pending', question_ids: ['r1'] }]),
    ],
  };
  const db = {
    from(table) {
      let patch;
      let ids;
      const predicates = new Map();
      function result() {
        if (patch) {
          writes.push({ table, patch, predicates });
          if (table === 'practice_sessions') Object.assign(session, patch);
          if (table === 'act_practice_test_attempts') Object.assign(attempt, patch);
          return { data: [{ id: 'updated' }], error: null };
        }
        if (errors.has(table)) return { data: null, error: { message: 'temporary read failure' } };
        switch (table) {
          case 'practice_sessions': return { data: session, error: null };
          case 'act_practice_test_attempts': return { data: attempt, error: null };
          case 'act_questions': return { data: flags.filter(({ id }) => ids.includes(id)), error: null };
          case 'act_attempts': return { data: answers.filter((row) => ids.includes(row.question_id)), error: null };
          case 'act_score_conversion': return { data: conversion, error: null };
          case 'assignments_v2': return { data: [{ id: 'math-assignment', filter_criteria: { sections: 'math' } }], error: null };
          default: throw Error('Unexpected table: ' + table);
        }
      }
      return {
        select() { return this; },
        update(value) { patch = value; return this; },
        eq(key, value) { predicates.set(key, value); return this; },
        in(_key, value) { ids = value; return this; },
        gte() { return this; },
        is() { return this; },
        async maybeSingle() { return result(); },
        then(resolve) { return Promise.resolve(result()).then(resolve); },
      };
    },
  };
  return { db, session, attempt, writes, errors, answers };
}

for (const [form, flags] of [['ACT-25MC1', [7, 16, 29, 40]], ['ACT-25MC5', [8, 18, 28, 38]]]) {
  for (const failedRead of ['act_questions', 'act_attempts']) {
    test(form + ' can retry after a failed ' + failedRead + ' read', async () => {
      const { db, session, attempt, writes, errors, answers } = fixture(flags);
      errors.add(failedRead);
      const failure = await completeActSection(db, user, session.id, clock);
      assert.equal(failure.ok, false);
      assert.match(failure.error, /try again/i);
      assert.deepEqual(writes, []);
      assert.equal(answers.length, 45);
      assert.equal(session.status, 'in_progress');
      assert.equal(attempt.sections[0].raw_correct, undefined);
      assert.equal(attempt.current_section_index, 0);

      errors.clear();
      const success = await completeActSection(db, user, session.id, clock);
      assert.equal(success.ok, true);
      assert.equal(writes[0].predicates.get('filter_criteria'), clock);
      assert.equal(session.status, 'completed');
      assert.equal(attempt.sections[0].raw_correct, 41);
      assert.equal(attempt.sections[0].raw_total, 41);
      assert.equal(attempt.current_section_index, 1);
    });
  }
}

test('a successful empty answer read is a valid zero on a classic form', async () => {
  const { db, session, attempt, answers } = fixture([], 60);
  answers.length = 0;
  const result = await completeActSection(db, user, session.id, clock);
  assert.equal(result.ok, true);
  assert.equal(attempt.sections[0].raw_correct, 0);
  assert.equal(attempt.sections[0].raw_total, 60);
});

test('conversion failure preserves final raw score and allows resume without regrading answers', async () => {
  const { db, session, attempt, writes, errors } = fixture([7, 16, 29, 40], 45, {
    finalSection: true, conversion: { scaled_score: 36 },
  });
  errors.add('act_score_conversion');
  const failed = await completeActSection(db, user, session.id, clock);
  assert.equal(failed.ok, false);
  assert.match(failed.error, /try again/i);
  assert.equal(attempt.status, 'in_progress');
  assert.equal(attempt.current_section_index, 1);
  assert.equal(attempt.sections[0].raw_correct, 41);
  assert.equal(attempt.sections[0].raw_total, 41);
  assert.equal(attempt.math_scaled, undefined);
  assert.deepEqual(writes.map(({ table }) => table), ['practice_sessions', 'act_practice_test_attempts']);

  errors.clear();
  errors.add('act_attempts'); // Resume finalization must not need the saved answers again.
  const result = await enterActSection(db, user, session.id);
  assert.equal(result.ok, true);
  assert.match(result.redirectTo, /\/results$/);
  assert.equal(attempt.status, 'completed');
  assert.equal(attempt.math_scaled, 36);
  assert.equal(attempt.sections[0].raw_correct, 41);
  assert.equal(writes.at(-1).table, 'assignment_students_v2');
});

test('a successful lookup with no conversion row still permits an unscaled result', async () => {
  const { db, session, attempt } = fixture([], 60, { finalSection: true });
  const result = await completeActSection(db, user, session.id, clock);
  assert.equal(result.ok, true);
  assert.equal(attempt.status, 'completed');
  assert.equal(attempt.math_scaled, null);
  assert.equal(attempt.sections[0].raw_correct, 60);
});
