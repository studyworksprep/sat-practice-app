import assert from 'node:assert/strict';
import test from 'node:test';
import {
  actCompositeOptions,
  actOfficialSuperscore,
  actStemScore,
  parseOptionalScore,
  suggestedActComposite,
  suggestedCompositeFromFields,
  validateActOfficialScore,
} from './act-official-scores.ts';

test('composite options follow the enhanced and classic rules, rounding halves up', () => {
  assert.deepEqual(actCompositeOptions({ english: 25, math: 31, reading: 27, science: null }), { enhanced: 28, classic: null });
  // 20 + 30 + 22 = 72 → 24; with Science 32: 104 / 4 = 26.
  assert.deepEqual(actCompositeOptions({ english: 20, math: 30, reading: 22, science: 32 }), { enhanced: 24, classic: 26 });
  // 25 + 26 + 26 = 77 / 3 = 25.67 → 26; 25 + 26 + 26 + 25 = 102 / 4 = 25.5 → 26.
  assert.deepEqual(actCompositeOptions({ english: 25, math: 26, reading: 26, science: 25 }), { enhanced: 26, classic: 26 });
});

test('the suggested composite uses the classic rule only for older tests with Science', () => {
  const s = { english: 20, math: 30, reading: 22, science: 32 };
  assert.equal(suggestedActComposite(s, '2024-06-08'), 26);
  assert.equal(suggestedActComposite(s, '2025-10-25'), 24);
  assert.equal(suggestedActComposite({ ...s, science: null }, '2024-06-08'), 24);
  assert.equal(suggestedActComposite(s, null), 24);
});

test('a half-filled form suggests nothing until English, Math and Reading are valid', () => {
  const blank = { english: '', math: '', reading: '', science: '' };
  assert.equal(suggestedCompositeFromFields(blank, ''), null);
  assert.equal(suggestedCompositeFromFields({ ...blank, english: '25', math: '31' }, ''), null);
  assert.equal(suggestedCompositeFromFields({ ...blank, english: '25', math: '31', reading: '40' }, ''), null);
  assert.equal(suggestedCompositeFromFields({ ...blank, english: '25', math: '31', reading: '27' }, ''), 28);
  // Science counts only for an older test, and only once it's a valid score.
  const older = { english: '20', math: '30', reading: '22', science: '32' };
  assert.equal(suggestedCompositeFromFields(older, '2024-06-08'), 26);
  // 20 + 30 + 22 + 29 = 101 / 4 = 25.25 → 25.
  assert.equal(suggestedCompositeFromFields({ ...older, science: '29' }, '2024-06-08'), 25);
  assert.equal(suggestedCompositeFromFields({ ...older, science: '0' }, '2024-06-08'), 24);
  assert.equal(suggestedCompositeFromFields(older, ''), 24);
});

test('validation mirrors the table checks with a message that names the expected composite', () => {
  const base = { english: 25, math: 31, reading: 27, science: null, composite: 28 };
  assert.equal(validateActOfficialScore(base), null);
  assert.equal(validateActOfficialScore({ ...base, science: 29 }), null, 'enhanced composite with Science reported');
  assert.equal(validateActOfficialScore({ english: 20, math: 30, reading: 22, science: 32, composite: 26 }), null);
  assert.match(validateActOfficialScore({ ...base, composite: 30 }), /should be 28, the rounded average/);
  assert.match(validateActOfficialScore({ english: 20, math: 30, reading: 22, science: 32, composite: 25 }),
    /should be 24 \(English, Math and Reading\) or 26 \(all four sections\)/);
  assert.match(validateActOfficialScore({ ...base, english: 37 }), /English must be a whole number from 1 to 36/);
  assert.match(validateActOfficialScore({ ...base, math: 30.5 }), /Math must be/);
  assert.match(validateActOfficialScore({ ...base, reading: Number.NaN }), /Reading must be/);
  assert.match(validateActOfficialScore({ ...base, science: 0 }), /Science must be/);
  assert.match(validateActOfficialScore({ ...base, composite: 0 }), /Composite must be/);
});

test('optional fields parse blank as null', () => {
  assert.equal(parseOptionalScore(null), null);
  assert.equal(parseOptionalScore('  '), null);
  assert.equal(parseOptionalScore('29'), 29);
  assert.ok(Number.isNaN(parseOptionalScore('abc')));
});

test('STEM score needs Science', () => {
  assert.equal(actStemScore(31, 28), 30);
  assert.equal(actStemScore(31, null), null);
});

test('official superscore takes each section best across sittings', () => {
  const row = (test_date, english_score, math_score, reading_score) => ({
    id: test_date, student_id: 's', test_date, english_score, math_score, reading_score,
    science_score: null, composite_score: 0, created_by: 't',
  });
  assert.equal(actOfficialSuperscore([]), null);
  assert.deepEqual(actOfficialSuperscore([row('2026-09-13', 24, 27, 30), row('2026-10-25', 26, 31, 27)]), {
    score: 29,
    parts: [
      { section: 'english', score: 26, testDate: '2026-10-25' },
      { section: 'math', score: 31, testDate: '2026-10-25' },
      { section: 'reading', score: 30, testDate: '2026-09-13' },
    ],
    sittings: 2,
  });
  assert.equal(actOfficialSuperscore([row('2026-10-25', 26, 31, 27)]).sittings, 1);
});
