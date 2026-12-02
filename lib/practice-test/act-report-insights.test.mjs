import assert from 'node:assert/strict';
import test from 'node:test';
import {
  averageTimes,
  difficultyBands,
  fitsStandardTime,
  nextScoreSteps,
  scoreTrend,
  sectionTiming,
  timingLabel,
} from './act-report-insights.ts';

const item = (position, result, extra = {}) => ({
  position, questionId: `q${position}`, category: 'Preparing for Higher Math', subcategory: null,
  difficulty: null, isModeling: false, result, timeMs: 0, ...extra,
});

test('timing compares an extended-time section with standard time', () => {
  // Enhanced Math, 41 released questions at 1.5×: 68:30 on the clock,
  // 45:30 at standard time; the student submitted after 40:26.
  const timing = sectionTiming({
    section: 'math', question_count: 41, time_limit_ms: 4_110_000,
    started_at: '2026-12-01T01:00:48.031Z', finished_at: '2026-12-01T01:41:14.147Z',
  }, 'enhanced', 1.5);
  assert.equal(timing.limitMs, 4_110_000);
  assert.equal(timing.standardMs, 2_730_000);
  assert.equal(Math.round(timing.usedMs / 1000), 2426);
  assert.equal(timing.multiplier, 1.5);
  assert.equal(fitsStandardTime(timing), true);
});

test('timing caps a late auto-submit at the limit and treats untimed sections as extended', () => {
  const late = sectionTiming({
    section: 'math', question_count: 41, time_limit_ms: 2_730_000,
    started_at: '2026-11-10T21:00:00Z', finished_at: '2026-11-10T21:46:00Z',
  }, 'enhanced', 1);
  assert.equal(late.usedMs, 2_730_000);
  assert.equal(fitsStandardTime(late), null, 'standard-time sections need no comparison');

  const untimed = sectionTiming({
    section: 'english', question_count: 40, time_limit_ms: 0,
    started_at: '2026-11-10T21:00:00Z', finished_at: '2026-11-10T21:50:00Z',
  }, 'enhanced', 1.5);
  assert.equal(untimed.limitMs, null);
  assert.equal(untimed.multiplier, 1);
  assert.equal(fitsStandardTime(untimed), false);

  const unstarted = sectionTiming({
    section: 'math', question_count: 41, time_limit_ms: 2_730_000, started_at: null, finished_at: null,
  }, 'enhanced', 1);
  assert.equal(unstarted.usedMs, null);
});

test('average times leave out unanswered and untimed questions', () => {
  const averages = averageTimes([
    item(1, 'correct', { timeMs: 40_000 }),
    item(2, 'correct', { timeMs: 60_000 }),
    item(3, 'incorrect', { timeMs: 90_000 }),
    item(4, 'incorrect', { timeMs: 0 }),
    item(5, 'unanswered', { timeMs: 5_000 }),
  ]);
  assert.deepEqual(averages, { correctMs: 50_000, incorrectMs: 90_000 });
  assert.deepEqual(averageTimes([]), { correctMs: null, incorrectMs: null });
});

test('difficulty bands group by level in question order and need two levels', () => {
  const bands = difficultyBands([
    item(1, 'correct', { difficulty: 1 }),
    item(2, 'correct', { difficulty: 1 }),
    item(3, 'incorrect', { difficulty: 2 }),
    item(4, 'correct', { difficulty: 2 }),
    item(5, 'unanswered', { difficulty: 3 }),
    item(6, 'correct', { difficulty: null }),
  ]);
  assert.deepEqual(bands, [
    { level: 1, correct: 2, total: 2, firstPosition: 1, lastPosition: 2 },
    { level: 2, correct: 1, total: 2, firstPosition: 3, lastPosition: 4 },
    { level: 3, correct: 0, total: 1, firstPosition: 5, lastPosition: 5 },
  ]);
  assert.deepEqual(difficultyBands([item(1, 'correct', { difficulty: 4 })]), []);
  assert.deepEqual(difficultyBands([item(1, 'correct')]), []);
});

test('next score steps skip raw scores that share a scaled score', () => {
  // October 2025 Math: 33 and 34 both convert to 31.
  const table = [
    [31, 29], [32, 30], [33, 31], [34, 31], [35, 32], [36, 33], [37, 34], [38, 34], [39, 35], [40, 35], [41, 36],
  ].map(([raw, scaled]) => ({ raw, scaled }));
  assert.deepEqual(nextScoreSteps(table, 33, 31), [
    { raw: 35, scaled: 32, more: 2 },
    { raw: 36, scaled: 33, more: 3 },
    { raw: 37, scaled: 34, more: 4 },
  ]);
  assert.deepEqual(nextScoreSteps(table, 41, 36), [], 'top of the table');
  assert.equal(nextScoreSteps([], 33, 31), null);
  assert.equal(nextScoreSteps(table, 33, null), null);
  assert.deepEqual(nextScoreSteps([...table].reverse(), 39, 35, 1), [{ raw: 41, scaled: 36, more: 2 }]);
});

const attempt = (id, finishedAt, math, extra = {}) => ({
  id, formName: id, finishedAt, timeMultiplier: 1, untimed: false, scores: { math }, ...extra,
});

test('score trend ends at this attempt and reports the change since the previous one', () => {
  const history = [
    attempt('oct-25', '2026-12-01T01:41:14Z', 31, { timeMultiplier: 1.5 }),
    attempt('apr-26', '2026-10-27T01:33:14Z', 26, { timeMultiplier: 1.5 }),
    attempt('jun-26', '2026-11-10T21:59:24Z', 25),
    attempt('oct-26', '2026-11-24T17:02:34Z', 27, { timeMultiplier: 1.5 }),
    attempt('english-only', '2026-11-20T00:00:00Z', null),
  ];
  const trend = scoreTrend(history, 'math', 'oct-25');
  assert.deepEqual(trend.points.map((p) => [p.attemptId, p.score, p.current]), [
    ['apr-26', 26, false], ['jun-26', 25, false], ['oct-26', 27, false], ['oct-25', 31, true],
  ]);
  assert.equal(trend.previous.attemptId, 'oct-26');
  assert.equal(trend.delta, 4);
  assert.equal(trend.best, 31);
  assert.equal(trend.isBest, true);
  assert.equal(trend.mixedTiming, true);

  const older = scoreTrend(history, 'math', 'jun-26');
  assert.deepEqual(older.points.map((p) => p.attemptId), ['apr-26', 'jun-26'], 'later tests stay off an older report');
  assert.equal(older.delta, -1);
  assert.equal(older.isBest, false);
});

test('score trend handles a first score and a missing score', () => {
  const first = scoreTrend([attempt('only', '2026-11-01T00:00:00Z', 22)], 'math', 'only');
  assert.equal(first.points.length, 1);
  assert.equal(first.previous, null);
  assert.equal(first.delta, null);
  assert.equal(first.isBest, true);
  assert.equal(first.mixedTiming, false);
  assert.equal(scoreTrend([attempt('only', '2026-11-01T00:00:00Z', null)], 'math', 'only'), null);
  assert.equal(scoreTrend([], 'math', 'missing'), null);
});

test('timing labels name extended and untimed attempts only', () => {
  assert.equal(timingLabel({ timeMultiplier: 1, untimed: false }), null);
  assert.equal(timingLabel({ timeMultiplier: 1.5, untimed: false }), '1.5× time');
  assert.equal(timingLabel({ timeMultiplier: 2, untimed: true }), 'Untimed');
});
