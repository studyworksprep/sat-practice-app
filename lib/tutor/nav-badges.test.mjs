// Tutor sidebar counts for roster, outgoing assignments, and training.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import {
  assignmentSignals,
  buildTutorNavBadges,
  countBehindStudents,
  countLateAssignments,
  isLateAssignment,
  loadTutorNavBadges,
} from './nav-badges.ts';

const TODAY = '2026-11-04';
const NOW = new Date(2026, 10, 4, 12).getTime(); // Nov 4, local noon

const task = (scheduled_date, status) => ({ scheduled_date, status });
const behindPlan = (student_id) => ({
  student_id,
  plan_tasks: [task('2026-11-01', 'pending'), task('2026-11-02', 'pending'), task('2026-11-03', 'completed')],
});
const onTrackPlan = (student_id) => ({
  student_id,
  plan_tasks: [task('2026-11-01', 'completed'), task('2026-11-02', 'completed')],
});

test('counts active students whose plan is behind', () => {
  const plans = [behindPlan('a'), behindPlan('b'), onTrackPlan('c')];
  assert.equal(countBehindStudents(plans, new Set(['a', 'b', 'c']), TODAY), 2);
});

test('archived students are not counted as behind', () => {
  const plans = [behindPlan('a'), behindPlan('gone')];
  assert.equal(countBehindStudents(plans, new Set(['a']), TODAY), 1);
});

test('a student with two plan rows counts once', () => {
  assert.equal(countBehindStudents([behindPlan('a'), behindPlan('a')], new Set(['a']), TODAY), 1);
});

const assignment = (over) => ({
  due_date: '2026-11-01',
  archived_at: null,
  assignment_students_v2: [{ completed_at: null }],
  ...over,
});

test('past due with an unfinished student is late', () => {
  assert.equal(isLateAssignment(assignment({}), NOW), true);
});

test('everyone finished means not late, even past due', () => {
  const row = assignment({ assignment_students_v2: [{ completed_at: '2026-11-02T10:00:00Z' }] });
  assert.equal(isLateAssignment(row, NOW), false);
});

test('due today is not late yet; archived and undated never are', () => {
  assert.equal(isLateAssignment(assignment({ due_date: TODAY }), NOW), false);
  assert.equal(isLateAssignment(assignment({ archived_at: '2026-11-03T00:00:00Z' }), NOW), false);
  assert.equal(isLateAssignment(assignment({ due_date: null }), NOW), false);
  assert.equal(isLateAssignment(assignment({ assignment_students_v2: [] }), NOW), false);
});

test('countLateAssignments counts only late rows', () => {
  const rows = [assignment({}), assignment({}), assignment({ due_date: '2026-12-01' })];
  assert.equal(countLateAssignments(rows, NOW), 2);
});

test('badges appear only for non-zero counts', () => {
  assert.deepEqual(buildTutorNavBadges({ behind: 0, late: 0, trainingPending: 0 }), {});
  assert.deepEqual(buildTutorNavBadges({ behind: 2, late: 7, trainingPending: 1 }), {
    '/tutor/roster': { label: '2 behind', tone: 'neutral' },
    '/tutor/assignments': { label: '7 late', tone: 'alert' },
    '/tutor/training/assignments': { label: '1 pending', tone: 'neutral' },
  });
});

test('loads a count for the signed-in trainee’s open SAT assignments', async () => {
  const requests = [];
  const supabase = createClient('http://localhost:54321', 'test-key', {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: {
      fetch: async (url, init) => {
        if (!url.includes('/assignment_students_v2?')) return Response.json([]);
        requests.push({ url: new URL(url), method: init.method, prefer: init.headers.get('prefer') });
        return new Response(null, { headers: { 'content-range': '0-1/2' } });
      },
    },
  });

  const badges = await loadTutorNavBadges(supabase, 'trainee', 'teacher');
  assert.deepEqual(badges, { '/tutor/training/assignments': { label: '2 pending', tone: 'neutral' } });
  assert.equal(requests.length, 1);
  const [{ url, method, prefer }] = requests;
  assert.equal(method, 'HEAD');
  assert.equal(prefer, 'count=exact');
  assert.equal(url.searchParams.get('select'), 'assignment:assignments_v2!inner(id)');
  assert.equal(url.searchParams.get('student_id'), 'eq.trainee');
  assert.equal(url.searchParams.get('test_type'), 'eq.sat');
  assert.equal(url.searchParams.get('completed_at'), 'is.null');
  assert.equal(url.searchParams.get('assignment.archived_at'), 'is.null');
  assert.equal(url.searchParams.get('assignment.deleted_at'), 'is.null');
});

test('dashboard and sidebar agree on mixed groups and reviewed unfinished students stay open', () => {
  const copy = (student_id, completed_at = null, reviewed_at = null) => ({ student_id, completed_at, reviewed_at });
  const mixed = assignment({ assignment_students_v2: [
    copy('reviewed', null, TODAY), copy('unfinished'), copy('another'), copy('finished', TODAY),
  ] });
  const reviewed = assignment({ assignment_students_v2: [copy('reviewed', null, TODAY)] });
  const future = assignment({ due_date: '2026-11-30', assignment_students_v2: [copy('unfinished')] });
  const rows = [mixed, reviewed, future, { ...mixed, archived_at: TODAY }];
  const result = assignmentSignals(rows, NOW);
  assert.equal(result.lateAssignments, countLateAssignments(rows, NOW));
  assert.equal(result.lateAssignments, 1);
  assert.deepEqual(Object.fromEntries(result.openByStudent), { reviewed: 2, unfinished: 2, another: 1 });
  assert.deepEqual(Object.fromEntries(result.overdueByStudent), { unfinished: 1, another: 1 });
});
