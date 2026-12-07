import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardScore, scoreParts } from './dashboard-score.ts';

function entry(at, total, extra = {}) {
  return { kind: 'practice', at, total, label: 'Practice Test', parts: null, href: null, ...extra };
}

test('the latest full score leads, with the change since the one before it', () => {
  const score = dashboardScore('sat', [
    entry('2026-10-03T15:00:00Z', 1210),
    entry('2026-11-28T15:00:00Z', 1340, { label: 'Practice Test 7' }),
    entry('2026-11-07', 1300, { kind: 'official', label: 'Official SAT' }),
  ], 1400);
  assert.equal(score.latest.label, 'Practice Test 7');
  assert.equal(score.change, 40);
  assert.equal(score.target, 1400);
  assert.equal(score.toGo, 60);
});

test('a first score has no change, and a reached target has nothing to go', () => {
  const first = dashboardScore('sat', [entry('2026-11-28T15:00:00Z', 1420)], 1400);
  assert.equal(first.change, null);
  assert.equal(first.toGo, 0);
});

test('no scores and no target stay empty rather than reading as zero', () => {
  assert.deepEqual(dashboardScore('act', [], null), {
    test: 'act', latest: null, change: null, target: null, toGo: null,
  });
  // A target alone is still shown, with nothing to measure against yet.
  const targetOnly = dashboardScore('sat', [], 1350);
  assert.equal(targetOnly.target, 1350);
  assert.equal(targetOnly.toGo, null);
  assert.equal(dashboardScore('sat', [], 0).target, null);
});

test('an official score outranks a practice test taken the same day', () => {
  const score = dashboardScore('sat', [
    entry('2026-11-07T23:30:00Z', 1280),
    entry('2026-11-07', 1310, { kind: 'official', label: 'Official SAT' }),
  ], null);
  assert.equal(score.latest.label, 'Official SAT');
  assert.equal(score.change, 30);
});

test('entries without a total are ignored', () => {
  const score = dashboardScore('sat', [
    entry('2026-12-01T15:00:00Z', null),
    entry('2026-11-20T15:00:00Z', 1250),
  ], null);
  assert.equal(score.latest.total, 1250);
  assert.equal(score.change, null);
});

test('section scores are listed only where they exist', () => {
  assert.equal(scoreParts([['RW', 640], ['Math', 700]]), 'RW 640 · Math 700');
  assert.equal(scoreParts([['English', 28], ['Math', null], ['Reading', 31], ['Science', undefined]]), 'English 28 · Reading 31');
  assert.equal(scoreParts([['RW', null]]), null);
});
