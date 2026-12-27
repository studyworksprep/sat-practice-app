import test from 'node:test';
import assert from 'node:assert/strict';
import { countdownLabel, streakLabel } from './study-status.ts';

test('countdownLabel counts calendar days and names the date', () => {
  assert.equal(countdownLabel('2027-03-14', '2027-03-01'), '13 days to your test · Mar 14');
  assert.equal(countdownLabel('2027-03-14', '2027-03-13'), 'Your test is tomorrow');
  assert.equal(countdownLabel('2027-03-14', '2027-03-14'), 'Your test is today');
});

test('countdownLabel says nothing without an upcoming date', () => {
  assert.equal(countdownLabel(null, '2027-03-14'), null);
  assert.equal(countdownLabel('2027-03-13', '2027-03-14'), null);
  assert.equal(countdownLabel('not a date', '2027-03-14'), null);
});

test('streakLabel says nothing for a zero or missing streak', () => {
  assert.equal(streakLabel(5), '5-day streak');
  assert.equal(streakLabel(1), '1-day streak');
  assert.equal(streakLabel(0), null);
  assert.equal(streakLabel(null), null);
});
