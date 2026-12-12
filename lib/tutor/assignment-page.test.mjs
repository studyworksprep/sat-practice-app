import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { loadAssignmentPage } from '../../app/(tutor)/tutor/assignments/assignment-page.ts';
import { isPastDueDate } from '../formatters.js';

const teacher = '10000000-0000-0000-0000-000000000001';
const options = { section: 'active', nowMs: new Date(2026, 10, 15).getTime() };
const row = {
  id: '20000000-0000-0000-0000-000000000001',
  title: null, created_at: '2026-11-01T00:00:00Z', archived_at: null, due_date: '2026-11-14',
  assignment_type: 'questions', test_type: 'sat', studentNames: ['Lin'],
  studentCount: 1, reviewedCount: 0, completedCount: 0, reviewedUnfinished: false, overdue: true,
  single: { studentId: '30000000-0000-0000-0000-000000000001', studentName: 'Lin',
    assignedAt: '2026-11-02T00:00:00Z', completedAt: null },
};
const result = {
  view: { items: [row], page: 1, totalCount: 1, totalPages: 1 },
  counts: { active: 1200, reviewed: 10, archived: 57 },
  totalAssignments: 1250, totalCompletions: 90, overdueCount: 5,
};

function fixture(data, status = 200) {
  const requests = [];
  const client = createClient('https://fixture.invalid', 'fixture', {
    global: { fetch: async (input, init) => {
      requests.push({ path: new URL(input).pathname, method: init.method, body: JSON.parse(init.body) });
      return Response.json(data, { status });
    } },
  });
  return { client, requests };
}

test('reads one page by RPC with literal name search, ordering, and local date cutoff', async () => {
  const { client, requests } = fixture(result);
  const page = await loadAssignmentPage(client, teacher, {
    ...options, q: '  Lin_%  ', sort: 'most-progress', page: 1e14,
  });
  assert.deepEqual(page, result);
  assert.deepEqual(requests, [{ path: '/rest/v1/rpc/tutor_assignment_page', method: 'POST', body: {
    p_teacher_id: teacher, p_section: 'active', p_search: 'Lin_%', p_sort: 'most-progress',
    p_page: 2147483647, p_as_of: '2026-11-14',
  } }]);
});

test('defaults are bounded and the late cutoff agrees with the sidebar before and at midnight', async () => {
  const { client, requests } = fixture(result);
  for (const nowMs of [options.nowMs - 1, options.nowMs]) {
    await loadAssignmentPage(client, teacher, { nowMs, section: 'reviewed', page: -1 });
    const { body } = requests.at(-1);
    assert.equal(body.p_section, 'reviewed');
    assert.equal(body.p_page, 1);
    assert.equal(body.p_sort, 'newest');
    assert.equal(body.p_search, '');
    assert.equal(body.p_as_of >= row.due_date, isPastDueDate(row.due_date, nowMs));
  }
});

test('fails on RPC errors and malformed or oversized pages instead of showing an empty list', async () => {
  const failed = fixture({ message: 'permission denied', code: '42501' }, 403);
  await assert.rejects(loadAssignmentPage(failed.client, teacher, options), { code: '42501' });
  for (const bad of [null, {}, { ...result, counts: null },
    { ...result, view: { ...result.view, items: [{ ...row, single: null }] } },
    { ...result, view: { ...result.view, items: Array(13).fill(row) } },
  ]) {
    const { client } = fixture(bad);
    await assert.rejects(loadAssignmentPage(client, teacher, options), /Invalid assignment page/);
  }
});
