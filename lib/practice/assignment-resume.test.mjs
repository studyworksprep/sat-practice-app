import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { loadResumableAssignments } from './assignment-resume.ts';

const rows = [
  { id: 'lesson', assignment_type: 'lesson', lesson_id: 'math' },
  { id: 'finished', assignment_type: 'lesson', lesson_id: 'other', student_completed_at: '2026-01-01' },
  { id: 'test', assignment_type: 'practice_test', test_type: 'sat', practice_test_id: 'form' },
  { id: 'different-test', assignment_type: 'practice_test', test_type: 'sat', practice_test_id: 'other' },
];

for (const failed of [null, 'lesson_progress', 'practice_test_attempts_v2']) {
  test('student assignment resume labels use open work only, with failed read ' + failed, async () => {
    const calls = [];
    const client = createClient('https://fixture.invalid', 'fixture', { global: {
      fetch: async input => {
        const url = new URL(input);
        const table = url.pathname.split('/').at(-1);
        const params = url.searchParams;
        calls.push(table);
        if (table === failed) return Response.json({ message: 'unavailable' }, { status: 400 });
        if (table === 'lesson_progress') {
          assert.equal(params.get('student_id'), 'eq.student');
          assert.equal(params.get('completed_at'), 'is.null');
          assert.equal(params.get('lesson_id'), 'in.(math)');
          return Response.json([{ lesson_id: 'math' }]);
        }
        assert.equal(params.get('user_id'), 'in.(student)');
        assert.equal(params.get('status'), 'in.(in_progress)');
        return Response.json([{ user_id: 'student', status: 'in_progress', practice_test_id: 'form' }],
          { headers: { 'Content-Range': '0-0/1' } });
      },
    } });
    const result = await loadResumableAssignments(client, 'student', rows);
    assert.deepEqual(calls.sort(), ['lesson_progress', 'practice_test_attempts_v2']);
    assert.deepEqual([...result].sort(), failed === 'lesson_progress' ? ['test']
      : failed ? ['lesson'] : ['lesson', 'test']);
  });
}
