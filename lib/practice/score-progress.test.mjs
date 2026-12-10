import test from 'node:test';
import assert from 'node:assert/strict';
import { buildScoreProgress, computeSuperscore, progressAxis, signed } from './score-progress.ts';

function sat(id, kind, date, total, rw, math, extra = {}) {
  return { id, test: 'sat', kind, date, label: kind === 'official' ? 'Official SAT' : `Practice ${id}`, total, rw, math, ...extra };
}
function act(id, kind, date, total, english, math, reading, science = null) {
  return {
    id, test: 'act', kind, date, label: kind === 'official' ? 'Official ACT' : `Form ${id}`, total, math,
    rw: english + reading, rwParts: { english, reading }, actSections: { english, reading, science },
  };
}

test('rows come newest first, with the change against the same kind only', () => {
  const p = buildScoreProgress([
    sat('p1', 'practice', '2026-03-01', 1200, 600, 600),
    sat('o1', 'official', '2026-05-02', 1310, 640, 670),
    sat('p2', 'practice', '2026-04-01', 1260, 620, 640),
    sat('p3', 'practice', '2026-06-01', 1340, 650, 690),
    sat('o2', 'official', '2026-08-23', 1290, 680, 610),
  ], 'sat', 1450);
  assert.deepEqual(p.rows.map((r) => r.id), ['o2', 'p3', 'o1', 'p2', 'p1']);
  const change = Object.fromEntries(p.rows.map((r) => [r.id, r.change]));
  assert.deepEqual(change, { p1: null, p2: 60, p3: 80, o1: null, o2: -20 });
  assert.equal(p.bestSitting.id, 'o1');
  assert.equal(p.superscore.total, 680 + 670);
  assert.equal(p.practiceGain, 140);
  assert.equal(p.latestPractice.id, 'p3');
  // Target measured against the superscore, the best official number.
  assert.equal(p.toGo, 1450 - 1350);
});

test('other test, section-only tests and missing totals', () => {
  const p = buildScoreProgress([
    sat('p1', 'practice', '2026-03-01', null, null, 610),
    sat('p2', 'practice', '2026-04-01', 1250, 600, 650),
    act('a1', 'official', '2026-04-11', 28, 29, 27, 28),
  ], 'sat');
  assert.equal(p.rows.length, 2);
  assert.equal(p.practiceGain, null, 'one full practice test has no gain');
  assert.equal(p.rows.find((r) => r.id === 'p2').change, null, 'a section-only test is not a previous total');
  assert.equal(p.bestSitting, null);
  assert.equal(p.superscore, null);
  assert.equal(p.toGo, null);
});

test('superscore needs two sittings; ACT averages the best English, Math and Reading', () => {
  const one = buildScoreProgress([act('a1', 'official', '2026-02-07', 27, 28, 26, 27)], 'act');
  assert.equal(one.superscore, null);
  const s = computeSuperscore('act', buildScoreProgress([
    act('a1', 'official', '2026-02-07', 27, 28, 26, 27, 25),
    act('a2', 'official', '2026-04-11', 28, 26, 30, 28, 24),
  ], 'act').rows);
  // (28 + 30 + 28) / 3 = 28.67 → 29
  assert.equal(s.total, 29);
  assert.deepEqual(s.parts.map((p) => [p.short, p.score, p.date]), [
    ['English', 28, '2026-02-07'], ['Math', 30, '2026-04-11'], ['Reading', 28, '2026-04-11'],
  ]);
});

test('sections list only what has a score', () => {
  const p = buildScoreProgress([act('a1', 'practice', '2026-02-07', 27, 28, 26, 27)], 'act');
  assert.deepEqual(p.sections.map((d) => d.key), ['english', 'math', 'reading']);
});

test('signed and axis', () => {
  assert.equal(signed(40), '+40');
  assert.equal(signed(-20), '−20');
  assert.equal(signed(0), '±0');
  const sat = progressAxis([1200, 1340], { min: 400, max: 1600 });
  assert.ok(sat.min <= 1170 && sat.max >= 1370);
  assert.ok(sat.ticks.length <= 6);
  const top = progressAxis([1590], { min: 400, max: 1600 });
  assert.equal(top.max, 1600);
  assert.ok(top.max - top.min >= 200);
  const actAxis = progressAxis([24, 29], { min: 1, max: 36 });
  assert.ok(actAxis.min >= 1 && actAxis.max <= 36 && actAxis.ticks.length <= 6);
});
