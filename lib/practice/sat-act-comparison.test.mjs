import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildHeadToHead,
  buildTimeline,
  daysBetween,
  hasBothTests,
  MAX_DAYS_APART,
  MIN_GAP_ACT_POINTS,
  MIN_GAP_SAT_POINTS,
  sideText,
  timelineAxis,
  verdictFor,
  verdictSentence,
} from './sat-act-comparison.ts';

const sat = (over) => ({ id: `s-${over.date}`, test: 'sat', kind: 'practice', label: 'Practice Test 4', total: null, math: null, rw: null, ...over });
const act = (over) => ({ id: `a-${over.date}`, test: 'act', kind: 'practice', label: 'ACT Form A', total: null, math: null, rw: null, ...over });

test('thresholds: 45 days, 2 ACT points, 70 SAT points', () => {
  assert.equal(MAX_DAYS_APART, 45);
  assert.equal(MIN_GAP_ACT_POINTS, 2);
  assert.equal(MIN_GAP_SAT_POINTS, 70);
});

test('daysBetween counts calendar days either way and ignores the time part', () => {
  assert.equal(daysBetween('2026-03-01', '2026-04-15'), 45);
  assert.equal(daysBetween('2026-04-15', '2026-03-01'), 45);
  assert.equal(daysBetween('2026-03-01T23:59:00Z', '2026-03-01'), 0);
  assert.equal(daysBetween('2026-03-01', '2026-03-02'), 1);
});

test('verdict: close in time and 2+ ACT / 70+ SAT points apart names the stronger test', () => {
  // ACT 28 → SAT 1310 (A2); SAT 1240 → ACT 26 (A1). Gaps: 2 ACT, 70 SAT.
  assert.deepEqual(verdictFor({ total: 1240, date: '2026-03-01' }, { total: 28, date: '2026-03-13' }),
    { kind: 'stronger', test: 'act', daysApart: 12, gapAct: 2, gapSat: 70 });
  // SAT 1400 → ACT 31; ACT 27 → SAT 1280. SAT ahead by 4 ACT / 120 SAT points.
  assert.deepEqual(verdictFor({ total: 1400, date: '2026-03-01' }, { total: 27, date: '2026-02-20' }),
    { kind: 'stronger', test: 'sat', daysApart: 9, gapAct: -4, gapSat: -120 });
});

test('verdict: both gaps must clear, so a gap that only clears on one scale is "even"', () => {
  // SAT 1250 → ACT 26 (gap 2 ACT points) but ACT 28 → SAT 1310 (gap 60 SAT points).
  assert.equal(verdictFor({ total: 1250, date: '2026-03-01' }, { total: 28, date: '2026-03-01' }).kind, 'even');
  // SAT 1290 → ACT 27 (gap 1); ACT 28 → 1310 (gap 20).
  assert.deepEqual(verdictFor({ total: 1290, date: '2026-03-01' }, { total: 28, date: '2026-03-10' }),
    { kind: 'even', daysApart: 9, gapAct: 1, gapSat: 20 });
});

test('verdict: 45 days apart still counts, 46 is too far apart whatever the gap', () => {
  assert.equal(verdictFor({ total: 1100, date: '2026-01-01' }, { total: 30, date: '2026-02-15' }).kind, 'stronger');
  assert.deepEqual(verdictFor({ total: 1100, date: '2026-01-01' }, { total: 30, date: '2026-02-16' }),
    { kind: 'too_far_apart', daysApart: 46 });
  // The production spread: 44 days compares, 120 does not.
  assert.notEqual(verdictFor({ total: 1200, date: '2026-01-01' }, { total: 25, date: '2026-02-14' }).kind, 'too_far_apart');
  assert.equal(verdictFor({ total: 1200, date: '2026-01-01' }, { total: 25, date: '2026-05-01' }).kind, 'too_far_apart');
});

test('verdict: a total below the table has nothing to compare against', () => {
  assert.deepEqual(verdictFor({ total: 560, date: '2026-01-01' }, { total: 12, date: '2026-01-05' }), { kind: 'off_table', test: 'sat' });
  assert.deepEqual(verdictFor({ total: 700, date: '2026-01-01' }, { total: 8, date: '2026-01-05' }), { kind: 'off_table', test: 'act' });
});

test('sideText puts the native score first and the A2 range only on ACT → SAT totals', () => {
  assert.equal(sideText({ test: 'act', native: 28, equivalent: { score: 1310, range: [1300, 1320] } }, 'total'), 'ACT 28 ≈ SAT 1310 (1300–1320)');
  assert.equal(sideText({ test: 'sat', native: 1250, equivalent: { score: 26, range: null } }, 'total'), 'SAT 1250 ≈ ACT 26');
  assert.equal(sideText({ test: 'act', native: 27, equivalent: { score: 640, range: null } }, 'math'), 'ACT Math 27 ≈ SAT Math 640');
  assert.equal(sideText({ test: 'act', native: 57, equivalent: { score: 650, range: null } }, 'rw'), 'ACT E+R 57 ≈ SAT RW 650');
  assert.equal(sideText({ test: 'sat', native: 560, equivalent: null }, 'total'), 'SAT 560 (below the concordance table)');
});

test('the card needs a total on each test; section-only tests do not count', () => {
  assert.equal(hasBothTests([sat({ date: '2026-01-01', total: 1200 }), act({ date: '2026-01-02', total: 25 })]), true);
  assert.equal(hasBothTests([sat({ date: '2026-01-01', total: 1200 }), act({ date: '2026-01-02', math: 25 })]), false);
  assert.equal(hasBothTests([sat({ date: '2026-01-01', total: 1200 })]), false);
});

test('head to head compares like with like: official with official, practice with practice', () => {
  const records = [
    sat({ date: '2026-03-14', kind: 'official', label: 'Official SAT', total: 1300, math: 650, rw: 650 }),
    sat({ date: '2026-04-01', total: 1350, math: 700, rw: 650 }),
    act({ date: '2026-04-10', total: 30, math: 31, rw: 57 }),
  ];
  const h2h = buildHeadToHead(records);
  // No official ACT, so only the practice pairing.
  assert.equal(h2h.length, 1);
  assert.equal(h2h[0].kind, 'practice');
  assert.equal(h2h[0].rows[0].sat.native, 1350);
  assert.equal(h2h[0].rows[0].act.native, 30);
  assert.equal(h2h[0].verdict.kind, 'even'); // 1350 → 29 (gap 1); 30 → 1370 (gap 20)
});

test('head to head: official before practice; mixed kinds alone give no pairing', () => {
  const both = buildHeadToHead([
    sat({ date: '2026-03-14', kind: 'official', total: 1300 }),
    act({ date: '2026-04-11', kind: 'official', total: 28 }),
    sat({ date: '2026-05-01', total: 1320 }),
    act({ date: '2026-05-02', total: 29 }),
  ]);
  assert.deepEqual(both.map((h) => h.kind), ['official', 'practice']);
  assert.deepEqual(buildHeadToHead([
    sat({ date: '2026-03-14', kind: 'official', total: 1300 }),
    act({ date: '2026-04-11', total: 28 }),
  ]), []);
});

test('head to head uses the most recent score on each test and row', () => {
  const h2h = buildHeadToHead([
    sat({ date: '2026-01-10', total: 1100, math: 560, rw: 540 }),
    sat({ date: '2026-02-20', total: 1180, math: 600, rw: 580 }),
    act({ date: '2026-02-01', total: 22, math: 22, rw: 45, rwParts: { english: 23, reading: 22 } }),
    act({ date: '2025-11-01', total: 19, math: 18, rw: 40 }),
    // A later Math-only ACT feeds the Math row, not the composite.
    act({ date: '2026-02-25', math: 25 }),
  ])[0];
  const byMeasure = Object.fromEntries(h2h.rows.map((r) => [r.measure, r]));
  assert.equal(byMeasure.total.sat.native, 1180);
  assert.equal(byMeasure.total.act.native, 22);
  assert.equal(byMeasure.math.act.native, 25);
  assert.equal(byMeasure.math.act.record.date, '2026-02-25');
  assert.deepEqual(byMeasure.math.act.equivalent, { score: 590, range: null });
  assert.equal(byMeasure.rw.act.native, 45);
  assert.deepEqual(byMeasure.rw.act.equivalent, { score: 570, range: null });
  assert.deepEqual(byMeasure.total.act.equivalent, { score: 1110, range: [1100, 1120] });
  // SAT 1180 → ACT 24 vs ACT 22: 2 points; ACT 22 → 1110 vs 1180: 70 points. 19 days apart.
  assert.deepEqual(h2h.verdict, { kind: 'stronger', test: 'sat', daysApart: 19, gapAct: -2, gapSat: -70 });
});

test('head to head without totals on both sides has section rows and no verdict', () => {
  const [h2h] = buildHeadToHead([
    sat({ date: '2026-02-20', math: 600 }),
    act({ date: '2026-02-25', math: 25 }),
    sat({ date: '2026-02-01', kind: 'official', total: 1200 }),
  ]);
  assert.equal(h2h.kind, 'practice');
  assert.deepEqual(h2h.rows.map((r) => r.measure), ['math']);
  assert.equal(h2h.verdict, null);
});

test('verdict sentences are phrased on the card scale, converting the other test', () => {
  const stronger = verdictFor({ total: 1240, date: '2026-03-01' }, { total: 28, date: '2026-03-13' });
  assert.equal(verdictSentence(stronger, { sat: 1240, act: 28 }, 'sat'),
    'Taken 12 days apart, the ACT 28 matches SAT 1310, 70 points above the SAT 1240. On these two tests the ACT is the stronger test.');
  assert.equal(verdictSentence(stronger, { sat: 1240, act: 28 }, 'act'),
    'Taken 12 days apart, the SAT 1240 matches ACT 26, 2 points below the ACT 28. On these two tests the ACT is the stronger test.');
  const even = verdictFor({ total: 1290, date: '2026-03-01' }, { total: 28, date: '2026-03-01' });
  assert.equal(verdictSentence(even, { sat: 1290, act: 28 }, 'sat'),
    'Taken on the same day, the SAT 1290 and ACT 28 (about SAT 1310) are about even, too close to call with the concordance.');
  const far = verdictFor({ total: 1290, date: '2026-01-01' }, { total: 28, date: '2026-05-01' });
  assert.match(verdictSentence(far, { sat: 1290, act: 28 }, 'act'), /^The latest SAT and ACT were taken 120 days apart, too far apart to compare fairly\./);
  assert.match(verdictSentence(far, { sat: 1290, act: 28 }, 'act'), /within 45 days/);
});

test('timeline puts every total on one scale, converting the other test with its own table', () => {
  const records = [
    sat({ date: '2026-02-01', total: 1240 }),
    act({ date: '2026-01-15', total: 28 }),
    act({ date: '2026-03-01', math: 30 }), // section-only: not on the timeline
    sat({ date: '2025-12-01', total: 560 }), // below A1
  ];
  const onSat = buildTimeline(records, 'sat');
  assert.deepEqual(onSat.map((p) => [p.test, p.value, p.converted]), [['sat', 560, false], ['act', 1310, true], ['sat', 1240, false]]);
  assert.deepEqual(onSat[1].range, [1300, 1320]);
  const onAct = buildTimeline(records, 'act');
  assert.deepEqual(onAct.map((p) => [p.test, p.native, p.value, p.converted]), [['sat', 560, null, true], ['act', 28, 28, false], ['sat', 1240, 26, true]]);
});

test('timeline axis pads, snaps and stays on the scale', () => {
  assert.deepEqual(timelineAxis([1240, 1310], 'sat'), { min: 1200, max: 1400, ticks: [1200, 1300, 1400] });
  assert.deepEqual(timelineAxis([1580], 'sat'), { min: 1400, max: 1600, ticks: [1400, 1500, 1600] });
  assert.deepEqual(timelineAxis([26, 28], 'act'), { min: 24, max: 30, ticks: [24, 26, 28, 30] });
  assert.deepEqual(timelineAxis([36, 36], 'act'), { min: 32, max: 36, ticks: [32, 34, 36] });
  const wide = timelineAxis([9, 36], 'act');
  assert.equal(wide.min, 8);
  assert.equal(wide.max, 36);
  assert.ok(wide.ticks.length <= 7);
});
