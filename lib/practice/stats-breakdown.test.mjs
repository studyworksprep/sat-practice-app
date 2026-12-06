import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIN_SAMPLE, buildSatBreakdown, pct, skillsByAccuracy } from './stats-breakdown.ts';

/** One get_student_skill_breakdown row. */
function row(domain, skill, difficulty, attempts, correct, extra = {}) {
  return {
    domain_code: domain,
    domain_name: extra.domain_name ?? domain,
    skill_code: skill,
    skill_name: extra.skill_name ?? skill,
    difficulty,
    from_test: extra.from_test ?? false,
    attempts,
    correct,
  };
}

function skill(breakdown, code) {
  for (const sec of breakdown.sections) {
    for (const d of sec.domains) {
      const found = d.skills.find((sk) => sk.code === code);
      if (found) return found;
    }
  }
  return null;
}

test('an empty record still lists every SAT skill, untried', () => {
  const b = buildSatBreakdown([]);
  assert.deepEqual(b.sections.map((s) => s.section), ['math', 'rw']);
  assert.equal(b.sections[0].domains.length, 4);
  assert.equal(b.sections[1].domains.length, 4);
  assert.deepEqual(b.skillCounts, { total: 29, measured: 0, thin: 0, untried: 29 });
  assert.deepEqual(b.total.all, { correct: 0, total: 0 });
  assert.equal(pct(b.total.all), null);
});

test('answers land in their skill, domain, section and difficulty', () => {
  const b = buildSatBreakdown([
    row('H', 'H.A.', 1, 10, 9),
    row('H', 'H.A.', 3, 10, 4),
    row('H', 'H.B.', 2, '6', '3'),          // bigint may arrive as a string
    row('CAS', 'WIC', 2, 8, 6),
  ]);
  const ha = skill(b, 'H.A.');
  assert.deepEqual(ha.all, { correct: 13, total: 20 });
  assert.deepEqual(ha.easy, { correct: 9, total: 10 });
  assert.deepEqual(ha.medium, { correct: 0, total: 0 });
  assert.deepEqual(ha.hard, { correct: 4, total: 10 });
  assert.equal(pct(ha.easy), 90);
  assert.equal(pct(ha.hard), 40);

  const [math, rw] = b.sections;
  const algebra = math.domains.find((d) => d.code === 'H');
  assert.deepEqual(algebra.all, { correct: 16, total: 26 });
  assert.deepEqual(algebra.medium, { correct: 3, total: 6 });
  assert.deepEqual(math.all, { correct: 16, total: 26 });
  assert.deepEqual(rw.all, { correct: 6, total: 8 });
  assert.deepEqual(b.total.all, { correct: 22, total: 34 });
});

test('practice and practice-test answers are split, and add up to the total', () => {
  const b = buildSatBreakdown([
    row('H', 'H.A.', 2, 10, 8),
    row('H', 'H.A.', 2, 4, 1, { from_test: true }),
    row('H', 'H.A.', 3, 6, 2, { from_test: true }),
  ]);
  assert.deepEqual(b.practice.all, { correct: 8, total: 10 });
  assert.deepEqual(b.tests.all, { correct: 3, total: 10 });
  assert.deepEqual(b.tests.hard, { correct: 2, total: 6 });
  assert.deepEqual(b.total.all, { correct: 11, total: 20 });
  // The skill line counts both sources.
  assert.deepEqual(skill(b, 'H.A.').medium, { correct: 9, total: 14 });
});

test('skill counts separate measured, thin and untried', () => {
  const b = buildSatBreakdown([
    row('H', 'H.A.', 1, MIN_SAMPLE, 3),
    row('H', 'H.B.', 1, MIN_SAMPLE - 1, 1),
  ]);
  assert.deepEqual(b.skillCounts, { total: 29, measured: 1, thin: 1, untried: 27 });
});

test('answers outside the taxonomy are kept as extra lines, not counted as skills', () => {
  const b = buildSatBreakdown([
    // A known domain with no skill assigned.
    row('INI', null, 2, 3, 2, { domain_name: 'Information and Ideas', skill_name: null }),
    // A domain code the taxonomy doesn't know.
    row('math', null, null, 2, 1, { domain_name: 'Math', skill_name: null }),
  ]);
  const [math, rw] = b.sections;
  const ini = rw.domains.find((d) => d.code === 'INI');
  const extra = ini.skills.at(-1);
  assert.equal(extra.name, 'No skill assigned');
  assert.equal(extra.inTaxonomy, false);
  assert.deepEqual(extra.all, { correct: 2, total: 3 });
  assert.equal(ini.skills.length, 4);

  const other = math.domains.at(-1);
  assert.equal(other.name, 'Math');
  // No difficulty on the question: it counts overall, in no column.
  assert.deepEqual(other.all, { correct: 1, total: 2 });
  assert.deepEqual(other.easy, { correct: 0, total: 0 });

  assert.deepEqual(b.total.all, { correct: 3, total: 5 });
  assert.equal(b.skillCounts.total, 29);
  assert.equal(b.skillCounts.untried, 29);
});

test('rows with no answers are ignored and correct never exceeds answered', () => {
  const b = buildSatBreakdown([
    row('H', 'H.A.', 1, 0, 0),
    row('H', 'H.A.', 2, null, null),
    row('H', 'H.A.', 3, 2, 5),
  ]);
  assert.deepEqual(skill(b, 'H.A.').all, { correct: 2, total: 2 });
});

test('skillsByAccuracy: measured by accuracy, then thin; untried left out', () => {
  const b = buildSatBreakdown([
    row('H', 'H.A.', 2, 10, 9),            // 90%
    row('H', 'H.B.', 2, 10, 2),            // 20%
    row('H', 'H.C.', 2, 5, 1),             // 20%, smaller sample
    row('H', 'H.D.', 2, 1, 0),             // thin: 0 of 1 must not top the list
    row('H', 'H.E.', 2, 4, 4),             // thin, more answers
  ]);
  const ordered = skillsByAccuracy(b);
  assert.deepEqual(ordered.map((sk) => sk.code), ['H.B.', 'H.C.', 'H.A.', 'H.E.', 'H.D.']);
  assert.equal(b.skillCounts.untried, 24);
  assert.deepEqual(skillsByAccuracy(buildSatBreakdown([])), []);
});
