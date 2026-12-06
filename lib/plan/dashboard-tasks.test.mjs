import test from 'node:test';
import assert from 'node:assert/strict';
import { assignmentStart, dashboardTutorNames, dashboardTasks } from './dashboard-tasks.ts';

const TODAY = '2026-11-28';

function assignment(id, due_date, extra = {}) {
  return { id, title: `Set ${id}`, teacher_id: 'tutor', due_date, student_completed_at: null, ...extra };
}

function planTask(id, scheduledDate, extra = {}) {
  return {
    id, weekIndex: 0, scheduledDate, taskType: 'drill', status: 'pending',
    source: 'generated', completedAt: null, payload: { title: `Plan ${id}` }, ...extra,
  };
}

test('each assignment uses its own tutor, and a mirrored assignment appears once', () => {
  const cards = ['Julio Machado', 'Arielle Smith'].map((name) => {
    const [first_name, last_name] = name.split(' ');
    return { id: first_name, first_name, last_name, tutor_name: name };
  });
  const names = dashboardTutorNames(cards);
  const assignments = cards.map((c, i) => ({
    id: c.id,
    title: c.id,
    teacher_id: c.id,
    student_completed_at: null,
    due_date: i ? '2026-11-24' : '2026-11-22',
  }));
  const plan = [
    {
      id: 'mirrored',
      status: 'pending',
      weekIndex: 1,
      scheduledDate: '2026-11-24',
      payload: { assignment_id: 'Arielle' },
      taskType: 'drill',
    },
  ];
  const agenda = dashboardTasks(plan, assignments, names, '2026-11-22');
  assert.equal(agenda.primary.kind, 'assignment');
  assert.equal(agenda.primary.assignment.byline, 'Assigned by Julio');
  assert.equal(agenda.primary.assignment.from, 'From Julio');
  assert.deepEqual(
    agenda.openAssignments.map((a) => a.byline),
    ['Assigned by Julio', 'Assigned by Arielle'],
  );
  assert.equal(agenda.due.length, 0, 'the mirrored plan task is not a second entry');
  assert.equal(agenda.ahead.length, 0);
  const unnamed = dashboardTasks([], assignments, new Map(), '2026-11-22').primary.assignment;
  assert.equal(unnamed.byline, 'Tutor assignment');
  assert.equal(unnamed.from, 'From your tutor');
});

test('the last open assignment stays in the list while featured, until the student finishes it', () => {
  const rows = ['Lesson', 'Reading set', 'Math set'].map((title, i) => ({
    id: String(i), title, teacher_id: 'tutor', due_date: TODAY,
    student_completed_at: i < 2 ? TODAY : null,
    resumeHref: i === 2 ? '/practice/s/active/12' : undefined,
  }));
  const agenda = dashboardTasks([], rows, new Map(), TODAY);
  assert.deepEqual(agenda.openAssignments.map(a => a.title), ['Math set']);
  assert.equal(agenda.primary.assignment.assignmentHref, agenda.openAssignments[0].assignmentHref);
  assert.equal(agenda.primary.resuming, true);
  assert.equal(agenda.openAssignments[0].resumeHref, '/practice/s/active/12');

  rows[2].student_completed_at = TODAY;
  const complete = dashboardTasks([], rows, new Map(), TODAY);
  assert.deepEqual(complete.openAssignments, []);
  assert.equal(complete.primary, null);
});

test('current work leads: due soonest, then recently overdue, then undated, then older', () => {
  const rows = [
    assignment('undated-new', null, { created_at: '2026-11-26T15:00:00Z' }),
    assignment('undated-old', null, { created_at: '2026-09-01T15:00:00Z' }),
    assignment('undated-unknown', null),
    assignment('due-dec-1', '2026-12-01'),
    assignment('due-nov-30', '2026-11-30'),
    assignment('due-today', TODAY),
    assignment('late-1-day', '2026-11-27'),
    assignment('late-14-days', '2026-11-14'),
    assignment('late-15-days', '2026-11-13'),
    assignment('late-60-days', '2026-09-29'),
  ];
  const agenda = dashboardTasks([], rows, new Map(), TODAY);
  assert.deepEqual(agenda.current.map(a => a.id), [
    'due-today', 'due-nov-30', 'due-dec-1',
    'late-1-day', 'late-14-days',
    'undated-new', 'undated-unknown',
  ]);
  // Older work: most recent first, whether it is late or undated.
  assert.deepEqual(agenda.older.map(a => a.id), ['late-15-days', 'late-60-days', 'undated-old']);
  assert.deepEqual(agenda.openAssignments.map(a => a.id), [...agenda.current, ...agenda.older].map(a => a.id));
  assert.equal(agenda.primary.assignment.id, 'due-today');
  assert.equal(agenda.primary.resuming, false);
  // "Overdue" is only said once it is certain: a due date one UTC day
  // back can still be today for a student in the evening.
  assert.deepEqual(
    agenda.openAssignments.filter(a => a.overdue).map(a => a.id),
    ['late-14-days', 'late-15-days', 'late-60-days'],
  );
});

test('of two assignments due the same day, the newer one comes first', () => {
  const rows = [
    assignment('assigned-earlier', '2026-12-02', { created_at: '2026-11-20T10:00:00Z' }),
    assignment('assigned-later', '2026-12-02', { created_at: '2026-11-27T10:00:00Z' }),
  ];
  assert.deepEqual(dashboardTasks([], rows, new Map(), TODAY).current.map(a => a.id), ['assigned-later', 'assigned-earlier']);
});

test('a long-overdue assignment never leads while anything current is open', () => {
  const stale = assignment('stale', '2026-10-01');
  const fresh = assignment('fresh', '2026-12-03');
  assert.equal(dashboardTasks([], [stale, fresh], new Map(), TODAY).primary.assignment.id, 'fresh');

  // A plan task due today also outranks it…
  const withPlan = dashboardTasks([planTask('drill', TODAY)], [stale], new Map(), TODAY);
  assert.equal(withPlan.primary.kind, 'plan');
  assert.equal(withPlan.primary.task.id, 'drill');
  assert.equal(withPlan.primary.ahead, false);

  // …but it is still the student's open work, so it leads when it is all there is,
  // ahead of a plan task scheduled for a later day.
  const onlyStale = dashboardTasks([planTask('later', '2026-12-05')], [stale], new Map(), TODAY);
  assert.equal(onlyStale.primary.assignment.id, 'stale');
  const planOnly = dashboardTasks([planTask('later', '2026-12-05')], [], new Map(), TODAY);
  assert.deepEqual([planOnly.primary.kind, planOnly.primary.ahead], ['plan', true]);
});

test('a current assignment outranks a plan task that is also due', () => {
  const agenda = dashboardTasks([planTask('drill', '2026-11-20')], [assignment('hw', '2026-12-01')], new Map(), TODAY);
  assert.equal(agenda.primary.assignment.id, 'hw');
  assert.deepEqual(agenda.due.map(t => t.id), ['drill']);
});

test('work touched in the last week is resumed first, most recent first', () => {
  const rows = [
    assignment('fresh', '2026-12-03'),
    assignment('started', '2026-11-20', { resumeHref: '/practice/s/a/7', resumeAt: '2026-11-26T20:00:00Z' }),
    assignment('abandoned', '2026-11-25', { resumeHref: '/practice/s/b/2', resumeAt: '2026-11-10T20:00:00Z' }),
  ];
  const agenda = dashboardTasks([], rows, new Map(), TODAY);
  assert.equal(agenda.primary.assignment.id, 'started');
  assert.equal(agenda.primary.resuming, true);

  // A session left alone for more than a week does not hold the top spot.
  const withoutRecent = dashboardTasks([], [rows[0], rows[2]], new Map(), TODAY);
  assert.equal(withoutRecent.primary.assignment.id, 'fresh');

  // A practice test left unfinished yesterday beats a session from two days ago.
  const test1 = { href: '/practice/test/attempt/t1', title: 'Practice Test 4', lastActiveAt: '2026-11-27T18:00:00Z' };
  const withTest = dashboardTasks([], rows, new Map(), TODAY, [test1]);
  assert.equal(withTest.primary.kind, 'test');
  assert.equal(withTest.primary.test.title, 'Practice Test 4');

  // An old unfinished test is ignored.
  const oldTest = { ...test1, lastActiveAt: '2026-10-01T18:00:00Z' };
  assert.equal(dashboardTasks([], [rows[0]], new Map(), TODAY, [oldTest]).primary.assignment.id, 'fresh');
});

test('a plan task in progress is resumed as the task, not as a second test entry', () => {
  const task = planTask('full', TODAY, {
    taskType: 'full_test', resumeHref: '/practice/test/attempt/t9', resumeAt: '2026-11-27T12:00:00Z',
  });
  const sameTest = { href: '/practice/test/attempt/t9', title: 'Practice Test 2', lastActiveAt: '2026-11-27T12:00:00Z' };
  const agenda = dashboardTasks([task], [], new Map(), TODAY, [sameTest]);
  assert.equal(agenda.primary.kind, 'plan');
  assert.equal(agenda.primary.task.id, 'full');
});

test('a mirrored plan task lends its resume link; the assignment keeps its own dates', () => {
  const rows = [assignment('1', '2026-11-30')];
  const mirror = planTask('mirror', '2026-12-03', {
    payload: { assignment_id: '1' }, resumeHref: '/practice/s/linked/3', resumeAt: '2026-11-27T09:00:00Z',
  });
  const closedMirror = planTask('closed-mirror', TODAY, { payload: { assignment_id: 'closed' } });
  const closed = assignment('closed', null, { student_completed_at: TODAY });
  const agenda = dashboardTasks([planTask('drill', '2026-12-03'), mirror, closedMirror], [...rows, closed], new Map(), TODAY);
  assert.equal(agenda.openAssignments[0].resumeHref, '/practice/s/linked/3');
  assert.equal(agenda.openAssignments[0].dueDate, '2026-11-30');
  assert.deepEqual(agenda.ahead.map(t => t.id), ['drill']);
  assert.equal(agenda.primary.assignment.id, '1');
});

test('the tutor note is the first non-empty line, trimmed to a readable length', () => {
  const note = (description) =>
    dashboardTasks([], [assignment('a', TODAY, { description })], new Map(), TODAY).openAssignments[0].note;
  assert.equal(note(null), null);
  assert.equal(note('  \n\n'), null);
  assert.equal(note('\nShow your work on the last five.\nThen check your answers.'), 'Show your work on the last five.');
  const long = note('x'.repeat(400));
  assert.equal(long.length, 160);
  assert.ok(long.endsWith('…'));
});

test('an assignment opens its own page unless the caller says how it starts', () => {
  const rows = [
    assignment('plain', TODAY),
    assignment('set', TODAY, { start: { via: 'practice', label: 'Start' } }),
  ];
  const byId = new Map(dashboardTasks([], rows, new Map(), TODAY).openAssignments.map(a => [a.id, a.start]));
  assert.deepEqual(byId.get('plain'), { via: 'link', href: '/assignments/plain', label: 'Open assignment' });
  assert.deepEqual(byId.get('set'), { via: 'practice', label: 'Start' });
});

test('shared first names use full attribution and preferred display names are honored', () => {
  const cards = [
    ['1', 'Alex', 'Gray', null],
    ['2', 'Alex', 'Green', null],
    ['3', 'Alex', 'Cruz', 'Ms. Cruz'],
  ].map(([id, first_name, last_name, tutor_name]) => ({ id, first_name, last_name, tutor_name }));
  assert.deepEqual(
    [...dashboardTutorNames(cards).values()].map((t) => t.byline),
    ['Alex Gray', 'Alex Green', 'Ms. Cruz'],
  );
});

test('each kind of assignment launches where its own page would send it', () => {
  const fresh = { oneStep: true, begun: false };
  const set = { id: 'a', assignment_type: 'questions', question_ids: ['q1', 'q2'] };
  assert.deepEqual(assignmentStart(set, fresh), { via: 'practice', label: 'Start' });
  assert.deepEqual(assignmentStart(set, { oneStep: true, begun: true }), { via: 'practice', label: 'Continue' });
  assert.deepEqual(
    assignmentStart({ ...set, assignment_type: 'lesson_pack' }, fresh),
    { via: 'practice', label: 'Start' },
  );

  const page = { via: 'link', href: '/assignments/a', label: 'Open assignment' };
  // A read-only (demo) login cannot create a session.
  assert.deepEqual(assignmentStart(set, { oneStep: false, begun: false }), page);
  // The Start action refuses an empty set; the page explains it.
  assert.deepEqual(assignmentStart({ ...set, question_ids: [] }, fresh), page);
  assert.deepEqual(assignmentStart({ ...set, question_ids: null }, fresh), page);

  assert.deepEqual(
    assignmentStart({ id: 'a', assignment_type: 'lesson', lesson_id: 'l1' }, fresh),
    { via: 'link', href: '/learn/l1', label: 'Open lesson' },
  );
  assert.deepEqual(assignmentStart({ id: 'a', assignment_type: 'lesson', lesson_id: null }, fresh), page);

  const test = { id: 'a', assignment_type: 'practice_test', practice_test_id: 't1' };
  assert.deepEqual(
    assignmentStart(test, fresh),
    { via: 'link', href: '/practice/test/t1', label: 'Open practice test' },
  );
  assert.deepEqual(
    assignmentStart({ ...test, filter_criteria: { sections: 'both' } }, fresh).href,
    '/practice/test/t1',
  );
  assert.deepEqual(
    assignmentStart({ ...test, filter_criteria: { sections: 'math' } }, fresh).href,
    '/practice/test/t1?sections=math',
  );
  // An ACT form asks for the time accommodation on its assignment page.
  assert.deepEqual(
    assignmentStart({ id: 'a', assignment_type: 'practice_test', act_source_test: 'act-2026-04' }, fresh),
    page,
  );
});
