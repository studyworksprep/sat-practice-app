import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { createClient } from '@supabase/supabase-js';

// Load the production actions with a recording Next cache and a local
// PostgREST response fixture. A redirect ends the action, as in Next.
async function compile(path, modules) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const actions = {};
  new Function('require', 'exports', outputText)(id => modules[id] ?? {}, actions);
  return actions;
}

async function setup({ status = 'in_progress', failingTable } = {}) {
  const events = [];
  const supabase = createClient('https://fixture.invalid', 'fixture', {
    global: { fetch: async (input, init) => {
      const table = new URL(input).pathname.split('/').at(-1);
      if (table === failingTable) return Response.json({ message: 'Write failed' }, { status: 400 });
      if (table === 'questions_v2') return Response.json([{ id: 'q' }]);
      events.push(init.method + ' ' + table);
      if (init.method === 'POST') return Response.json({ id: 's' });
      return Response.json([{ id: 'a' }]);
    } },
  });
  const modules = {
    'next/cache': { revalidatePath: path => events.push(path) },
    'next/navigation': { redirect: path => { events.push('redirect ' + path); throw new Error('redirect'); } },
    '@/lib/api/auth': { requireUser: async () => ({ user: { id: 'student' }, supabase }) },
    '@/lib/api/rateLimit': { rateLimit: async () => ({ ok: true }) },
    '@/lib/api/response': { actionOk: () => ({ ok: true }), actionFail: error => ({ ok: false, error }) },
    '@/lib/practice-test/act-attempt': {
      loadOwnActAttempt: async () => ({ status, sections: [{ session_id: 's', status: 'in_progress' }] }),
      attemptPath: id => '/practice/test/act/attempt/' + id,
      enterActSection: async () => ({ ok: true, redirectTo: '/practice/s/s/0' }),
    },
    '@/lib/practice/act-test-plan': { parsePlan: sections => sections },
  };
  modules['@/lib/practice/invalidate'] = await compile('./invalidate.ts', modules);
  const tests = await compile('../../app/(student)/practice/tests/actions.ts', modules);
  const form = new FormData();
  form.set('attempt_id', 'a');
  return { events, modules, tests, form };
}

test('abandoning an ACT section clears the resumable attempt and list after both writes', async () => {
  const { events, tests, form } = await setup();
  assert.equal((await tests.abandonActPracticeTest(null, form)).ok, true);
  assert.deepEqual(events.slice(0, 2), ['PATCH practice_sessions', 'PATCH act_practice_test_attempts']);
  assert.deepEqual(new Set(events.slice(2)), new Set([
    '/dashboard', '/practice/tests', '/assignments', '/practice/test/act/attempt/a',
  ]));
});

test('a failed ACT section write allows retry without abandoning its parent', async () => {
  const { events, tests, form } = await setup({ failingTable: 'practice_sessions' });
  assert.equal((await tests.abandonActPracticeTest(null, form)).ok, false);
  assert.deepEqual(events, []);
});

test('a stale tab abandoning an already-ended test refreshes without writing again', async () => {
  const { events, tests, form } = await setup({ status: 'completed' });
  assert.equal((await tests.abandonActPracticeTest(null, form)).ok, true);
  assert.ok(events.includes('/practice/tests'));
  assert.ok(events.every(e => e.startsWith('/')));
});

test('entering a timed section refreshes the list before redirecting to the runner', async () => {
  const { events, tests, form } = await setup();
  await assert.rejects(tests.startActSection(null, form), /redirect/);
  assert.ok(events.includes('/practice/tests'));
  assert.equal(events.at(-1), 'redirect /practice/s/s/0');
});

test('a new independent set is visible on an immediate return to the dashboard or history', async () => {
  const { events, modules, form } = await setup();
  const { createSession } = await compile('../../app/(student)/practice/start/actions.js', modules);
  form.set('explicit_question_id', 'q');
  await assert.rejects(createSession(null, form), /redirect/);
  assert.deepEqual(events, [
    'POST practice_sessions', '/dashboard', '/practice/start', '/practice/history', 'redirect /practice/s/s/0',
  ]);
});
