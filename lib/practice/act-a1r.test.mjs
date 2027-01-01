import test from 'node:test';
import assert from 'node:assert/strict';
import { assessActQuestions, combineActFormQuestions } from './act-format-detection.ts';
import { buildSectionPlan, minutesLabel, sectionCompleteness, sectionTimeLimitMs } from './act-test-plan.ts';
import { shapeActAssignmentCatalog } from '../tutor/act-assignment-catalog.ts';
import { fitsStandardTime, sectionTiming } from '../practice-test/act-report-insights.ts';

const sourceTest = 'ACT-2026-December-FormA1R';
const other = 'ACT-2026-October-FormK09';
const counts = { english: 40, math: 39, reading: 27, science: 34 };
const questionsBySection = Object.fromEntries(Object.entries(counts).map(([section, count]) =>
  [section, Array.from({ length: count }, (_, i) => section + (i + 1))]));
const rows = Object.entries(questionsBySection).flatMap(([section, ids]) =>
  ids.map((id, i) => ({
    id, section, source_ordinal: i + 1, source_test: sourceTest,
    category: section, subcategory: null, difficulty: 3,
  })));

test('only A1R recognizes this 39-item Math release, including during import review', () => {
  const ready = { format: 'enhanced', kind: 'released', reviewReason: null };
  assert.deepEqual(assessActQuestions(rows, { sourceTest }), ready);
  const drafts = rows.filter(q => q.section === 'math');
  assert.deepEqual(assessActQuestions(combineActFormQuestions(rows, drafts), { sourceTest }), ready);
  assert.equal(sectionCompleteness('enhanced', 'released', 'math', 39, sourceTest), 'complete');
  assert.equal(sectionCompleteness('enhanced', 'released', 'math', 39, other), 'partial');
  assert.match(assessActQuestions(rows, { sourceTest: other, format: 'enhanced' }).reviewReason, /Incomplete/);
  assert.match(assessActQuestions(rows, { sourceTest, format: 'classic' }).reviewReason, /conflicts/);
  assert.match(assessActQuestions(rows.filter(q => q.id !== 'math1'), { sourceTest }).reviewReason, /Incomplete/);
  assert.match(assessActQuestions([...rows, { section: 'math', source_ordinal: 40 }], { sourceTest }).reviewReason, /Incomplete/);
  const duplicate = rows.map(q => q.id === 'math1' ? { ...q, source_ordinal: 2 } : q);
  assert.match(assessActQuestions(duplicate, { sourceTest }).reviewReason, /duplicated/);
});

test('tutors can assign A1R while other incomplete releases stay hidden', () => {
  const catalog = shapeActAssignmentCatalog([...rows, ...rows.map(q => ({ ...q, source_test: other }))],
    [sourceTest, other].map(source_test => ({ source_test, format: 'enhanced', display_name: null })));
  assert.deepEqual(catalog.forms, [{
    sourceTest, label: 'December 2026 · Enhanced ACT · 140 questions', sections: Object.keys(counts),
  }]);
});

test('A1R uses the booklet clock, including the exact time-and-a-half limit', () => {
  const input = { sourceTest, questionsBySection, format: 'enhanced', multiplier: 1 };
  const plan = buildSectionPlan(input);
  assert.deepEqual(plan.map(s => minutesLabel(s.time_limit_ms)),
    ['28 min', '45 min 30 sec', '30 min', '34 min']);
  assert.equal(plan[1].break_after_ms, 15 * 60_000);
  for (const [multiplier, seconds] of [[1, 2730], [1.5, 4095], [2, 5460]]) {
    const [math] = buildSectionPlan({ ...input, selectedSections: ['math'], multiplier });
    assert.equal(math.time_limit_ms, seconds * 1000);
    assert.equal(math.question_count, 39);
    assert.equal(math.break_after_ms, 0);
  }
  assert.equal(buildSectionPlan({ ...input, untimed: true })[1].time_limit_ms, 0);
  assert.equal(sectionTimeLimitMs('enhanced', 'math', 39, 1, other), 43.5 * 60_000);
  assert.equal(sectionTimeLimitMs('enhanced', 'math', 41, 1.5, other), 68.5 * 60_000);
});

test('A1R report compares an extended attempt to the same standard clock as the launcher', () => {
  const timing = sectionTiming({
    section: 'math', question_count: 39, time_limit_ms: 4_095_000,
    started_at: '2026-12-14T12:00:00Z', finished_at: '2026-12-14T12:45:00Z',
  }, 'enhanced', 1.5, sourceTest);
  assert.equal(timing.standardMs, 2_730_000);
  assert.equal(fitsStandardTime(timing), true);
  assert.equal(fitsStandardTime({ ...timing, usedMs: 2_731_000 }), false);
});
