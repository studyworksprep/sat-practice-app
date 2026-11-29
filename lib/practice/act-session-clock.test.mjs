import test from 'node:test';
import assert from 'node:assert/strict';
import {
  actSessionClock, matchesActRunner, pauseActClock, remainingActTime, resumeActClock,
} from './act-session-clock.ts';

const start = Date.parse('2026-11-29T15:00:00Z');
const minute = 60_000;
const nextWeek = start + 7 * 24 * 60 * minute;
const initial = {
  kind: 'practice_test',
  sectionsOnly: 'math',
  attempt_id: 'test-1',
  deadlineAt: new Date(start + 45 * minute).toISOString(),
};

test('a running legacy clock can be paused twice without losing or gaining time', () => {
  const clock = actSessionClock('act', initial);
  const paused = pauseActClock(clock, start + 31 * minute);
  assert.equal(remainingActTime(paused, nextWeek), 14 * minute);
  assert.equal(pauseActClock(paused, nextWeek), paused);
  assert.equal(matchesActRunner(paused, null), false);
  const resumed = resumeActClock(paused, nextWeek);
  assert.equal(resumed.attempt_id, initial.attempt_id);
  assert.equal(remainingActTime(resumed, nextWeek), 14 * minute);
  assert.equal(resumeActClock(resumed, nextWeek + minute), resumed);
  assert.equal(matchesActRunner(resumed, null), false);
  assert.equal(matchesActRunner(resumed, resumed.clockVersion), true);
  const again = pauseActClock(resumed, nextWeek + 2 * minute);
  const later = nextWeek + 10 * minute;
  assert.equal(remainingActTime(resumeActClock(again, later), later), 12 * minute);
});

test('leaving without a pause consumes time and an expired section cannot be paused', () => {
  assert.equal(matchesActRunner(initial, null), true);
  assert.equal(remainingActTime(initial, start + 44 * minute), minute);
  assert.equal(pauseActClock(initial, start + 45 * minute), null);
  assert.equal(remainingActTime(initial, nextWeek), 0);
});

test('untimed attempts keep their untimed setting, including after resuming', () => {
  const untimed = { kind: 'practice_test', deadlineAt: null };
  const paused = pauseActClock(untimed, start);
  assert.equal(remainingActTime(paused, nextWeek), null);
  assert.equal(resumeActClock(paused, nextWeek).deadlineAt, null);
  assert.equal(actSessionClock('sat', initial), null);
  assert.equal(actSessionClock('act', { kind: 'assignment' }), null);
});
