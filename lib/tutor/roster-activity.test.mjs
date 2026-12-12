import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import ts from 'typescript';
import { matchesFocus, unavailableFocus } from '../../app/(tutor)/tutor/roster/roster-focus.ts';
import * as attention from './dashboard-attention.ts';
import * as badges from './nav-badges.ts';
import * as adherence from '../plan/adherence.ts';

async function load(path, modules) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function('require', 'exports', outputText)(id => modules[id] ?? {}, exports);
  return exports;
}
const { loadRosterPerformance } = await load('../../app/(tutor)/tutor/performance/loader.js', {
  '@/lib/practice/superscore': { buildArchiveSummary: () => ({}) },
});
const { loadStudentSignals } = await load('../practice/load-tutor-dashboard.ts', {
  '@/lib/plan/adherence': adherence,
  '@/lib/tutor/dashboard-attention': attention,
  '@/lib/tutor/nav-badges': badges,
});

function db(read) {
  return createClient('https://fixture.invalid', 'fixture', { global: {
    fetch: async (input, init) => {
      const data = read(new URL(input).pathname.split('/').at(-1), JSON.parse(init.body ?? '{}'));
      return data instanceof Response ? data : Response.json(data);
    },
  } });
}

test('one participant in a roster of twenty and a low-volume skill count independently of the SAT heatmap', async () => {
  const students = Array.from({ length: 20 }, (_, i) => ({ id: String(i), is_active: true }));
  const calls = {};
  const supabase = db((source, args) => {
    calls[source] = args;
    if (source === 'profiles') return [...students, { id: 'past', is_active: false }];
    if (source === 'get_roster_activity') return [
      { attempts: 1, correct: 0, students_with_activity: 1 },
      { attempts: 20, correct: 15, students_with_activity: 1 },
    ];
    return [];
  });
  const result = await loadRosterPerformance(supabase);
  assert.equal(result.students.length, 21);
  assert.equal(result.rosterSize, 20);
  assert.equal(result.studentsWithActivity, 1);
  assert.equal(result.totalAttempts, 21);
  assert.deepEqual(result.skills, []);
  assert.equal(result.trend[1].accuracy, 0.75);
  assert.deepEqual(calls.get_roster_activity.p_roster, students.map(s => s.id));
  assert.equal(Date.parse(calls.get_roster_activity.p_until) - Date.parse(calls.get_roster_skill_performance.p_since), 30 * 86400000);
});

test('a roster with no attempts has no active students and no invented accuracy', async () => {
  const result = await loadRosterPerformance(db(table => {
    if (table === 'profiles') return [{ id: 'a' }];
    if (table === 'get_roster_activity') return [{ attempts: 0, correct: 0, students_with_activity: 0 }];
    return [];
  }));
  assert.equal(result.totalAttempts, 0);
  assert.equal(result.studentsWithActivity, 0);
  assert.equal(result.trend[0].accuracy, null);
});

for (const [failure, hidden] of [
  ['practice_test_attempts_v2', []], ['practice_sessions', ['idle']],
  ['study_plans', ['behind', 'testSoon']], ['assignments_v2', ['overdue']],
]) {
  test('roster keeps independent filters when ' + failure + ' is unavailable', async () => {
    const supabase = db(table => {
      if (table === failure) return Response.json({ message: 'Unavailable' }, { status: 400 });
      if (table === 'study_plans') return [{ student_id: 'a', test_type: 'sat',
        plan_tasks: [{ status: 'pending', scheduled_date: '2021-01-01' }] }];
      if (table === 'assignments_v2') return [{ due_date: '2021-01-01', assignment_students_v2: [
        { student_id: 'a', completed_at: null, reviewed_at: null },
        { student_id: 'b', completed_at: null, reviewed_at: '2021-01-02' },
      ] }];
      return [];
    });
    const { signals, unavailable } = await loadStudentSignals(supabase, 'tutor', [{ id: 'a' }, { id: 'b' }]);
    assert.deepEqual(unavailableFocus(unavailable), hidden);
    assert.equal(unavailable.scores, failure === 'practice_test_attempts_v2');
    if (!unavailable.plans) assert.ok(matchesFocus({ signals: signals[0] }, 'behind', Date.now()));
    if (!unavailable.assignments) assert.deepEqual(signals.map(s => s.overdueAssignments), [1, 0]);
    if (unavailable.activity) {
      const reasons = attention.buildAttention(signals, Date.now(), unavailable).flatMap(row => row.reasons);
      assert.ok(!reasons.some(reason => reason.kind === 'idle'));
    }
  });
}
