import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { actAssignmentFilter, belongsToAssignment } from '../practice/assignment-attempt.ts';
import { isLateAssignment } from './nav-badges.ts';
import { assignmentArchiveCopy, paginate, filterAndSort } from '../../app/(tutor)/tutor/assignments/helpers.ts';
import { loadAssignmentList } from '../../app/(tutor)/tutor/assignments/load-assignment-list.ts';

import { isUntouched, studentReportHref, studentState } from '../../app/(tutor)/tutor/assignments/[id]/detail-model.ts';

const date = '2026-11-01T00:00:00Z';
const options = { section: 'active', nowMs: Date.parse(date) };
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

// Simulate the page RPC with the original in-memory reference implementation.
// The production SQL and its permissions run separately in tests/sql/assignment-page.sql.
function fixturePage(assignments, { p_section: section, p_search: q, p_sort: sort, p_page: page }) {
  const nowMs = options.nowMs;
  const summaries = assignments.map(({ recipients, ...row }) => {
    const students = [...(recipients ?? [])].sort((a, b) => a.student_id.localeCompare(b.student_id));
    const names = students.map(({ student }) =>
      [student?.first_name, student?.last_name].filter(Boolean).join(' ') || student?.email || '');
    return {
      title: null, due_date: null, archived_at: null, assignment_type: 'lesson', test_type: 'sat',
      ...row,
      studentNames: names,
      studentCount: students.length,
      completedCount: students.filter((student) => student.completed_at).length,
      reviewedCount: students.filter((student) => student.reviewed_at).length,
      reviewedUnfinished: students.some((student) => student.reviewed_at && !student.completed_at),
      overdue: isLateAssignment({ ...row, assignment_students_v2: students }, nowMs),
      single: students.length === 1 ? {
        studentId: students[0].student_id,
        studentName: names[0] || 'Student',
        assignedAt: students[0].created_at ?? row.created_at,
        completedAt: students[0].completed_at ?? null,
      } : null,
    };
  });

  const sections = { active: [], reviewed: [], archived: [] };
  for (const row of summaries) {
    if (row.archived_at) sections.archived.push(row);
    // Reviewed only once every student finished and was reviewed. Work a
    // student never finished stays Active (flagged) even when reviewed:
    // it is still open on their dashboard until the tutor archives it.
    else if (row.studentCount > 0 && row.reviewedCount === row.studentCount
      && !row.reviewedUnfinished) sections.reviewed.push(row);
    else sections.active.push(row);
  }
  const view = paginate(filterAndSort(sections[section], { q, sort }), page);

  return {
    view,
    counts: { active: sections.active.length, reviewed: sections.reviewed.length, archived: sections.archived.length },
    totalAssignments: sections.active.reduce((sum, row) => sum + row.studentCount, 0),
    totalCompletions: sections.active.reduce((sum, row) => sum + row.completedCount, 0),
    overdueCount: sections.active.filter((row) => row.overdue).length,
  };
}

function fixture(selectRows) {
  const requests = [];
  const client = createClient('https://fixture.invalid', 'fixture', {
    global: { fetch: async (input, init) => {
      const url = new URL(input);
      const table = url.pathname.split('/').at(-1);
      const params = url.searchParams;
      const counted = new Headers(init?.headers).get('prefer')?.includes('count=exact') ?? false;
      requests.push({ table, params, counted, length: url.href.length });
      if (table === 'tutor_assignment_page') {
        const args = JSON.parse(init.body);
        const rows = selectRows('assignments_v2', new URLSearchParams({ teacher_id: 'eq.' + args.p_teacher_id }));
        if (rows instanceof Response) return rows;
        return Response.json(fixturePage(rows, args));
      }
      const rows = selectRows(table, params);
      if (rows instanceof Response) return rows;
      const start = Number(params.get('offset') ?? 0);
      const data = rows.slice(start, start + Number(params.get('limit') ?? 1000));
      return Response.json(data, { headers: counted ? { 'Content-Range': `${start}-${start + data.length - 1}/${rows.length}` } : {} });
    } },
  });
  return { client, requests };
}

const embed = (rows, recipients) => rows.map(row => ({
  ...row, recipients: recipients.filter(r => r.assignment_id === row.id),
}));

function inValues(params, key) {
  return params.get(key)?.slice(4, -1).split(',') ?? [];
}

test('manager history is searchable past 1,000 rows and detail requests stay bounded to the selected page', async () => {
  const history = Array.from({ length: 1200 }, (_, i) => ({
    id: id(i), title: String(i), created_at: date, archived_at: i >= 1100 ? date : null,
    assignment_type: 'questions', test_type: 'sat', due_date: null,
  }));
  const recipients = history.map((row, i) => ({
    assignment_id: row.id, student_id: id(2000 + i), completed_at: i < 200 ? date : null,
    student: { first_name: i === 1099 ? 'Find Me' : 'Student' },
  }));
  const withRecipients = embed(history, recipients);
  const { client, requests } = fixture((table, params) => {
    assert.notEqual(table, 'assignment_students_v2');
    if (table === 'assignments_v2') {
      assert.equal(params.get('teacher_id'), 'eq.manager');
      if (!params.has('id')) return withRecipients;
      return inValues(params, 'id').map(id => ({ id, question_ids: [] }));
    }
    return [];
  });
  const list = await loadAssignmentList(client, 'manager', { ...options, q: 'find me' });
  assert.deepEqual(list.view.items.map(row => row.id), [id(1099)]);
  assert.deepEqual(list.counts, { active: 1100, reviewed: 0, archived: 100 });
  assert.equal(list.totalAssignments, 1100);
  assert.equal(requests.filter(r => r.table === 'tutor_assignment_page').length, 1);
  assert.ok(requests.filter(r => r.table === 'assignments_v2').every(r => r.params.has('id')));
  assert.equal(list.totalCompletions, 200);
  const archived = await loadAssignmentList(client, 'manager', { ...options, section: 'archived', page: 2 });
  const archiveIds = history.slice(1112, 1124).map(row => row.id);
  assert.deepEqual(archived.view.items.map(row => row.id), archiveIds);
  assert.deepEqual(requests.filter(r => r.table === 'attempts').map(r => inValues(r.params, 'context_id')),
    [[id(1099)], archiveIds]);
  assert.ok(requests.every(r => r.length < 3500));
});

test('retries, shared questions, ACT session windows and completed report links keep their original meaning', async () => {
  const sat = id(1), act = id(2), older = id(3);
  const questions = Array.from({ length: 140 }, (_, i) => id(i + 100));
  const q = questions[0];
  const rows = [sat, act, older].map((id, i) => ({
    id, assignment_type: 'questions', test_type: i ? 'act' : 'sat', created_at: date,
  }));
  const attempt = (correct, time) => ({ user_id: id(4), question_id: q, is_correct: correct, created_at: time });
  const { client, requests } = fixture((table, params) => {
    if (table === 'assignments_v2') return params.has('id')
      ? rows.map(row => ({ id: row.id, question_ids: row.id === act ? questions : [q] }))
      : rows.map(row => ({ ...row, recipients: [{ student_id: id(4), completed_at: date }] }));
    if (table === 'attempts') return [
      { ...attempt(true, '2026-10-01'), context_type: 'assignment', context_id: sat },
      { ...attempt(false, date), context_type: 'assignment', context_id: sat },
      { ...attempt(true, '2026-11-03'), context_type: 'assignment', context_id: sat },
    ];
    if (table === 'practice_sessions') {
      assert.equal(params.get('created_at'), 'gte.' + date);
      return [
      { id: 'newest', assignment_id: act, user_id: id(4), created_at: date },
      { id: 'earlier', assignment_id: act, user_id: id(4), created_at: '2026-09-01' },
      ];
    }
    assert.equal(table, 'act_attempts');
    return params.get('or').includes(q)
      ? [attempt(false, '2026-10-01'), attempt(true, date)] : [];
  });
  const { view } = await loadAssignmentList(client, 'manager', options);
  const progress = view.items.map(({ single }) => [single.total, single.done, single.correct, single.reportSessionId]);
  assert.deepEqual(progress, [[1, 1, 0, null], [140, 1, 1, 'newest'], [1, 1, 0, null]]);
  assert.ok(requests.every(r => r.length < 3500));
  assert.equal(requests.filter(r => r.table === 'attempts').length, 1);
  assert.equal(requests.filter(r => r.table === 'practice_sessions').length, 1);
  assert.equal(requests.filter(r => r.table === 'act_attempts').length, 2);
});

test('a failed database request reaches the error boundary instead of reporting an empty list', async () => {
  const { client } = fixture(() => Response.json({ message: 'fixture failure', code: '42501' }, { status: 403 }));
  await assert.rejects(loadAssignmentList(client, 'manager', options), { message: 'fixture failure' });
});

test('cohort search and progress sorting use every recipient without reading individual attempts', async () => {
  const rows = ['partial', 'complete'].map(id => ({ id, created_at: date, due_date: '2026-10-01' }));
  const { client, requests } = fixture((table, params) => {
    if (table === 'assignments_v2') return rows.map(row => ({ ...row, recipients: [
      { student_id: 'b', student: { first_name: 'Bob' }, completed_at: row.id === 'complete' ? date : null },
      { student_id: 'a', student: { first_name: 'Anna' }, completed_at: date },
    ] }));
    assert.fail('Unexpected detail request to ' + table + ': ' + params);
  });
  const result = await loadAssignmentList(client, 'manager', {
    ...options, q: 'bob', sort: 'most-progress',
  });
  assert.deepEqual(result.view.items.map(row => [row.id, row.completedCount, row.studentCount]),
    [['complete', 2, 2], ['partial', 1, 2]]);
  assert.equal(result.overdueCount, 1);
  requests.length = 0;
  const empty = await loadAssignmentList(client, 'manager', { ...options, q: 'nobody' });
  assert.equal(empty.view.items.length, 0);
  assert.equal(empty.totalAssignments, 4);
  assert.ok(requests.every(({ params }) => !params.has('id')));
});

test('review applies per recipient, unfinished work stays active, archive takes precedence, and undo restores the correct list', async () => {
  const rows = ['single', 'group', 'empty'].map(id => ({ id, created_at: date, due_date: '2026-10-01', archived_at: null }));
  const recipients = [
    { assignment_id: 'single', student_id: 'a', reviewed_at: date, completed_at: date },
    { assignment_id: 'group', student_id: 'a', reviewed_at: date, completed_at: null },
    { assignment_id: 'group', student_id: 'b', reviewed_at: null, completed_at: date },
  ];
  const { client } = fixture((table, params) => {
    if (table === 'assignments_v2') {
      if (params.has('id')) return rows;
      return embed(rows, recipients);
    }
    return [];
  });
  const list = (section) => loadAssignmentList(client, 'manager', { ...options, section });
  const ids = async section => (await list(section)).view.items.map(r => r.id);
  const active = await list('active');
  assert.deepEqual(active.counts, { active: 2, reviewed: 1, archived: 0 });
  assert.equal(active.overdueCount, 0);
  assert.deepEqual(await ids('active'), ['group', 'empty']);
  const group = active.view.items.find(row => row.id === 'group');
  assert.deepEqual(assignmentArchiveCopy(group.studentCount, false), {
    accessibleLabel: 'Archive assignment for all 2 students',
    notice: 'Archiving hides this assignment for all 2 assigned students.',
  });
  assert.deepEqual(await ids('reviewed'), ['single']);

  recipients[2].reviewed_at = date;
  // Everyone reviewed, but student a never finished: the work is still
  // open on a's dashboard, so it stays Active and flagged.
  const unfinished = await list('active');
  assert.deepEqual(unfinished.view.items.map(r => [r.id, r.reviewedUnfinished]), [['group', true], ['empty', false]]);
  assert.deepEqual(await ids('reviewed'), ['single']);
  recipients[1].completed_at = date;
  assert.deepEqual(await ids('reviewed'), ['single', 'group']);
  rows[1].archived_at = date;
  assert.deepEqual(await ids('reviewed'), ['single']);
  assert.deepEqual(await ids('archived'), ['group']);
  const archivedGroup = (await list('archived')).view.items[0];
  assert.deepEqual(assignmentArchiveCopy(archivedGroup.studentCount, true), {
    accessibleLabel: 'Restore assignment for all 2 students',
    notice: 'Restoring shows this assignment for all 2 assigned students.',
  });
  assert.deepEqual(assignmentArchiveCopy(1, false), { accessibleLabel: 'Archive assignment', notice: null });
  rows[1].archived_at = null;
  assert.deepEqual(await ids('reviewed'), ['single', 'group']);
  recipients[1].completed_at = null;
  recipients[1].reviewed_at = null;
  const reopened = await list('active');
  assert.deepEqual(reopened.view.items.map(r => r.id), ['group', 'empty']);
  assert.equal(reopened.overdueCount, 1);
});

test('practice test cards batch visible copies and resolve only matching reports or plans', async () => {
  const done = '2026-11-04T00:00:00Z';
  const copy = (id, test_type, student_id, completed_at, sections) => ({
    id, assignment_type: 'practice_test', test_type, created_at: date,
    practice_test_id: test_type === 'sat' ? 'sat-form' : null,
    act_source_test: test_type === 'act' ? 'act-form' : null,
    filter_criteria: { sections },
    recipients: [{ student_id, completed_at, created_at: '2026-11-02T00:00:00Z' }],
  });
  const assignments = [
    copy('sat', 'sat', 's1', done), copy('stale', 'sat', 's2', done), copy('sat-open', 'sat', 's3', null),
    copy('act', 'act', 's1', done, 'math'), copy('act-open', 'act', 's2', null, ['reading', 'math']),
    copy('act-whole', 'act', 's2', null, 'all'), copy('act-wrong', 'act', 's1', done, 'english'),
  ];
  const sat = { practice_test_id: 'sat-form', user_id: 's1', status: 'completed' };
  const act = { source_test: 'act-form', user_id: 's1', status: 'completed', format: 'classic' };
  const plan = (...sections) => sections.map(section => ({ section, status: 'completed', question_ids: [] }));
  const { client, requests } = fixture((table) => {
    if (table === 'assignments_v2') return assignments;
    if (table === 'practice_test_attempts_v2') return [
      { ...sat, id: 'retake', finished_at: '2026-11-05' },
      { ...sat, id: 'wrong', practice_test_id: 'other', finished_at: done },
      { ...sat, id: 'right', finished_at: '2026-11-03' },
      { ...sat, user_id: 's2', id: 'old', finished_at: date },
      { ...sat, user_id: 's3', id: 'active', status: 'in_progress' },
    ];
    if (table === 'act_practice_test_attempts') return [
      { ...act, id: 'other-section', finished_at: done, sections: plan('reading') },
      { ...act, id: 'math', finished_at: '2026-11-03', sections: plan('reading', 'math') },
      { ...act, id: 'active', status: 'in_progress', user_id: 's2',
        sections: plan('reading', 'math').map(s => ({ ...s, status: 'pending' })) },
    ];
    assert.fail('Unexpected request to ' + table);
  });
  const { view } = await loadAssignmentList(client, 'teacher', options);
  const tests = Object.fromEntries(view.items.map(row => [row.id, row.single.test]));
  assert.equal(tests.sat.reportHref, '/tutor/students/s1/tests/right/results');
  assert.equal(tests.act.reportHref, '/tutor/students/s1/tests/math/results');
  assert.equal(tests.stale.reportHref, null);
  assert.equal(tests['act-wrong'].reportHref, null);
  assert.deepEqual(tests['sat-open'], { started: true, reportHref: null });
  assert.deepEqual(tests['act-open'], { started: true, reportHref: null });
  assert.equal(tests['act-whole'].started, false);
  for (const table of ['practice_test_attempts_v2', 'act_practice_test_attempts']) {
    const queries = requests.filter(r => r.table === table);
    assert.equal(queries.length, 1);
    assert.equal(queries[0].counted, true);
    assert.deepEqual(inValues(queries[0].params, 'user_id').sort(), table.startsWith('act') ? ['s1', 's2'] : ['s1', 's2', 's3']);
  }
});

test('test detail shows progress and report links, with overdue status specific to each student', () => {
  const model = { kind: 'other', isOverdue: true };
  const student = { done: 0, test: { started: true, reportHref: null } };
  assert.equal(studentState(student, model), 'overdue');
  assert.equal(studentState({ ...student, reviewedAt: date }, model), 'in_progress');
  assert.equal(studentState(student, { ...model, isOverdue: false }), 'in_progress');
  assert.equal(isUntouched(student), false);
  assert.equal(studentReportHref(student, model), null);
  const href = '/tutor/students/student/tests/attempt/results';
  assert.equal(studentReportHref({ ...student, completedAt: date, test: { reportHref: href } }, model), href);
});

test('one ACT request covers a page of students without reading other student/question pairs', async () => {
  const common = Array.from({ length: 45 }, (_, i) => id(200 + i));
  const rows = Array.from({ length: 12 }, (_, i) => ({
    id: id(i), assignment_type: 'questions', test_type: 'act', created_at: date,
    recipients: [{ student_id: id(100 + i) }],
    question_ids: i < 10 ? (i % 2 ? [...common].reverse() : common) : [id(300 + i)],
  }));
  const { client, requests } = fixture((table, params) => {
    if (table === 'assignments_v2') return rows;
    if (table === 'practice_sessions') return [];
    assert.equal(table, 'act_attempts');
    const groups = [...params.get('or').matchAll(/and\(user_id\.in\.\(([^)]+)\),question_id\.in\.\(([^)]+)\)\)/g)];
    const requested = groups.flatMap(([, users, questions]) =>
      users.split(',').flatMap(uid => questions.split(',').map(q => uid + ':' + q)));
    const expected = rows.flatMap(r => r.question_ids.map(q => r.recipients[0].student_id + ':' + q));
    assert.deepEqual(requested.sort(), expected.sort());
    assert.equal(params.get('order'), 'created_at.asc,id.asc');
    return rows.map((r, i) => ({
      user_id: r.recipients[0].student_id, question_id: r.question_ids[0],
      created_at: date, is_correct: i % 2 === 0,
    }));
  });
  const { view } = await loadAssignmentList(client, 'manager', options);
  assert.deepEqual(view.items.map(r => [r.single.done, r.single.correct]), rows.map((_, i) => [1, 1 - i % 2]));
  const actReads = requests.filter(r => r.table === 'act_attempts');
  assert.equal(actReads.length, 1);
  assert.ok(actReads[0].counted);
  assert.ok(actReads[0].length < 3500);
});

test('ACT retries paginate by returned rows under a low server cap and use the first eligible attempt', async () => {
  const uid = id(9);
  const row = {
    id: id(1), assignment_type: 'questions', test_type: 'act', created_at: date,
    recipients: [{ student_id: uid }], question_ids: [id(2), id(3)],
  };
  const attempts = [id(2), id(2), id(3)].map((question_id, i) => ({
    user_id: uid, question_id, created_at: date, is_correct: i !== 0,
  }));
  const { client, requests } = fixture((table, params) => {
    if (table === 'assignments_v2') return [row];
    if (table === 'practice_sessions') return [];
    assert.equal(table, 'act_attempts');
    const start = Number(params.get('offset'));
    return Response.json(attempts.slice(start, start + 1), {
      headers: { 'Content-Range': `${start}-${start}/${attempts.length}` },
    });
  });
  const { view } = await loadAssignmentList(client, 'manager', options);
  assert.equal(view.items[0].single.done, 2);
  assert.equal(view.items[0].single.correct, 1);
  const actReads = requests.filter(r => r.table === 'act_attempts');
  assert.deepEqual(actReads.map(r => Number(r.params.get('offset'))), [0, 1, 2]);
  assert.deepEqual(actReads.map(r => r.counted), [true, false, false]);
});

test('shared items stay with the assigned set across SAT, ACT, independent practice and simulations', async () => {
  const uid = id(21);
  const q = id(22);
  const rows = ['sat', 'sat', 'act', 'act', 'act', 'act', 'sat'].map((test_type, i) => ({
    id: id(i + 1), assignment_type: 'questions', test_type, created_at: date,
    recipients: [{ student_id: uid, completed_at: date }], question_ids: [q],
  }));
  const make = (which, correct, source = 'practice') => ({
    user_id: uid, question_id: q, is_correct: correct, source, created_at: date,
    context_type: 'assignment', context_id: id(which), practice_session_id: id(100 + which),
  });
  const { client, requests } = fixture((table) => {
    if (table === 'assignments_v2') return rows;
    if (table === 'practice_sessions') return rows.map((row, i) => ({
      id: id(101 + i), user_id: uid, assignment_id: row.id, created_at: date,
      source: i >= 5 ? 'test_sim' : null,
    }));
    if (table === 'attempts') return [
      make(1, true, 'test_sim'), make(1, false), make(2, true),
      make(7, false), make(7, true, 'test_sim'),
    ];
    assert.equal(table, 'act_attempts');
    return [
      { ...make(3, true), context_type: 'practice' },
      { ...make(4, true), context_type: null, context_id: null },
      { ...make(5, true), context_type: null, context_id: null, practice_session_id: null, source: 'test_sim:' + id(106) },
      make(3, false), make(4, true),
    ];
  });
  const { view } = await loadAssignmentList(client, 'teacher', options);
  assert.deepEqual(view.items.map(({ single: s }) => [s.done, s.correct]),
    [[1, 0], [1, 1], [1, 0], [1, 1], [0, 0], [1, 1], [1, 1]]);
  assert.equal(requests.filter(r => r.table === 'act_attempts').length, 1);
  assert.ok(requests.every(r => r.length < 3500));
});

test('only completely untagged ACT history gets the legacy fallback', () => {
  const assignment = id(9);
  const legacy = { source: 'practice', practice_session_id: null, context_type: null, context_id: null };
  assert.equal(belongsToAssignment(legacy, assignment, true), true);
  assert.equal(belongsToAssignment(legacy, assignment, false), false);
  for (const changed of [
    { practice_session_id: id(1) }, { context_type: 'practice' }, { context_id: id(4) },
    { context_type: 'assignment', context_id: id(2) }, { source: 'test_sim:' + id(3) },
  ]) {
    assert.equal(belongsToAssignment({ ...legacy, ...changed }, assignment, true), false);
  }
  assert.equal(belongsToAssignment({ ...legacy, source: 'test_sim:' + id(3) }, assignment, true, id(4)), false);
  assert.equal(actAssignmentFilter(assignment), `and(context_type.eq.assignment,context_id.eq.${assignment}),`
    + 'and(practice_session_id.is.null,context_type.is.null,context_id.is.null)');
  assert.throws(() => actAssignmentFilter('not-a-uuid'), /Invalid assignment ID/);
});
