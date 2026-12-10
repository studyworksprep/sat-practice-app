import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardScore, scoreParts, showBestSingleTest, superscoreOf } from './dashboard-score.ts';

function practice(at, total, extra = {}) {
  return { kind: 'practice', at, total, label: 'Practice Test', sections: [], parts: null, href: null, ...extra };
}

function sat(at, rw, math, extra = {}) {
  return {
    kind: 'official', at, total: rw + math, label: 'Official SAT',
    sections: [['RW', rw], ['Math', math]], parts: `RW ${rw} · Math ${math}`, href: null, ...extra,
  };
}

test('official scores outrank a higher, more recent practice test', () => {
  // Gonzalo's shape: two official SATs, practice tests on either side.
  const score = dashboardScore('sat', [
    practice('2026-06-17T20:50:36Z', 1140),
    practice('2026-08-23T17:10:52Z', 1200),
    sat('2026-09-12', 660, 640),
    sat('2026-10-03', 590, 650),
  ], 1470);
  assert.equal(score.official.superscore.total, 1310);
  assert.equal(score.official.superscore.parts, 'RW 660 · Math 650');
  assert.equal(showBestSingleTest(score.official), true);
  assert.equal(score.official.superscore.sittings, 2);
  assert.equal(score.official.bestSitting.total, 1300);
  assert.equal(score.official.bestSitting.at, '2026-09-12');
  assert.equal(score.official.latestAt, '2026-10-03');
  assert.equal(score.headline, 1310);
  assert.equal(score.toGo, 160);
});

test('a superscore one test day already holds reads as that day', () => {
  // Connor's shape: RW tied at 720, Math best on the later test.
  const score = dashboardScore('sat', [
    practice('2026-08-14T20:36:05Z', 1490),
    sat('2026-08-22', 720, 670),
    sat('2026-09-12', 720, 700),
  ], 1550);
  assert.equal(score.official.superscore.total, 1420);
  assert.equal(score.official.superscore.sittings, 1);
  assert.equal(showBestSingleTest(score.official), false);
  assert.equal(score.official.superscore.best[0].at, '2026-09-12');
  assert.equal(score.headline, 1420);
  assert.equal(score.toGo, 130);
});

test('one official sitting is the score, with no superscore', () => {
  const score = dashboardScore('sat', [
    practice('2026-11-28T15:00:00Z', 1340),
    sat('2026-11-07', 650, 650),
  ], 1400);
  assert.equal(score.official.superscore, null);
  assert.equal(score.official.bestSitting.total, 1300);
  assert.equal(score.headline, 1300);
  assert.equal(score.practice.latest.total, 1340);
});

test('with no official score, the latest practice test leads with its change', () => {
  const score = dashboardScore('sat', [
    practice('2026-10-03T15:00:00Z', 1210),
    practice('2026-11-28T15:00:00Z', 1340, { label: 'Practice Test 7' }),
    practice('2026-11-10T15:00:00Z', 1380),
  ], 1400);
  assert.equal(score.official, null);
  assert.equal(score.practice.latest.label, 'Practice Test 7');
  assert.equal(score.practice.change, -40);
  assert.equal(score.practice.best.total, 1380);
  assert.equal(score.headline, 1340);
  assert.equal(score.toGo, 60);
});

test('the best practice test is not repeated when it is the latest', () => {
  const score = dashboardScore('sat', [practice('2026-11-28T15:00:00Z', 1420)], 1400);
  assert.equal(score.practice.change, null);
  assert.equal(score.practice.best, null);
  assert.equal(score.toGo, 0);
});

test('no scores and no target stay empty rather than reading as zero', () => {
  assert.deepEqual(dashboardScore('act', [], null), {
    test: 'act', official: null, practice: null, headline: null, target: null, toGo: null,
  });
  const targetOnly = dashboardScore('sat', [], 1350);
  assert.equal(targetOnly.target, 1350);
  assert.equal(targetOnly.toGo, null);
  assert.equal(dashboardScore('sat', [], 0).target, null);
});

test('entries without a total are ignored', () => {
  const score = dashboardScore('sat', [
    practice('2026-12-01T15:00:00Z', null),
    practice('2026-11-20T15:00:00Z', 1250),
  ], null);
  assert.equal(score.practice.latest.total, 1250);
  assert.equal(score.practice.change, null);
});

test('the ACT superscore averages the best English, Math and Reading, halves up', () => {
  const act = (at, english, math, reading, science, composite) => ({
    kind: 'official', at, total: composite, label: 'Official ACT', parts: null, href: null,
    sections: [['English', english], ['Math', math], ['Reading', reading], ['Science', science]],
  });
  const superscore = superscoreOf('act', [
    act('2026-09-13', 30, 27, 29, 35, 29),
    act('2026-10-25', 28, 29, 30, null, 29),
  ]);
  // (30 + 29 + 30) / 3 = 29.67 → 30; Science never counts.
  assert.equal(superscore.total, 30);
  assert.equal(superscore.parts, 'English 30 · Math 29 · Reading 30');
  assert.equal(superscore.sittings, 2);
  assert.equal(superscoreOf('act', [act('2026-09-13', 30, 28, 29, null, 29), act('2026-10-25', 31, 28, 29, null, 29)]).total, 29);
});

test('the ACT target uses the displayed superscore even when a legacy composite is higher', () => {
  const officials = [
    { kind: 'official', at: '2025-04-05', total: 31, label: 'Official ACT', parts: null, href: null,
      sections: [['English', 30], ['Math', 30], ['Reading', 30], ['Science', 34]] },
    { kind: 'official', at: '2026-10-24', total: 29, label: 'Official ACT', parts: null, href: null,
      sections: [['English', 29], ['Math', 29], ['Reading', 29]] },
  ];
  const score = dashboardScore('act', officials, 32);
  assert.equal(score.official.superscore.total, 30);
  assert.equal(score.official.superscore.sittings, 1);
  assert.equal(score.official.bestSitting.total, 31);
  assert.equal(showBestSingleTest(score.official), true);
  assert.equal(score.headline, 30);
  assert.equal(score.toGo, 2);
});

test('section scores are listed only where they exist', () => {
  assert.equal(scoreParts([['RW', 640], ['Math', 700]]), 'RW 640 · Math 700');
  assert.equal(scoreParts([['English', 28], ['Math', null], ['Reading', 31], ['Science', undefined]]), 'English 28 · Reading 31');
  assert.equal(scoreParts([['RW', null]]), null);
});
