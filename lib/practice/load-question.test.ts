import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import ts from 'typescript';
import * as codes from '../content/act-display-code.ts';
import * as scope from './attempt-scope.ts';
import * as taxonomy from './act-taxonomy.ts';
import * as visibility from './act-visibility.ts';
import * as clock from './act-session-clock.ts';

// Run the real loaders and timing endpoint with an in-memory PostgREST transport.
// The other session's answer is deliberately eligible by student, item and time.
async function compile<T>(path: string, modules: Record<string, unknown>): Promise<T> {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {} as T;
  new Function('require', 'exports', outputText)((id: string) => modules[id] ?? {}, exports);
  return exports;
}

const modules = {
  '@/lib/content/act-display-code': codes,
  '@/lib/practice/attempt-scope': scope,
  '@/lib/practice/act-taxonomy': taxonomy,
  '@/lib/practice/act-visibility': visibility,
  './act-session-clock': clock,
  '@/lib/content/watermark': { applyWatermark: (s: string) => s },
  '@/lib/ui/question-layout': { inferLayoutMode: () => 'single' },
  '@/lib/practice/load-review-data': { loadReviewData: async () => null },
};
const { loadQuestion } = await compile<typeof import('./load-question')>('./load-question.ts', {
  ...modules,
  '@/lib/practice/load-act-question': await compile('./load-act-question.ts', modules),
});

const id = '00000000-0000-4000-8000-000000000001';
const assignment = '00000000-0000-4000-8000-000000000002';

async function fixture(bank: 'sat' | 'act', mode: 'practice' | 'training' = 'practice', timed = false) {
  const session = {
    id, user_id: 'student', test_type: bank, mode, status: 'in_progress',
    current_position: 0, question_ids: ['shared'], created_at: '2026-12-14T11:00:00Z',
    expires_at: '2099-01-01T00:00:00Z',
    filter_criteria: timed ? { kind: 'practice_test' } : { assignment_id: assignment },
  };
  const question = {
    id: 'shared', question_type: 'mcq', is_published: true, section: 'english',
    display_code: bank === 'act' ? 'ACT-E-00023' : 'RW-00100', external_id: 'original', source_ordinal: 7,
  };
  const answer = {
    id: 'own', question_id: 'shared', response_text: 'A', selected_option_id: 'A',
    is_correct: false, created_at: '2026-12-14T11:03:00Z',
  };
  const other = { ...answer, id: 'other', selected_option_id: 'B', is_correct: true };
  const own: typeof answer[] = [];
  const deltas: unknown[] = [];
  const expectedFilter = '(' + scope.sessionAttemptFilter(id, bank, timed ? null : assignment) + ')';
  const supabase = createClient('https://fixture.invalid', 'fixture', {
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      const table = url.pathname.split('/').at(-1);
      if (table === 'practice_sessions') return Response.json([session]);
      if (table === 'questions_v2' || table === 'act_questions') return Response.json([question]);
      if (table === (bank === 'act' ? 'act_attempts' : 'attempts')) {
        const params = url.searchParams;
        const matched = params.get('or') === expectedFilter
          && params.get('user_id') === 'eq.student'
          && params.get('created_at') === 'gte.' + session.created_at;
        return Response.json(matched ? own : [other]);
      }
      if (table?.startsWith('increment_')) deltas.push(JSON.parse(String(init?.body)));
      return Response.json([]);
    } },
  });
  const load = async () => {
    const result = await loadQuestion({ supabase, userId: session.user_id, role: 'student' }, { sessionId: id, position: 0 });
    assert.equal(result.kind, 'ok');
    return result.payload;
  };
  const identity = (x: unknown) => x;
  const { POST } = await compile<{ POST: (req: Request) => Promise<unknown> }>('../../app/api/practice/time-ping/route.ts', {
    ...modules,
    '@/lib/api/auth': { requireUser: async () => ({ user: { id: session.user_id }, supabase }) },
    '@/lib/api/response': { ok: identity, fail: (msg: string) => { throw new Error(msg); }, apiRoute: identity },
    '@/lib/api/rateLimit': { rateLimit: async () => ({ ok: true }) },
  });
  const ping = () => POST(new Request('https://fixture.invalid/', {
    method: 'POST', body: JSON.stringify({ sessionId: id, position: 0, timeSpentMs: 785 }),
  }));
  return { load, ping, deltas, session, save: () => own.push(answer) };
}

for (const bank of ['sat', 'act'] as const) {
  test(bank + ' resume, map and final time ping use the same session as the answer', async () => {
    const { load, ping, deltas, session, save } = await fixture(bank);
    const untouched = await load();
    assert.equal(untouched.initialAttempt, null);
    assert.equal(untouched.question.externalId, bank === 'act' ? 'ACT-E-00023' : 'RW-00100');
    assert.equal(untouched.question.qrefOrdinal, bank === 'act' ? 7 : null);
    assert.equal(untouched.mapItems[0].status, 'unanswered');
    assert.deepEqual(await ping(), { skipped: true });
    assert.deepEqual(deltas, []);
    save();
    const resumed = await load();
    assert.equal(resumed.initialAttempt?.selectedOptionId, 'A');
    assert.equal(resumed.mapItems[0].status, 'incorrect');
    session.status = 'completed';
    assert.deepEqual(await ping(), { recorded: true });
    assert.deepEqual(deltas, [{ p_attempt_id: 'own', p_delta_ms: 785 }]);
  });
}

test('training retains historical map colors but starts with no prior selection', async () => {
  const { load } = await fixture('sat', 'training');
  const result = await load();
  assert.equal(result.initialAttempt, null);
  assert.equal(result.mapItems[0].status, 'correct');
});

test('a timed ACT section resumes its own selection without exposing the grade', async () => {
  const { load, save } = await fixture('act', 'practice', true);
  assert.equal((await load()).mapItems[0].status, 'unanswered');
  save();
  const result = await load();
  assert.equal(result.initialAttempt?.selectedOptionId, 'A');
  assert.equal(result.initialAttempt?.isCorrect, null);
  assert.equal(result.initialAttempt?.correctOptionId, null);
  assert.equal(result.mapItems[0].status, 'answered');
});
