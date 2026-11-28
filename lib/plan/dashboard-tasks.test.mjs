import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardTutorNames, dashboardTasks } from './dashboard-tasks.ts';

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
  assert.equal(agenda.hero.byline, 'Assigned by Julio');
  assert.equal(agenda.hero.outsidePlan, true);
  assert.deepEqual(
    agenda.openAssignments.map((a) => a.byline),
    ['Assigned by Julio', 'Assigned by Arielle'],
  );
  assert.equal(agenda.ahead.length, 0);
  assert.equal(dashboardTasks([], assignments, new Map(), '2026-11-22').hero.byline, 'Tutor assignment');
});

test('the last open assignment stays in the list while featured, until the student finishes it', () => {
  const today = '2026-11-28';
  const rows = ['Lesson', 'Reading set', 'Math set'].map((title, i) => ({
    id: String(i), title, teacher_id: 'tutor', due_date: today,
    student_completed_at: i < 2 ? today : null,
    resumeHref: i === 2 ? '/practice/s/active/12' : undefined,
  }));
  const agenda = dashboardTasks([], rows, new Map(), today);
  assert.deepEqual(agenda.openAssignments.map(a => a.title), ['Math set']);
  assert.equal(agenda.hero.assignmentHref, agenda.openAssignments[0].assignmentHref);
  assert.equal(agenda.openAssignments[0].resumeHref, '/practice/s/active/12');

  rows[2].student_completed_at = today;
  const complete = dashboardTasks([], rows, new Map(), today);
  assert.deepEqual(complete.openAssignments, []);
  assert.equal(complete.hero, null);
});

test('the complete assignment list is independent of the three upcoming plan slots', () => {
  const today = '2026-11-28';
  const dates = [null, '2026-11-30', '2026-12-01', '2026-11-29', today, '2026-11-27'];
  const rows = dates.map((due_date, i) => ({
    id: String(i), title: `Set ${i}`, teacher_id: 'tutor', due_date, student_completed_at: null,
  }));
  const drill = {
    id: 'drill', weekIndex: 0, scheduledDate: '2026-12-03', taskType: 'drill',
    status: 'pending', source: 'generated', completedAt: null, payload: { title: 'Plan drill' },
  };
  const mirror = { ...drill, id: 'mirror', payload: { assignment_id: '1' }, resumeHref: '/practice/s/linked/3' };
  const stale = { ...drill, id: 'stale', scheduledDate: today, payload: { assignment_id: 'closed' } };
  const closed = { ...rows[0], id: 'closed', student_completed_at: today };
  const agenda = dashboardTasks([drill, mirror, stale], [...rows, closed], new Map(), today);
  assert.deepEqual(agenda.openAssignments.map(a => a.id), ['5', '4', '3', '1', '2', '0']);
  assert.equal(agenda.openAssignments.find(a => a.id === '1').resumeHref, '/practice/s/linked/3');
  assert.equal(agenda.openAssignments.find(a => a.id === '1').dueDate, '2026-11-30');
  assert.deepEqual(agenda.ahead.map(t => t.id), ['drill']);
  assert.equal(agenda.hero.assignmentHref, '/assignments/5');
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
